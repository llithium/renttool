#!/usr/bin/env python3
"""Build per-place profiles: Census facts and rents, price levels, and local income taxes.

Writes two files:
  src/lib/server/place-profiles.json  every SimpleMaps place with data (server only)
  src/lib/data/seed-profiles.json     price level, local tax, and position of the bundled rent cities

Sources (all public, no keys):
  - Census ACS 5-year table-based Summary File and the place Gazetteer (facts, rent by bedrooms)
  - BEA Regional Price Parities by metro area and state nonmetro portion
  - Census 2023 CBSA delineation (county -> metro area)
  - Ohio municipal income tax rates (The Finder) and Pennsylvania EIT rates (DCED Munstats)
  - scripts/sources/local-income-tax.json for hand-maintained county and city rules

Usage:
  python3 scripts/build-place-profiles.py --year 2024
  python3 scripts/build-place-profiles.py --year 2024 --source-dir /tmp/profile-sources

Census rents describe every renter (including long-time tenants) and run a couple of
years behind, so they are scaled to Apartment List's current market level using the
cities both sources cover.
"""

import argparse
import csv
import html
import http.cookiejar
import importlib.util
import json
import math
import re
import statistics
import tempfile
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

from data_output import write_json_atomically
from xlsx_rows import read_rows

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "lib" / "data"
PLACES = DATA / "us-places.json"
PLACE_COUNTIES = Path(__file__).resolve().parent / "sources" / "place-counties.json"
RENTS = DATA / "apartment-list-rents.json"
FMR = DATA / "fmr-county.json"
STATE_TAX = DATA / "state-income-tax.json"
LOCAL_SOURCES = Path(__file__).resolve().parent / "sources" / "local-income-tax.json"
SERVER_OUT = ROOT / "src" / "lib" / "server" / "place-profiles.json"
SEED_OUT = DATA / "seed-profiles.json"

USER_AGENT = "Mozilla/5.0 (compatible; rent-tool-data-refresh/1.0)"
BEA_METRO = "https://apps.bea.gov/regional/zip/MARPP.zip"
BEA_PORTION = "https://apps.bea.gov/regional/zip/PARPP.zip"
DELINEATION = (
    "https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/"
    "2023/delineation-files/list1_2023.xlsx"
)
OHIO_MUNI = (
    "https://thefinder.tax.ohio.gov/api/file-downloads/content?target="
    "%2Ffinder%2Fapi%2Fv1%2Ftax-rates%2Fdownloads%2FMuni%2FOHMuniRateTable.csv"
)
PA_EIT = (
    "https://apps.dced.pa.gov/munstats-public/ReportInformation2.aspx"
    "?report=EitWithCollector_Dyn_Excel&type=R"
)
RENT_TABLE = ("B25031", ("B25031_E003", "B25031_M003", "B25031_E004", "B25031_M004"))
# Small-town medians are noisy; drop any whose 90% margin of error exceeds this share.
MAX_RENT_MOE_SHARE = 0.25
# Census medians include subsidized and long-held leases. A median far below the
# county's HUD 40th-percentile rent is not a usable market estimate, so HUD is used.
MIN_SHARE_OF_FMR = 0.6
# National spending shares among non-housing RPP components (goods, utilities, other
# services), from CPI-U relative importance. Housing is left out because rent is
# modeled directly.
NON_HOUSING_WEIGHTS = {2: 0.55, 4: 0.07, 5: 0.38}
STATE_NAMES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California",
    "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware", "DC": "District of Columbia",
    "FL": "Florida", "GA": "Georgia", "HI": "Hawaii", "ID": "Idaho", "IL": "Illinois",
    "IN": "Indiana", "IA": "Iowa", "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana",
    "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota",
    "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
    "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota",
    "TN": "Tennessee", "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia",
    "WA": "Washington", "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming",
}
STATE_FIPS = {
    "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE",
    "11": "DC", "12": "FL", "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA",
    "20": "KS", "21": "KY", "22": "LA", "23": "ME", "24": "MD", "25": "MA", "26": "MI", "27": "MN",
    "28": "MS", "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH", "34": "NJ", "35": "NM",
    "36": "NY", "37": "NC", "38": "ND", "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI",
    "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA",
    "54": "WV", "55": "WI", "56": "WY",
}
MIN_PROFILES = 20_000
MIN_STATE_CALIBRATION = 5


