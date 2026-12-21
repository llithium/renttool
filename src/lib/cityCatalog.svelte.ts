import { SEED_CITIES, cityOf, findSeedCity, stateOf } from '$lib/data/cities';
import { taxNote } from '$lib/budget';
import { isValidCoordinates } from '$lib/geo';
import { cityIdentity } from '$lib/cityIdentity';
import { restorePopulation } from '$lib/population';
import type { City, CitySuggestion } from '$lib/types';
import { restoreCitySnapshot, restoreLocalTax, restorePriceIndex } from '$lib/placeDetails';

export type PlanSuggestion = CitySuggestion & {
  pop?: number | null;
};

type CityUpdated = (city: City) => void;

function cloneSeed(): City[] {
  return SEED_CITIES.map((city) => ({ ...city }));
}

export function offListSuggestion(name: string, lat: number, lng: number): PlanSuggestion | null {
  const state = stateOf(name);
  if (
    name.length === 0 ||
    name.length > 100 ||
    cityOf(name).length === 0 ||
    !/^[A-Z]{2}$/.test(state) ||
    !isValidCoordinates(lat, lng)
  ) {
    return null;
  }
  return { label: name, city: cityOf(name), state, lat, lng };
}

/** Validate and rehydrate a city stored in a browser-session record. */
export function restoreCity(value: unknown): City | null {
  if (!value || typeof value !== 'object') return null;
  const city = value as Partial<City>;
  if (
    typeof city.name !== 'string' ||
    city.name.length > 100 ||
    typeof city.city !== 'string' ||
    typeof city.state !== 'string' ||
    !/^[A-Z]{2}$/.test(city.state) ||
    !['apartment-list', 'census-acs', 'hud-fmr', 'none'].includes(city.source ?? '') ||
    city.name.trim() !== `${city.city}, ${city.state}` ||
    city.city.trim().length === 0
  ) {
    return null;
  }
  const numberOrNull = (number: unknown) =>
    number == null || (typeof number === 'number' && Number.isFinite(number));
  if (!numberOrNull(city.r1) || !numberOrNull(city.r2) || !numberOrNull(city.yoy)) return null;
  if ((city.r1 != null && city.r1 <= 0) || (city.r2 != null && city.r2 <= 0)) return null;
  if ((city.lat != null || city.lng != null) && !isValidCoordinates(city.lat, city.lng))
    return null;
  const source = city.source as City['source'];
  const metric = ['estimated-median', 'census-adjusted', 'fair-market-rent', 'unknown'].includes(
    city.rentMetric ?? ''
  )
    ? (city.rentMetric as City['rentMetric'])
    : source === 'apartment-list'
      ? 'estimated-median'
      : source === 'census-acs'
        ? 'census-adjusted'
        : source === 'hud-fmr'
          ? 'fair-market-rent'
          : 'unknown';
  if (
    (source === 'apartment-list' && metric !== 'estimated-median') ||
    (source === 'census-acs' && metric !== 'census-adjusted') ||
    (source === 'hud-fmr' && metric !== 'fair-market-rent') ||
    (source === 'none' && (metric !== 'unknown' || city.r1 != null || city.r2 != null))
  )
    return null;
  const canonical = findSeedCity(city.name);
  if (canonical)
    return { ...canonical, lat: canonical.lat ?? city.lat, lng: canonical.lng ?? city.lng };
  const population = restorePopulation(city.pop);
  const localTax = restoreLocalTax(city.localTax);
  const priceIndex = restorePriceIndex(city.priceIndex);
  return {
    name: city.name,
    city: city.city,
    state: city.state,
    r1: city.r1 ?? null,
    r2: city.r2 ?? null,
    yoy: city.yoy ?? null,
    tax: taxNote(city.state, localTax),
    ...(localTax !== undefined ? { localTax } : {}),
    priceIndex,
    priceArea:
      priceIndex != null && typeof city.priceArea === 'string'
        ? city.priceArea.slice(0, 120)
        : null,
    pop: population,
    populationSource: ['acs', 'apartment-list', 'simplemaps'].includes(city.populationSource ?? '')
      ? (city.populationSource as City['populationSource'])
      : null,
    citySnapshot: restoreCitySnapshot(city.citySnapshot),
    lat: city.lat ?? undefined,
    lng: city.lng ?? undefined,
    source,
    rentMetric: metric,
    rentArea: typeof city.rentArea === 'string' ? city.rentArea.slice(0, 150) : city.name,
    rentYear: typeof city.rentYear === 'string' ? city.rentYear.slice(0, 40) : ''
  };
}

