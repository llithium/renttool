import { afterEach, describe, expect, it, vi } from 'vitest';
import { RentPlanWorkspace, type RentPlanAdapters } from './appState.svelte';
import {
  COMPARISON_STORAGE_KEY,
  DEFAULT_COMPARISON_SALARY,
  LEGACY_PLAN_STORAGE_KEY,
  LEGACY_PLAN_V2_STORAGE_KEY
} from '$lib/compare/comparisonSet.svelte';
import { COMMUTE_STORAGE_KEY } from '$lib/commute';
import type { CitySuggestion, LookupResult, NearbyPlace } from '$lib/types';

function adapters(
  result: LookupResult,
  initialStorage: Record<string, string> = {}
): RentPlanAdapters {
  const storage = new Map(Object.entries(initialStorage));
  return {
    lookupRent: vi.fn(async () => result),
    fetchPopulation: vi.fn(async () => null),
    coordinatesForPlace: vi.fn(async () => undefined),
    readStorage: (key) => storage.get(key) ?? null,
    writeStorage: (key, value) => storage.set(key, value)
  };
}

function trackedAdapters(result: LookupResult) {
  const storage = new Map<string, string>();
  const dependency = adapters(result);
  const writes = vi.fn((key: string, value: string) => {
    storage.set(key, value);
  });
  dependency.readStorage = (key) => storage.get(key) ?? null;
  dependency.writeStorage = writes;
  return { dependency, storage, writes };
}

