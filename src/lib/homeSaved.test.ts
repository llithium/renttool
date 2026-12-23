import { describe, expect, it } from 'vitest';
import { findSeedCity } from '$lib/data/cities';
import { analyzeComparison } from '$lib/compare/decision';
import { normalizePlanningOptions } from '$lib/planning';
import { normalizeSavedJob, type SavedJob } from '$lib/jobs';
import { bestSaved, savedPlaces, savedTitle } from './homeSaved';

const options = normalizePlanningOptions({});
const slc = findSeedCity('Salt Lake City, UT')!;
const boise = findSeedCity('Boise, ID')!;
const sf = findSeedCity('San Francisco, CA')!;
const job = normalizeSavedJob({
  id: 'slcjob',
  label: '222 S Main St, Salt Lake City, Utah',
  place: 'Salt Lake City, UT',
  lat: 40.7634,
  lng: -111.8911,
  maximum: 30,
  salary: 58_000
}) as SavedJob;

describe('saved places on the home page', () => {
  it('files towns under their job and leaves the rest as cities', () => {
    const places = savedPlaces(
      [job],
      [
        { city: slc, salary: 58_000, jobId: job.id },
        { city: boise, salary: 50_000 },
        { city: sf, salary: 90_000, jobId: 'gone' }
      ],
      options
    );
    expect(places.map((place) => place.title)).toEqual([
      'Salt Lake City job',
      'Boise',
      'San Francisco'
    ]);
    expect(places[0].towns).toHaveLength(1);
    expect(savedTitle(places)).toBe('One job, two cities');
  });

  it('shows the same amount left as the compare page, costs included', () => {
    const entry = { city: slc, salary: 58_000, monthlyExpenses: 700 };
    const [place] = savedPlaces([], [entry], options);
    const compared = analyzeComparison([entry], options).entries[0];
    expect(place.best?.offer.left).toBe(compared.metrics.after.number);
    expect(place.towns[0].offer.ceiling).toBe(compared.rentBudget.amount);
  });

  it('names the place that leaves the most, and copes with nothing picked', () => {
    const places = savedPlaces(
      [job],
      [
        { city: sf, salary: 60_000 },
        { city: boise, salary: 60_000 }
      ],
      options
    );
    expect(bestSaved(places)?.entry.city.name).toBe('Boise, ID');
    expect(places[0].best).toBeNull();
    expect(savedTitle(places.slice(0, 1))).toBe('One job');
    expect(bestSaved(places.slice(0, 1))).toBeNull();
  });

  it('skips a saved city with no rent estimate', () => {
    const unknown = { ...boise, name: 'Nowhere, ID', city: 'Nowhere', r1: null, r2: null };
    const places = savedPlaces([], [{ city: unknown, salary: 60_000 }], options);
    expect(places[0].best).toBeNull();
    expect(savedTitle(places)).toBe('One city');
  });
});
