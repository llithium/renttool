import { computeBudget } from '$lib/budget';
import { cityIdentity } from '$lib/cityIdentity';
import type { CommuteTown } from '$lib/commute';
import { fetchCommuteTowns, rushHourMinutes, type RushHour } from '$lib/commuteSearch';
import type { SavedJob } from '$lib/jobs';
import { housingRent, rentCeiling, type PlanningOptions } from '$lib/planning';
import { readRent, type RentReading } from '$lib/postcard';
import type { City, NearbyPlace } from '$lib/types';
import type { ComparisonEntry as ViewEntry } from '$lib/compare/decision';
import type { ComparisonEntry } from '$lib/compare/comparisonSet.svelte';

/** One town within reach of a saved job, read against that job's salary. */
export interface AreaTown {
  readonly label: string;
  readonly city: string;
  readonly state: string;
  readonly lat: number;
  readonly lng: number;
  readonly miles: number;
  /** Drive time shown: rush hour when the job uses it and the area has data. */
  readonly minutes: number;
  /** Drive time with no traffic. */
  readonly free: number;
  readonly rent: number | null;
  readonly ceiling: number | null;
  readonly reading: RentReading;
}

export interface JobAreaSummary {
  /** Towns within the job's drive limit. */
  readonly total: number;
  readonly within: number;
  readonly near: number;
  readonly above: number;
  readonly unknown: number;
  /** Median rent of the towns in reach that have an estimate. */
  readonly medianRent: number | null;
  readonly cheapestFit: AreaTown | null;
  readonly quickestFit: AreaTown | null;
}

interface AreaLookup {
  cityByName(name: string): City | null;
}

/** Every routed town within the job's limit, with its rent read against the job's offer. */
export function readJobArea(
  job: SavedJob,
  routed: readonly CommuteTown[],
  rushHour: RushHour | null,
  lookup: AreaLookup,
  options: PlanningOptions
): AreaTown[] {
  const rush = job.rushHour ? rushHour : null;
  return routed
    .map((town) => {
      const minutes = rushHourMinutes(town.minutes, rush);
      const known = lookup.cityByName(town.label);
      const rent = known ? housingRent(known, options.housing) : null;
      const ceiling = rentCeiling(computeBudget(job.salary, known ?? undefined), options);
      return {
        label: town.label,
        city: town.city,
        state: town.state,
        lat: town.lat,
        lng: town.lng,
        miles: town.miles,
        minutes,
        free: town.minutes,
        rent,
        ceiling,
        reading: readRent(rent, ceiling)
      };
    })
    .filter((town) => town.minutes <= job.maximum)
    .sort((a, b) => a.minutes - b.minutes);
}

export function summarizeJobArea(towns: readonly AreaTown[]): JobAreaSummary {
  const counts = { within: 0, near: 0, above: 0, unknown: 0 };
  for (const town of towns) counts[town.reading.fit] += 1;
  const rents = towns
    .map((town) => town.rent)
    .filter((rent): rent is number => rent != null)
    .sort((a, b) => a - b);
  const middle = Math.floor(rents.length / 2);
  const medianRent = rents.length
    ? rents.length % 2
      ? rents[middle]
      : (rents[middle - 1] + rents[middle]) / 2
    : null;
  const fits = towns.filter((town) => town.reading.fit === 'within');
  const cheapestFit = fits.reduce<AreaTown | null>(
    (best, town) =>
      best == null || (town.rent ?? Infinity) < (best.rent ?? Infinity) ? town : best,
    null
  );
  const quickestFit = fits.reduce<AreaTown | null>(
    (best, town) => (best == null || town.minutes < best.minutes ? town : best),
    null
  );
  return { total: towns.length, ...counts, medianRent, cheapestFit, quickestFit };
}

/** Find a compared town in a job's area. */
export function townInArea(towns: readonly AreaTown[], name: string): AreaTown | null {
  const key = cityIdentity(name);
  return towns.find((town) => cityIdentity(town.label) === key) ?? null;
}

export interface JobAreaState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly routed: readonly CommuteTown[];
  readonly rushHour: RushHour | null;
  readonly error: string;
  /** Towns whose rent is still being looked up. */
  readonly checking: readonly string[];
}

