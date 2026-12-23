import type { City, CitySnapshot, LocalTax } from '$lib/types';
import { taxNote } from '$lib/budget';
import seedProfiles from './seed-profiles.json';
import { COORDS } from './coordinates';
import apartmentListData from './apartment-list-rents.json';
import acsCityData from './acs-city-facts.json';
import { cityIdentity } from '$lib/cityIdentity';

/** Curated context layered over the bundled Apartment List city estimates. */
interface ApartmentListData {
  meta: {
    source: string;
    period: string;
    label: string;
    dataUrl: string;
    termsUrl: string;
  };
  cities: Record<string, { r1: number; r2: number; yoy: number; population: number }>;
}

interface AcsCityData {
  meta: {
    source: string;
    year: number;
    label: string;
    geography: string;
    dataUrl: string;
  };
  cities: Record<string, CitySnapshot>;
}

const RENT_DATA = apartmentListData as ApartmentListData;
export const RENT_DATA_META = RENT_DATA.meta;
const ACS_DATA = acsCityData as AcsCityData;
export const ACS_DATA_META = ACS_DATA.meta;

interface SeedProfiles {
  meta: {
    census: { year: number; label: string; rentLabel: string };
    prices: { source: string; year: number; dataUrl: string; measure: string };
  };
  areas: [number, string][];
  localTaxes: LocalTax[];
  /** City -> [price area index, local tax index, lat, lng]; null = none. */
  cities: Record<string, [number | null, number | null, number, number]>;
}

const SEED_PROFILES = seedProfiles as unknown as SeedProfiles;
export const PRICE_DATA_META = SEED_PROFILES.meta.prices;
export const CENSUS_RENT_LABEL = SEED_PROFILES.meta.census.rentLabel;

function seedProfile(name: string) {
  const [areaIndex, taxIndex, lat, lng] = SEED_PROFILES.cities[name] ?? [null, null];
  const area = areaIndex == null ? null : SEED_PROFILES.areas[areaIndex];
  return {
    priceIndex: area?.[0] ?? null,
    priceArea: area?.[1] ?? null,
    localTax: taxIndex == null ? null : SEED_PROFILES.localTaxes[taxIndex],
    lat: COORDS[name]?.[0] ?? lat,
    lng: COORDS[name]?.[1] ?? lng
  };
}

function stateOf(name: string): string {
  return (name.match(/,\s*([A-Za-z]{2})$/) || [])[1]?.toUpperCase() || '';
}

function cityOf(name: string): string {
  return name.replace(/,\s*[A-Za-z]{2}$/, '').trim();
}

/** Build the immutable seed city map keyed by canonical "City, ST". */
function buildSeed(): Map<string, City> {
  const map = new Map<string, City>();

  for (const [name, rent] of Object.entries(RENT_DATA.cities)) {
    const citySnapshot = ACS_DATA.cities[name] ?? null;
    const st = stateOf(name);
    const profile = seedProfile(name);
    map.set(name, {
      name,
      city: cityOf(name),
      state: st,
      r1: rent.r1,
      r2: rent.r2,
      yoy: rent.yoy,
      tax: taxNote(st, profile.localTax),
      pop: citySnapshot?.population ?? rent.population ?? null,
      populationSource: citySnapshot ? 'acs' : 'apartment-list',
      citySnapshot,
      ...profile,
      source: 'apartment-list',
      rentMetric: 'estimated-median',
      rentArea: name,
      rentYear: RENT_DATA.meta.label
    });
  }

  return map;
}

/** The seed cities as an array, sorted by name. */
export const SEED_CITIES: City[] = [...buildSeed().values()].sort((a, b) =>
  a.name.localeCompare(b.name)
);

const SEED_BY_KEY = new Map(SEED_CITIES.map((city) => [cityIdentity(city.name), city]));

/** Punctuation-tolerant lookup of a seed city by "City, ST". */
export function findSeedCity(name: string): City | undefined {
  return SEED_BY_KEY.get(cityIdentity(name));
}

export { stateOf, cityOf };
