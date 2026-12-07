import type { CitySnapshot, LocalTax } from '$lib/types';
import { placeKey } from '$lib/data/places';
import RAW from './place-profiles.json';

/** Row layout written by scripts/build-place-profiles.py. */
type ProfileRow = [
  population: number | null,
  householdIncome: number | null,
  commuteMinutes: number | null,
  renterShare: number | null,
  rentalVacancy: number | null,
  r1: number | null,
  r2: number | null,
  priceArea: number | null,
  localTax: number | null
];

interface ProfileData {
  meta: {
    census: { year: number; label: string; rentLabel: string };
    prices: { year: number };
  };
  areas: [number, string][];
  localTaxes: LocalTax[];
  places: Record<string, ProfileRow>;
}

const DATA = RAW as unknown as ProfileData;

export interface PlaceProfile {
  citySnapshot: CitySnapshot | null;
  r1: number | null;
  r2: number | null;
  rentLabel: string;
  priceIndex: number | null;
  priceArea: string | null;
  localTax: LocalTax | null;
}

function candidates(city: string, state: string): string[] {
  const key = placeKey(city, state);
  const keys = [key];
  if (key.startsWith('saint ')) keys.push(key.replace(/^saint /, 'st '));
  if (key.startsWith('st ')) keys.push(key.replace(/^st /, 'saint '));
  if (key.startsWith('mount ')) keys.push(key.replace(/^mount /, 'mt '));
  if (key.startsWith('mt ')) keys.push(key.replace(/^mt /, 'mount '));
  return keys;
}

/** Census facts, Census-based rent, price level and local taxes for a named place. */
export function placeProfile(city: string, state: string): PlaceProfile | null {
  const row = candidates(city, state)
    .map((key) => DATA.places[key])
    .find((value) => value !== undefined);
  if (!row) return null;
  const [population, income, commute, renterShare, vacancy, r1, r2, areaIndex, taxIndex] = row;
  const area = areaIndex == null ? null : DATA.areas[areaIndex];
  return {
    citySnapshot:
      population != null && income != null
        ? {
            population,
            householdIncome: income,
            commuteMinutes: commute,
            renterShare,
            rentalVacancy: vacancy
          }
        : null,
    r1,
    r2,
    rentLabel: DATA.meta.census.rentLabel,
    priceIndex: area?.[0] ?? null,
    priceArea: area?.[1] ?? null,
    localTax: taxIndex == null ? null : DATA.localTaxes[taxIndex]
  };
}
