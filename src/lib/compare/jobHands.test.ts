import { describe, expect, it } from 'vitest';
import { analyzeComparison } from './decision';
import {
  dealHands,
  handsSentence,
  holdCard,
  placeHands,
  powerSentence,
  rankPower,
  HAND_COLUMNS,
  type TableJob
} from './jobHands';
import type { TableCard } from './cardTable';
import type { City } from '$lib/types';

const job = (id: string): TableJob => ({
  id,
  title: `${id} job`,
  address: '1 Main St',
  salary: 60_000,
  searchHref: '/commute'
});

type Row = [name: string, rent: number | null, job: string | null, priceIndex?: number];

function cards(...rows: Row[]): TableCard[] {
  const inputs = rows.map(([name, rent, , priceIndex]) => ({
    city: {
      name: `${name}, TX`,
      city: name,
      state: 'TX',
      r1: rent,
      r2: null,
      yoy: null,
      tax: '',
      pop: null,
      populationSource: null,
      citySnapshot: null,
      source: rent == null ? 'none' : 'apartment-list',
      rentMetric: rent == null ? 'unknown' : 'estimated-median',
      rentArea: '',
      rentYear: '',
      priceIndex
    } satisfies City,
    salary: 60_000
  }));
  return analyzeComparison(inputs).entries.map((view, index) => {
    const id = rows[index][2];
    return {
      view,
      input: inputs[index],
      job: id ? { id, title: `${id} job` } : null,
      driveMinutes: null
    };
  });
}

describe('dealing cards into hands', () => {
  it('keeps each job with its towns, best first, and other cities last', () => {
    const hands = dealHands(
      cards(['Dear', 1_500, 'A'], ['Cheap', 1_000, 'A'], ['Alone', 900, null], ['Gone', 800, 'X']),
      [job('A'), job('B')]
    );
    expect(
      hands.map((hand) => [hand.job?.id, hand.cards.map((card) => card.input.city.city)])
    ).toEqual([
      ['A', ['Cheap', 'Dear']],
      ['B', []],
      [undefined, ['Gone', 'Alone']]
    ]);
  });

  it('has no hand for other cities when there are none', () => {
    expect(dealHands(cards(['Cheap', 1_000, 'A']), [job('A')])).toHaveLength(1);
  });
});

describe('buying power', () => {
  const rank = (...rows: Row[]) => rankPower(cards(...rows), [job('A'), job('B'), job('C')]);

  it('stands each job as the average of its towns, among the other cities', () => {
    const rows = rank(
      ['Near', 1_000, 'A', 100],
      ['Far', 1_200, 'A', 100],
      ['Dear', 1_000, 'B', 125],
      ['Alone', 1_050, null, 100]
    );
    expect(rows.map(({ name, cards }) => [name, cards.length])).toEqual([
      ['Alone', 1],
      ['A job', 2],
      ['B job', 1]
    ]);
    const [alone, a, b] = rows;
    const [near, far] = a.cards;
    expect(a.value).toBeCloseTo((near.value! + far.value!) / 2, -0.5);
    expect(alone.value! - a.value!).toBe(50);
    expect(alone).toMatchObject({ leads: true, share: 1 });
    expect(b.prices).toBe(125);
    expect(b.share).toBeLessThan(0.9);
    expect(powerSentence(rows)).toMatch(
      /^Your money goes furthest in Alone: \$\d,\d{3} a month, \$50 more than A job\.$/
    );
    expect(powerSentence(rows.slice(1))).toMatch(
      /^A job has the most buying power: \$\d,\d{3} a month, \$\d+ more than B job\.$/
    );
  });

  it('averages only the towns it has figures for, and puts unknowns last', () => {
    const rows = rank(
      ['Unknown', null, 'A', 100],
      ['Known', 1_000, 'A', 100],
      ['Blank', null, null, 100],
      ['Bare', 900, 'B']
    );
    expect(rows.map(({ name, label }) => [name, label === 'No estimate'])).toEqual([
      ['A job', false],
      ['B job', true],
      ['Blank', true]
    ]);
    expect(rows[0].value).toBe(Math.round(rows[0].cards[0].value!));
  });

  it('names a tie, or what to do', () => {
    expect(powerSentence(rank(['One', 1_000, 'A', 100], ['Two', 1_000, null, 100]))).toMatch(
      /^A job and Two tie for buying power at \$\d,\d{3} a month\.$/
    );
    expect(powerSentence(rank(['One', null, 'A', 100]))).toMatch(/^Add cities/);
  });
});

describe('placing hands in rows', () => {
  it('shares one row by how many cards each hand holds', () => {
    expect(placeHands([3, 1, 0], 8)).toEqual([
      { row: 0, start: 1, end: 27 },
      { row: 0, start: 27, end: 44 },
      { row: 0, start: 44, end: HAND_COLUMNS + 1 }
    ]);
  });

  it('starts a new row when the next hand would not fit', () => {
    expect(placeHands([3, 3, 2], 5).map(({ row }) => row)).toEqual([0, 1, 1]);
    expect(placeHands([8], 5)).toEqual([{ row: 0, start: 1, end: HAND_COLUMNS + 1 }]);
  });
});

describe('holding a card', () => {
  it('fans a hand evenly and keeps a big one from turning too far', () => {
    expect(holdCard(0, 1)).toEqual({ off: 0, tilt: 0, dip: 0 });
    expect(holdCard(0, 3).tilt).toBe(-holdCard(2, 3).tilt);
    expect(holdCard(7, 8).tilt).toBeCloseTo(9);
  });
});

describe('the sentence over the hands', () => {
  const say = (rows: Parameters<typeof cards>, ...ids: string[]) =>
    handsSentence(dealHands(cards(...rows), ids.map(job)));

  it('sets the best town for one job against the best for the next', () => {
    expect(
      say(
        [
          ['Cheap', 1_000, 'A'],
          ['Dear', 1_200, 'B'],
          ['Dearer', 1_500, 'B']
        ],
        'A',
        'B'
      )
    ).toMatch(
      /^A job leaves the most: \$[\d,]+ a month in Cheap, \$200 more than B job in Dear\.$/
    );
  });

  it('compares the towns when only one job has any', () => {
    expect(
      say(
        [
          ['Cheap', 1_000, 'A'],
          ['Dear', 1_200, 'A']
        ],
        'A',
        'B'
      )
    ).toMatch(/^Cheap leaves the most for A job: \$[\d,]+ a month, \$200 more than Dear\.$/);
  });

  it('says so when jobs tie or have nothing to compare', () => {
    expect(
      say(
        [
          ['One', 1_000, 'A'],
          ['Two', 1_000, 'B']
        ],
        'A',
        'B'
      )
    ).toMatch(/come out even at/);
    expect(say([['Alone', 1_000, null]], 'A')).toMatch(/^Pick towns/);
    expect(say([['Unknown', null, 'A']], 'A')).toMatch(/^Pick towns/);
  });
});
