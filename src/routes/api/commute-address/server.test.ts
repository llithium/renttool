import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './+server';
vi.mock('$env/dynamic/private', () => ({ env: {} }));

let clock = Date.now();
beforeEach(() => {
  clock += 5000;
  vi.spyOn(Date, 'now').mockReturnValue(clock);
});

const photonHit = {
  features: [
    {
      geometry: { coordinates: [-104.99, 39.74] },
      properties: { countrycode: 'US', name: 'Union Station', city: 'Denver', state: 'Colorado' }
    }
  ]
};
const censusHit = {
  result: {
    addressMatches: [
      {
        matchedAddress: '1701 WYNKOOP ST, DENVER, CO, 80202',
        coordinates: { x: -104.9997, y: 39.7527 }
      }
    ]
  }
};

function event(query: string, fetch: ReturnType<typeof vi.fn>) {
  return {
    request: new Request('http://localhost/api/commute-address', {
      method: 'POST',
      body: JSON.stringify({ query })
    }),
    fetch,
    setHeaders: vi.fn()
  } as unknown as Parameters<typeof POST>[0];
}

describe('commute address endpoint', () => {
  it('uses Photon when it answers', async () => {
    const fetch = vi.fn(async () => Response.json(photonHit));
    const body = await (await POST(event('Union Station Denver', fetch))).json();
    expect(body.destinations[0]).toMatchObject({ label: 'Union Station, Denver, Colorado' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to the Census Geocoder for a street address Photon misses', async () => {
    const fetch = vi.fn(async (input: URL | RequestInfo) =>
      input.toString().includes('photon')
        ? new Response('', { status: 503 })
        : Response.json(censusHit)
    );
    const body = await (await POST(event('1701 Wynkoop St, Denver, CO', fetch))).json();
    expect(body.destinations).toEqual([
      { lat: 39.7527, lng: -104.9997, label: '1701 Wynkoop St, Denver, CO 80202' }
    ]);
  });

  it('falls back to the bundled town center for a city and state', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 503 }));
    const body = await (await POST(event('Boise, ID', fetch))).json();
    expect(body.destinations[0].label).toBe('Boise, ID (city center)');
  });

  it('says the search is down when no source could answer', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 503 }));
    await expect(POST(event('Nowhere at all', fetch))).rejects.toMatchObject({ status: 502 });
  });
});