/**
 * Owns city identity and catalog mutation for the rent-plan workflow.
 *
 * Callers keep references when starting async enrichment. `patchIfCurrent`
 * accepts a result only while that exact catalog entry is still current, so a
 * same-name city replaced by URL navigation cannot receive stale coordinates,
 * population, or rent metadata.
 */
export class CityCatalog {
  // City records are replaced, never edited in place, so Svelte only needs to
  // track the array itself. Deep reactivity would proxy all 600+ records.
  private citiesValue = $state.raw<City[]>(cloneSeed());
  /** Position of each city in `citiesValue`. Cities are never removed or reordered. */
  private readonly positions = new Map<string, number>();

  constructor(private readonly onUpdated: CityUpdated = () => undefined) {
    this.citiesValue.forEach((city, index) => this.positions.set(cityIdentity(city.name), index));
  }

  get cities(): City[] {
    return this.citiesValue;
  }

  byName(name: string): City | null {
    // Read the array first so callers re-run when any city changes.
    const cities = this.citiesValue;
    const position = this.positions.get(cityIdentity(name));
    return position === undefined ? null : cities[position];
  }

  canonicalSuggestion(suggestion: PlanSuggestion): PlanSuggestion {
    const seed = findSeedCity(suggestion.label);
    return seed
      ? { ...suggestion, label: seed.name, city: seed.city, state: seed.state }
      : suggestion;
  }

  patch(name: string, patch: Partial<City>): City | null {
    const position = this.positions.get(cityIdentity(name));
    if (position === undefined) return null;
    const next = [...this.citiesValue];
    const updated = { ...next[position], ...patch };
    next[position] = updated;
    this.citiesValue = next;
    this.onUpdated(updated);
    return updated;
  }

  patchIfCurrent(reference: City, patch: Partial<City>): City | null {
    if (this.byName(reference.name) !== reference) return null;
    return this.patch(reference.name, patch);
  }

  ensurePlaceholder(suggestion: PlanSuggestion): City {
    const canonical = findSeedCity(suggestion.label);
    const existing = this.byName(canonical?.name ?? suggestion.label);
    if (existing) {
      const patch: Partial<City> = {};
      if (existing.source === 'apartment-list') {
        if (existing.lat == null && suggestion.lat != null) patch.lat = suggestion.lat;
        if (existing.lng == null && suggestion.lng != null) patch.lng = suggestion.lng;
      } else {
        const coordinatesChanged =
          (suggestion.lat != null && existing.lat !== suggestion.lat) ||
          (suggestion.lng != null && existing.lng !== suggestion.lng);
        if (suggestion.lat != null && existing.lat !== suggestion.lat) patch.lat = suggestion.lat;
        if (suggestion.lng != null && existing.lng !== suggestion.lng) patch.lng = suggestion.lng;
        if (coordinatesChanged) {
          patch.r1 = null;
          patch.r2 = null;
          patch.yoy = null;
          patch.source = 'none';
          patch.rentMetric = 'unknown';
          patch.rentArea = suggestion.label;
          patch.rentYear = '';
        }
      }
      if (existing.pop == null && suggestion.pop != null && suggestion.pop > 0) {
        patch.pop = suggestion.pop;
        patch.populationSource = 'simplemaps';
      }
      if (Object.keys(patch).length) this.patch(existing.name, patch);
      return this.byName(existing.name) ?? existing;
    }

    const city: City = {
      name: suggestion.label,
      city: suggestion.city,
      state: suggestion.state,
      r1: null,
      r2: null,
      yoy: null,
      tax: taxNote(suggestion.state),
      pop: suggestion.pop != null && suggestion.pop > 0 ? suggestion.pop : null,
      populationSource: suggestion.pop != null && suggestion.pop > 0 ? 'simplemaps' : null,
      citySnapshot: null,
      lat: suggestion.lat,
      lng: suggestion.lng,
      source: 'none',
      rentMetric: 'unknown',
      rentArea: suggestion.label,
      rentYear: ''
    };
    this.addMissing([city]);
    return city;
  }

  addMissing(cities: readonly City[]): void {
    const next = [...this.citiesValue];
    for (const city of cities) {
      const key = cityIdentity(city.name);
      if (this.positions.has(key)) continue;
      this.positions.set(key, next.length);
      next.push(city);
    }
    if (next.length > this.citiesValue.length) this.citiesValue = next;
  }

  referencedCustom(names: Iterable<string>): City[] {
    // Bundled cities come first, so anything past them is off-list.
    const positions = new Set<number>();
    for (const name of names) {
      const position = this.positions.get(cityIdentity(name));
      if (position !== undefined && position >= SEED_CITIES.length) positions.add(position);
    }
    return [...positions].sort((a, b) => a - b).map((position) => this.citiesValue[position]);
  }
}
