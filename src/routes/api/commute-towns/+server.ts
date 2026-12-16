import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
  COMMUTE_LIMITS,
  COMMUTE_SEARCH_CANDIDATES,
  COMMUTE_TOWNS_SHOWN,
  commuteSearchRadius,
  type CommuteTown
} from '$lib/commute';
import { coordinatesFromSearch, haversineMiles } from '$lib/geo';
import { nearbyPlaces, placeKey } from '$lib/data/places';
import { COORDS } from '$lib/data/coordinates';
import { claimProvider, drivingMinutes, rushHourAt } from '$lib/server/commute';

/** Below this, a place is usually a crossroads; it only counts where little else is around. */
const SMALL_PLACE = 1000;
const ENOUGH_TOWNS = 20;

/**
 * Towns within a drive of a job. Candidates come from the bundled places data
 * (largest first, inside a radius sized to the limit); one routing table call
 * then keeps the ones whose drive to the job fits, quickest first.
 */
export const GET: RequestHandler = async ({ url, fetch, setHeaders }) => {
  const coordinates = coordinatesFromSearch(url.searchParams);
  const maximum = COMMUTE_LIMITS.find((limit) => String(limit) === url.searchParams.get('max'));
  if (!coordinates || !maximum)
    error(400, `Provide lat, lng and max (one of ${COMMUTE_LIMITS.join(', ')} minutes).`);
  const [lat, lng] = coordinates;
  const rushHour = rushHourAt(lat, lng);

  const seen = new Set<string>();
  const nearby = nearbyPlaces(lat, lng, {
    radiusMiles: commuteSearchRadius(maximum),
    excludeMiles: 0,
    limit: COMMUTE_SEARCH_CANDIDATES * 2
  })
    .filter((place) => {
      const key = placeKey(place.city, place.state);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((place) => {
      // Big cities' dataset points can sit miles from downtown; use the curated center.
      const center = COORDS[`${place.city}, ${place.state}`];
      return center ? { ...place, lat: center[0], lng: center[1] } : place;
    });
  const sizable = nearby.filter((place) => place.pop >= SMALL_PLACE);
  const candidates = (sizable.length >= ENOUGH_TOWNS ? sizable : nearby).slice(
    0,
    COMMUTE_SEARCH_CANDIDATES
  );

  if (!candidates.length) {
    setHeaders({ 'Cache-Control': 'public, max-age=3600, s-maxage=604800' });
    return json({ towns: [], maximum, searched: 0, rushHour });
  }

  claimProvider('osrm');
  const minutes = await drivingMinutes(fetch, { lat, lng }, candidates, 'commute town search');
  if (!minutes) error(502, 'Driving times are unavailable. Try again shortly.');

  const towns: CommuteTown[] = [];
  candidates.forEach((place, index) => {
    const drive = minutes[index];
    if (drive == null || drive > maximum) return;
    towns.push({
      label: `${place.city}, ${place.state}`,
      city: place.city,
      state: place.state,
      lat: place.lat,
      lng: place.lng,
      miles: Math.round(haversineMiles(lat, lng, place.lat, place.lng) * 10) / 10,
      minutes: drive,
      pop: place.pop || null
    });
  });
  towns.sort((a, b) => a.minutes - b.minutes || (b.pop ?? 0) - (a.pop ?? 0));
  towns.splice(COMMUTE_TOWNS_SHOWN);

  // Roads change slowly and the places data is bundled, so a result keeps for a week.
  setHeaders({ 'Cache-Control': 'public, max-age=3600, s-maxage=604800' });
  return json({ towns, maximum, searched: candidates.length, rushHour });
};
