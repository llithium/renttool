import {
  DEFAULT_COMPARISON_SALARY,
  MAX_COMPARISON_ENTRIES
} from '$lib/compare/comparisonSet.svelte';
import { isValidCoordinates } from '$lib/geo';
import { normalizeSalary } from '$lib/salary';
import { cityIdentity } from '$lib/cityIdentity';
import type { RentSource } from '$lib/types';
import {
  COMPARISON_JOB_PARAM,
  SAVED_JOB_PARAM,
  encodeSavedJob,
  normalizeSavedJobs,
  parseSavedJob,
  type SavedJob
} from '$lib/jobs';
import {
  normalizePlanningOptions,
  normalizeMonthlyAmount,
  type PlanningOptions
} from '$lib/planning';

export const COMPARISON_SALARY_PARAM = 'compare-salary';

export interface PlanCityInput {
  readonly name: string;
  readonly source: RentSource;
  readonly lat?: number;
  readonly lng?: number;
}

export interface PlanComparisonInput {
  readonly city: PlanCityInput;
  readonly salary?: number | null;
  readonly actualTakeHomeMonthly?: number;
  readonly monthlyExpenses?: number;
  readonly jobId?: string;
}

export interface RentPlanRepresentationInput {
  readonly salary?: number | null;
  readonly selected?: PlanCityInput | null;
  readonly comparisons?: readonly PlanComparisonInput[];
  readonly jobs?: readonly SavedJob[];
  readonly options?: PlanningOptions;
  readonly actualTakeHomeMonthly?: number | null;
}

export interface RestoredPlanCity {
  readonly name: string;
  readonly kind: 'bundled' | 'off-list' | 'invalid';
  readonly lat?: number;
  readonly lng?: number;
}

export interface RestoredComparisonEntry {
  readonly city: RestoredPlanCity;
  readonly salary: number;
  readonly actualTakeHomeMonthly?: number;
  readonly monthlyExpenses?: number;
  readonly jobId?: string;
}

export interface RestoredRentPlan {
  readonly salary: number | null;
  readonly selected: RestoredPlanCity | null;
  readonly comparisons: readonly RestoredComparisonEntry[];
  /** True when the URL contains comparison state, even if every value is invalid. */
  readonly hasComparisonState: boolean;
  /** Saved jobs carried in the link. */
  readonly jobs: readonly SavedJob[];
  readonly options?: PlanningOptions;
  readonly actualTakeHomeMonthly?: number;
}

type EncodedCityKind = 'bundled' | 'off-list';

interface NormalizedCity {
  name: string;
  kind: EncodedCityKind;
  lat?: number;
  lng?: number;
}

interface ParsedOffListValue {
  city: NormalizedCity;
  salary: number | null;
}

function validName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100) return false;
  const match = value.match(/,\s*([A-Za-z]{2})$/);
  return Boolean(match && value.slice(0, match.index).trim().length);
}

function validCoordinate(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
  );
}

export { isValidCoordinates } from '$lib/geo';

function normalizedCity(input: PlanCityInput | null | undefined): NormalizedCity | null {
  if (!input || !validName(input.name)) return null;
  if (input.source === 'apartment-list') {
    return { name: input.name, kind: 'bundled' };
  }
  if (!isValidCoordinates(input.lat, input.lng)) {
    return null;
  }
  return { name: input.name, kind: 'off-list', lat: input.lat, lng: input.lng };
}

function appendCity(search: URLSearchParams, city: NormalizedCity, parameter: string): void {
  if (city.kind === 'bundled') {
    search.append(parameter, city.name);
    return;
  }
  search.append(parameter, JSON.stringify({ name: city.name, lat: city.lat, lng: city.lng }));
}

/** Append the canonical repeated comparison parameters to an existing query. */
export function appendComparisonParameters(
  search: URLSearchParams,
  inputs: readonly PlanComparisonInput[],
  jobs: readonly SavedJob[] = []
): void {
  const seen = new Set<string>();
  const jobIds = new Set(jobs.map((job) => job.id));
  let count = 0;
  for (const input of inputs) {
    if (count >= MAX_COMPARISON_ENTRIES) break;
    const city = normalizedCity(input.city);
    if (!city) continue;
    const key = cityIdentity(city.name);
    if (seen.has(key)) continue;
    seen.add(key);
    appendCity(search, city, city.kind === 'bundled' ? 'compare' : 'compare-offlist');
    const jobId = input.jobId && jobIds.has(input.jobId) ? input.jobId : null;
    const salary = normalizeSalary(input.salary);
    // A town under a job takes the job's salary, so the link only names the job.
    if (jobId) {
      search.append(COMPARISON_JOB_PARAM, JSON.stringify({ name: city.name, job: jobId }));
    } else if (salary != null) {
      search.append(COMPARISON_SALARY_PARAM, comparisonSalaryLink(city.name, salary));
    }
    const actual = normalizeMonthlyAmount(input.actualTakeHomeMonthly);
    if (actual != null)
      search.append('compare-take-home', JSON.stringify({ name: city.name, monthly: actual }));
    const expenses = normalizeMonthlyAmount(input.monthlyExpenses);
    if (expenses != null)
      search.append('compare-expenses', JSON.stringify({ name: city.name, monthly: expenses }));
    count += 1;
  }
}