def load_module(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parent / filename)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {filename}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


acs = load_module("build_acs_city_data", "build-acs-city-data.py")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, required=True, help="ACS release year, e.g. 2024")
    parser.add_argument("--source-dir", type=Path, help="reuse or keep downloaded source files here")
    return parser.parse_args()


def fetch(url: str, target: Path) -> Path:
    if target.exists():
        return target
    print(f"Downloading {url.split('?')[0].rsplit('/', 1)[-1] or url} …", flush=True)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=180) as response:
        target.write_bytes(response.read())
    return target


def fetch_pa_eit(target: Path) -> Path:
    """Munstats builds the EIT report through an ASP.NET postback, then exports CSV."""
    if target.exists():
        return target
    print("Downloading Pennsylvania EIT rates …", flush=True)
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.addheaders = [("User-Agent", USER_AGENT)]
    page = opener.open(PA_EIT, timeout=60).read().decode("utf-8", "replace")
    fields: dict[str, str] = {}
    for tag in re.findall(r'<input[^>]*type="hidden"[^>]*>', page):
        name = re.search(r'name="([^"]*)"', tag)
        value = re.search(r'value="([^"]*)"', tag)
        if name:
            fields[name.group(1)] = html.unescape(value.group(1)) if value else ""
    for tag, name, body in re.findall(r'(<select name="([^"]*)"[^>]*>)(.*?)</select>', page, re.S):
        if "disabled" in tag:
            continue
        option = re.search(r'<option[^>]*selected="selected"[^>]*value="([^"]*)"', body) or re.search(
            r'<option[^>]*value="([^"]*)"', body
        )
        if option:
            fields[name] = option.group(1)
    fields["ctl00$ContentPlaceHolder1$btnDisplay"] = "Display Report"
    report = opener.open(PA_EIT, data=urllib.parse.urlencode(fields).encode(), timeout=180)
    body = report.read().decode("utf-8", "replace")
    match = re.search(r'ExportUrlBase":"([^"]*)"', body)
    if match is None:
        raise RuntimeError("Munstats did not return an export link")
    export = match.group(1).encode().decode("unicode_escape")
    with opener.open("https://apps.dced.pa.gov" + export + "CSV", timeout=180) as response:
        target.write_bytes(response.read())
    return target


def place_key(city: str, state: str) -> str:
    """Mirror of placeKey() in src/lib/data/places.ts."""
    name = re.sub(r"[.\-]", " ", city.strip().lower())
    name = re.sub(r"[^a-z0-9]+", " ", name).strip()
    return f"{re.sub(r'\\s+', ' ', name)}|{state.strip().upper()}"