interface AreaPlan extends AreaLookup {
  checkRent(place: Omit<NearbyPlace, 'miles'>, signal: AbortSignal): Promise<void>;
}

const LOADING: JobAreaState = {
  status: 'loading',
  routed: [],
  rushHour: null,
  error: '',
  checking: []
};

/**
 * Drive times and rents around each saved job. Each job's towns are routed
 * once per address and drive limit (the server caches the result), then towns
 * outside the bundled rents are looked up a few at a time.
 */
export class JobAreas {
  private states = $state<Record<string, JobAreaState>>({});
  private readonly running = new Map<string, { key: string; controller: AbortController }>();
  private readonly plan: AreaPlan;

  constructor(plan: AreaPlan) {
    this.plan = plan;
  }

  get(id: string): JobAreaState {
    return this.states[id] ?? LOADING;
  }

  /** Start work for new or changed jobs and stop it for removed ones. */
  sync(jobs: readonly SavedJob[]): void {
    const ids = new Set(jobs.map((job) => job.id));
    for (const [id, run] of this.running) {
      if (ids.has(id)) continue;
      run.controller.abort();
      this.running.delete(id);
      this.set(id, null);
    }
    for (const job of jobs) {
      const key = `${job.lat},${job.lng},${job.maximum}`;
      if (this.running.get(job.id)?.key === key) continue;
      this.start(job, key);
    }
  }

  /** Try a job's search again after an error. */
  retry(job: SavedJob): void {
    this.running.get(job.id)?.controller.abort();
    this.start(job, `${job.lat},${job.lng},${job.maximum}`);
  }

  stop(): void {
    for (const run of this.running.values()) run.controller.abort();
    this.running.clear();
  }

  private set(id: string, state: JobAreaState | null): void {
    const next = { ...this.states };
    if (state) next[id] = state;
    else delete next[id];
    this.states = next;
  }

  private patch(id: string, patch: Partial<JobAreaState>): void {
    this.set(id, { ...this.get(id), ...patch });
  }

  private start(job: SavedJob, key: string): void {
    this.running.get(job.id)?.controller.abort();
    const controller = new AbortController();
    this.running.set(job.id, { key, controller });
    this.set(job.id, LOADING);
    fetchCommuteTowns(job, job.maximum, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        this.patch(job.id, { status: 'ready', routed: result.towns, rushHour: result.rushHour });
        void this.checkRents(job.id, result.towns, controller.signal);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        this.patch(job.id, {
          status: 'error',
          error: error instanceof Error ? error.message : 'Driving times are unavailable.'
        });
      });
  }

  private async checkRents(id: string, towns: readonly CommuteTown[], signal: AbortSignal) {
    const missing = towns.filter((town) => {
      const known = this.plan.cityByName(town.label);
      return !known || (known.r1 == null && known.r2 == null && known.source !== 'apartment-list');
    });
    this.patch(id, { checking: missing.map((town) => town.label) });
    let next = 0;
    const worker = async () => {
      while (next < missing.length && !signal.aborted) {
        const town = missing[next++];
        try {
          await this.plan.checkRent(town, signal);
        } catch {
          /* A town without a rent still counts, as having no estimate. */
        }
        if (!signal.aborted)
          this.patch(id, { checking: this.get(id).checking.filter((name) => name !== town.label) });
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
  }
}

/** A compared town filed under a job, with its place in the job's area. */
export interface JobMember {
  readonly view: ViewEntry;
  readonly input: ComparisonEntry;
  readonly town: AreaTown | null;
}

/** Everything the compare page shows for one saved job. */
export interface JobView {
  readonly job: SavedJob;
  readonly index: number;
  readonly area: JobAreaState;
  readonly towns: readonly AreaTown[];
  readonly summary: JobAreaSummary;
  readonly members: readonly JobMember[];
}

/** The picked town that leaves the most each month, if any has a figure. */
export function bestMember(view: JobView): JobMember | null {
  return view.members.reduce<JobMember | null>((best, member) => {
    const value = member.view.metrics.after.number;
    if (value == null) return best;
    return best == null || value > (best.view.metrics.after.number ?? -Infinity) ? member : best;
  }, null);
}
