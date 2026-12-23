import { describe, expect, it } from 'vitest';
import { analyzeComparison } from './decision';
import {
  driveSentence,
  faceOff,
  hourSentence,
  leftPerHour,
  powerSentence,
  pricesText,
  rankCards,
  type TableCard
} from './cardTable';
import { DEFAULT_PLANNING_OPTIONS } from '$lib/planning';
import type { City } from '$lib/types';

function city(name: string, r1: number | null): City {
  return {
    name: `${name}, TX`,
    city: name,
    state: 'TX',
    r1,
    r2: r1 == null ? null : r1 * 1.3,
    yoy: null,
    tax: '',
    pop: null,
    populationSource: null,
    citySnapshot: null,
    source: r1 == null ? 'none' : 'apartment-list',
    rentMetric: r1 == null ? 'unknown' : 'estimated-median',
    rentArea: '',
    rentYear: ''
  };
}

const JOB = { id: 'job', title: 'Alpha job' };
type Row = [name: string, rent: number | null, salary: number, drive?: number];

function cards(...rows: Row[]): TableCard[] {
  const inputs = rows.map(([name, rent, salary]) => ({ city: city(name, rent), salary }));
  return analyzeComparison(inputs).entries.map((view, index) => {
    const drive = rows[index][3];
    return {
      view,
      input: inputs[index],
      job: drive == null ? null : JOB,
      driveMinutes: drive ?? null
    };
  });
}

const names = (list: { name: string }[]) => list.map(({ name }) => name.replace(', TX', ''));

describe('ranking the cards', () => {
  const table = cards(
    ['Alpha', 1_500, 60_000, 20],
    ['Beta', 1_000, 60_000],
    ['Gamma', null, 60_000]
  );

  it('puts the best first and cities with no figure last', () => {
    expect(names(rankCards(table, 'afterRent'))).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(names(rankCards(table, 'rent'))).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(names(rankCards(table, 'drive'))[0]).toBe('Alpha');
  });

  it('keeps bar heights true to the figures', () => {
    const [low, high, unknown] = rankCards(table, 'rent');
    expect(high.share).toBe(1);
    expect(low.share).toBeCloseTo(2 / 3);
    expect(low.leads).toBe(true);
    expect(unknown).toMatchObject({ share: 0, leads: false, label: 'No estimate' });
  });

  it('gives a city that leaves nothing no height', () => {
    const [, short] = rankCards(
      cards(['Alpha', 1_000, 60_000], ['Beta', 9_000, 30_000]),
      'afterRent'
    );
    expect(short.value).toBeLessThan(0);
    expect(short.share).toBe(0);
  });
});

describe('the shortest drive', () => {
  it('names the leader, a tie, or what to do', () => {
    const say = (...rows: Row[]) => driveSentence(rankCards(cards(...rows), 'drive'));
    expect(say(['Alpha', 1_000, 60_000, 24], ['Beta', 1_000, 60_000, 18])).toBe(
      'Beta has the shortest drive: 18 min, 6 min less than Alpha.'
    );
    expect(say(['Alpha', 1_000, 60_000, 18], ['Beta', 1_000, 60_000, 18])).toBe(
      'Alpha and Beta tie for the shortest drive at 18 min.'
    );
    expect(say(['Alpha', 1_000, 60_000])).toMatch(/^Pick towns/);
  });
});

