import { describe, expect, it, vi } from 'vitest';
import {
  JOBS_STORAGE_KEY,
  MAX_SAVED_JOBS,
  commuteJobFor,
  encodeSavedJob,
  jobIdFor,
  jobTitle,
  normalizeJobName,
  normalizeSavedJob,
  parseSavedJob,
  writeJobSearch,
  type SavedJobInput
} from './jobs';
import {
  restoreRentPlan,
  serializeRentPlan,
  canonicalizeRentPlanSearch
} from './planRepresentation';
import { RentPlanWorkspace, type RentPlanAdapters } from './appState.svelte';
import { readJobArea, summarizeJobArea } from './jobArea.svelte';
import { normalizePlanningOptions } from './planning';
import type { City, LookupResult } from './types';

const denverJob: SavedJobInput = {
  label: '1801 California Street, Denver, Colorado, 80202',
  place: 'Denver, CO',
  lat: 39.74792,
  lng: -104.98921,
  maximum: 30,
  rushHour: true,
  salary: 56_000
};

const unavailableRent: LookupResult = {
  r1: null,
  r2: null,
  yoy: null,
  source: 'none',
  rentMetric: 'unknown',
  rentArea: '',
  rentYear: ''
};

function adapters(initialStorage: Record<string, string> = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const dependency: RentPlanAdapters = {
    lookupRent: vi.fn(async () => unavailableRent),
    fetchPopulation: vi.fn(async () => null),
    coordinatesForPlace: vi.fn(async () => undefined),
    readStorage: (key) => storage.get(key) ?? null,
    writeStorage: (key, value) => storage.set(key, value)
  };
  return { dependency, storage };
}