function suggestion(label: string, state = 'ZZ'): CitySuggestion {
  return { label, city: label.replace(/,\s*[A-Z]{2}$/, ''), state, lat: 40, lng: -74 };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

const unavailableRent: LookupResult = {
  r1: null,
  r2: null,
  yoy: null,
  source: 'none',
  rentMetric: 'unknown',
  rentArea: '',
  rentYear: ''
};

const hudRent: LookupResult = {
  r1: 1_250,
  r2: 1_600,
  yoy: null,
  source: 'hud-fmr',
  rentMetric: 'fair-market-rent',
  rentArea: 'Test County area',
  rentYear: 'FY2026'
};

describe('RentPlanWorkspace', () => {
  it('saves independent private commute settings for each city across navigation and reload', () => {
    const { dependency, storage } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);
    plan.selectCity('Chicago, IL');
    const chicago = { label: 'Chicago work address', lat: 41.878, lng: -87.636 };
    const tampa = { label: 'Tampa work address', lat: 27.95, lng: -82.46 };
    plan.setCommute({ destination: chicago, maximum: 45 });
    const previous = plan.commute.destination;
    plan.setCommute({ ...plan.commute, maximum: 60 });
    expect(plan.commute.destination).toBe(previous);
    plan.setCommute({ destination: tampa, maximum: 15 }, 'Tampa, FL');
    expect(plan.commute.destination).toEqual(chicago);
    plan.addComparison('Chicago, IL');
    plan.addComparison('Tampa, FL');
    const restored = new RentPlanWorkspace(dependency);
    restored.hydrateFromSearch(new URLSearchParams('city=Tampa%2C+FL&salary=80000'));
    expect(restored.commute).toEqual({ destination: tampa, maximum: 15 });
    expect(restored.buildSearch()).not.toContain('work');
    expect(storage.get(COMMUTE_STORAGE_KEY)).toContain('Chicago work address');
    restored.selectCity('Chicago, IL');
    expect(restored.commute).toEqual({ destination: chicago, maximum: 60 });
    restored.setCommute({ ...restored.commute, destination: null });
    const cleared = new RentPlanWorkspace(dependency);
    cleared.restoreSession();
    expect(cleared.commuteForCity('Chicago, IL')).toEqual({ destination: null, maximum: 60 });
    expect(cleared.commuteForCity('Tampa, FL')).toEqual({ destination: tampa, maximum: 15 });
    cleared.selectCity('Boston, MA');
    expect(cleared.commute).toEqual({ destination: null, maximum: 30 });
  });

  it('migrates the previous shared destination only to the first active city', () => {
    const destination = { label: 'Existing work address', lat: 41.878, lng: -87.636 };
    const dependency = adapters(unavailableRent, {
      [COMMUTE_STORAGE_KEY]: JSON.stringify({ destination, maximum: 45 })
    });
    const plan = new RentPlanWorkspace(dependency);
    plan.hydrateFromSearch(new URLSearchParams('city=Chicago%2C+IL'));
    expect(plan.commute).toEqual({ destination, maximum: 45 });
    plan.selectCity('Tampa, FL');
    expect(plan.commute.destination).toBeNull();
    const restored = new RentPlanWorkspace(dependency);
    restored.hydrateFromSearch(new URLSearchParams('city=Chicago%2C+IL'));
    expect(restored.commute.destination).toEqual(destination);
    restored.selectCity('Tampa, FL');
    expect(restored.commute.destination).toBeNull();
  });

  it.each([LEGACY_PLAN_STORAGE_KEY, LEGACY_PLAN_V2_STORAGE_KEY])(
    'migrates the commute to the saved active city when restoring %s without a URL',
    (planStorageKey) => {
      const destination = { label: 'Existing Chicago office', lat: 41.878, lng: -87.636 };
      const dependency = adapters(unavailableRent, {
        [COMMUTE_STORAGE_KEY]: JSON.stringify({ destination, maximum: 45 }),
        [planStorageKey]: JSON.stringify({
          selected: 'Chicago, IL',
          salary: 80000,
          actualTakeHomeMonthly: 4500
        })
      });
      const plan = new RentPlanWorkspace(dependency);
      plan.restoreSession();
      expect(plan.selectedName).toBe('Chicago, IL');
      expect(plan.commute).toEqual({ destination, maximum: 45 });
      expect(plan.actualTakeHomeMonthly).toBe(4500);
      expect(JSON.parse(dependency.readStorage(COMMUTE_STORAGE_KEY)!)).toEqual({
        cities: { 'chicago il': { destination, maximum: 45 } }
      });
      // Editing the limit must retain the migrated address, even before navigating.
      plan.setCommute({ ...plan.commute, maximum: 60 });
      plan.selectCity('Tampa, FL');
      expect(plan.commute.destination).toBeNull();
      const restored = new RentPlanWorkspace(dependency);
      restored.restoreSession();
      expect(restored.selectedName).toBe('Tampa, FL');
      expect(restored.commute.destination).toBeNull();
      expect(restored.commuteForCity('Chicago, IL')).toEqual({ destination, maximum: 60 });
    }
  );

  it('normalizes stored city identities and rejects malformed city settings', () => {
    const destination = { label: 'Office', lat: 40.7, lng: -74 };
    const dependency = adapters(unavailableRent, {
      [COMMUTE_STORAGE_KEY]: JSON.stringify({
        cities: {
          'New York City, NY': { destination, maximum: 45 },
          'Tampa, FL': { destination: { label: 'Broken', lat: 100, lng: 0 }, maximum: -1 }
        }
      })
    });
    const plan = new RentPlanWorkspace(dependency);
    plan.restoreSession();
    expect(plan.commuteForCity('New York, NY')).toEqual({ destination, maximum: 45 });
    expect(plan.commuteForCity('Tampa, FL')).toEqual({ destination: null, maximum: 30 });
  });

  it.each(['invalid json', '{"destination":{"label":"Broken","lat":100,"lng":0},"maximum":-1}'])(
    'ignores invalid stored commute settings: %s',
    (raw) => {
      const plan = new RentPlanWorkspace(adapters(unavailableRent, { [COMMUTE_STORAGE_KEY]: raw }));
      plan.hydrateFromSearch(new URLSearchParams('city=Chicago%2C+IL'));
      expect(plan.commute).toEqual({ destination: null, maximum: 30 });
    }
  );

  const nearby: NearbyPlace = {
    label: 'Nearby Town, ZZ',
    city: 'Nearby Town',
    state: 'ZZ',
    lat: 40,
    lng: -74,
    pop: 10000,
    miles: 5
  };

  it('fills nearby rents without changing the active plan and reuses the result', async () => {
    const dependency = adapters(hudRent);
    const plan = new RentPlanWorkspace(dependency);
    plan.selectCity('Tampa, FL');
    const search = plan.buildSearch();

    await plan.checkRent(nearby, new AbortController().signal);
    await plan.checkRent(nearby, new AbortController().signal);
    await plan.checkRent({ ...nearby, label: 'Austin, TX' }, new AbortController().signal);

    expect(dependency.lookupRent).toHaveBeenCalledTimes(1);
    expect(dependency.fetchPopulation).not.toHaveBeenCalled();
    expect(plan.cityByName(nearby.label)).toMatchObject({ ...hudRent, pop: 10000 });
    expect(plan.selectedName).toBe('Tampa, FL');
    expect(plan.compareNames).toEqual([]);
    expect(plan.looking).toBe(false);
    expect(plan.pendingComparisonNames).toEqual([]);
    expect(plan.buildSearch()).toBe(search);
  });

  it('shares a nearby lookup with a comparison even when background work is cancelled', async () => {
    const result = deferred<LookupResult>();
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn(() => result.promise);
    const plan = new RentPlanWorkspace(dependency);
    plan.selectCity('Tampa, FL');
    const controller = new AbortController();
    const background = plan.checkRent(nearby, controller.signal);
    const comparison = plan.addComparison(nearby);
    controller.abort();

    expect(dependency.lookupRent).toHaveBeenCalledTimes(1);
    expect(vi.mocked(dependency.lookupRent).mock.calls[0][2]?.aborted).toBe(false);
    result.resolve(hudRent);
    await background;
    expect(await comparison).toMatchObject({ status: 'added', rentAvailable: true });
    expect(plan.selectedName).toBe('Tampa, FL');
  });

  it('aborts an unneeded nearby lookup and ignores its late result', async () => {
    const result = deferred<LookupResult>();
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn(() => result.promise);
    const plan = new RentPlanWorkspace(dependency);
    const controller = new AbortController();
    const background = plan.checkRent(nearby, controller.signal);
    controller.abort();

    expect(vi.mocked(dependency.lookupRent).mock.calls[0][2]?.aborted).toBe(true);
    result.resolve(hudRent);
    await background;
    expect(plan.cityByName(nearby.label)?.r1).toBeNull();
  });

  it('remembers unavailable discovery results while allowing an explicit comparison to retry', async () => {
    const dependency = adapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);
    await plan.checkRent(nearby, new AbortController().signal);
    await plan.checkRent(nearby, new AbortController().signal);
    expect(dependency.lookupRent).toHaveBeenCalledTimes(1);
    await plan.addComparison(nearby);
    expect(dependency.lookupRent).toHaveBeenCalledTimes(2);
  });

  it('restores personal settings and paychecks without leaking them into another offer', () => {
    const { dependency } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);
    plan.setSalary(80000);
    plan.selectCity('Austin, TX');
    plan.setOptions({ housing: 'shared-2br', monthlyExpenses: 1200, monthlySavings: 500 });
    plan.setActualTakeHome(4200);
    plan.addComparison('Austin, TX');
    plan.flushPersistence();
    const restored = new RentPlanWorkspace(dependency);
    expect(restored.hydrateFromSearch(new URLSearchParams())).toBe(false);
    restored.restoreSession();
    expect(restored.options).toEqual(plan.options);
    expect(restored.actualTakeHomeMonthly).toBe(4200);
    expect(restored.compareEntries[0].actualTakeHomeMonthly).toBe(4200);
    restored.setSalary(81000);
    expect(restored.actualTakeHomeMonthly).toBeNull();
    restored.setActualTakeHome(4300);
    restored.selectCity('Tampa, FL');
    expect(restored.actualTakeHomeMonthly).toBeNull();
    expect(restored.compareEntries[0].actualTakeHomeMonthly).toBe(4200);
  });

  it('refreshes a stored off-list HUD city from an older release', async () => {
    const currentRent = { ...hudRent, rentYear: 'FY2027', r1: 1400 };
    const dependency = adapters(currentRent);
    const plan = new RentPlanWorkspace(dependency);
    await plan.chooseCity(suggestion('Stored Town, ZZ'));
    plan.addComparison('Stored Town, ZZ');
    plan.flushPersistence();
    const raw = dependency.readStorage('rentToolLast.v3')!;
    const record = JSON.parse(raw);
    record.custom[0].rentYear = 'FY2026';
    record.custom[0].r1 = 1100;
    dependency.writeStorage('rentToolLast.v3', JSON.stringify(record));
    const comparisons = JSON.parse(dependency.readStorage(COMPARISON_STORAGE_KEY)!);
    comparisons.entries[0].city.rentYear = 'FY2026';
    comparisons.entries[0].city.r1 = 1100;
    dependency.writeStorage(COMPARISON_STORAGE_KEY, JSON.stringify(comparisons));
    const restored = new RentPlanWorkspace(dependency);
    restored.restoreSession();
    await vi.waitFor(() => expect(restored.selected?.rentYear).toBe('FY2027'));
    expect(restored.compareEntries[0].city.r1).toBe(1400);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('exposes plan state through getters and preserves salary invariants', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));

    plan.setSalary(95_000.4);

    expect(plan.salary).toBe(95_000);
    plan.setSalary(12_000_001);
    expect(plan.salary).toBeNull();
  });

  it('coalesces repeated salary persistence into one write with the latest value', () => {
    vi.useFakeTimers();
    const { dependency, storage, writes } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(80_000);
    plan.setSalary(81_000);
    plan.setSalary(82_000);

    expect(plan.salary).toBe(82_000);
    expect(writes).not.toHaveBeenCalled();

    vi.runAllTimers();

    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(1);
    expect(JSON.parse(storage.get('rentToolLast.v3') ?? '{}')).toMatchObject({ salary: 82_000 });
  });

  it('keeps the in-memory salary current before deferred persistence runs', () => {
    vi.useFakeTimers();
    const { dependency, writes } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(91_000);

    expect(plan.salary).toBe(91_000);
    expect(writes).not.toHaveBeenCalled();
  });

  it('flushes a pending salary before a discrete city selection', () => {
    vi.useFakeTimers();
    const { dependency, storage, writes } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(88_000);
    expect(plan.selectCity('Tampa, FL')).toBe(true);

    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(1);
    expect(JSON.parse(storage.get('rentToolLast.v3') ?? '{}')).toMatchObject({
      salary: 88_000,
      selected: 'Tampa, FL'
    });

    vi.runAllTimers();
    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(1);
  });

  it('flushes URL navigation state and cancels an older salary timer', () => {
    vi.useFakeTimers();
    const { dependency, storage, writes } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(88_000);
    plan.applyUrlNavigation(new URLSearchParams({ salary: '72000', city: 'Tampa, FL' }));

    const planWrites = writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3');
    expect(planWrites.length).toBeGreaterThan(0);
    expect(JSON.parse(storage.get('rentToolLast.v3') ?? '{}')).toMatchObject({
      salary: 72_000,
      selected: 'Tampa, FL'
    });

    vi.runAllTimers();
    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(
      planWrites.length
    );
  });

  it('flushes the latest state explicitly and cancels the pending timer', () => {
    vi.useFakeTimers();
    const { dependency, storage, writes } = trackedAdapters(unavailableRent);
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(84_000);
    plan.flushPersistence();

    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(1);
    expect(JSON.parse(storage.get('rentToolLast.v3') ?? '{}')).toMatchObject({ salary: 84_000 });

    vi.runAllTimers();
    expect(writes.mock.calls.filter(([key]) => key === 'rentToolLast.v3')).toHaveLength(1);
  });

  it('keeps in-memory state usable when persistence throws', () => {
    vi.useFakeTimers();
    const dependency = adapters(unavailableRent);
    dependency.writeStorage = vi.fn(() => {
      throw new Error('storage unavailable');
    });
    const plan = new RentPlanWorkspace(dependency);

    plan.setSalary(83_000);

    expect(() => vi.runAllTimers()).not.toThrow();
    expect(plan.salary).toBe(83_000);
  });

  it('commits an unresolved city while keeping rent unavailable explicit', async () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));

    await plan.chooseCity(suggestion('Nowhere, ZZ'));

    expect(plan.selectedName).toBe('Nowhere, ZZ');
    expect(plan.selected?.r1).toBeNull();
    expect(plan.looking).toBe(false);
    expect(plan.pendingName).toBeNull();
  });

  it('adds a comparison without changing the active plan', async () => {
    const plan = new RentPlanWorkspace(adapters(hudRent));
    await plan.chooseCity(suggestion('Current, ZZ'));

    const result = await plan.addComparison(suggestion('Nearby, ZZ'));

    expect(result.status).toBe('added');
    expect(plan.selectedName).toBe('Current, ZZ');
    expect(plan.compareNames).toEqual(['Nearby, ZZ']);
  });

  it('keeps active-city and comparison resolutions independent with intent-specific pending state', async () => {
    const activeRent = deferred<LookupResult>();
    const comparisonRent = deferred<LookupResult>();
    const lookupRent = vi
      .fn()
      .mockReturnValueOnce(activeRent.promise)
      .mockReturnValueOnce(comparisonRent.promise);
    const dependency = adapters(hudRent);
    dependency.lookupRent = lookupRent;
    const plan = new RentPlanWorkspace(dependency);

    const activePromise = plan.chooseCity(suggestion('Active, ZZ'));
    const comparisonPromise = plan.addComparison({
      ...suggestion('Nearby, ZZ'),
      lat: 41
    });

    expect(plan.looking).toBe(true);
    expect(plan.pendingName).toBe('Active, ZZ');
    expect(plan.pendingComparisonNames).toEqual(['Nearby, ZZ']);

    activeRent.resolve(hudRent);
    await activePromise;

    expect(plan.selectedName).toBe('Active, ZZ');
    expect(plan.pendingName).toBeNull();
    expect(plan.pendingComparisonNames).toEqual(['Nearby, ZZ']);

    comparisonRent.resolve(hudRent);
    const result = await comparisonPromise;

    expect(result.status).toBe('added');
    expect(plan.compareNames).toEqual(['Nearby, ZZ']);
    expect(plan.pendingComparisonNames).toEqual([]);
  });

  it('cancels stale active-city work without allowing its completion to replace the newer city', async () => {
    const firstRent = deferred<LookupResult>();
    const secondRent = deferred<LookupResult>();
    const signals: AbortSignal[] = [];
    const lookupRent = vi.fn((_lat: number, _lng: number, signal?: AbortSignal) => {
      signals.push(signal!);
      return signals.length === 1 ? firstRent.promise : secondRent.promise;
    });
    const dependency = adapters(hudRent);
    dependency.lookupRent = lookupRent;
    const plan = new RentPlanWorkspace(dependency);

    const first = plan.chooseCity(suggestion('First, ZZ'));
    const second = plan.chooseCity(suggestion('Second, ZZ'));

    expect(signals[0]?.aborted).toBe(true);
    expect(plan.pendingName).toBe('Second, ZZ');

    firstRent.resolve(hudRent);
    await first;
    expect(plan.selectedName).toBeNull();
    expect(plan.pendingName).toBe('Second, ZZ');

    secondRent.resolve(hudRent);
    await second;

    expect(plan.selectedName).toBe('Second, ZZ');
    expect(plan.selected?.r1).toBe(1_250);
  });

  it('deduplicates one city lookup shared by active selection and comparison addition', async () => {
    const rent = deferred<LookupResult>();
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn(() => rent.promise);
    const plan = new RentPlanWorkspace(dependency);
    const shared = suggestion('Shared, ZZ');

    const active = plan.chooseCity(shared);
    const comparison = plan.addComparison({ ...shared, pop: 12_000 });

    expect(dependency.lookupRent).toHaveBeenCalledTimes(1);
    expect(plan.pendingName).toBe('Shared, ZZ');
    expect(plan.pendingComparisonNames).toEqual(['Shared, ZZ']);

    rent.resolve(hudRent);
    await active;
    const result = await comparison;

    expect(result.status).toBe('added');
    expect(plan.selectedName).toBe('Shared, ZZ');
    expect(plan.compareNames).toEqual(['Shared, ZZ']);
    expect(plan.selected?.pop).toBe(12_000);
  });

  it('restarts a same-city lookup after its only consumer is canceled', async () => {
    const firstRent = deferred<LookupResult>();
    const secondRent = deferred<LookupResult>();
    const signals: AbortSignal[] = [];
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn((_lat: number, _lng: number, signal?: AbortSignal) => {
      signals.push(signal!);
      return signals.length === 1 ? firstRent.promise : secondRent.promise;
    });
    const plan = new RentPlanWorkspace(dependency);

    const first = plan.chooseCity(suggestion('Retry, ZZ'));
    const second = plan.chooseCity(suggestion('Retry, ZZ'));

    expect(dependency.lookupRent).toHaveBeenCalledTimes(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    firstRent.resolve(hudRent);
    secondRent.resolve(hudRent);
    await Promise.all([first, second]);

    expect(plan.selectedName).toBe('Retry, ZZ');
    expect(plan.selected?.r1).toBe(1_250);
  });

  it('resolves coordinates before looking up a coordinate-less off-list city', async () => {
    const dependency = adapters(hudRent);
    dependency.coordinatesForPlace = vi.fn(async () => [40.7, -74] as const);
    const plan = new RentPlanWorkspace(dependency);

    const result = await plan.addComparison({
      label: 'Off-list, ZZ',
      city: 'Off-list',
      state: 'ZZ'
    });

    expect(result.status).toBe('added');
    expect(dependency.coordinatesForPlace).toHaveBeenCalledWith(
      'Off-list',
      'ZZ',
      expect.any(AbortSignal)
    );
    expect(dependency.lookupRent).toHaveBeenCalledWith(40.7, -74, expect.any(AbortSignal), {
      city: 'Off-list',
      state: 'ZZ'
    });
  });

  it('aborts superseded coordinate work and ignores a late adapter completion', async () => {
    const coordinates = deferred<readonly [number, number]>();
    const dependency = adapters(hudRent);
    let signal: AbortSignal | undefined;
    dependency.coordinatesForPlace = vi.fn((_city, _state, received) => {
      signal = received;
      return coordinates.promise;
    });
    const plan = new RentPlanWorkspace(dependency);
    const pending = plan.chooseCity({ label: 'Waiting, ZZ', city: 'Waiting', state: 'ZZ' });
    await plan.chooseCity(suggestion('Tampa, FL', 'FL'));
    expect(signal?.aborted).toBe(true);
    coordinates.resolve([40, -74]);
    await pending;
    expect(plan.selectedName).toBe('Tampa, FL');
    expect(dependency.lookupRent).not.toHaveBeenCalled();
  });

  it('keeps shared coordinates alive for comparison until that intent is also canceled', async () => {
    const coordinates = deferred<readonly [number, number]>();
    const dependency = adapters(hudRent);
    let signal: AbortSignal | undefined;
    dependency.coordinatesForPlace = vi.fn((_city, _state, received) => {
      signal = received;
      return coordinates.promise;
    });
    const plan = new RentPlanWorkspace(dependency);
    const city = { label: 'Shared, ZZ', city: 'Shared', state: 'ZZ' };
    const active = plan.chooseCity(city);
    const comparison = plan.addComparison(city);
    await plan.chooseCity(suggestion('Tampa, FL', 'FL'));
    expect(dependency.coordinatesForPlace).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(false);
    plan.removeComparison('Shared, ZZ');
    expect(signal?.aborted).toBe(true);
    coordinates.resolve([40, -74]);
    await Promise.all([active, comparison]);
    expect(plan.compareNames).toEqual([]);
    expect(dependency.lookupRent).not.toHaveBeenCalled();
  });

  it('uses one alias identity across comparison membership, salary edits, and URLs', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));
    plan.setSalary(80000);
    expect(plan.addComparison('St Louis, MO').status).toBe('added');
    expect(plan.addComparison('St. Louis, MO').status).toBe('already-compared');
    expect(plan.setComparisonSalary('St. Louis, MO', 90000)).toBe(true);
    expect(plan.compareEntries.map(({ city, salary }) => ({ name: city.name, salary }))).toEqual([
      { name: 'St Louis, MO', salary: 90000 }
    ]);
    const search = new URLSearchParams(plan.buildSearch());
    expect(search.getAll('compare')).toEqual(['St Louis, MO']);
    expect(plan.removeComparison('ST. LOUIS, MO')).toBe(true);
  });

  it('identifies an active city while its coordinates are still resolving', async () => {
    const coordinates = deferred<readonly [number, number]>();
    const dependency = adapters(hudRent);
    dependency.coordinatesForPlace = vi.fn(() => coordinates.promise);
    const plan = new RentPlanWorkspace(dependency);

    const pending = plan.chooseCity({
      label: 'Waiting, ZZ',
      city: 'Waiting',
      state: 'ZZ'
    });

    expect(plan.pendingName).toBe('Waiting, ZZ');
    expect(plan.looking).toBe(true);

    coordinates.resolve([40.7, -74]);
    await pending;

    expect(plan.selectedName).toBe('Waiting, ZZ');
    expect(plan.pendingName).toBeNull();
  });

  it("retries population hydration after resolving a selected city's coordinates", async () => {
    const dependency = adapters(hudRent);
    dependency.coordinatesForPlace = vi.fn(async () => [27.95, -82.46] as const);
    dependency.fetchPopulation = vi.fn(async () => 403_000);
    const plan = new RentPlanWorkspace(dependency);
    const tampa = plan.cityByName('Tampa, FL');
    expect(tampa).not.toBeNull();
    Object.assign(tampa!, { lat: undefined, lng: undefined, pop: null, populationSource: null });

    expect(plan.selectCity('Tampa, FL')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dependency.fetchPopulation).toHaveBeenCalledWith(27.95, -82.46);
    expect(plan.selected?.pop).toBe(403_000);
  });

  it('does not apply population from an obsolete same-name coordinate pair', async () => {
    const populationA = deferred<number | null>();
    const populationB = deferred<number | null>();
    const storage = new Map<string, string>();
    const dependency = adapters(unavailableRent);
    dependency.lookupRent = vi.fn(async () => unavailableRent);
    dependency.fetchPopulation = vi.fn((lat: number) =>
      lat === 40 ? populationA.promise : populationB.promise
    );
    dependency.readStorage = (key) => storage.get(key) ?? null;
    dependency.writeStorage = (key, value) => storage.set(key, value);
    const plan = new RentPlanWorkspace(dependency);

    expect(
      plan.hydrateFromSearch(
        new URLSearchParams({ city: 'Shared Town, ZZ', lat: '40', lng: '-74' })
      )
    ).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dependency.fetchPopulation).toHaveBeenCalledWith(40, -74);

    plan.applyUrlNavigation(
      new URLSearchParams({ city: 'Shared Town, ZZ', lat: '41', lng: '-75' })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    populationA.resolve(111_000);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selected?.pop).toBeNull();
    expect(
      (JSON.parse(storage.get('rentToolLast.v3') ?? '{}') as { custom?: Array<{ pop: string }> })
        .custom?.[0]?.pop
    ).toBeNull();

    populationB.resolve(222_000);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selected?.pop).toBe(222_000);
    expect(
      (JSON.parse(storage.get('rentToolLast.v3') ?? '{}') as { custom?: Array<{ pop: string }> })
        .custom?.[0]?.pop
    ).toBe(222_000);
  });

  it('enforces the comparison cap before resolving another city', async () => {
    const dependency = adapters(hudRent);
    const plan = new RentPlanWorkspace(dependency);

    for (let index = 0; index < 8; index += 1) {
      const result = await plan.addComparison(suggestion(`City ${index}, ZZ`));
      expect(result.status).toBe('added');
    }

    const result = await plan.addComparison(suggestion('City 8, ZZ'));

    expect(result.status).toBe('full');
    expect(dependency.lookupRent).toHaveBeenCalledTimes(8);
    expect(plan.compareNames).toHaveLength(8);
  });

  it('keeps comparison salaries complete and independent from the rent plan', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));
    plan.setSalary(95_000);

    expect(plan.addComparison('Tampa, FL')).toMatchObject({
      status: 'added',
      salary: 95_000
    });
    expect(plan.addComparison('Austin, TX')).toMatchObject({
      status: 'added',
      salary: 95_000
    });

    expect(plan.setComparisonSalary('Tampa, FL', 61_000)).toBe(true);
    expect(plan.setComparisonSalary('Tampa, FL', 0)).toBe(false);
    expect(plan.salary).toBe(95_000);
    expect(plan.compareEntries.map((entry) => entry.salary)).toEqual([61_000, 95_000]);

    expect(plan.removeComparison('Tampa, FL')).toBe(true);
    expect(plan.addComparison('Tampa, FL')).toMatchObject({
      status: 'added',
      salary: 95_000
    });
    expect(plan.compareEntries[1]?.salary).toBe(95_000);

    const noPlan = new RentPlanWorkspace(adapters(unavailableRent));
    noPlan.addComparison('Tampa, FL');
    expect(noPlan.compareEntries[0]?.salary).toBe(DEFAULT_COMPARISON_SALARY);
  });

  it('builds a canonical URL with rounded salary and fixed parameter ordering', async () => {
    const plan = new RentPlanWorkspace(adapters(hudRent));

    plan.setSalary(80_000.6);
    await plan.chooseCity(suggestion('Current, ZZ'));
    await plan.addComparison(suggestion('Nearby, ZZ'));

    expect(plan.buildSearch()).toBe(
      'salary=80001&city=Current%2C+ZZ&lat=40&lng=-74&compare-offlist=%7B%22name%22%3A%22Nearby%2C+ZZ%22%2C%22lat%22%3A40%2C%22lng%22%3A-74%7D&compare-salary=%7B%22name%22%3A%22Nearby%2C+ZZ%22%2C%22salary%22%3A80001%7D'
    );
  });

  it('ignores malformed salary and invalid off-list coordinates during URL hydration', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));
    plan.setSalary(80_000);

    const selected = plan.hydrateFromSearch(
      new URLSearchParams({ salary: 'not-a-number', city: 'Unknown, ZZ', lat: '91', lng: '-74' })
    );

    expect(selected).toBe(false);
    expect(plan.salary).toBe(80_000);
    expect(plan.selectedName).toBeNull();
  });

  it('ignores an out-of-range salary during URL hydration', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));

    plan.hydrateFromSearch(new URLSearchParams({ salary: '10000001' }));

    expect(plan.salary).toBeNull();
  });

  it('clears a malformed salary when the URL otherwise names authoritative plan state', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));
    plan.setSalary(80_000);

    expect(
      plan.hydrateFromSearch(new URLSearchParams({ city: 'Tampa, FL', salary: 'not-a-number' }))
    ).toBe(true);
    expect(plan.salary).toBeNull();
  });

  it('hydrates a known seed city and eight deduplicated seed comparisons', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));

    const selected = plan.hydrateFromSearch(
      new URLSearchParams([
        ['salary', '95000'],
        ['city', 'New York, NY'],
        ['compare', 'Tampa, FL'],
        ['compare', 'Tampa, FL'],
        ['compare', 'Austin, TX'],
        ['compare', 'Boston, MA'],
        ['compare', 'Miami, FL'],
        ['compare', 'New York, NY'],
        ['compare', 'Seattle, WA'],
        ['compare', 'Denver, CO'],
        ['compare', 'Chicago, IL'],
        ['compare', 'Portland, OR']
      ])
    );

    expect(selected).toBe(true);
    expect(plan.selectedName).toBe('New York, NY');
    expect(plan.salary).toBe(95_000);
    expect(plan.compareNames).toEqual([
      'Tampa, FL',
      'Austin, TX',
      'Boston, MA',
      'Miami, FL',
      'New York, NY',
      'Seattle, WA',
      'Denver, CO',
      'Chicago, IL'
    ]);
  });

  it('restores complete comparison salaries from a bookmarked link over older local state', () => {
    const plan = new RentPlanWorkspace(
      adapters(unavailableRent, {
        'rentToolLast.v3': JSON.stringify({
          salary: 90_000,
          compare: ['Tampa, FL']
        })
      })
    );
    const search = new URLSearchParams({ salary: '70000', compare: 'Austin, TX' });
    search.append('compare-salary', JSON.stringify({ name: 'Austin, TX', salary: 66_000 }));

    expect(plan.hydrateFromSearch(search)).toBe(true);
    expect(plan.compareEntries.map((entry) => [entry.city.name, entry.salary])).toEqual([
      ['Austin, TX', 66_000]
    ]);
    expect(plan.salary).toBe(70_000);
  });

  it('uses deterministic salaries for older links without entry salaries', () => {
    const withPlanSalary = new RentPlanWorkspace(adapters(unavailableRent));
    withPlanSalary.hydrateFromSearch(
      new URLSearchParams({ salary: '70000', compare: 'Austin, TX' })
    );
    expect(withPlanSalary.compareEntries[0]?.salary).toBe(70_000);

    const withoutSalary = new RentPlanWorkspace(adapters(unavailableRent));
    withoutSalary.hydrateFromSearch(new URLSearchParams({ compare: 'Austin, TX' }));
    expect(withoutSalary.compareEntries[0]?.salary).toBe(DEFAULT_COMPARISON_SALARY);
  });

  it('hydrates off-list comparison placeholders, validates entries, and caps URL order', async () => {
    const plan = new RentPlanWorkspace(adapters(hudRent));
    const valid = (name: string, lat = 40, lng = -74) => JSON.stringify({ name, lat, lng });
    const search = new URLSearchParams([
      ['city', 'Active, ZZ'],
      ['lat', '40.1'],
      ['lng', '-73.9'],
      ['compare-offlist', valid('Off-list, ZZ', 40.1, -73.9)],
      ['compare', 'Tampa, FL'],
      ['compare-offlist', valid('off-list, zz', 40.1, -73.9)],
      ['compare-offlist', '{not-json'],
      ['compare-offlist', valid('Bad coordinates, ZZ', 91, -74)],
      ['compare', 'Austin, TX'],
      ['compare', 'Boston, MA'],
      ['compare', 'Miami, FL'],
      ['compare', 'Seattle, WA'],
      ['compare', 'Denver, CO'],
      ['compare', 'Chicago, IL'],
      ['compare-offlist', valid('Overflow, ZZ', 41, -75)]
    ]);

    expect(plan.hydrateFromSearch(search)).toBe(true);
    expect(plan.compareNames).toEqual([
      'Off-list, ZZ',
      'Tampa, FL',
      'Austin, TX',
      'Boston, MA',
      'Miami, FL',
      'Seattle, WA',
      'Denver, CO',
      'Chicago, IL'
    ]);
    expect(plan.cityByName('Off-list, ZZ')).toMatchObject({
      name: 'Off-list, ZZ',
      lat: 40.1,
      lng: -73.9
    });
    expect(plan.cityByName('Bad coordinates, ZZ')).toBeNull();
    expect(plan.cityByName('Overflow, ZZ')).toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selectedName).toBe('Active, ZZ');
    expect(plan.cityByName('Off-list, ZZ')).toMatchObject({
      source: 'hud-fmr',
      r1: 1_250
    });
    expect(plan.compareNames).toHaveLength(8);
  });

  it('canonicalizes shared-link comparison aliases before creating entries', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));
    const search = new URLSearchParams({
      'compare-offlist': JSON.stringify({ name: 'New York City, NY', lat: 40.71, lng: -74 })
    });

    expect(plan.hydrateFromSearch(search)).toBe(true);
    expect(plan.compareNames).toEqual(['New York, NY']);
    expect(
      plan.cities.filter((city) => city.name.toLowerCase() === 'new york city, ny')
    ).toHaveLength(0);
    expect(plan.cityByName('New York, NY')?.source).toBe('apartment-list');
  });

  it('restores every valid off-list link entry concurrently and keeps each completion', async () => {
    const requests = new Map<number, ReturnType<typeof deferred<LookupResult>>>();
    const signals: AbortSignal[] = [];
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn((lat: number, _lng: number, signal?: AbortSignal) => {
      const request = deferred<LookupResult>();
      requests.set(lat, request);
      signals.push(signal!);
      return request.promise;
    });
    const plan = new RentPlanWorkspace(dependency);
    const offList = (name: string, lat: number) => JSON.stringify({ name, lat, lng: -74 });
    const search = new URLSearchParams([
      ['city', 'Restored active, ZZ'],
      ['lat', '40'],
      ['lng', '-74'],
      ['compare-offlist', offList('Restored one, ZZ', 41)],
      ['compare-offlist', offList('Restored two, ZZ', 42)],
      ['compare-offlist', offList('Restored three, ZZ', 43)]
    ]);

    expect(plan.hydrateFromSearch(search)).toBe(true);
    expect(dependency.lookupRent).toHaveBeenCalledTimes(4);
    expect(plan.pendingName).toBe('Restored active, ZZ');
    expect(plan.pendingComparisonNames).toEqual([
      'Restored one, ZZ',
      'Restored two, ZZ',
      'Restored three, ZZ'
    ]);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);

    requests.get(43)?.resolve(hudRent);
    requests.get(41)?.resolve(hudRent);
    requests.get(40)?.resolve(hudRent);
    requests.get(42)?.resolve(hudRent);
    await Promise.all([...requests.values()].map((request) => request.promise));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selectedName).toBe('Restored active, ZZ');
    expect(plan.compareNames).toEqual([
      'Restored one, ZZ',
      'Restored two, ZZ',
      'Restored three, ZZ'
    ]);
    expect(plan.pendingName).toBeNull();
    expect(plan.pendingComparisonNames).toEqual([]);
    expect(plan.compareCities.every((city) => city.r1 === 1_250)).toBe(true);
  });

  it('persists enriched off-list cities in both the plan and comparison records', async () => {
    const storage = new Map<string, string>();
    const rent = deferred<LookupResult>();
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn(() => rent.promise);
    dependency.readStorage = (key) => storage.get(key) ?? null;
    dependency.writeStorage = (key, value) => storage.set(key, value);
    const plan = new RentPlanWorkspace(dependency);

    const pending = plan.addComparison(suggestion('Persisted, ZZ'));
    rent.resolve(hudRent);
    await pending;

    const savedPlan = JSON.parse(storage.get('rentToolLast.v3') ?? '{}') as {
      custom?: Array<{ name: string; r1: number | null; source: string }>;
    };
    const savedComparison = JSON.parse(storage.get(COMPARISON_STORAGE_KEY) ?? '{}') as {
      entries?: Array<{ city: { name: string; r1: number | null; source: string } }>;
    };

    expect(savedPlan.custom).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Persisted, ZZ',
          r1: 1_250,
          source: 'hud-fmr'
        })
      ])
    );
    expect(savedComparison.entries?.[0]?.city).toMatchObject({
      name: 'Persisted, ZZ',
      r1: 1_250,
      source: 'hud-fmr'
    });
  });

  it('cancels a stale comparison addition when URL navigation replaces the workspace state', async () => {
    const storage = new Map<string, string>();
    const rent = deferred<LookupResult>();
    let signal: AbortSignal | undefined;
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn((_lat: number, _lng: number, requestSignal?: AbortSignal) => {
      signal = requestSignal;
      return rent.promise;
    });
    dependency.readStorage = (key) => storage.get(key) ?? null;
    dependency.writeStorage = (key, value) => storage.set(key, value);
    const plan = new RentPlanWorkspace(dependency);

    const pending = plan.addComparison(suggestion('Stale, ZZ'));
    plan.applyUrlNavigation(new URLSearchParams());

    expect(signal?.aborted).toBe(true);
    expect(plan.compareNames).toEqual([]);
    expect(plan.pendingComparisonNames).toEqual([]);

    rent.resolve(hudRent);
    await pending;

    expect(plan.compareNames).toEqual([]);
    expect(plan.pendingComparisonNames).toEqual([]);
    expect(JSON.parse(storage.get('rentToolLast.v3') ?? '{}').custom).toEqual([]);
  });

  it('lets URL coordinates replace an existing same-name city during history restoration', async () => {
    const dependency = adapters(hudRent);
    dependency.lookupRent = vi.fn(async (lat) => ({ ...hudRent, r1: lat === 40 ? 1_250 : 1_350 }));
    const plan = new RentPlanWorkspace(dependency);
    const first = new URLSearchParams({ city: 'Shared Town, ZZ', lat: '40', lng: '-74' });

    expect(plan.hydrateFromSearch(first)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(plan.cityByName('Shared Town, ZZ')).toMatchObject({ lat: 40, lng: -74, r1: 1_250 });

    plan.applyUrlNavigation(
      new URLSearchParams({ city: 'Shared Town, ZZ', lat: '41', lng: '-75' })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selectedName).toBe('Shared Town, ZZ');
    expect(plan.selected).toMatchObject({ lat: 41, lng: -75, r1: 1_350 });
    expect(dependency.lookupRent).toHaveBeenCalledTimes(2);
  });

  it('does not apply stale coordinates to a replaced same-name city', async () => {
    const coordinates = deferred<readonly [number, number]>();
    const dependency = adapters(unavailableRent);
    dependency.coordinatesForPlace = vi.fn(() => coordinates.promise);
    const plan = new RentPlanWorkspace(dependency);
    const bundled = plan.cityByName('Addison, TX');
    expect(bundled).not.toBeNull();
    Object.assign(bundled!, {
      lat: undefined,
      lng: undefined,
      r1: null,
      r2: null,
      yoy: null,
      source: 'none',
      rentMetric: 'unknown',
      rentArea: 'Addison, TX',
      rentYear: ''
    });

    expect(plan.selectCity('Addison, TX')).toBe(true);
    expect(dependency.coordinatesForPlace).toHaveBeenCalledWith(
      'Addison',
      'TX',
      expect.any(AbortSignal)
    );

    plan.applyUrlNavigation(new URLSearchParams({ city: 'Addison, TX', lat: '41', lng: '-75' }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    coordinates.resolve([30, -80]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(plan.selected).toMatchObject({
      name: 'Addison, TX',
      lat: 41,
      lng: -75,
      r1: null,
      r2: null,
      yoy: null,
      source: 'none',
      rentMetric: 'unknown',
      rentArea: 'Addison, TX',
      rentYear: ''
    });
  });

  it('clears absent salary, city, and comparison state on URL navigation', () => {
    const plan = new RentPlanWorkspace(adapters(unavailableRent));

    plan.setSalary(80_000);
    plan.selectCity('Tampa, FL');
    plan.addComparison('Austin, TX');
    plan.applyUrlNavigation(new URLSearchParams());

    expect(plan.salary).toBeNull();
    expect(plan.selectedName).toBeNull();
    expect(plan.compareNames).toEqual([]);
  });

  it('restores a valid custom city and comparison set from adapter storage', () => {
    const savedCity = {
      name: 'Saved Town, ZZ',
      city: 'Saved Town',
      state: 'ZZ',
      r1: null,
      r2: null,
      yoy: null,
      tax: 'varies',
      pop: '',
      citySnapshot: null,
      lat: 40,
      lng: -74,
      source: 'none',
      rentMetric: 'unknown',
      rentArea: 'Saved Town, ZZ',
      rentYear: ''
    };
    const plan = new RentPlanWorkspace(
      adapters(unavailableRent, {
        'rentToolLast.v3': JSON.stringify({
          salary: 90_000,
          selected: 'Saved Town, ZZ',
          compare: ['Saved Town, ZZ', 'Tampa, FL'],
          custom: [savedCity]
        })
      })
    );

    plan.restoreSession();

    expect(plan.salary).toBe(90_000);
    expect(plan.selectedName).toBe('Saved Town, ZZ');
    expect(plan.selected).toMatchObject({ ...savedCity, pop: null, populationSource: null });
    expect(plan.compareNames).toEqual(['Saved Town, ZZ', 'Tampa, FL']);
  });
});
