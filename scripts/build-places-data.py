#!/usr/bin/env python3
"""Build src/lib/data/us-places.json from the free SimpleMaps US Cities (Basic) CSV.

Usage:
  python3 scripts/build-places-data.py /path/to/uscities.csv

simplemaps.com blocks scripted downloads, so download the Basic zip from
https://simplemaps.com/data/us-cities in a browser and pass the extracted CSV.
Rows are [city, state, lat, lng, population], population > 0, largest first.
Each row's county FIPS goes, in the same order, to scripts/sources/place-counties.json,
which only the place-profile build reads (price levels and county income taxes), so
the browser bundle doesn't carry it.
"""

import argparse
import csv
from pathlib import Path

from data_output import write_json_atomically

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "lib" / "data" / "us-places.json"
COUNTIES_OUT = ROOT / "scripts" / "sources" / "place-counties.json"
MIN_ROWS = 25_000


def build(path: Path) -> list[list[object]]:
    rows: list[list[object]] = []
    with path.open(encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source):
            population = int(row.get("population") or 0)
            if population <= 0:
                continue
            rows.append([
                row["city"], row["state_id"], float(row["lat"]), float(row["lng"]),
                population, row["county_fips"].zfill(5),
            ])
    if len(rows) < MIN_ROWS:
        raise ValueError(f"Only {len(rows)} populated places found; is this the US Cities CSV?")
    rows.sort(key=lambda row: -int(row[4]))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="uscities.csv from the SimpleMaps Basic zip")
    rows = build(parser.parse_args().input)
    write_json_atomically(OUT, [row[:5] for row in rows])
    write_json_atomically(COUNTIES_OUT, [row[5] for row in rows])
    print(f"Wrote {OUT} — {len(rows)} places")


if __name__ == "__main__":
    main()
