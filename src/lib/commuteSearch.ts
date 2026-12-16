import {
  parseCommuteTown,
  roundCoordinate,
  type CommuteDestination,
  type CommuteLocation,
  type CommuteTown
} from './commute';

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Look up a job address. Throws an Error with a message fit to show. */
export async function searchJobAddress(
  query: string,
  signal: AbortSignal
): Promise<CommuteDestination[]> {
  const send = () =>
    fetch('/api/commute-address', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
      signal
    });
  let response = await send();
  if (response.status === 429) {
    await wait(1200, signal);
    signal.throwIfAborted();
    response = await send();
  }
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Please wait a moment, then search again.'
        : 'Address search is unavailable right now. Try again shortly.'
    );
  const data: unknown = await response.json();
  const list =
    data && typeof data === 'object' && 'destinations' in data && Array.isArray(data.destinations)
      ? (data.destinations as CommuteDestination[])
      : [];
  return list.filter(
    (item) =>
      item &&
      typeof item.label === 'string' &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lng)
  );
}

/** Rush-hour slowdown where the job is, from TTI's Urban Mobility Report. */
export interface RushHour {
  factor: number;
  area: string;
  source: string;
  year: number;
  url: string;
}

export interface CommuteTownsResult {
  towns: CommuteTown[];
  /** How many towns were routed, so an empty result can say what was tried. */
  searched: number;
  rushHour: RushHour | null;
}

function parseRushHour(value: unknown): RushHour | null {
  if (!value || typeof value !== 'object') return null;
  const rush = value as Record<string, unknown>;
  if (
    typeof rush.factor !== 'number' ||
    !Number.isFinite(rush.factor) ||
    rush.factor < 1 ||
    rush.factor > 3 ||
    typeof rush.area !== 'string' ||
    typeof rush.source !== 'string' ||
    typeof rush.year !== 'number' ||
    typeof rush.url !== 'string' ||
    !rush.url.startsWith('https://')
  )
    return null;
  return {
    factor: rush.factor,
    area: rush.area.slice(0, 120),
    source: rush.source.slice(0, 160),
    year: rush.year,
    url: rush.url
  };
}

/** Rush-hour minutes for a no-traffic drive. */
export function rushHourMinutes(minutes: number, rushHour: RushHour | null): number {
  return rushHour ? Math.round(minutes * rushHour.factor) : minutes;
}

/** Towns within `maximum` driving minutes of a job. Throws an Error with a message fit to show. */
export async function fetchCommuteTowns(
  job: CommuteLocation,
  maximum: number,
  signal: AbortSignal
): Promise<CommuteTownsResult> {
  const params = new URLSearchParams({
    lat: String(roundCoordinate(job.lat)),
    lng: String(roundCoordinate(job.lng)),
    max: String(maximum)
  });
  const send = () => fetch(`/api/commute-towns?${params}`, { signal });
  let response = await send();
  // The routing provider is shared; one patient retry covers a burst from another visitor.
  if (response.status === 429) {
    await wait(1500, signal);
    signal.throwIfAborted();
    response = await send();
  }
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Lots of searches right now. Wait a moment and try again.'
        : 'Driving times are unavailable right now. Try again shortly.'
    );
  const data: unknown = await response.json();
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const towns = Array.isArray(record.towns)
    ? record.towns.map(parseCommuteTown).filter((town) => town !== null)
    : [];
  const searched =
    typeof record.searched === 'number' && Number.isFinite(record.searched) ? record.searched : 0;
  return { towns, searched, rushHour: parseRushHour(record.rushHour) };
}