describe('saved jobs', () => {
  it('gives the same address the same id and validates stored jobs', () => {
    expect(jobIdFor(39.74792, -104.98921)).toBe(jobIdFor(39.74788, -104.98919));
    expect(jobIdFor(39.7479, -104.9892)).not.toBe(jobIdFor(40.7644, -111.8916));

    const job = normalizeSavedJob({ ...denverJob, id: 'abc' });
    expect(job).toMatchObject({ id: 'abc', lat: 39.7479, lng: -104.9892, salary: 56_000 });
    expect(normalizeSavedJob({ ...denverJob, maximum: 25 })).toBeNull();
    expect(normalizeSavedJob({ ...denverJob, salary: 0 })).toBeNull();
    expect(normalizeSavedJob({ ...denverJob, lat: 120 })).toBeNull();
    expect(normalizeSavedJob({ ...denverJob, place: '<script>' })?.place).toBeNull();
    expect(normalizeSavedJob({ ...denverJob, id: 'Not An Id!' })?.id).toBe(
      jobIdFor(denverJob.lat, denverJob.lng)
    );
  });

  it('uses your name for a job, else its town, else the start of its address', () => {
    expect(jobTitle({ ...denverJob, name: 'Acme offer' })).toBe('Acme offer');
    expect(normalizeJobName('  Acme\n  offer ')).toBe('Acme offer');
    expect(normalizeJobName('   ')).toBeNull();
    expect(normalizeJobName('x'.repeat(80))).toHaveLength(60);
    expect(jobTitle(denverJob)).toBe('Denver job');
    expect(jobTitle({ ...denverJob, place: null })).toBe('1801 California Street');
  });

  it('round-trips a job through its link value and reopens its commute search', () => {
    const job = normalizeSavedJob({ ...denverJob, rushHour: false, name: 'Acme offer' })!;
    expect(parseSavedJob(encodeSavedJob(job))).toEqual(job);
    expect(parseSavedJob('{nope')).toBeNull();

    const search = new URLSearchParams();
    writeJobSearch(search, job);
    expect(Object.fromEntries(search)).toEqual({
      salary: '56000',
      job: job.label,
      jlat: '39.7479',
      jlng: '-104.9892',
      drive: '30',
      traffic: 'none'
    });
  });

  it('carries jobs and the towns filed under them in plan links', () => {
    const job = normalizeSavedJob({ ...denverJob, id: 'den' })!;
    const search = serializeRentPlan({
      salary: 80_000,
      jobs: [job],
      comparisons: [
        { city: { name: 'Denver, CO', source: 'apartment-list' }, salary: 56_000, jobId: 'den' },
        { city: { name: 'Boise, ID', source: 'apartment-list' }, salary: 50_000 },
        // A job that isn't in the link is dropped from the entry.
        { city: { name: 'Austin, TX', source: 'apartment-list' }, salary: 70_000, jobId: 'zzz' }
      ]
    });
    const params = new URLSearchParams(search);
    expect(params.getAll('saved-job')).toHaveLength(1);
    expect(params.getAll('compare-job').map((value) => JSON.parse(value))).toEqual([
      { name: 'Denver, CO', job: 'den' }
    ]);
    // Towns under a job take its salary, so only the others carry their own.
    expect(params.getAll('compare-salary').map((value) => JSON.parse(value).name)).toEqual([
      'Boise, ID',
      'Austin, TX'
    ]);

    const restored = restoreRentPlan(params);
    expect(restored.jobs).toEqual([job]);
    expect(restored.comparisons).toEqual([
      { city: { name: 'Denver, CO', kind: 'bundled' }, salary: 56_000, jobId: 'den' },
      { city: { name: 'Boise, ID', kind: 'bundled' }, salary: 50_000 },
      { city: { name: 'Austin, TX', kind: 'bundled' }, salary: 70_000 }
    ]);
    expect(canonicalizeRentPlanSearch(params)).toBe(search);
  });

  it('saves jobs, files towns under them, and keeps their salaries in step', async () => {
    const { dependency, storage } = adapters();
    const plan = new RentPlanWorkspace(dependency);
    plan.setSalary(90_000);

    const job = plan.saveJob(denverJob)!;
    expect(job.id).toBe(jobIdFor(denverJob.lat, denverJob.lng));
    expect(JSON.parse(storage.get(JOBS_STORAGE_KEY)!).jobs).toHaveLength(1);

    await plan.addComparisonToJob(
      { label: 'Denver, CO', city: 'Denver', state: 'CO', lat: 39.74, lng: -104.99 },
      job.id
    );
    plan.addComparison('Boise, ID');
    expect(
      plan.compareEntries.map((entry) => [entry.city.name, entry.salary, entry.jobId])
    ).toEqual([
      ['Denver, CO', 56_000, job.id],
      ['Boise, ID', 90_000, undefined]
    ]);

    plan.updateJob(job.id, { name: 'Acme offer' });
    // Saving the same address again updates it in place and keeps its name.
    expect(plan.saveJob({ ...denverJob, salary: 60_000 })).toMatchObject({
      id: job.id,
      name: 'Acme offer'
    });
    expect(plan.jobs).toHaveLength(1);
    expect(plan.compareEntries[0].salary).toBe(60_000);

    plan.updateJob(job.id, { salary: 62_000, maximum: 45 });
    expect(plan.jobById(job.id)).toMatchObject({ salary: 62_000, maximum: 45 });
    expect(plan.compareEntries[0].salary).toBe(62_000);
    expect(new URLSearchParams(plan.buildSearch()).getAll('compare-job')).toHaveLength(1);

    // Removing the job keeps its town as an ordinary city.
    expect(plan.removeJob(job.id)).toBe(true);
    expect(plan.jobs).toEqual([]);
    expect(
      plan.compareEntries.map((entry) => [entry.city.name, entry.salary, entry.jobId])
    ).toEqual([
      ['Denver, CO', 62_000, undefined],
      ['Boise, ID', 90_000, undefined]
    ]);
  });

  it('caps saved jobs and restores them in a new session', () => {
    const { dependency, storage } = adapters();
    const plan = new RentPlanWorkspace(dependency);
    for (let index = 0; index < MAX_SAVED_JOBS; index += 1)
      expect(plan.saveJob({ ...denverJob, lat: 39 + index })).not.toBeNull();
    expect(plan.saveJob({ ...denverJob, lat: 45 })).toBeNull();

    const next = new RentPlanWorkspace({
      ...dependency,
      readStorage: (key) => storage.get(key) ?? null
    });
    next.restoreSession();
    expect(next.jobs).toHaveLength(MAX_SAVED_JOBS);
  });

  it('lets comparison links replace the saved jobs, and leaves them alone otherwise', () => {
    const { dependency } = adapters();
    const plan = new RentPlanWorkspace(dependency);
    plan.saveJob(denverJob);

    plan.hydrateFromSearch(new URLSearchParams({ city: 'Boise, ID' }));
    expect(plan.jobs).toHaveLength(1);

    plan.hydrateFromSearch(new URLSearchParams({ compare: 'Boise, ID' }));
    expect(plan.jobs).toEqual([]);
  });
});

