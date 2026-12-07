#!/usr/bin/env python3
"""Build src/lib/data/state-income-tax.json from the Tax Foundation's state bracket workbook.

Usage:
  python3 scripts/build-state-tax-data.py
  python3 scripts/build-state-tax-data.py --year 2026 --input /path/to/workbook.xlsx

Only single-filer brackets, the single standard deduction, the single personal
exemption, and per-filer credits are kept. Phase-outs and other footnoted rules are
not modeled: the app uses these figures for a take-home estimate, not tax advice.
"""

import argparse
import re
import tempfile
import urllib.request
from pathlib import Path

from data_output import write_json_atomically
from xlsx_rows import read_rows, sheet_names

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "lib" / "data" / "state-income-tax.json"
DEFAULT_YEAR = 2026
URL = "https://taxfoundation.org/wp-content/uploads/{year}/02/{year}-State-Individual-Income-Tax-Rates-Brackets.xlsx"
PAGE = "https://taxfoundation.org/data/all/state/state-income-tax-rates-{year}/"
USER_AGENT = "Mozilla/5.0 (compatible; rent-tool-data-refresh/1.0)"

STATES = {
    "Ala": "AL", "Alaska": "AK", "Ariz": "AZ", "Ark": "AR", "Calif": "CA", "Colo": "CO",
    "Conn": "CT", "Del": "DE", "Fla": "FL", "Ga": "GA", "Hawaii": "HI", "Idaho": "ID",
    "Ill": "IL", "Ind": "IN", "Iowa": "IA", "Kans": "KS", "Ky": "KY", "La": "LA",
    "Maine": "ME", "Md": "MD", "Mass": "MA", "Mich": "MI", "Minn": "MN", "Miss": "MS",
    "Mo": "MO", "Mont": "MT", "Nebr": "NE", "Nev": "NV", "N.H": "NH", "N.J": "NJ",
    "N.M": "NM", "N.Y": "NY", "N.C": "NC", "N.D": "ND", "Ohio": "OH", "Okla": "OK",
    "Ore": "OR", "Pa": "PA", "R.I": "RI", "S.C": "SC", "S.D": "SD", "Tenn": "TN",
    "Tex": "TX", "Utah": "UT", "Vt": "VT", "Va": "VA", "Wash": "WA", "W.Va": "WV",
    "Wis": "WI", "Wyo": "WY", "D.C": "DC",
}
# Washington taxes capital gains only, never wages.
WAGE_TAX_EXEMPT = {"WA"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, default=DEFAULT_YEAR)
    parser.add_argument("--input", type=Path, help="local copy of the workbook")
    return parser.parse_args()


def state_code(label: str | None) -> str | None:
    if not label:
        return None
    name = re.sub(r"\(.*", "", label).replace("\xa0", " ").strip().rstrip(".").strip()
    return STATES.get(name)


def number(value: str | None) -> float | None:
    if value is None:
        return None
    text = value.replace("\xa0", "").replace(",", "").replace("$", "").strip()
    try:
        return float(text)
    except ValueError:
        return None


def amount_or_credit(value: str | None) -> tuple[float, float]:
    """Return (deduction, credit) for a cell such as 3000, 'n.a.' or '$153 credit'."""
    if value is None:
        return 0.0, 0.0
    text = value.replace("\xa0", " ").strip()
    if "credit" in text.lower():
        return 0.0, number(text.lower().replace("credit", "")) or 0.0
    return number(text) or 0.0, 0.0


def parse(rows: list[list[str | None]]) -> dict[str, dict[str, object]]:
    states: dict[str, dict[str, object]] = {}
    current: str | None = None
    for row in rows[2:]:
        cells = row + [None] * (12 - len(row))
        label = cells[0]
        if label and label.strip().startswith("(") and label.strip()[1:2].islower() and ")" in label and len(label) > 40:
            break  # footnotes
        code = state_code(label)
        if code:
            current = code
            deduction, deduction_credit = amount_or_credit(cells[7])
            exemption, exemption_credit = amount_or_credit(cells[9])
            states[code] = {
                "brackets": [],
                "deduction": deduction,
                "exemption": exemption,
                "credit": deduction_credit + exemption_credit,
            }
        if current is None:
            continue
        rate, threshold = number(cells[1]), number(cells[3])
        if rate is not None and threshold is not None and cells[2] == ">":
            states[current]["brackets"].append([threshold, round(rate, 5)])

    for code in WAGE_TAX_EXEMPT:
        states[code] = {"brackets": [], "deduction": 0, "exemption": 0, "credit": 0}
    missing = sorted(set(STATES.values()) - set(states))
    if missing:
        raise ValueError(f"Workbook is missing states: {', '.join(missing)}")
    for code, entry in states.items():
        thresholds = [b[0] for b in entry["brackets"]]
        if thresholds != sorted(thresholds):
            raise ValueError(f"{code} brackets are out of order")
        for key in ("deduction", "exemption", "credit"):
            entry[key] = int(entry[key]) if float(entry[key]).is_integer() else entry[key]
        entry["brackets"] = [
            [int(t) if float(t).is_integer() else t, r] for t, r in entry["brackets"]
        ]
    return dict(sorted(states.items()))


def main() -> None:
    options = parse_args()
    with tempfile.TemporaryDirectory() as temp:
        path = options.input
        if path is None:
            url = URL.format(year=options.year)
            path = Path(temp) / "brackets.xlsx"
            print(f"Downloading {url} …", flush=True)
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=60) as response:
                path.write_bytes(response.read())
        sheet = str(options.year) if str(options.year) in sheet_names(path) else None
        states = parse(read_rows(path, sheet))
    write_json_atomically(
        OUT,
        {
            "meta": {
                "year": options.year,
                "source": "Tax Foundation, State Individual Income Tax Rates and Brackets",
                "dataUrl": PAGE.format(year=options.year),
                "filer": "single",
            },
            "states": states,
        },
    )
    print(f"Wrote {OUT} — {len(states)} states, tax year {options.year}")


if __name__ == "__main__":
    main()