/** Serialize the bookmarkable rent plan into a canonical query string. */
export function serializeRentPlan(input: RentPlanRepresentationInput): string {
  const search = new URLSearchParams();
  const salary = normalizeSalary(input.salary);
  if (salary != null) search.set('salary', String(salary));

  const selected = normalizedCity(input.selected);
  if (selected) {
    if (selected.kind === 'bundled') {
      search.set('city', selected.name);
    } else {
      search.set('city', selected.name);
      search.set('lat', String(selected.lat));
      search.set('lng', String(selected.lng));
    }
  }

  const jobs = normalizeSavedJobs(input.jobs ?? []);
  for (const job of jobs) search.append(SAVED_JOB_PARAM, encodeSavedJob(job));
  appendComparisonParameters(search, input.comparisons ?? [], jobs);
  const options = normalizePlanningOptions(input.options);
  if (options.housing !== '1br') search.set('housing', options.housing);
  if (options.monthlyExpenses > 0) search.set('expenses', String(options.monthlyExpenses));
  if (options.monthlySavings > 0) search.set('savings', String(options.monthlySavings));
  if (options.monthlyBuffer) search.set('buffer', String(options.monthlyBuffer));
  if (options.budgetMode === 'gross') search.set('budget-mode', 'gross');
  const actual = normalizeMonthlyAmount(input.actualTakeHomeMonthly);
  if (salary != null && selected && actual != null) search.set('take-home', String(actual));
  return search.toString();
}

/** Build a path whose query is the canonical bookmarkable rent-plan representation. */
export function rentPlanHref(pathname: string, input: RentPlanRepresentationInput): string {
  const search = serializeRentPlan(input);
  return search ? `${pathname}?${search}` : pathname;
}

function parseNumeric(raw: string | null): number | null {
  if (raw == null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function parseSalary(raw: string | null): number | null {
  const value = parseNumeric(raw);
  return normalizeSalary(value);
}

function parseCoordinate(raw: string | null, minimum: number, maximum: number): number | null {
  const value = parseNumeric(raw);
  return validCoordinate(value, minimum, maximum) ? value : null;
}

export function comparisonSalaryLink(name: string, salary: number): string {
  return JSON.stringify({ name, salary: Math.round(salary) });
}

export function parseComparisonSalaryLink(raw: string): { name: string; salary: number } | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const salary = normalizeSalary(record.salary);
    if (!validName(record.name) || salary == null) return null;
    return { name: record.name, salary };
  } catch {
    return null;
  }
}

function parseOffListValue(raw: string): ParsedOffListValue | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (
      !validName(record.name) ||
      typeof record.lat !== 'number' ||
      typeof record.lng !== 'number' ||
      !isValidCoordinates(record.lat, record.lng)
    ) {
      return null;
    }
    return {
      city: { name: record.name, kind: 'off-list', lat: record.lat, lng: record.lng },
      salary: normalizeSalary(record.salary)
    };
  } catch {
    return null;
  }
}

function parseSelected(search: URLSearchParams): RestoredPlanCity | null {
  const name = search.get('city');
  if (!validName(name)) return null;
  const lat = parseCoordinate(search.get('lat'), -90, 90);
  const lng = parseCoordinate(search.get('lng'), -180, 180);
  const hasCoordinates = search.has('lat') || search.has('lng');
  return lat != null && lng != null
    ? { name, kind: 'off-list', lat, lng }
    : { name, kind: hasCoordinates ? 'invalid' : 'bundled' };
}

function comparisonSalaries(search: URLSearchParams): {
  byName: Map<string, number>;
  positional: number[];
} {
  const byName = new Map<string, number>();
  const positional: number[] = [];
  for (const raw of search.getAll(COMPARISON_SALARY_PARAM)) {
    const named = parseComparisonSalaryLink(raw);
    if (named) {
      byName.set(cityIdentity(named.name), named.salary);
      continue;
    }
    const positionalSalary = parseSalary(raw);
    if (positionalSalary != null) positional.push(positionalSalary);
  }
  return { byName, positional };
}

