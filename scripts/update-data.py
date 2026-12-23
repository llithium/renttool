#!/usr/bin/env python3
"""Refresh bundled rent data and keep dependent city facts aligned."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "lib" / "data"
RENT = DATA / "apartment-list-rents.json"
ACS = DATA / "acs-city-facts.json"
SEED_PROFILES = DATA / "seed-profiles.json"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="exit non-zero when rent data is stale or city-facts coverage is incomplete",
    )
    return parser.parse_args()


def load(path: Path) -> dict[str, object]:
    return json.loads(path.read_text(encoding="utf-8"))


def city_names(snapshot: dict[str, object]) -> set[str]:
    cities = snapshot.get("cities", {})
    if not isinstance(cities, dict):
        raise ValueError("Data snapshot has no city map")
    return set(cities)


def run(*arguments: str) -> None:
    subprocess.run([sys.executable, *arguments], cwd=ROOT, check=True)


def require_aligned_membership() -> None:
    rent_cities = city_names(load(RENT))
    acs_cities = city_names(load(ACS))
    if rent_cities != acs_cities:
        missing = sorted(rent_cities - acs_cities)
        extra = sorted(acs_cities - rent_cities)
        raise RuntimeError(
            "ACS rebuild did not produce exact rent membership; "
            f"missing: {', '.join(missing[:15]) or 'none'}; "
            f"extra: {', '.join(extra[:15]) or 'none'}"
        )


def main() -> None:
    options = parse_args()
    rent_builder = "scripts/build-apartment-list-data.py"
    run(rent_builder, *(["--check"] if options.check else []))
    run("scripts/build-fmr-data.py", "--check" if options.check else "--latest")

    rent = load(RENT)
    acs = load(ACS)
    rent_cities = city_names(rent)
    acs_cities = city_names(acs)
    if rent_cities == acs_cities:
        print(f"City-facts coverage is aligned — {len(rent_cities)} cities", flush=True)
        refresh_profiles(rent_cities, acs, options.check)
        refresh_spread(options.check)
        return

    missing = sorted(rent_cities - acs_cities)
    extra = sorted(acs_cities - rent_cities)
    if options.check:
        print(
            f"City-facts coverage is stale — {len(missing)} missing, {len(extra)} retired",
            flush=True,
        )
        raise SystemExit(1)

    meta = acs.get("meta", {})
    year = meta.get("year") if isinstance(meta, dict) else None
    if not isinstance(year, int):
        raise ValueError("ACS snapshot has no numeric release year")
    print(
        f"Rent city membership changed — rebuilding ACS {year} facts "
        f"({len(missing)} added, {len(extra)} retired) …",
        flush=True,
    )
    run("scripts/build-acs-city-data.py", "--year", str(year))
    require_aligned_membership()
    print(f"City-facts coverage is aligned — {len(rent_cities)} cities", flush=True)
    refresh_profiles(rent_cities, acs, options.check)
    refresh_spread(options.check)


def refresh_profiles(rent_cities: set[str], acs: dict[str, object], check: bool) -> None:
    """Seed price levels and local taxes must cover exactly the rent cities."""
    profiled = city_names(load(SEED_PROFILES)) if SEED_PROFILES.exists() else set()
    if profiled == rent_cities:
        print(f"Place profiles are aligned — {len(profiled)} cities", flush=True)
        return
    if check:
        print("Place profiles are stale — run bun run data:profiles", flush=True)
        raise SystemExit(1)
    meta = acs.get("meta", {})
    year = meta.get("year") if isinstance(meta, dict) else None
    if not isinstance(year, int):
        raise ValueError("ACS snapshot has no numeric release year")
    print("Rent city membership changed — rebuilding place profiles …", flush=True)
    run("scripts/build-place-profiles.py", "--year", str(year))


def refresh_spread(check: bool) -> None:
    """The national share is counted from the rent files, so it follows any of them."""
    run("scripts/build-rent-spread.py", *(["--check"] if check else []))


if __name__ == "__main__":
    main()
