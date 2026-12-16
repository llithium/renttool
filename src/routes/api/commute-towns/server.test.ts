import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './+server';
vi.mock('$env/dynamic/private', () => ({ env: {} }));

let clock = Date.now();
beforeEach(() => {
  clock += 5000;
  vi.spyOn(Date, 'now').mockReturnValue(clock);
});

/** Downtown Denver. */
const JOB = { lat: 39.7392, lng: -104.9903 };

function event(
  query: Record<string, string>,
  fetch = vi.fn(async (input: URL | RequestInfo) => {
    const sources = new URL(input.toString()).searchParams.get('sources')!.split(';');
    // Each candidate is 10 minutes further than the one before it.
    return Response.json({ code: 'Ok', durations: sources.map((_, i) => [i * 600]) });
  })
) {
  return {
    url: new URL(`http://localhost/api/commute-towns?${new URLSearchParams(query)}`),
    fetch,
    setHeaders: vi.fn()
  } as unknown as Parameters<typeof GET>[0];
}

describe('commute towns endpoint', () => {
  it('routes the largest nearby towns in one table call and keeps those within the limit', async () => {
    const request = event({ lat: String(JOB.lat), lng: String(JOB.lng), max: '30' });
    const body = await (await GET(request)).json();
    expect(request.fetch).toHaveBeenCalledTimes(1);
    const url = new URL(vi.mocked(request.fetch).mock.calls[0][0].toString());
    expect(url.pathname).toContain(`/table/v1/driving/${JOB.lng},${JOB.lat};`);
    expect(url.searchParams.get('destinations')).toBe('0');
    // 0, 10, 20 and 30 minutes fit a 30-minute limit.
    expect(body.towns).toHaveLength(4);
    expect(body.towns.map((town: { minutes: number }) => town.minutes)).toEqual([0, 10, 20, 30]);
    expect(body.towns[0]).toMatchObject({ label: 'Denver, CO', city: 'Denver', state: 'CO' });
    expect(body.searched).toBeGreaterThan(4);
    expect(body.searched).toBeLessThanOrEqual(100);
    // Denver's peak-direction rush hour, from TTI's Urban Mobility Report.
    expect(body.rushHour).toMatchObject({ area: 'Denver-Aurora, CO' });
    expect(body.rushHour.factor).toBeGreaterThan(1.2);
    expect(body.rushHour.factor).toBeLessThan(1.7);
    const labels = body.towns.map((town: { label: string }) => town.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(request.setHeaders).toHaveBeenCalledWith({
      'Cache-Control': 'public, max-age=3600, s-maxage=604800'
    });
  });

  it('leaves out towns the provider could not route', async () => {
    const request = event(
      { lat: String(JOB.lat), lng: String(JOB.lng), max: '15' },
      vi.fn(async (input: URL | RequestInfo) => {
        const sources = new URL(input.toString()).searchParams.get('sources')!.split(';');
        return Response.json({
          code: 'Ok',
          durations: sources.map((_, i) => [i === 0 ? null : 300])
        });
      })
    );
    const body = await (await GET(request)).json();
    expect(body.towns.length).toBe(body.searched - 1);
    expect(body.towns.every((town: { minutes: number }) => town.minutes === 5)).toBe(true);
  });

  it('rejects limits outside the offered choices before calling the provider', async () => {
    const request = event({ lat: String(JOB.lat), lng: String(JOB.lng), max: '240' });
    await expect(GET(request)).rejects.toMatchObject({ status: 400 });
    expect(request.fetch).not.toHaveBeenCalled();
  });

  it('reports a routing failure instead of an empty list', async () => {
    const request = event(
      { lat: String(JOB.lat), lng: String(JOB.lng), max: '30' },
      vi.fn(async () => new Response('', { status: 503 }))
    );
    await expect(GET(request)).rejects.toMatchObject({ status: 502 });
  });

  it('answers far from any town without calling the provider', async () => {
    const request = event({ lat: '0', lng: '-140', max: '30' });
    expect(await (await GET(request)).json()).toEqual({
      towns: [],
      maximum: 30,
      searched: 0,
      rushHour: null
    });
    expect(request.fetch).not.toHaveBeenCalled();
  });
});
