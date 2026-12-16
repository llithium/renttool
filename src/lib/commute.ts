export interface CommuteLocation {
  lat: number;
  lng: number;
}

export interface CommuteDestination extends CommuteLocation {
  label: string;
}

export interface CommuteFilterResult {
  minutes: Record<string, number | null>;
  maximum: number;
}

export function isLocation(value: unknown): value is CommuteLocation {
  if (!value || typeof value !== 'object' || !('lat' in value) || !('lng' in value)) return false;
  return (
    typeof value.lat === 'number' &&
    Number.isFinite(value.lat) &&
    Math.abs(value.lat) <= 90 &&
    typeof value.lng === 'number' &&
    Number.isFinite(value.lng) &&
    Math.abs(value.lng) <= 180
  );
}

export function matchesCommute(label: string, filter: CommuteFilterResult | null): boolean {
  if (!filter) return true;
  const minutes = filter.minutes[label];
  return minutes != null && minutes <= filter.maximum;
}

/** Reject malformed tables; a null route stays unknown rather than becoming zero. */
export function parseDurations(data: unknown, count: number): (number | null)[] | null {
  if (
    !data ||
    typeof data !== 'object' ||
    !('code' in data) ||
    data.code !== 'Ok' ||
    !('durations' in data) ||
    !Array.isArray(data.durations) ||
    data.durations.length !== count
  )
    return null;
  const minutes: (number | null)[] = [];
  for (const row of data.durations) {
    if (!Array.isArray(row) || row.length !== 1) return null;
    const seconds: unknown = row[0];
    if (seconds === null) minutes.push(null);
    else if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0)
      minutes.push(Math.ceil(seconds / 60));
    else return null;
  }
  return minutes;
}

export function parseAddresses(data: unknown): CommuteDestination[] {
  if (!data || typeof data !== 'object' || !('features' in data) || !Array.isArray(data.features))
    return [];
  const results: CommuteDestination[] = [];
  for (const feature of data.features as unknown[]) {
    if (!feature || typeof feature !== 'object') continue;
    const { properties, geometry } = feature as Record<string, unknown>;
    if (!properties || typeof properties !== 'object' || !geometry || typeof geometry !== 'object')
      continue;
    const p = properties as Record<string, unknown>;
    if (
      !p ||
      typeof p !== 'object' ||
      p.countrycode !== 'US' ||
      !('coordinates' in geometry) ||
      !Array.isArray(geometry.coordinates)
    )
      continue;
    const [lng, lat] = geometry.coordinates;
    const location = { lat, lng };
    if (!isLocation(location)) continue;
    const street = [p.housenumber, p.street].filter((v) => typeof v === 'string').join(' ');
    const label = [
      ...new Set(
        [p.name, street, p.city || p.county, p.state, p.postcode].filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        )
      )
    ]
      .join(', ')
      .slice(0, 300);
    if (!label || results.some((result) => result.label === label)) continue;
    results.push({ ...location, label });
    if (results.length === 5) break;
  }
  return results;
}

export const COMMUTE_STORAGE_KEY = 'rent-tool-commute-v1';
export const COMMUTE_LIMITS = [15, 30, 45, 60, 90] as const;
export interface CommuteSettings {
  destination: CommuteDestination | null;
  maximum: number;
}

/** Treat browser storage as untrusted; older plans simply have no commute destination. */
export function normalizeCommuteSettings(value: unknown): CommuteSettings {
  const settings = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const candidate = settings.destination;
  const destination =
    isLocation(candidate) &&
    'label' in candidate &&
    typeof candidate.label === 'string' &&
    candidate.label.trim().length > 0 &&
    candidate.label.length <= 300
      ? { lat: candidate.lat, lng: candidate.lng, label: candidate.label.trim() }
      : null;
  const maximum = COMMUTE_LIMITS.find((limit) => limit === settings.maximum) ?? 30;
  return { destination, maximum };
}

/** A town reachable from a job address, as returned by /api/commute-towns. */
export interface CommuteTown {
  label: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
  /** Straight-line miles from the job. */
  miles: number;
  /** Driving minutes from the town's center to the job, without traffic. */
  minutes: number;
  pop: number | null;
}

/** A town's rent and drive time, as far as the best-balance sort needs them. */
export interface BalanceCandidate {
  rent: number | null;
  minutes: number;
}

/**
 * Orders towns by rent and drive time weighed equally. Each is scaled across
 * the towns shown, from the cheapest rent (0) to the priciest (1) and from the
 * shortest drive (0) to the longest (1), and the lowest total comes first.
 * Towns without a rent estimate go last, quickest drive first; ties go to the
 * shorter drive.
 */
export function sortByBalance<T extends BalanceCandidate>(rows: readonly T[]): T[] {
  const rents = rows.flatMap((row) => (row.rent == null ? [] : [row.rent]));
  const minutes = rows.map((row) => row.minutes);
  const scale = (values: number[]) => {
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    return (value: number) => (span > 0 ? (value - low) / span : 0);
  };
  const rentScore = rents.length ? scale(rents) : () => 0;
  const driveScore = minutes.length ? scale(minutes) : () => 0;
  const score = (row: T) =>
    row.rent == null ? null : rentScore(row.rent) + driveScore(row.minutes);
  return rows
    .map((row) => ({ row, score: score(row) }))
    .sort((a, b) => {
      if (a.score == null || b.score == null) {
        if (a.score != null) return -1;
        if (b.score != null) return 1;
        return a.row.minutes - b.row.minutes;
      }
      return a.score - b.score || a.row.minutes - b.row.minutes;
    })
    .map(({ row }) => row);
}

