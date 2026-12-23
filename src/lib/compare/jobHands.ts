import { money } from '$lib/format';
import { shortName } from './brief';
import { rankCards, type RankedCard, type TableCard } from './cardTable';

/** A saved job as it leads its hand of towns. */
export interface TableJob {
  id: string;
  title: string;
  /** Street address, or the start of whatever address was saved. */
  address: string;
  salary: number;
  /** The commute search the job's towns are picked from. */
  searchHref: string;
}

/** One job with its towns, best first. Cities that go with no job share a hand of their own. */
export interface Hand {
  job: TableJob | null;
  cards: RankedCard[];
}

export function dealHands(cards: readonly TableCard[], jobs: readonly TableJob[]): Hand[] {
  // Ranked together first, so every bar is on the same scale.
  const ranked = rankCards(cards, 'afterRent');
  const known = new Set(jobs.map((job) => job.id));
  const loose = ranked.filter((card) => !card.job || !known.has(card.job.id));
  return [
    ...jobs.map((job) => ({ job, cards: ranked.filter((card) => card.job?.id === job.id) })),
    ...(loose.length ? [{ job: null, cards: loose }] : [])
  ];
}

/** How many columns the grid has. Each row of hands shares all of them. */
export const HAND_COLUMNS = 60;

export interface HandPlace {
  row: number;
  /** First and last grid lines, counted from 1. */
  start: number;
  end: number;
}

/**
 * Lays hands out in rows, given how many cards fit across. A hand is never
 * split, and takes a share of its row to match how many cards it holds.
 */
export function placeHands(sizes: readonly number[], across: number): HandPlace[] {
  const needs = sizes.map((size) => Math.max(2, size));
  const rows: number[][] = [];
  let room = 0;
  needs.forEach((need, index) => {
    if (!rows.length || need > room) {
      rows.push([]);
      room = across;
    }
    rows.at(-1)!.push(index);
    room -= need;
  });
  const places: HandPlace[] = [];
  rows.forEach((row, rowIndex) => {
    const total = row.reduce((sum, index) => sum + needs[index], 0);
    let taken = 0;
    for (const index of row) {
      const start = Math.round((taken / total) * HAND_COLUMNS) + 1;
      taken += needs[index];
      places[index] = {
        row: rowIndex,
        start,
        end: Math.round((taken / total) * HAND_COLUMNS) + 1
      };
    }
  });
  return places;
}

/** "Denver job leaves the most: $1,900 a month in Englewood, $120 more than Austin job in Pflugerville." */
export function handsSentence(hands: readonly Hand[]): string {
  const best = hands
    .flatMap(({ job, cards }) => {
      const top = cards.find((card) => card.value != null);
      return job && top ? [{ job, cards, town: shortName(top.name), value: top.value! }] : [];
    })
    .sort((a, b) => b.value - a.value);
  if (!best.length) return 'Pick towns for a saved job to see what each would leave you.';
  const [first, second] = best;
  if (!second) {
    const next = first.cards.filter((card) => card.value != null)[1];
    const lead = `${first.town} leaves the most for ${first.job.title}: ${money(first.value)} a month`;
    return next
      ? `${lead}, ${money(first.value - next.value!)} more than ${shortName(next.name)}.`
      : `${lead}.`;
  }
  const gap = first.value - second.value;
  if (gap < 1)
    return `${first.job.title} and ${second.job.title} come out even at ${money(first.value)} a month.`;
  return `${first.job.title} leaves the most: ${money(first.value)} a month in ${first.town}, ${money(gap)} more than ${second.job.title} in ${second.town}.`;
}

/** How one card is held: turned and lowered by how far it is from the middle of its hand. */
export function holdCard(
  position: number,
  size: number
): { off: number; tilt: number; dip: number } {
  const off = position - (size - 1) / 2;
  const spread = size > 1 ? Math.min(8, 18 / (size - 1)) : 0;
  const tilt = off * spread;
  return { off, tilt, dip: Math.round(tilt * tilt * 0.16) };
}

/** One bar on the buying power tab: a job with all its towns, or a city on its own. */
export interface PowerRow {
  job: TableJob | null;
  /** The job's towns, best first, or the one city. */
  cards: RankedCard[];
  name: string;
  /** What's left at average US prices, averaged across a job's towns. */
  value: number | null;
  label: string;
  /** Everyday prices against the US, averaged the same way. */
  prices: number | null;
  share: number;
  leads: boolean;
}

function mean(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

/** Jobs and loose cities ranked together by buying power. Jobs with no towns are left out. */
export function rankPower(cards: readonly TableCard[], jobs: readonly TableJob[]): PowerRow[] {
  const ranked = rankCards(cards, 'power');
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const jobOf = (card: TableCard) => (card.job && byId.get(card.job.id)) ?? null;
  const groups = [
    ...jobs.map((job) => ({ job, cards: ranked.filter((card) => jobOf(card) === job) })),
    ...ranked.filter((card) => !jobOf(card)).map((card) => ({ job: null, cards: [card] }))
  ].filter((group) => group.cards.length);
  const rows = groups.map((group) => {
    const value = mean(group.cards.map((card) => card.value));
    return {
      ...group,
      name: group.job?.title ?? shortName(group.cards[0].name),
      value: value == null ? null : Math.round(value),
      prices: mean(group.cards.map((card) => card.view.metrics.prices.number))
    };
  });
  const known = rows.flatMap(({ value }) => value ?? []);
  const best = Math.max(...known);
  return rows
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || 0)
    .map((row) => ({
      ...row,
      label: row.value == null ? 'No estimate' : money(row.value),
      share: Math.max(0, row.value ?? 0) / Math.max(1, best),
      leads: row.value != null && row.value === best
    }));
}

/** "Denver job has the most buying power: $2,938 a month, $27 more than Boise." */
export function powerSentence(rows: readonly PowerRow[]): string {
  const known = rows.flatMap(({ job, name, value }) =>
    value == null ? [] : [{ job, name, value }]
  );
  if (!known.length) return 'Add cities with rent estimates to see where your money goes furthest.';
  const [first, next] = known;
  const leaders = known.filter(({ value }) => value === first.value);
  const amount = `${money(first.value)} a month`;
  if (leaders.length > 1)
    return `${leaders.map(({ name }) => name).join(' and ')} tie for buying power at ${amount}.`;
  const lead = first.job
    ? `${first.name} has the most buying power`
    : `Your money goes furthest in ${first.name}`;
  return `${lead}: ${amount}${
    next ? `, ${money(first.value - next.value)} more than ${next.name}` : ''
  }.`;
}
