import { describe, expect, it } from 'vitest';
import SPREAD from '$lib/data/rent-spread.json';
import { sharePercent, shareWithin } from './rentSpread';

describe('the share of US cities and towns that fit', () => {
  it('counts every place once, whatever the housing', () => {
    expect(SPREAD.places).toBeGreaterThan(30_000);
    expect(Object.keys(SPREAD.states).length).toBeGreaterThanOrEqual(50);
    for (const housing of ['1br', '2br', 'shared-2br'] as const) {
      expect(shareWithin(housing, () => 100_000)).toBe(1);
      expect(shareWithin(housing, () => 0)).toBe(0);
    }
  });

  it('grows with the ceiling, and half a 2-bed fits more often than a whole one', () => {
    const at = (ceiling: number) => shareWithin('1br', () => ceiling);
    expect(at(1_500)).toBeGreaterThan(at(1_450));
    expect(at(1_500)).toBeGreaterThan(0.7);
    expect(shareWithin('shared-2br', () => 900)).toBe(shareWithin('2br', () => 1_800));
  });

  it('can use a different ceiling in each state', () => {
    const some = shareWithin('1br', (state) => (state === 'TX' ? 100_000 : 0));
    expect(some).toBeGreaterThan(0.02);
    expect(some).toBeLessThan(0.2);
  });

  it('never rounds to none or all', () => {
    expect([0, 0.001, 0.844, 0.999, 1].map(sharePercent)).toEqual([
      '0%',
      '1%',
      '84%',
      '99%',
      '100%'
    ]);
  });
});
