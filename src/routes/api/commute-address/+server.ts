import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { parseAddresses, parseCensusAddresses, type CommuteDestination } from '$lib/commute';
import { coordinatesForPlace } from '$lib/data/places';
import { claimProvider, readCommuteBody } from '$lib/server/commute';

async function photon(query: string, fetcher: typeof fetch): Promise<CommuteDestination[] | null> {
  const url = new URL('https://photon.komoot.io/api/');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '10');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('countrycode', 'US');
  try {
    const response = await fetcher(url, {
      headers: { 'User-Agent': 'rent-tool/1.0 (commute destination search)' },
      signal: AbortSignal.timeout(8000)
    });
    return response.ok ? parseAddresses(await response.json()) : null;
  } catch {
    return null;
  }
}

/** The Census Geocoder only knows street addresses, but it knows nearly all of them. */
async function census(query: string, fetcher: typeof fetch): Promise<CommuteDestination[] | null> {
  const url = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  url.searchParams.set('address', query);
  url.searchParams.set('benchmark', 'Public_AR_Current');
  url.searchParams.set('format', 'json');
  try {
    const response = await fetcher(url, {
      headers: { 'User-Agent': 'rent-tool/1.0 (commute destination search)' },
      signal: AbortSignal.timeout(8000)
    });
    return response.ok ? parseCensusAddresses(await response.json()) : null;
  } catch {
    return null;
  }
}

/** "Boise, ID" or "Boise, Idaho"-style input matched against the bundled places. */
function bundledPlace(query: string): CommuteDestination[] {
  const match = /^(.+?),\s*([A-Za-z]{2})$/.exec(query);
  if (!match) return [];
  const coordinates = coordinatesForPlace(match[1], match[2]);
  return coordinates
    ? [
        {
          lat: coordinates[0],
          lng: coordinates[1],
          label: `${match[1].trim()}, ${match[2].toUpperCase()} (city center)`
        }
      ]
    : [];
}

export const POST: RequestHandler = async ({ request, fetch, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'no-store' });
  const body = await readCommuteBody(request);
  if (
    !body ||
    typeof body !== 'object' ||
    !('query' in body) ||
    typeof body.query !== 'string' ||
    body.query.trim().length < 2 ||
    body.query.length > 200
  )
    error(400, 'Enter an address, city, or ZIP code.');
  const query = body.query.trim();
  claimProvider('photon');
  const found = await photon(query, fetch);
  if (found?.length) return json({ destinations: found });

  // Photon can be down or miss new streets; fall back to the Census street index.
  const street = /\d/.test(query) ? await census(query, fetch) : [];
  if (street?.length) return json({ destinations: street });
  const place = bundledPlace(query);
  if (place.length) return json({ destinations: place });
  // Say the search is down only when nothing could answer at all.
  if (found === null && (street === null || !/\d/.test(query)))
    error(502, 'Address search is unavailable. Try again shortly.');
  return json({ destinations: [] });
};