def miles(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 3958.8 * 2 * math.asin(math.sqrt(h))


# ---------------------------------------------------------------- Census

def census_places(directory: Path, year: int):
    tables = dict(acs.TABLES)
    tables[RENT_TABLE[0]] = RENT_TABLE[1]
    base = (
        f"https://www2.census.gov/programs-surveys/acs/summary_file/{year}/"
        "table-based-SF/data/5YRData"
    )
    data = {}
    for table, columns in tables.items():
        filename = f"acsdt5y{year}-{table.lower()}.dat"
        data[table] = acs.read_table(fetch(f"{base}/{filename}", directory / filename), columns)
    gazetteer = next(directory.glob(f"{year}_Gaz_place_national*.txt"), None)
    if gazetteer is None:
        archive = fetch(
            "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/"
            f"{year}_Gazetteer/{year}_Gaz_place_national.zip",
            directory / f"{year}_Gaz_place_national.zip",
        )
        with zipfile.ZipFile(archive) as zipped:
            member = next(name for name in zipped.namelist() if name.endswith(".txt"))
            zipped.extract(member, directory)
            gazetteer = directory / member

    names = acs.read_places(gazetteer)
    points: dict[str, tuple[float, float]] = {}
    with gazetteer.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            row = {key.strip(): value for key, value in row.items()}
            try:
                points[row["GEOID"].strip()] = (float(row["INTPTLAT"]), float(row["INTPTLONG"]))
            except (KeyError, ValueError):
                continue

    by_key: dict[str, str] = {}
    for geoid, (name, state) in names.items():
        key = acs.city_key(name, state)
        population = data["B01003"].get(geoid, {}).get("B01003_E001") or 0
        current = by_key.get(key)
        if current is None or population > (data["B01003"].get(current, {}).get("B01003_E001") or 0):
            by_key[key] = geoid
    return data, by_key, points


def facts_for(data, geoid: str) -> list[int | float | None] | None:
    population = data["B01003"].get(geoid, {}).get("B01003_E001")
    income = data["B19013"].get(geoid, {}).get("B19013_E001")
    if not population or not income or population <= 0 or income <= 0:
        return None
    get = lambda table, column: data[table].get(geoid, {}).get(column)  # noqa: E731
    occupied, renter = get("B25003", "B25003_E001"), get("B25003", "B25003_E003")
    vacant, rented = get("B25004", "B25004_E002"), get("B25004", "B25004_E003")
    minutes, workers, home = get("B08013", "B08013_E001"), get("B08301", "B08301_E001"), get("B08301", "B08301_E021")
    commuters = workers - home if workers is not None and home is not None else None
    vacancy_base = renter + vacant + rented if None not in (renter, vacant, rented) else None
    return [
        population,
        income,
        round(minutes / commuters, 1) if minutes is not None and commuters else None,
        acs.percent(renter, occupied),
        acs.percent(vacant, vacancy_base),
    ]


# ---------------------------------------------------------------- Prices

def read_bea(archive: Path, prefix: str) -> dict[str, dict[int, float]]:
    with zipfile.ZipFile(archive) as zipped:
        member = next(n for n in zipped.namelist() if n.startswith(prefix) and n.endswith(".csv"))
        text = zipped.read(member).decode("latin-1")
    reader = csv.reader(text.splitlines())
    header = next(reader)
    latest = max(i for i, name in enumerate(header) if name.strip().isdigit())
    values: dict[str, dict[int, float]] = defaultdict(dict)
    names: dict[str, str] = {}
    for row in reader:
        if len(row) <= latest or not row[4].strip().isdigit():
            continue
        try:
            values[row[0].strip().strip('"')][int(row[4])] = float(row[latest])
        except ValueError:
            continue
        names[row[0].strip().strip('"')] = row[1].strip()
    return values, names, int(header[latest])


def non_housing(lines: dict[int, float]) -> float | None:
    if any(line not in lines for line in NON_HOUSING_WEIGHTS):
        return None
    return round(sum(lines[line] * weight for line, weight in NON_HOUSING_WEIGHTS.items()), 1)


def price_levels(directory: Path):
    metro, metro_names, year = read_bea(fetch(BEA_METRO, directory / "MARPP.zip"), "MARPP_")
    portion, _, _ = read_bea(fetch(BEA_PORTION, directory / "PARPP.zip"), "PARPP_")
    rows = read_rows(fetch(DELINEATION, directory / "list1_2023.xlsx"))
    county_cbsa: dict[str, str] = {}
    for row in rows[3:]:
        if len(row) > 10 and row[0] and row[4] == "Metropolitan Statistical Area":
            county_cbsa[f"{row[9]}{row[10]}"] = row[0]
    areas: dict[str, tuple[float, str]] = {}
    for cbsa, lines in metro.items():
        index = non_housing(lines)
        if index is not None and cbsa not in ("00000", "00999"):
            name = re.sub(r"\s*\((?:Metropolitan Statistical Area)\)\s*|\s*Metropolitan Statistical Area\s*", "", metro_names[cbsa]).strip()
            areas[cbsa] = (index, f"{name} metro area")
    for fips, state in STATE_FIPS.items():
        lines = portion.get(f"{fips}999")
        index = non_housing(lines) if lines else None
        if index is not None:
            areas[f"{fips}999"] = (index, f"{STATE_NAMES[state]} outside metro areas")

    def lookup(county: str) -> str | None:
        cbsa = county_cbsa.get(county)
        if cbsa and cbsa in areas:
            return cbsa
        nonmetro = f"{county[:2]}999"
        return nonmetro if nonmetro in areas else None

    return areas, lookup, year


# ---------------------------------------------------------------- Local taxes

def ohio_rates(directory: Path) -> dict[str, tuple[float, str]]:
    rates: dict[str, tuple[float, str]] = {}
    with fetch(OHIO_MUNI, directory / "OHMuniRateTable.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.reader(source):
            if len(row) < 5 or row[1].strip() != "99991231":
                continue
            rates[row[2].strip().zfill(5)] = (float(row[4]), row[3].strip().title())
    if len(rates) < 500:
        raise ValueError(f"Ohio table had only {len(rates)} current municipal rates")
    return rates


def pa_rates(directory: Path) -> tuple[dict[tuple[str, str], float], dict[str, float]]:
    by_place: dict[tuple[str, str], list[tuple[bool, float]]] = defaultdict(list)
    with fetch_pa_eit(directory / "pa-eit.csv").open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source)
        next(reader)
        for row in reader:
            if len(row) < 14:
                continue
            try:
                rate = float(row[13]) / 100
            except ValueError:
                continue
            county = row[1].strip().lower()
            name = re.sub(r"\s+(CITY|BORO|BOROUGH|TWP|TOWN|TOWNSHIP)$", "", row[3].strip(), flags=re.I)
            # A municipality split across school districts appears once per district;
            # its own district (named after it) comes first.
            own_district = name.lower() in row[5].lower()
            by_place[(county, re.sub(r"[^a-z0-9]+", " ", name.lower()).strip())].append((not own_district, rate))
    if len(by_place) < 2000:
        raise ValueError(f"Pennsylvania EIT export had only {len(by_place)} municipalities")
    place_rates = {
        key: (min(values)[1] if not min(values)[0] else statistics.mode(rate for _, rate in values))
        for key, values in by_place.items()
    }
    county_values: dict[str, list[float]] = defaultdict(list)
    for (county, _), rate in place_rates.items():
        county_values[county].append(rate)
    return place_rates, {county: statistics.median(v) for county, v in county_values.items()}


class LocalTaxes:
    def __init__(self, directory: Path, county_names: dict[str, str]):
        self.sources = json.loads(LOCAL_SOURCES.read_text(encoding="utf-8"))
        self.ohio = ohio_rates(directory)
        self.pa_places, self.pa_counties = pa_rates(directory)
        self.county_names = county_names
        self.definitions: list[dict[str, object]] = []
        self.index: dict[str, int] = {}
        self.groups: dict[str, list[dict[str, object]]] = defaultdict(list)
        for group in self.sources["groups"]:
            parts = group.get("parts") or [{"rate": group["rate"], "base": "wages"}]
            for city in group["cities"]:
                self.groups[place_key(city, group["state"])].append({"label": group["label"], "parts": parts})

    def intern(self, labels: list[str], parts: list[dict[str, object]]) -> int:
        definition = {"labels": labels, "parts": parts}
        key = json.dumps(definition, sort_keys=True)
        if key not in self.index:
            self.index[key] = len(self.definitions)
            self.definitions.append(definition)
        return self.index[key]

    def for_place(self, city: str, state: str, county: str, census_geoid: str | None) -> int | None:
        labels: list[str] = []
        parts: list[dict[str, object]] = []
        key = place_key(city, state)
        city_rule = self.sources["cities"].get(f"{city}|{state}") or next(
            (rule for name, rule in self.sources["cities"].items() if place_key(*name.split("|")) == key),
            None,
        )
        county_rule = self.sources["counties"].get(state, {}).get(county)
        if county_rule and not (city_rule and city_rule.get("replaceCounty")):
            county_name = self.county_names.get(county, "")
            label = county_rule["label"]
            if label == "County income tax" and county_name:
                label = f"{county_name} County income tax"
            elif label == "County occupational tax" and county_name:
                label = f"{county_name} County occupational tax"
            labels.append(label)
            parts.extend(county_rule["parts"])
        if city_rule:
            labels.append(city_rule["label"])
            parts.extend(city_rule["parts"])
        for group in self.groups.get(key, []):
            labels.append(group["label"] if group["label"] != "City income tax" else f"{city} city income tax")
            parts.extend(group["parts"])
        if state == "OH" and census_geoid and census_geoid.startswith("39"):
            muni = self.ohio.get(census_geoid[2:])
            if muni:
                labels.append(f"{city} municipal income tax")
                parts.append({"rate": muni[0], "base": "wages"})
        if state == "PA":
            county_name = self.county_names.get(county, "").lower()
            name = re.sub(r"[^a-z0-9]+", " ", city.lower()).strip()
            rate = self.pa_places.get((county_name, name))
            if rate is not None:
                labels.append(f"{city} earned income tax")
            else:
                rate = self.pa_counties.get(county_name)
                if rate is not None:
                    labels.append(f"Local earned income tax (typical for {county_name.title()} County)")
            if rate:
                parts.append({"rate": rate, "base": "wages"})
        if not parts:
            return None
        return self.intern(labels, parts)


# ---------------------------------------------------------------- Build

def reliable(estimate: int | None, margin: int | None) -> int | None:
    if not estimate or estimate <= 0 or margin is None or margin > estimate * MAX_RENT_MOE_SHARE:
        return None
    return estimate


def calibration(rents: dict[str, dict[str, float]], census_rent) -> dict[str, list[float]]:
    by_state: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for name, rent in rents.items():
        census = census_rent(name)
        if census and census[0] and census[1]:
            by_state[name.rsplit(", ", 1)[1]].append((rent["r1"] / census[0], rent["r2"] / census[1]))
    every = [ratio for ratios in by_state.values() for ratio in ratios]
    national = [round(statistics.median(r[0] for r in every), 3), round(statistics.median(r[1] for r in every), 3)]
    result = {"US": national}
    for state, ratios in by_state.items():
        if len(ratios) >= MIN_STATE_CALIBRATION:
            result[state] = [
                round(statistics.median(r[0] for r in ratios), 3),
                round(statistics.median(r[1] for r in ratios), 3),
            ]
    return result


def main() -> None:
    options = parse_args()
    with tempfile.TemporaryDirectory() as temp:
        directory = options.source_dir or Path(temp)
        directory.mkdir(parents=True, exist_ok=True)
        build(options.year, directory)


def build(year: int, directory: Path) -> None:
    rows = json.loads(PLACES.read_text(encoding="utf-8"))
    counties = json.loads(PLACE_COUNTIES.read_text(encoding="utf-8"))
    if len(rows) != len(counties):
        raise ValueError("place-counties.json doesn't match us-places.json; run scripts/build-places-data.py")
    places = [[*row, county] for row, county in zip(rows, counties)]
    rents = json.loads(RENTS.read_text(encoding="utf-8"))["cities"]
    fmr_counties = json.loads(FMR.read_text(encoding="utf-8"))["counties"]
    data, census_by_key, census_points = census_places(directory, year)
    areas, area_for_county, price_year = price_levels(directory)
    county_names: dict[str, str] = {}
    delineation = read_rows(directory / "list1_2023.xlsx")
    for row in delineation[3:]:
        if len(row) > 10 and row[7]:
            county_names[f"{row[9]}{row[10]}"] = re.sub(r"\s+(County|Parish|Borough|Census Area|Municipality|city|Planning Region)$", "", row[7])
    # Counties outside any CBSA are missing from the delineation; SimpleMaps names fill them in.
    taxes = LocalTaxes(directory, county_names)

    def census_geoid(city: str, state: str) -> str | None:
        return census_by_key.get(acs.normalize(f"{city}, {state}"))

    def census_rent(name: str):
        city, state = name.rsplit(", ", 1)
        geoid = census_geoid(city, state) or census_by_key.get(acs.city_key(city, state))
        if geoid is None:
            return None
        row = data[RENT_TABLE[0]].get(geoid, {})
        return (
            reliable(row.get("B25031_E003"), row.get("B25031_M003")),
            reliable(row.get("B25031_E004"), row.get("B25031_M004")),
        )

    ratios = calibration(rents, census_rent)
    area_codes = sorted(areas)
    area_index = {code: i for i, code in enumerate(area_codes)}

    profiles: dict[str, list[object]] = {}
    by_key: dict[str, list[object]] = {}
    for city, state, lat, lng, _pop, county in places:
        key = place_key(city, state)
        if key in profiles:
            continue
        geoid = census_geoid(city, state)
        facts = facts_for(data, geoid) if geoid else None
        rent = data[RENT_TABLE[0]].get(geoid, {}) if geoid else {}
        ratio = ratios.get(state, ratios["US"])
        r1 = reliable(rent.get("B25031_E003"), rent.get("B25031_M003"))
        r2 = reliable(rent.get("B25031_E004"), rent.get("B25031_M004"))
        area = area_for_county(county)
        tax = taxes.for_place(city, state, county, geoid)
        fmr = fmr_counties.get(county) or [None, None]
        market1 = round(r1 * ratio[0]) if r1 else None
        market2 = round(r2 * ratio[1]) if r2 else None
        if market1 and fmr[0] and market1 < fmr[0] * MIN_SHARE_OF_FMR:
            market1 = None
        if market2 and fmr[1] and market2 < fmr[1] * MIN_SHARE_OF_FMR:
            market2 = None
        if market1 is None or market2 is None:
            market1 = market2 = None  # both from one source, or HUD for both
        row = [
            *(facts or [None] * 5),
            market1,
            market2,
            area_index[area] if area else None,
            tax,
        ]
        by_key[key] = [lat, lng, county, geoid, row]
        if any(value is not None for value in row):
            profiles[key] = row

    if len(profiles) < MIN_PROFILES:
        raise ValueError(f"Refusing to write only {len(profiles)} place profiles")

    # Seed cities: price level, local tax, and position, matched by name, else by the nearest place.
    seeds: dict[str, list[object]] = {}
    located = [(value[0], value[1], value) for value in by_key.values()]
    for name in rents:
        city, state = name.rsplit(", ", 1)
        match = by_key.get(place_key(city, state))
        if match is None:
            geoid = census_geoid(city, state) or census_by_key.get(acs.city_key(city, state))
            point = census_points.get(geoid) if geoid else None
            if point is None:
                raise ValueError(f"Cannot place seed city {name}")
            nearest = min(located, key=lambda item: miles(point, (item[0], item[1])))
            match = nearest[2]
            tax = taxes.for_place(city, state, match[2], geoid)
        else:
            point = (match[0], match[1])
            tax = match[4][8]
        area = area_for_county(match[2])
        seeds[name] = [area_index[area] if area else None, tax, round(point[0], 3), round(point[1], 3)]

    meta = {
        "census": {
            "year": year,
            "label": f"{year - 4}–{year} ACS 5-year estimates",
            "rentLabel": f"{year - 4}–{year} Census median rents adjusted to today's market",
        },
        "rentCalibration": {
            "source": "Apartment List / ACS median gross rent by bedrooms (B25031)",
            "ratios": ratios,
        },
        "prices": {
            "source": "U.S. Bureau of Economic Analysis, Regional Price Parities",
            "year": price_year,
            "dataUrl": "https://www.bea.gov/data/prices-inflation/regional-price-parities-state-and-metro-area",
            "measure": "Goods, utilities, and other services (housing excluded), US = 100",
        },
        "localTax": taxes.sources["meta"],
    }
    areas_out = [[areas[code][0], areas[code][1]] for code in area_codes]
    SERVER_OUT.parent.mkdir(parents=True, exist_ok=True)
    write_json_atomically(
        SERVER_OUT,
        {"meta": meta, "areas": areas_out, "localTaxes": taxes.definitions, "places": dict(sorted(profiles.items()))},
    )
    # The seed file ships to the browser: keep only the areas and taxes seed cities use.
    used_taxes = sorted({tax for _, tax, *_ in seeds.values() if tax is not None})
    used_areas = sorted({area for area, *_ in seeds.values() if area is not None})
    tax_remap = {old: new for new, old in enumerate(used_taxes)}
    area_remap = {old: new for new, old in enumerate(used_areas)}
    seed_rows = {
        name: [
            area_remap[area] if area is not None else None,
            tax_remap[tax] if tax is not None else None,
            lat,
            lng,
        ]
        for name, (area, tax, lat, lng) in sorted(seeds.items())
    }
    write_json_atomically(
        SEED_OUT,
        {
            "meta": meta,
            "areas": [areas_out[old] for old in used_areas],
            "localTaxes": [taxes.definitions[old] for old in used_taxes],
            "cities": seed_rows,
        },
    )
    print(
        f"Wrote {SERVER_OUT.name} ({len(profiles)} places, {SERVER_OUT.stat().st_size // 1024} KB) "
        f"and {SEED_OUT.name} ({len(seeds)} cities); RPP {price_year}, ACS {year}"
    )


if __name__ == "__main__":
    main()
