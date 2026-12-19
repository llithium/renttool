import {
  COMMUTE_LIMITS,
  commuteSearchRadius,
  isLocation,
  roundCoordinate,
  writeCommuteSearch
} from './commute';
import { haversineMiles } from './geo';
import { normalizeSalary } from './salary';

/**
 * A job saved from the commute search: where it is, what it pays, and how far
 * you'd drive to it. Towns picked from its search are compared under it.
 */
export interface SavedJob {
  /** Stable id derived from the job's location, so the same address is one job. */
  readonly id: string;
  /** Your own name for the job, such as "Acme offer". */
  readonly name: string | null;
  /** The job address as found by the address search. */
  readonly label: string;
  /** The town the job is in, "Denver, CO", when the search knew it. */
  readonly place: string | null;
  readonly lat: number;
  readonly lng: number;
  /** Longest drive, in minutes. */
  readonly maximum: number;
  /** Time drives at rush hour (the commute page's default) rather than with no traffic. */
  readonly rushHour: boolean;
  readonly salary: number;
}

/** What saving a job takes: everything but the id, and the name is optional. */
export type SavedJobInput = Omit<SavedJob, 'id' | 'name'> & { name?: string | null };

export const MAX_SAVED_JOBS = 3;
export const JOBS_STORAGE_KEY = 'rentToolJobs.v1';
/** Repeated link parameter carrying one saved job each. */
export const SAVED_JOB_PARAM = 'saved-job';
/** Repeated link parameter tying a compared town to a saved job. */
export const COMPARISON_JOB_PARAM = 'compare-job';

const ID_PATTERN = /^[a-z0-9]{1,12}$/;
const PLACE_PATTERN = /^[^,]{1,80},\s*[A-Z]{2}$/;
export const MAX_JOB_NAME_LENGTH = 60;

/** A job name as typed: one trimmed line, or null for no name. */
export function normalizeJobName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = [...value]
    .map((character) => (/\p{Cc}/u.test(character) ? ' ' : character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return name ? name.slice(0, MAX_JOB_NAME_LENGTH).trim() : null;
}

/** The id for a job at this location: the same address always gets the same id. */
export function jobIdFor(lat: number, lng: number): string {
  const key = `${roundCoordinate(lat)},${roundCoordinate(lng)}`;
  let hash = 5381;
  for (let index = 0; index < key.length; index += 1) {
    hash = ((hash * 33) ^ key.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

export function sameJobLocation(
  job: { lat: number; lng: number },
  place: { lat: number; lng: number }
): boolean {
  return (
    roundCoordinate(job.lat) === roundCoordinate(place.lat) &&
    roundCoordinate(job.lng) === roundCoordinate(place.lng)
  );
}

/** Treat stored and linked jobs as untrusted. */
export function normalizeSavedJob(value: unknown): SavedJob | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const location = { lat: record.lat, lng: record.lng };
  if (!isLocation(location)) return null;
  const label = typeof record.label === 'string' ? record.label.trim() : '';
  if (!label || label.length > 300) return null;
  const salary = normalizeSalary(record.salary);
  if (salary == null) return null;
  const maximum = COMMUTE_LIMITS.find((limit) => limit === record.maximum);
  if (maximum == null) return null;
  const place =
    typeof record.place === 'string' && PLACE_PATTERN.test(record.place.trim())
      ? record.place.trim()
      : null;
  const id =
    typeof record.id === 'string' && ID_PATTERN.test(record.id)
      ? record.id
      : jobIdFor(location.lat, location.lng);
  return {
    id,
    name: normalizeJobName(record.name),
    label,
    place,
    lat: roundCoordinate(location.lat),
    lng: roundCoordinate(location.lng),
    maximum,
    rushHour: record.rushHour !== false,
    salary
  };
}

/** Keep at most MAX_SAVED_JOBS valid jobs, one per id. */
export function normalizeSavedJobs(values: readonly unknown[]): SavedJob[] {
  const jobs: SavedJob[] = [];
  for (const value of values) {
    const job = normalizeSavedJob(value);
    if (!job || jobs.some((existing) => existing.id === job.id)) continue;
    jobs.push(job);
    if (jobs.length >= MAX_SAVED_JOBS) break;
  }
  return jobs;
}

/** The job's own name, else "Denver job" from its town, else the start of its address. */
export function jobTitle(
  job: Pick<SavedJob, 'label' | 'place'> & { name?: string | null }
): string {
  if (job.name) return job.name;
  if (job.place) return `${job.place.replace(/,\s*[A-Z]{2}$/, '')} job`;
  return job.label.split(',')[0].trim() || 'Your job';
}

/**
 * The saved job a place is a commute to: the job it's filed under, else the
 * nearest saved job close enough that the place could be inside its drive limit.
 */
export function commuteJobFor(
  jobs: readonly SavedJob[],
  place: { lat?: number; lng?: number },
  filed: SavedJob | null = null
): SavedJob | null {
  if (filed) return filed;
  const { lat, lng } = place;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  let best: SavedJob | null = null;
  let bestMiles = Infinity;
  for (const job of jobs) {
    const miles = haversineMiles(lat, lng, job.lat, job.lng);
    if (miles <= commuteSearchRadius(job.maximum) && miles < bestMiles) {
      best = job;
      bestMiles = miles;
    }
  }
  return best;
}

/** One saved job as a compact link value. */
export function encodeSavedJob(job: SavedJob): string {
  return JSON.stringify({
    id: job.id,
    ...(job.name ? { name: job.name } : {}),
    label: job.label,
    ...(job.place ? { place: job.place } : {}),
    lat: job.lat,
    lng: job.lng,
    drive: job.maximum,
    ...(job.rushHour ? {} : { traffic: 'none' }),
    salary: job.salary
  });
}

export function parseSavedJob(raw: string): SavedJob | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    return normalizeSavedJob({
      ...record,
      maximum: record.drive,
      rushHour: record.traffic !== 'none'
    });
  } catch {
    return null;
  }
}

/** The commute-page parameters that reopen a job's search. */
export function writeJobSearch(search: URLSearchParams, job: SavedJob): void {
  search.set('salary', String(job.salary));
  writeCommuteSearch(search, {
    destination: { label: job.label, lat: job.lat, lng: job.lng },
    maximum: job.maximum
  });
  if (job.rushHour) search.delete('traffic');
  else search.set('traffic', 'none');
}