/** Restore and validate the canonical or issue #9-compatible URL representation. */
export function restoreRentPlan(search: URLSearchParams): RestoredRentPlan {
  const salaries = comparisonSalaries(search);
  const jobs = normalizeSavedJobs(
    search
      .getAll(SAVED_JOB_PARAM)
      .map(parseSavedJob)
      .filter((job) => job != null)
  );
  const jobsById = new Map(jobs.map((job) => [job.id, job]));
  const comparisonJobs = new Map<string, SavedJob>();
  for (const raw of search.getAll(COMPARISON_JOB_PARAM)) {
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record = value as Record<string, unknown>;
      const job = typeof record.job === 'string' ? jobsById.get(record.job) : undefined;
      if (validName(record.name) && job) comparisonJobs.set(cityIdentity(record.name), job);
    } catch {
      /* Ignore malformed optional inputs. */
    }
  }
  const expenses = new Map<string, number>();
  for (const raw of search.getAll('compare-expenses')) {
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record = value as Record<string, unknown>;
      const monthly = normalizeMonthlyAmount(record.monthly);
      if (validName(record.name) && monthly != null)
        expenses.set(cityIdentity(record.name), monthly);
    } catch {
      /* Ignore malformed optional inputs. */
    }
  }
  const takeHomes = new Map<string, number>();
  for (const raw of search.getAll('compare-take-home')) {
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record = value as Record<string, unknown>;
      const monthly = normalizeMonthlyAmount(record.monthly);
      if (validName(record.name) && monthly != null)
        takeHomes.set(cityIdentity(record.name), monthly);
    } catch {
      /* Ignore malformed optional inputs. */
    }
  }
  const comparisons: RestoredComparisonEntry[] = [];
  const seen = new Set<string>();
  let entryIndex = 0;

  for (const [key, value] of search) {
    let city: NormalizedCity | null = null;
    let inlineSalary: number | null = null;
    if (key === 'compare' && validName(value)) {
      city = { name: value, kind: 'bundled' };
    } else if (key === 'compare-offlist') {
      const parsed = parseOffListValue(value);
      city = parsed?.city ?? null;
      inlineSalary = parsed?.salary ?? null;
    }
    if (!city) continue;

    const identity = cityIdentity(city.name);
    if (seen.has(identity) || comparisons.length >= MAX_COMPARISON_ENTRIES) continue;
    seen.add(identity);
    const job = comparisonJobs.get(identity);
    comparisons.push({
      city,
      salary:
        job?.salary ??
        salaries.byName.get(identity) ??
        inlineSalary ??
        salaries.positional[entryIndex] ??
        parseSalary(search.get('salary')) ??
        DEFAULT_COMPARISON_SALARY,
      ...(expenses.has(identity) ? { monthlyExpenses: expenses.get(identity)! } : {}),
      ...(takeHomes.has(identity) ? { actualTakeHomeMonthly: takeHomes.get(identity)! } : {}),
      ...(job ? { jobId: job.id } : {})
    });
    entryIndex += 1;
  }

  return {
    salary: parseSalary(search.get('salary')),
    selected: parseSelected(search),
    comparisons,
    hasComparisonState:
      search.has('compare') ||
      search.has('compare-offlist') ||
      search.has(COMPARISON_SALARY_PARAM) ||
      search.has(SAVED_JOB_PARAM),
    jobs,
    ...(search.has('housing') ||
    search.has('expenses') ||
    search.has('savings') ||
    search.has('buffer') ||
    search.has('budget-mode')
      ? {
          options: normalizePlanningOptions({
            housing: search.get('housing'),
            monthlyExpenses: parseNumeric(search.get('expenses')),
            monthlySavings: parseNumeric(search.get('savings')),
            monthlyBuffer: parseNumeric(search.get('buffer')),
            budgetMode: search.get('budget-mode')
          })
        }
      : {}),
    ...(parseSalary(search.get('salary')) != null &&
    parseSelected(search) != null &&
    normalizeMonthlyAmount(parseNumeric(search.get('take-home'))) != null
      ? { actualTakeHomeMonthly: normalizeMonthlyAmount(parseNumeric(search.get('take-home')))! }
      : {})
  };
}

function restoredCityInput(city: RestoredPlanCity): PlanCityInput | null {
  if (city.kind === 'bundled') return { name: city.name, source: 'apartment-list' };
  if (city.kind !== 'off-list' || city.lat == null || city.lng == null) return null;
  return { name: city.name, source: 'hud-fmr', lat: city.lat, lng: city.lng };
}

/** Normalize a URL through the same representation used for generated links. */
export function canonicalizeRentPlanSearch(search: URLSearchParams): string {
  const restored = restoreRentPlan(search);
  const selected = restored.selected ? restoredCityInput(restored.selected) : null;
  const comparisons = restored.comparisons.flatMap((entry) => {
    const city = restoredCityInput(entry.city);
    return city
      ? [
          {
            city,
            salary: entry.salary,
            actualTakeHomeMonthly: entry.actualTakeHomeMonthly,
            monthlyExpenses: entry.monthlyExpenses,
            jobId: entry.jobId
          }
        ]
      : [];
  });
  return serializeRentPlan({
    salary: restored.salary,
    selected,
    comparisons,
    jobs: restored.jobs,
    options: restored.options,
    actualTakeHomeMonthly: restored.actualTakeHomeMonthly
  });
}
