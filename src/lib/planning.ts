import type { Budget, City } from '$lib/types';
import { rentMetricLabel, sentenceLabel } from '$lib/format';

export const HOUSING_CHOICES = {
  '1br': '1-bedroom',
  '2br': '2-bedroom',
  'shared-2br': 'Shared 2-bedroom'
} as const;
export type HousingChoice = keyof typeof HOUSING_CHOICES;

export interface PlanningOptions {
  housing: HousingChoice;
  monthlyExpenses: number;
  monthlySavings: number;
  monthlyBuffer?: number;
  budgetMode?: 'personal' | 'gross';
}

export const DEFAULT_PLANNING_OPTIONS: Readonly<PlanningOptions> = {
  housing: '1br',
  monthlyExpenses: 0,
  monthlySavings: 0
};

export function normalizeMonthlyAmount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000
    ? Math.round(value * 100) / 100
    : null;
}

export function normalizePlanningOptions(value: unknown): PlanningOptions {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const monthlyBuffer = normalizeMonthlyAmount(record.monthlyBuffer);
  return {
    housing:
      typeof record.housing === 'string' && Object.hasOwn(HOUSING_CHOICES, record.housing)
        ? (record.housing as HousingChoice)
        : '1br',
    monthlyExpenses: normalizeMonthlyAmount(record.monthlyExpenses) ?? 0,
    monthlySavings: normalizeMonthlyAmount(record.monthlySavings) ?? 0,
    ...(monthlyBuffer != null && monthlyBuffer > 0 ? { monthlyBuffer } : {}),
    ...(record.budgetMode === 'gross' ? { budgetMode: 'gross' as const } : {})
  };
}

/** The personal ceiling reserves goals and a buffer without exceeding the gross benchmark. */
export function rentCeiling(
  budget: Budget,
  options: PlanningOptions,
  actualTakeHomeMonthly?: number | null
): number {
  if (options.budgetMode === 'gross') return budget.maxRent;
  const takeHome = normalizeMonthlyAmount(actualTakeHomeMonthly) ?? budget.takeHomeMonthly;
  return Math.min(
    budget.maxRent,
    Math.max(
      0,
      takeHome - options.monthlyExpenses - options.monthlySavings - (options.monthlyBuffer ?? 0)
    )
  );
}

export function optionsForExpenses(
  options: PlanningOptions,
  monthlyExpenses?: number
): PlanningOptions {
  return monthlyExpenses == null ? options : { ...options, monthlyExpenses };
}

/** Treat rent within 5% below the ceiling as a narrow margin, not a comfortable fit. */
export function rentTargetFit(rent: number | null, target: number) {
  if (rent == null) return 'unknown';
  if (rent > target) return 'above';
  return target - rent <= target * 0.05 ? 'near' : 'within';
}

export interface ApartmentCosts {
  rent: number | null;
  utilities: number | null;
  parking: number | null;
  fees: number | null;
  deposit: number | null;
  moving: number | null;
}

export function checkApartment(
  budget: Budget,
  options: PlanningOptions,
  costs: ApartmentCosts,
  actualTakeHomeMonthly?: number | null
) {
  const rent = normalizeMonthlyAmount(costs.rent);
  if (rent == null) return null;
  const amount = (value: number | null) => normalizeMonthlyAmount(value) ?? 0;
  const monthly = rent + amount(costs.utilities) + amount(costs.parking) + amount(costs.fees);
  const takeHome = normalizeMonthlyAmount(actualTakeHomeMonthly) ?? budget.takeHomeMonthly;
  const available = takeHome - monthly - options.monthlyExpenses - options.monthlySavings;
  return {
    monthly,
    available,
    afterBuffer: available - (options.monthlyBuffer ?? 0),
    upfront: monthly + amount(costs.deposit) + amount(costs.moving),
    withinCeiling: monthly <= rentCeiling(budget, options, actualTakeHomeMonthly)
  };
}

/** Shared housing assumes two people splitting a two-bedroom equally. */
export function housingRent(city: Pick<City, 'r1' | 'r2'>, housing: HousingChoice): number | null {
  const rent = housing === '1br' ? city.r1 : city.r2;
  if (rent == null || !Number.isFinite(rent) || rent <= 0) return null;
  return housing === 'shared-2br' ? rent / 2 : rent;
}

export function housingShortLabel(housing: HousingChoice): string {
  return housing === '1br' ? '1BR' : housing === '2br' ? '2BR' : 'half a 2BR';
}

export function housingRentLabel(city: Pick<City, 'rentMetric'>, housing: HousingChoice): string {
  const label = rentMetricLabel(city.rentMetric, housing === '1br' ? '1BR' : '2BR');
  return housing === 'shared-2br' ? `Half of the ${sentenceLabel(label)}` : label;
}

export function housingSearchBudget(target: number, housing: HousingChoice): number {
  return housing === 'shared-2br' ? target * 2 : target;
}

export function computeSpendingRoom(
  budget: Budget,
  city: Pick<City, 'r1' | 'r2'>,
  options: PlanningOptions,
  actualTakeHomeMonthly: number | null = null
) {
  const takeHomeMonthly = normalizeMonthlyAmount(actualTakeHomeMonthly) ?? budget.takeHomeMonthly;
  const rent = housingRent(city, options.housing);
  return {
    takeHomeMonthly,
    rent,
    afterRent: rent == null ? null : takeHomeMonthly - rent,
    available:
      rent == null
        ? null
        : takeHomeMonthly - rent - options.monthlyExpenses - options.monthlySavings
  };
}

/** Explain when a comparison combines different statistics, geographies, or releases. */
export function comparisonQualification(
  cities: readonly Pick<City, 'source' | 'rentMetric' | 'rentYear'>[]
): string | null {
  const known = cities.filter((city) => city.source !== 'none');
  const metrics = new Set(known.map((city) => city.rentMetric));
  if (metrics.size > 1) {
    return metrics.has('fair-market-rent')
      ? 'This comparison mixes city rent estimates with area-level HUD 40th-percentile Fair Market Rents. Their geography and rent definitions differ; treat the ranking as a planning comparison.'
      : 'This comparison mixes Apartment List estimates with Census-based estimates scaled to market levels. Treat small differences as a tie.';
  }
  if (new Set(known.map((city) => city.rentYear)).size > 1) {
    return 'Rent estimates in this comparison come from different reporting periods.';
  }
  return null;
}