/** Most towns sent to the routing provider for one search. */
export const COMMUTE_SEARCH_CANDIDATES = 100;
/** Most towns one search returns, quickest drives first. */
export const COMMUTE_TOWNS_SHOWN = 60;

/**
 * How far out to look for towns that might be within `maximum` minutes. Real
 * drives cover roughly 0.5 to 0.8 straight-line miles a minute, so this keeps
 * fast highway commutes while leaving out towns that can't possibly make it.
 */
export function commuteSearchRadius(maximum: number): number {
  return Math.min(80, Math.max(8, Math.round(maximum * 0.85)));
}

/** Keep job coordinates short so the same address shares a cached result. */
export function roundCoordinate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Validate one town from the commute-towns payload. */
export function parseCommuteTown(value: unknown): CommuteTown | null {
  if (!value || typeof value !== 'object') return null;
  const town = value as Record<string, unknown>;
  if (
    typeof town.label !== 'string' ||
    !town.label.trim() ||
    typeof town.city !== 'string' ||
    !town.city.trim() ||
    typeof town.state !== 'string' ||
    !/^[A-Z]{2}$/.test(town.state) ||
    !isLocation(town) ||
    typeof town.miles !== 'number' ||
    !Number.isFinite(town.miles) ||
    town.miles < 0 ||
    typeof town.minutes !== 'number' ||
    !Number.isFinite(town.minutes) ||
    town.minutes < 0 ||
    (town.pop !== null && (typeof town.pop !== 'number' || !Number.isFinite(town.pop)))
  )
    return null;
  return {
    label: town.label.trim(),
    city: town.city.trim(),
    state: town.state,
    lat: town.lat as number,
    lng: town.lng as number,
    miles: town.miles,
    minutes: town.minutes,
    pop: town.pop as number | null
  };
}

/** The job address and drive limit carried in a commute-search link, if any. */
export function commuteFromSearch(search: URLSearchParams): CommuteSettings | null {
  if (!search.has('jlat') || !search.has('jlng')) return null;
  const raw = { lat: Number(search.get('jlat')), lng: Number(search.get('jlng')) };
  if (!search.get('jlat')?.trim() || !search.get('jlng')?.trim() || !isLocation(raw)) return null;
  return normalizeCommuteSettings({
    destination: { ...raw, label: (search.get('job') ?? '').trim() || 'Your job' },
    maximum: Number(search.get('drive'))
  });
}

/** Write the job address and drive limit into link parameters, or remove them. */
export function writeCommuteSearch(search: URLSearchParams, settings: CommuteSettings): void {
  for (const key of ['job', 'jlat', 'jlng', 'drive']) search.delete(key);
  if (!settings.destination) return;
  search.set('job', settings.destination.label);
  search.set('jlat', String(roundCoordinate(settings.destination.lat)));
  search.set('jlng', String(roundCoordinate(settings.destination.lng)));
  search.set('drive', String(settings.maximum));
}

/** Census Geocoder matches, for street addresses Photon can't find. */
export function parseCensusAddresses(data: unknown): CommuteDestination[] {
  const result =
    data && typeof data === 'object' && 'result' in data ? (data.result as unknown) : null;
  const matches =
    result && typeof result === 'object' && 'addressMatches' in result
      ? (result.addressMatches as unknown)
      : null;
  if (!Array.isArray(matches)) return [];
  const results: CommuteDestination[] = [];
  for (const match of matches as unknown[]) {
    if (!match || typeof match !== 'object') continue;
    const { matchedAddress, coordinates } = match as Record<string, unknown>;
    if (typeof matchedAddress !== 'string' || !coordinates || typeof coordinates !== 'object')
      continue;
    const { x, y } = coordinates as Record<string, unknown>;
    const location = { lat: y, lng: x };
    if (!isLocation(location)) continue;
    const label = titleCaseAddress(matchedAddress).slice(0, 300);
    if (!label || results.some((existing) => existing.label === label)) continue;
    results.push({ lat: location.lat, lng: location.lng, label });
    if (results.length === 5) break;
  }
  return results;
}

/** "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" → "1600 Pennsylvania Ave NW, Washington, DC 20500". */
function titleCaseAddress(address: string): string {
  const parts = address
    .trim()
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const zip = parts.length > 1 && /^\d{5}(-\d{4})?$/.test(parts.at(-1)!) ? parts.pop()! : '';
  const state = parts.length > 1 && /^[A-Z]{2}$/.test(parts.at(-1)!) ? parts.pop()! : '';
  const words = parts
    .map((part) =>
      part
        .split(/\s+/)
        .map((word) =>
          /^(N|S|E|W|NE|NW|SE|SW)$/.test(word) ? word : word.charAt(0) + word.slice(1).toLowerCase()
        )
        .join(' ')
    )
    .join(', ');
  return [words, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}