describe('what is left for each hour', () => {
  it('spreads the money left over the work and the drive both ways', () => {
    const [card] = cards(['Alpha', 1_000, 60_000, 30]);
    // Eight hours and an hour of driving, five days a week.
    const hours = (9 * 5 * 52) / 12;
    expect(leftPerHour(card)).toBeCloseTo(card.view.metrics.after.number! / hours, 2);
  });

  it('lets a short drive beat a little more money', () => {
    const table = cards(
      ['Alpha', 1_000, 60_000, 45],
      ['Beta', 1_050, 60_000, 10],
      ['Gamma', 900, 60_000],
      ['Delta', null, 60_000, 5]
    );
    expect(names(rankCards(table, 'afterRent'))[0]).toBe('Gamma');
    const ranked = rankCards(table, 'hour');
    expect(names(ranked)).toEqual(['Beta', 'Alpha', 'Gamma', 'Delta']);
    expect(ranked.slice(2).map((card) => card.label)).toEqual(['No job', 'No estimate']);
    expect(hourSentence(ranked)).toMatch(
      /^Beta leaves the most for your time: \$\d+\.\d\d an hour, \$\d+\.\d\d more than Alpha\.$/
    );
  });

  it('names a tie, or what to do', () => {
    const say = (...rows: Row[]) => hourSentence(rankCards(cards(...rows), 'hour'));
    expect(say(['Alpha', 1_000, 60_000, 18], ['Beta', 1_000, 60_000, 18])).toMatch(
      /^Alpha and Beta tie for your time at /
    );
    expect(say(['Alpha', 1_000, 60_000])).toMatch(/^Pick towns/);
  });
});

describe('buying power', () => {
  const priced = (...rows: [name: string, rent: number, index: number | null][]) => {
    const inputs = rows.map(([name, rent, priceIndex]) => ({
      city: { ...city(name, rent), priceIndex },
      salary: 60_000
    }));
    const table = analyzeComparison(inputs).entries.map((view, index) => ({
      view,
      input: inputs[index],
      job: null,
      driveMinutes: null
    }));
    return rankCards(table, 'power');
  };

  it('lets low prices beat a little more money', () => {
    const ranked = priced(['Alpha', 1_000, 110], ['Beta', 1_050, 90], ['Gamma', 900, null]);
    expect(names(ranked)).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(ranked[2].label).toBe('No estimate');
    expect(powerSentence(ranked)).toMatch(
      /^Your money goes furthest in Beta: \$\d,\d{3} a month, \$\d+ more than Alpha\.$/
    );
  });

  it('names a tie, or what to do', () => {
    expect(powerSentence(priced(['Alpha', 1_000, 100], ['Beta', 1_000, 100]))).toMatch(
      /^Your money goes equally far in Alpha and Beta: /
    );
    expect(powerSentence(priced(['Alpha', 1_000, null]))).toMatch(/^Add cities/);
  });

  it('reads prices against the US average', () => {
    expect([96.6, 100.2, 112].map(pricesText)).toEqual([
      '3% below average',
      'US average',
      '12% above average'
    ]);
  });
});

describe('two cards side by side', () => {
  const compare = (...rows: [Row, Row]) => {
    const [a, b] = cards(...rows);
    return faceOff([a, b], DEFAULT_PLANNING_OPTIONS, '1-bed rent');
  };

  it('says who leaves more, and what the other would have to pay', () => {
    const result = compare(['Alpha', 1_500, 60_000], ['Beta', 1_000, 60_000]);
    expect(result.headline).toBe('Beta leaves you $500 more a month than Alpha');
    expect(result.match).toMatch(/^An offer of \$6\d,\d{3} in Alpha would come out even\.$/);
    expect(result.rows.find((row) => row.label === '1-bed rent')?.better).toBe(1);
    expect(result.rows.find((row) => row.label === 'Salary, per year')?.better).toBeNull();
    expect(result.rows.some((row) => row.label === 'Drive to the job')).toBe(false);
  });

  it('asks for no other offer between towns that share a job', () => {
    const result = compare(['Alpha', 1_500, 60_000, 10], ['Beta', 1_000, 60_000, 30]);
    expect(result.match).toBeNull();
    expect(result.rows.find((row) => row.label === 'Drive to the job')).toMatchObject({
      values: ['10 min', '30 min'],
      better: 0
    });
  });

  it('is plain about ties and missing rent', () => {
    expect(compare(['Alpha', 1_000, 60_000], ['Beta', 1_000, 60_000]).headline).toBe(
      'Alpha and Beta leave you the same after rent'
    );
    expect(compare(['Alpha', 1_000, 60_000], ['Beta', null, 60_000]).headline).toBe(
      "There's no rent estimate for Beta yet"
    );
  });
});
