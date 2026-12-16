import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isLocation } from '$lib/commute';
import { claimProvider, drivingMinutes, readCommuteBody } from '$lib/server/commute';

export const POST: RequestHandler = async ({ request, fetch, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'no-store' });
  const body = await readCommuteBody(request);
  if (
    !body ||
    typeof body !== 'object' ||
    !('destination' in body) ||
    !isLocation(body.destination) ||
    !('origins' in body) ||
    !Array.isArray(body.origins) ||
    body.origins.length < 1 ||
    body.origins.length > 8 ||
    !body.origins.every(isLocation)
  )
    error(400, 'Provide a destination and one to eight valid city coordinates.');
  claimProvider('osrm');
  const minutes = await drivingMinutes(
    fetch,
    body.destination,
    body.origins,
    'nearby city commute filter'
  );
  if (!minutes) error(502, 'Driving times are unavailable. Try again shortly.');
  return json({ minutes });
};
