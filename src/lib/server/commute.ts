import { error } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { parseDurations, type CommuteLocation } from '$lib/commute';

// Public providers are for light, interactive use. Reject bursts rather than queueing them.
// This guard is per server instance; larger deployments need a shared provider quota.
const lastRequest = new Map<string, number>();
export function claimProvider(provider: string) {
  const now = Date.now();
  if (now - (lastRequest.get(provider) ?? 0) < 1100)
    error(429, 'Please wait a moment and try again.');
  lastRequest.set(provider, now);
}

export async function readCommuteBody(request: Request): Promise<unknown> {
  const body = await request.text();
  if (body.length > 8000) error(413, 'Request is too large.');
  try {
    return JSON.parse(body);
  } catch {
    error(400, 'Invalid JSON.');
  }
}

/**
 * Driving minutes from each origin to one destination, in a single OSRM table
 * request. Returns null when the provider fails or answers with a bad table.
 */
export async function drivingMinutes(
  fetcher: typeof fetch,
  destination: CommuteLocation,
  origins: CommuteLocation[],
  purpose: string
): Promise<(number | null)[] | null> {
  const coordinates = [destination, ...origins].map(({ lat, lng }) => `${lng},${lat}`).join(';');
  const base = (env.COMMUTE_OSRM_URL || 'https://routing.openstreetmap.de/routed-car').replace(
    /\/$/,
    ''
  );
  const url = new URL(`${base}/table/v1/driving/${coordinates}`);
  url.searchParams.set('sources', origins.map((_, index) => index + 1).join(';'));
  url.searchParams.set('destinations', '0');
  url.searchParams.set('annotations', 'duration');
  url.searchParams.set('generate_hints', 'false');
  try {
    const response = await fetcher(url, {
      headers: { 'User-Agent': `rent-tool/1.0 (${purpose})` },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    return parseDurations(await response.json(), origins.length);
  } catch {
    return null;
  }
}
