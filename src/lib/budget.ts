import type { Budget, City, LocalTax } from '$lib/types';
import stateTaxData from '$lib/data/state-income-tax.json';

interface StateTaxRule {
  /** Marginal rates as [lower bound of taxable income, rate]. */
  brackets: [number, number][];
  deduction: number;
  exemption: number;
  /** Personal or standard-deduction credit taken off the computed tax. */
  credit: number;
}

const STATE_TAX_DATA = stateTaxData as unknown as {
  meta: { year: number; source: string; dataUrl: string };
  states: Record<string, StateTaxRule>;
};
export const STATE_TAX_META = STATE_TAX_DATA.meta;

/** States with no local income tax of any kind on wages. Places elsewhere are only
 * "modeled" when the place profile says what applies. */
const NO_LOCAL_WAGE_TAX = new Set([
  'AK',
  'AZ',
  'AR',
  'CA',
  'CT',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'LA',
  'ME',
  'MA',
  'MN',
  'MS',
  'MT',
  'NE',
  'NV',
  'NH',
  'NM',
  'NC',
  'ND',
  'OK',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WI',
  'WY'
]);

function marginal(amount: number, brackets: readonly [number, number][]): number {
  let tax = 0;
  for (let index = 0; index < brackets.length; index += 1) {
    const [lower, rate] = brackets[index];
    if (amount <= lower) break;
    const upper = index + 1 < brackets.length ? brackets[index + 1][0] : Infinity;
    tax += (Math.min(amount, upper) - lower) * rate;
  }
  return tax;
}

export function stateRule(state: string | null | undefined): StateTaxRule | null {
  return (state && STATE_TAX_DATA.states[state.toUpperCase()]) || null;
}

/** State taxable income for a single filer taking the standard deduction. */
export function stateTaxableIncome(salary: number, state: string | null | undefined): number {
  const rule = stateRule(state);
  if (!rule) return Math.max(0, salary);
  return Math.max(0, salary - rule.deduction - rule.exemption);
}

/** Estimated state income tax for a single filer (brackets, standard deduction,
 * personal exemption and credits; phase-outs are not modeled). */
export function stateTax(salary: number, state: string | null | undefined): number {
  const rule = stateRule(state);
  if (!rule || !rule.brackets.length) return 0;
  return Math.max(0, marginal(stateTaxableIncome(salary, state), rule.brackets) - rule.credit);
}

/** Estimated local income tax from a place's rules. */
export function localTax(
  salary: number,
  state: string | null | undefined,
  rules: LocalTax | null | undefined
): number {
  if (!rules) return 0;
  const taxable = stateTaxableIncome(salary, state);
  let total = 0;
  for (const part of rules.parts) {
    const base = part.base === 'taxable' ? taxable : salary;
    if (part.rate) total += base * part.rate;
    if (part.brackets) total += marginal(base, part.brackets);
    if (part.stateTaxShare) total += stateTax(salary, state) * part.stateTaxShare;
    if (part.annual && salary > 0) total += part.annual;
  }
  return Math.max(0, total);
}

/** Plain-language state (and local) income tax note, e.g. "CA 1%–13.3%". */
export function taxNote(state: string, rules?: LocalTax | null): string {
  const rule = stateRule(state);
  const percent = (rate: number) => `${+(rate * 100).toFixed(2)}%`;
  let note: string;
  if (!rule) return 'varies';
  if (!rule.brackets.length) note = `None (${state} has no income tax on wages)`;
  else {
    const rates = rule.brackets.map(([, rate]) => rate).filter((rate) => rate > 0);
    const low = Math.min(...rates);
    const high = Math.max(...rates);
    note =
      low === high
        ? `${percent(high)} flat (${state})`
        : `${state} ${percent(low)}–${percent(high)}`;
  }
  if (rules?.labels.length) note += ` + ${rules.labels.join(' + ')}`;
  return note;
}

// --- Federal, single filer (official 2027 figures, source: IRS Rev. Proc. 2026-35) ---
// A job offer weighed now is mostly paid in 2027, so the estimate uses next year's figures.
// Assumes standard deduction; used only for the take-home estimate, not tax advice.
const FED_STD_DEDUCTION = 16_600; // 2027 single standard deduction
/** 2027 single-filer marginal brackets as [upper-bound of taxable income, rate]; last is the top rate. */
const FED_BRACKETS: [number, number][] = [
  [12_800, 0.1],
  [52_025, 0.12],
  [109_125, 0.22],
  [208_325, 0.24],
  [264_550, 0.32],
  [661_375, 0.35],
  [Infinity, 0.37]
];

// FICA (2027)
const SS_RATE = 0.062;
const SS_WAGE_BASE = 192_300; // 2027 Social Security wage base (SSA, Oct 2026)
const MEDICARE_RATE = 0.0145;
const ADDL_MEDICARE_RATE = 0.009;
const ADDL_MEDICARE_THRESHOLD = 200_000; // single filer

/** Estimated federal income tax on a salary (single filer, standard deduction). */
export function federalTax(salary: number): number {
  const taxable = Math.max(0, salary - FED_STD_DEDUCTION);
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of FED_BRACKETS) {
    if (taxable <= lower) break;
    tax += (Math.min(taxable, upper) - lower) * rate;
    lower = upper;
  }
  return tax;
}

/** Estimated FICA payroll tax (Social Security + Medicare + additional Medicare surtax). */
export function ficaTax(wages: number): number {
  const ss = Math.min(wages, SS_WAGE_BASE) * SS_RATE;
  const medicare = wages * MEDICARE_RATE;
  const addl = Math.max(0, wages - ADDL_MEDICARE_THRESHOLD) * ADDL_MEDICARE_RATE;
  return ss + medicare + addl;
}

/** Compute the 30%-rule budget plus an estimated take-home breakdown
 * (federal + FICA + state + local). */
export function computeBudget(
  salary: number,
  location?: (Pick<City, 'state'> & Partial<Pick<City, 'name' | 'localTax'>>) | string
): Budget {
  const grossMonthly = salary / 12;
  const state = typeof location === 'string' ? location : location?.state;
  const rules = typeof location === 'string' ? undefined : location?.localTax;
  const localTaxModeled =
    rules !== undefined || (state != null && NO_LOCAL_WAGE_TAX.has(state.toUpperCase()));

  const federalMonthly = federalTax(salary) / 12;
  const ficaMonthly = ficaTax(salary) / 12;
  const stateMonthly = stateTax(salary, state) / 12;
  const localMonthly = localTax(salary, state, rules) / 12;
  const totalTaxMonthly = federalMonthly + ficaMonthly + stateMonthly + localMonthly;
  const takeHomeMonthly = Math.max(0, grossMonthly - totalTaxMonthly);

  return {
    grossMonthly,
    maxRent: grossMonthly * 0.3,
    comfyRent: grossMonthly * 0.25,
    takeHomeMonthly,
    federalMonthly,
    ficaMonthly,
    stateMonthly,
    stateRate: grossMonthly > 0 ? stateMonthly / grossMonthly : 0,
    localMonthly,
    localRate: grossMonthly > 0 ? localMonthly / grossMonthly : 0,
    localTaxModeled,
    localTaxLabels: rules?.labels ?? [],
    effRate: grossMonthly > 0 ? totalTaxMonthly / grossMonthly : 0
  };
}

/** Salary implied by a given monthly rent under the 30% rule (rent * 12 / 0.3 = rent * 40). */
export function salaryForRent(monthlyRent: number): number {
  return monthlyRent * 40;
}
