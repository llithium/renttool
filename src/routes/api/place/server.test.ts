import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';

function requestEvent(search: string): Parameters<typeof GET>[0] {
  return {
    url: new URL('http://localhost/api/place' + search),
    setHeaders: vi.fn()
  } as unknown as Parameters<typeof GET>[0];
}

describe('GET /api/place', () => {
  it('rejects a missing or malformed place', async () => {
    await expect(GET(requestEvent('?city=Scranton&state=Penn'))).rejects.toMatchObject({
      status: 400
    });
    await expect(GET(requestEvent('?state=PA'))).rejects.toMatchObject({ status: 400 });
  });

  it('returns Census facts, rent, prices and local taxes for a bundled place', async () => {
    const event = requestEvent('?city=Scranton&state=pa');
    const body = await (await GET(event)).json();
    expect(body.ok).toBe(true);
    expect(body.citySnapshot.population).toBeGreaterThan(50_000);
    expect(body.r1).toBeGreaterThan(300);
    expect(body.priceArea).toMatch(/metro area$/);
    expect(body.localTax.labels[0]).toMatch(/Scranton/);
    expect(event.setHeaders).toHaveBeenCalledWith({
      'Cache-Control': 'public, max-age=86400, s-maxage=2592000'
    });
  });

  it('matches Saint and St spellings', async () => {
    const body = await (await GET(requestEvent('?city=Saint%20Cloud&state=MN'))).json();
    expect(body.ok).toBe(true);
  });

  it('returns { ok: false } for an unknown place', async () => {
    const body = await (await GET(requestEvent('?city=Nowhere%20Special&state=ZZ'))).json();
    expect(body).toEqual({ ok: false });
  });
});
