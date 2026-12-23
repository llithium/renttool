#!/usr/bin/env python3
"""Build src/lib/data/rent-spread.json: how rents are spread across every US city and town.

Usage:
  python3 scripts/build-rent-spread.py
  python3 scripts/build-rent-spread.py --check

The home page says what share of US cities and towns fit a salary. The rent cities on its
map are mostly larger, dearer places, so the share is counted over every SimpleMaps place
instead, each at the rent its own page would show: Apartment List, else the adjusted Census
median, else the county's HUD Fair Market Rent. It reads only bundled files, so rebuild it
after any of them changes.

Counts are kept by state, as a rent ceiling can depend on state tax. For each of 1-bed and
2-bed, a state holds the first step with a place in it, then the count at each step up. A
place is at step n when its rent is over (n - 1) * step dollars and at most n * step.
"""

import argparse
import importlib.util
import json
import math
from collections import Counter
from pathlib import Path

from data_output import write_json_atomically

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "lib" / "data"
OUT = DATA / "rent-spread.json"
STEP = 25
MIN_PLACES = 25_000


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def place_key():
    path = ROOT / "scripts" / "build-place-profiles.py"
    spec = importlib.util.spec_from_file_location("build_place_profiles", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.place_key


def place_rents(places, counties, rent_cities, profiles, fmr, key_of) -> dict[str, tuple[str, float, float]]:
    """State, 1-bed and 2-bed rent for every place, by place key."""
    listed = {
        key_of(*name.rsplit(", ", 1)): (name.rsplit(", ", 1)[1], rent["r1"], rent["r2"])
        for name, rent in rent_cities.items()
    }
    rents = dict(listed)
    for (city, state, *_), county in zip(places, counties, strict=True):
        key = key_of(city, state)
        if key in rents:
            continue
        row = profiles.get(key)
        pair = row[5:7] if row and row[5] and row[6] else fmr.get(county)
        if pair and pair[0] and pair[1]:
            rents[key] = (state, pair[0], pair[1])
    return rents


def spread(rents: dict[str, tuple[str, float, float]]) -> dict[str, list[list[int]]]:
    states: dict[str, tuple[Counter, Counter]] = {}
    for state, *pair in rents.values():
        counts = states.setdefault(state, (Counter(), Counter()))
        for count, rent in zip(counts, pair):
            count[math.ceil(rent / STEP)] += 1
    return {
        state: [
            [min(count), *(count[n] for n in range(min(count), max(count) + 1))]
            for count in counts
        ]
        for state, counts in sorted(states.items())
    }


def build() -> dict[str, object]:
    rents = place_rents(
        load(DATA / "us-places.json"),
        load(ROOT / "scripts" / "sources" / "place-counties.json"),
        load(DATA / "apartment-list-rents.json")["cities"],
        load(ROOT / "src" / "lib" / "server" / "place-profiles.json")["places"],
        load(DATA / "fmr-county.json")["counties"],
        place_key(),
    )
    if len(rents) < MIN_PLACES:
        raise ValueError(f"Refusing to write rents for only {len(rents)} places")
    return {"step": STEP, "places": len(rents), "states": spread(rents)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="exit non-zero when the bundle is stale")
    options = parser.parse_args()
    payload = build()
    if options.check:
        if not OUT.exists() or load(OUT) != payload:
            print("Rent spread is stale — run python3 scripts/build-rent-spread.py", flush=True)
            raise SystemExit(1)
        print(f"Rent spread is current — {payload['places']} places", flush=True)
        return
    write_json_atomically(OUT, payload)
    print(f"Wrote {OUT.name} ({payload['places']} places, {OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