describe('job areas', () => {
  const city = (name: string, r1: number | null): City =>
    ({
      name,
      city: name.split(',')[0],
      state: name.slice(-2),
      r1,
      r2: null,
      yoy: null,
      tax: '',
      pop: null,
      populationSource: null,
      citySnapshot: null,
      source: r1 == null ? 'none' : 'apartment-list',
      rentMetric: 'estimated-median',
      rentArea: '',
      rentYear: ''
    }) satisfies City;
  const town = (label: string, minutes: number) => ({
    label,
    city: label.split(',')[0],
    state: label.slice(-2),
    lat: 39.7,
    lng: -105,
    miles: 5,
    minutes,
    pop: null
  });

  it('applies rush hour and the drive limit, then sums up the towns in reach', () => {
    const job = normalizeSavedJob({ ...denverJob, maximum: 30 })!;
    const cities: Record<string, City> = {
      'Englewood, CO': city('Englewood, CO', 1_116),
      'Lakewood, CO': city('Lakewood, CO', 1_415),
      'Edgewater, CO': city('Edgewater, CO', 1_233),
      'Far, CO': city('Far, CO', 900)
    };
    const towns = readJobArea(
      job,
      [
        town('Englewood, CO', 17),
        town('Lakewood, CO', 19),
        town('Edgewater, CO', 13),
        town('Unknown, CO', 15),
        town('Far, CO', 22)
      ],
      { factor: 1.43, area: 'Denver', source: 'TTI', year: 2024, url: 'https://example.com' },
      { cityByName: (name) => cities[name] ?? null },
      normalizePlanningOptions(null)
    );
    // 22 minutes is 31 at rush hour, past the 30-minute limit.
    expect(towns.map((item) => [item.city, item.minutes])).toEqual([
      ['Edgewater', 19],
      ['Unknown', 21],
      ['Englewood', 24],
      ['Lakewood', 27]
    ]);
    const summary = summarizeJobArea(towns);
    expect(summary).toMatchObject({ total: 4, within: 2, above: 1, unknown: 1, medianRent: 1_233 });
    expect(summary.cheapestFit?.city).toBe('Englewood');
    expect(summary.quickestFit?.city).toBe('Edgewater');
  });
});

describe('commuteJobFor', () => {
  const denver = { ...denverJob, id: jobIdFor(denverJob.lat, denverJob.lng), name: null };
  const slc = {
    ...denver,
    id: 'slc',
    label: '222 South Main Street, Salt Lake City, Utah, 84101',
    place: 'Salt Lake City, UT',
    lat: 40.7637,
    lng: -111.8911
  };

  it('uses the job a town is filed under', () => {
    expect(commuteJobFor([denver, slc], { lat: 39.68, lng: -104.96 }, slc)).toBe(slc);
  });

  it('picks the nearest saved job within reach of the drive limit', () => {
    // Aurora is about 9 miles from downtown Denver; a 30-minute limit reaches ~26 miles.
    expect(commuteJobFor([slc, denver], { lat: 39.7294, lng: -104.8319 })).toBe(denver);
  });

  it('leaves out jobs too far away to commute to', () => {
    // Colorado Springs is about 60 miles from downtown Denver.
    expect(commuteJobFor([denver, slc], { lat: 38.8339, lng: -104.8214 })).toBeNull();
    expect(commuteJobFor([denver], {})).toBeNull();
  });
});
