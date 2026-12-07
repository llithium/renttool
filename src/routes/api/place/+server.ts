import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { placeProfile } from '$lib/server/placeProfiles';

/** Census facts and rents, BEA price level, and local income taxes for one place,
 * from the bundled profile built by scripts/build-place-profiles.py. */
export const GET: RequestHandler = async ({ url, setHeaders }) => {
  const city = (url.searchParams.get('city') || '').trim();
  const state = (url.searchParams.get('state') || '').trim().toUpperCase();

  if (!city || city.length > 80 || /[<>]/.test(city) || !/^[A-Z]{2}$/.test(state)) {
    throw error(400, 'city and a two-letter state are required');
  }

  const profile = placeProfile(city, state);
  setHeaders({ 'Cache-Control': 'public, max-age=86400, s-maxage=2592000' });
  if (!profile) return json({ ok: false });
  return json({ ok: true, ...profile });
};
