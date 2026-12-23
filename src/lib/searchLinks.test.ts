import { describe, expect, it } from 'vitest';
import { buildSearchLinks } from './searchLinks';

const tampa = { city: 'Tampa', state: 'FL' };

describe('buildSearchLinks', () => {
  it('lists Zillow first, then Apartments.com, Zumper, and HotPads', () => {
    expect(buildSearchLinks(tampa, 1500).map((link) => link.provider)).toEqual([
      'zillow',
      'apartments',
      'zumper',
      'hotpads'
    ]);
  });
  it('searches a whole two-bedroom at twice the personal target for shared housing', () => {
    const links = buildSearchLinks(tampa, 1500, 'shared-2br');
    const zillow = links.find((link) => link.provider === 'zillow')!;
    const filters = JSON.parse(
      new URL(zillow.url).searchParams.get('searchQueryState')!
    ).filterState;
    expect(filters.mp.max).toBe(3000);
    expect(filters.beds).toEqual({ min: 2, max: 2 });
    expect(zillow.capDescription).toBe('under $3,000');
  });
  it('does not claim an unsupported sub-$500 Apartments.com filter', () => {
    const apartments = buildSearchLinks(tampa, 400).find((link) => link.provider === 'apartments')!;
    expect(apartments.prefiltered).toBe(false);
    expect(apartments.providerName).toBe('Apartments.com');
    expect(apartments.capDescription).toBeUndefined();
    expect(apartments.url).not.toContain('under-500');
  });

  it('rounds a supported Apartments.com ceiling down', () => {
    const apartments = buildSearchLinks(tampa, 2_583).find(
      (link) => link.provider === 'apartments'
    )!;
    expect(apartments.prefiltered).toBe(true);
    expect(apartments.capDescription).toBe('under $2,500');
    expect(apartments.url).toContain('under-2500');
  });

  it('opens every site to the whole city without a rent target', () => {
    const links = buildSearchLinks(tampa, null);
    expect(links.find((link) => link.provider === 'zillow')!.url).toBe(
      'https://www.zillow.com/tampa-fl/rentals/'
    );
    expect(links.every((link) => !link.prefiltered && !link.capDescription)).toBe(true);
  });

  const job = {
    label: '1801 California Street, Denver, Colorado, 80202',
    lat: 39.74792,
    lng: -104.98921,
    maximum: 45,
    rushHour: true
  };
  const zillowState = (url: string) =>
    JSON.parse(new URL(url).searchParams.get('searchQueryState')!);

  it("adds a job's drive limit to Zillow's commute filter", () => {
    const zillow = buildSearchLinks({ city: 'Aurora', state: 'CO' }, 1500, '1br', job)[0];
    const state = zillowState(zillow.url);
    expect(state.filterState).toMatchObject({
      mp: { max: 1500 },
      comDest: { value: job.label },
      comMax: { value: 45 },
      comTime: { value: 'rushHour' }
    });
    expect(state).toMatchObject({ commuteLat: job.lat, commuteLng: job.lng });
    expect(zillow.commuteDescription).toBe('45-minute rush-hour drive');
  });

  it('times a no-traffic commute off-peak and keeps it without a rent target', () => {
    const zillow = buildSearchLinks(tampa, null, '1br', { ...job, rushHour: false })[0];
    const { filterState } = zillowState(zillow.url);
    expect(filterState.comTime).toEqual({ value: 'offPeak' });
    expect(filterState.mp).toBeUndefined();
    expect(filterState.beds).toBeUndefined();
    expect(zillow.capDescription).toBeUndefined();
  });

  it('searches the map around a small town instead of looking it up by name', () => {
    const hollyHills = { city: 'Holly Hills', state: 'CO', lat: 39.6678, lng: -104.9216 };
    const zillow = buildSearchLinks({ ...hollyHills, pop: 2572 }, 1500, '1br', job)[0];
    expect(zillow.url).toMatch(/^https:\/\/www\.zillow\.com\/homes\/for_rent\/\?/);
    const { mapBounds, filterState } = zillowState(zillow.url);
    expect(mapBounds.south).toBeLessThan(hollyHills.lat);
    expect(mapBounds.north).toBeGreaterThan(hollyHills.lat);
    expect(mapBounds.west).toBeLessThan(hollyHills.lng);
    expect(mapBounds.east).toBeGreaterThan(hollyHills.lng);
    expect(filterState).toMatchObject({ mp: { max: 1500 }, comMax: { value: 45 } });

    // Still pinned to the map without a rent target or commute.
    const bare = buildSearchLinks({ ...hollyHills, pop: 2572 }, null)[0];
    expect(zillowState(bare.url).mapBounds).toEqual(mapBounds);
    expect(bare.prefiltered).toBe(false);

    // A larger or unknown population keeps the city page and its boundary.
    for (const pop of [50_000, null])
      expect(buildSearchLinks({ ...hollyHills, pop }, 1500)[0].url).toContain('/holly-hills-co/');
  });

  it('leaves the other sites without a commute', () => {
    const links = buildSearchLinks(tampa, 1500, '1br', job);
    expect(links.slice(1).every((link) => !link.commuteDescription)).toBe(true);
  });
});
