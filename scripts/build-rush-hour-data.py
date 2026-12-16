#!/usr/bin/env python3
"""Build src/lib/server/rush-hour.json from TTI's Urban Mobility Report workbook.

Usage:
  python3 scripts/build-rush-hour-data.py
  python3 scripts/build-rush-hour-data.py --input /path/to/complete-data-2025-umr-by-tti.xlsx

The Texas A&M Transportation Institute publishes, for 494 US urban areas, the
Commuter Stress Index: how much longer a trip takes in the peak direction at rush
hour than in free-flowing traffic (1.43 = 43% longer). Renttool multiplies its
no-traffic drive times by it. Each urban area is matched to the metro areas that
the bundled place profiles already use (src/lib/server/place-profiles.json), so
a job address finds its index through the place it sits in.
"""

import argparse
import json
import re
import tempfile
import urllib.request
from pathlib import Path

from data_output import write_json_atomically
from xlsx_rows import read_rows

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "lib" / "server" / "rush-hour.json"
PROFILES = ROOT / "src" / "lib" / "server" / "place-profiles.json"
REPORT = 2025
URL = "https://tti.tamu.edu/documents/umr/data/complete-data-{report}-umr-by-tti.xlsx"
PAGE = "https://mobility.tamu.edu/umr/data-and-trends/"
USER_AGENT = "Mozilla/5.0 (compatible; rent-tool-data-refresh/1.0)"
SHEET = "urban areas"
# Column positions in the "urban areas" sheet: name, primary state, population
# (thousands), data year, Travel Time Index, Commuter Stress Index.
NAME, STATE, YEAR, POPULATION, TTI, CSI = 1, 2, 4, 5, 25, 27


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=int, default=REPORT, help="report edition year")
    parser.add_argument("--input", type=Path, help="local copy of the workbook")
    return parser.parse_args()


def download(report: int, directory: Path) -> Path:
    path = directory / "umr.xlsx"
    request = urllib.request.Request(URL.format(report=report), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as response:
        path.write_bytes(response.read())
    return path


def number(value: str | None) -> float | None:
    try:
        return float(value) if value not in (None, "") else None
    except ValueError:
        return None


def split_area(label: str) -> tuple[list[str], set[str]]:
    """"Denver-Aurora CO" -> (["denver", "aurora"], {"CO"}); also handles "X, ST metro area"."""
    label = re.sub(r"\s+(metro area|micro area)$", "", label.strip())
    match = re.match(r"^(.*?)[,\s-]+([A-Z]{2}(?:-[A-Z]{2})*)$", label)
    if not match:
        return [], set()
    cities = [normalize(city) for city in match.group(1).split("-") if city.strip()]
    return cities, set(match.group(2).split("-"))


def normalize(city: str) -> str:
    city = city.lower().replace(".", "").replace("*", "").replace("–", "-").strip()
    city = city.split("/")[0].strip()  # "Louisville/Jefferson County"
    city = re.sub(r"^(saint|urban) ", lambda m: "st " if m.group(1) == "saint" else "", city)
    city = re.sub(r"\bspr\b", "springs", city)
    city = re.sub(r"\s+(city|town|village|borough|urban county)$", "", city)
    return re.sub(r"\s+", " ", city)


def read_areas(path: Path) -> tuple[int, list[dict]]:
    rows = read_rows(path, SHEET)
    years = [int(row[YEAR]) for row in rows if len(row) > YEAR and (row[YEAR] or "").isdigit()]
    if not years:
        raise SystemExit("No data years found; has the workbook layout changed?")
    latest = max(years)
    areas = []
    for row in rows:
        if len(row) <= CSI or row[YEAR] != str(latest) or not row[NAME]:
            continue
        csi, tti, population = number(row[CSI]), number(row[TTI]), number(row[POPULATION])
        if csi is None or tti is None or not 1 <= csi < 3 or not 1 <= tti < 3:
            raise SystemExit(f"Unexpected index for {row[NAME]}: CSI {row[CSI]}, TTI {row[TTI]}")
        cities, states = split_area(row[NAME])
        if not cities:
            raise SystemExit(f"Can't read urban area name {row[NAME]!r}")
        areas.append({
            "name": row[NAME].strip(), "cities": cities, "states": states | {row[STATE]},
            "population": population or 0, "csi": round(csi, 2),
        })
    if len(areas) < 400:
        raise SystemExit(f"Only {len(areas)} urban areas for {latest}; expected about 494.")
    return latest, areas


def match_metros(metros: list[str], areas: list[dict]) -> dict[str, list]:
    """Each metro takes the largest urban area led by one of its principal cities."""
    matched: dict[str, list] = {}
    for metro in metros:
        cities, states = split_area(metro)
        if not cities:
            continue  # "Colorado outside metro areas" and the like
        best = None
        for rank, city in enumerate(cities):
            for area in areas:
                if area["cities"][0] != city or not area["states"] & states:
                    continue
                key = (rank, -area["population"])
                if best is None or key < best[0]:
                    best = (key, area)
        if best:
            matched[metro] = [best[1]["csi"], best[1]["name"]]
    return matched


def main() -> None:
    args = parse_args()
    profiles = json.loads(PROFILES.read_text())
    metros = [name for _, name in profiles["areas"]]
    with tempfile.TemporaryDirectory() as directory:
        path = args.input or download(args.report, Path(directory))
        year, areas = read_areas(path)
    matched = match_metros(metros, areas)
    named = [metro for metro in metros if "metro area" in metro]
    print(f"{len(areas)} urban areas ({year} data); matched {len(matched)} of {len(named)} metros")
    if len(matched) < len(named) * 0.6:
        raise SystemExit("Too few metros matched; check the area names.")
    write_json_atomically(OUT, {
        "meta": {
            "source": f"Texas A&M Transportation Institute, {args.report} Urban Mobility Report",
            "year": year,
            "measure": "Commuter Stress Index: peak-direction rush-hour travel time / free-flow travel time",
            "url": PAGE,
        },
        "metros": dict(sorted(matched.items())),
    })


if __name__ == "__main__":
    main()
