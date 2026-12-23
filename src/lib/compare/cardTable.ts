import { money } from '$lib/format';
import { analyzeSalaryEquivalence } from './salaryEquivalence';
import type { PlanningOptions } from '$lib/planning';
import type { ComparisonEntry, ComparisonEntryInput, DecisionCriterion } from './decision';
import { shortName } from './brief';

/**
 * What the cards can be ranked by: the decision criteria, the drive to a saved
 * job, what's left for each hour the job takes, drive included, or how far
 * what's left goes at local prices.
 */
export type TableOrder = DecisionCriterion | 'drive' | 'hour' | 'power';

/** One city's card: its figures, and the job it was picked for, if any. */
export interface TableCard {
  view: ComparisonEntry;
  input: ComparisonEntryInput;
  job: { id: string; title: string } | null;
  driveMinutes: number | null;
}

export interface RankedCard extends TableCard {
  name: string;
  value: number | null;
  label: string;
  /** Height against the tallest bar, 0 to 1. Zero when there's nothing left or nothing known. */
  share: number;
  leads: boolean;
}

const minutes = (value: number) => `${value} min`;
const cents = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`;

const WORK_DAYS_A_MONTH = (5 * 52) / 12;
const WORK_HOURS_A_DAY = 8;

/** Money left a month over the hours a full-time job takes, with the drive there and back. */
export function leftPerHour(card: TableCard): number | null {
  const left = card.view.metrics.after.number;
  if (left == null || card.driveMinutes == null) return null;
  const hours = WORK_DAYS_A_MONTH * (WORK_HOURS_A_DAY + (2 * card.driveMinutes) / 60);
  return Math.round((left / hours) * 100) / 100;
}

function measure(card: TableCard, order: TableOrder): number | null {
  if (order === 'drive') return card.driveMinutes;
  if (order === 'hour') return leftPerHour(card);
  if (order === 'power') return card.view.metrics.afterAtPrices.number;
  if (order === 'rent') return card.view.metrics.selectedRent.number;
  if (order === 'takeHome') return card.view.metrics.takehome.number;
  return card.view.metrics.after.number;
}

const lowestFirst = (order: TableOrder) => order === 'rent' || order === 'drive';

function describe(card: TableCard, order: TableOrder, value: number | null): string {
  if (value == null) {
    if ((order !== 'drive' && order !== 'hour') || card.driveMinutes != null) return 'No estimate';
    return card.job ? 'Not timed' : 'No job';
  }
  if (order === 'drive') return minutes(value);
  return order === 'hour' ? cents(value) : money(value);
}

/** The cards best first, with the ones missing a figure at the end. */
export function rankCards(cards: readonly TableCard[], order: TableOrder): RankedCard[] {
  const measured = cards.map((card) => ({ card, value: measure(card, order) }));
  const known = measured.flatMap(({ value }) => (value == null ? [] : [value]));
  const tallest = Math.max(1, ...known);
  const best = lowestFirst(order) ? Math.min(...known) : Math.max(...known);
  return measured
    .sort((a, b) => {
      if (a.value == null || b.value == null)
        return Number(a.value == null) - Number(b.value == null);
      return lowestFirst(order) ? a.value - b.value : b.value - a.value;
    })
    .map(({ card, value }) => ({
      ...card,
      name: card.view.city.name,
      value,
      label: describe(card, order, value),
      share: value == null ? 0 : Math.max(0, value) / tallest,
      leads: value != null && value === best
    }));
}

/** "Murray has the shortest drive: 18 min, 6 min less than Sandy." */
export function driveSentence(ranked: readonly RankedCard[]): string {
  const timed = ranked.filter((card) => card.driveMinutes != null);
  if (!timed.length) return 'Pick towns for a saved job to see their drives.';
  const [first] = timed;
  const leaders = timed.filter((card) => card.driveMinutes === first.driveMinutes);
  if (leaders.length > 1)
    return `${leaders.map((card) => shortName(card.name)).join(' and ')} tie for the shortest drive at ${minutes(first.driveMinutes!)}.`;
  const next = timed[1];
  return `${shortName(first.name)} has the shortest drive: ${minutes(first.driveMinutes!)}${
    next
      ? `, ${minutes(next.driveMinutes! - first.driveMinutes!)} less than ${shortName(next.name)}`
      : ''
  }.`;
}

/** "Murray leaves the most for your time: $15.86 an hour, $0.82 more than Sandy." */
export function hourSentence(ranked: readonly RankedCard[]): string {
  const known = ranked.flatMap(({ name, value }) => (value == null ? [] : [{ name, value }]));
  if (!known.length) return 'Pick towns for a saved job to see what each leaves for your time.';
  const [first] = known;
  const leaders = known.filter(({ value }) => value === first.value);
  if (leaders.length > 1)
    return `${leaders.map(({ name }) => shortName(name)).join(' and ')} tie for your time at ${cents(first.value)} an hour.`;
  const next = known[1];
  return `${shortName(first.name)} leaves the most for your time: ${cents(first.value)} an hour${
    next ? `, ${cents(first.value - next.value)} more than ${shortName(next.name)}` : ''
  }.`;
}

/** "Your money goes furthest in Raleigh: $2,943 a month, $32 more than Boise." */
export function powerSentence(ranked: readonly RankedCard[]): string {
  const known = ranked.flatMap(({ name, value }) => (value == null ? [] : [{ name, value }]));
  if (!known.length) return 'Add cities with rent estimates to see where your money goes furthest.';
  const [first] = known;
  const leaders = known.filter(({ value }) => value === first.value);
  if (leaders.length > 1)
    return `Your money goes equally far in ${leaders.map(({ name }) => shortName(name)).join(' and ')}: ${money(first.value)} a month.`;
  const next = known[1];
  return `Your money goes furthest in ${shortName(first.name)}: ${money(first.value)} a month${
    next ? `, ${money(first.value - next.value)} more than ${shortName(next.name)}` : ''
  }.`;
}

/** "3% below average", for everyday prices against the US. */
export function pricesText(index: number): string {
  const off = Math.round(index - 100);
  return off === 0 ? 'US average' : `${Math.abs(off)}% ${off > 0 ? 'above' : 'below'} average`;
}

export interface FaceOffRow {
  label: string;
  values: [string, string];
  /** Which side is better on this row, or null when they match or one is unknown. */
  better: 0 | 1 | null;
}

export interface FaceOff {
  headline: string;
  /** What the city that leaves less would have to pay to come out even. */
  match: string | null;
  rows: FaceOffRow[];
}

/** Two cards set side by side. */
export function faceOff(
  pair: readonly [TableCard, TableCard],
  options: PlanningOptions,
  rentLabel: string
): FaceOff {
  const [a, b] = pair;
  const names = [shortName(a.view.city.name), shortName(b.view.city.name)];
  const hasCosts = pair.some(
    ({ input }) => (input.monthlyExpenses ?? options.monthlyExpenses) + options.monthlySavings > 0
  );
  const row = (
    label: string,
    read: (card: TableCard) => number | null,
    format: (value: number) => string,
    better: 'high' | 'low'
  ): FaceOffRow | null => {
    const [x, y] = pair.map(read);
    if (x == null && y == null) return null;
    const values: [string, string] = [
      x == null ? 'No estimate' : format(x),
      y == null ? 'No estimate' : format(y)
    ];
    // Figures that read the same count as a match, even if they differ before rounding.
    const known = x != null && y != null && values[0] !== values[1];
    return { label, values, better: !known ? null : x > y === (better === 'high') ? 0 : 1 };
  };

  const left = pair.map((card) => card.view.metrics.after.number);
  const spare = hasCosts ? 'after rent and costs' : 'after rent';
  let headline = `There's no rent estimate for ${names[left[0] == null ? 0 : 1]} yet`;
  let match: string | null = null;
  if (left[0] != null && left[1] != null) {
    const gap = Math.abs(left[0] - left[1]);
    if (gap < 1) headline = `${names[0]} and ${names[1]} leave you the same ${spare}`;
    else {
      const win = left[0] > left[1] ? 0 : 1;
      const lose = 1 - win;
      headline = `${names[win]} leaves you ${money(gap)} more a month than ${names[lose]}`;
      // Towns picked for one job share its salary, so one can't be offered more than the other.
      if (!a.job || a.job.id !== b.job?.id) {
        const equivalence = analyzeSalaryEquivalence(
          pair.map((card) => card.input),
          pair[win].view.city.name,
          options
        );
        const needed = equivalence.entries.find((entry) => !entry.isReference);
        if (needed?.requiredSalary != null && needed.requiredSalary > needed.committedSalary)
          match = `An offer of ${needed.requiredSalaryValue} in ${names[lose]} would come out even${
            equivalence.adjustsForPrices ? ', counting what things cost in each place' : ''
          }.`;
      }
    }
  }

  return {
    headline,
    match,
    rows: [
      row(
        hasCosts ? 'Left after rent and costs' : 'Left after rent',
        (card) => card.view.metrics.after.number,
        money,
        'high'
      ),
      row(rentLabel, (card) => card.view.metrics.selectedRent.number, money, 'low'),
      row('Take-home', (card) => card.view.metrics.takehome.number, money, 'high'),
      row('Salary, per year', (card) => card.view.salary, money, 'high'),
      row('Drive to the job', (card) => card.driveMinutes, minutes, 'low'),
      row('Left per hour, with the drive', leftPerHour, cents, 'high'),
      row('Everyday prices', (card) => card.view.metrics.prices.number, pricesText, 'low'),
      row(
        'Left, at average US prices',
        (card) => card.view.metrics.afterAtPrices.number,
        money,
        'high'
      )
    ].filter((entry) => entry != null)
  };
}
