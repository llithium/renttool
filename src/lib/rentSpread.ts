import type { HousingChoice } from '$lib/planning';
import SPREAD from '$lib/data/rent-spread.json';

/** Counts of places by rent step, written by scripts/build-rent-spread.py. */
const states = SPREAD.states as Record<string, number[][]>;

/**
 * The share of every US city and town, 0 to 1, where a typical rent is within the
 * ceiling. It counts about 30,000 places, small ones included, not just the larger
 * cities on the map, which would make the country look dearer than it is.
 */
export function shareWithin(housing: HousingChoice, ceilingIn: (state: string) => number): number {
  let within = 0;
  for (const [state, [oneBed, twoBed]] of Object.entries(states)) {
    const [first, ...counts] = housing === '1br' ? oneBed : twoBed;
    const limit = ceilingIn(state) * (housing === 'shared-2br' ? 2 : 1);
    // The extra cent keeps a ceiling that lands on a step from rounding under it.
    const steps = Math.floor((limit + 0.01) / SPREAD.step) - first + 1;
    for (const count of counts.slice(0, Math.max(0, steps))) within += count;
  }
  return within / SPREAD.places;
}

/** "84%", saying none or all only when that's exactly so. */
export function sharePercent(share: number): string {
  if (share <= 0 || share >= 1) return share <= 0 ? '0%' : '100%';
  return `${Math.max(1, Math.min(99, Math.round(share * 100)))}%`;
}
