import { describe, expect, it } from 'vitest';
import { analyzeComparison } from './decision';
import { city } from '../../../tests/fixtures/city';

function entry(name: string, salary: number, r1: number | null) {
  return { city: city(name, r1), salary };
}

describe('comparison decision', () => {
  it('keeps different demographic values neutral while ranking affordability', () => {
    const snapshot = {
      population: 100000,
      householdIncome: 60000,
      commuteMinutes: 25,
      renterShare: 40,
      rentalVacancy: 5
    };
    const view = analyzeComparison([
      { city: { ...city('Alpha, TX', 1000), citySnapshot: snapshot }, salary: 80000 },
      {
        city: {
          ...city('Beta, TX', 1500),
          citySnapshot: { ...snapshot, householdIncome: 90000, renterShare: 60 }
        },
        salary: 80000
      }
    ]);
    for (const entry of view.entries) {
      expect(entry.metrics.income.tone).toBeNull();
      expect(entry.metrics.renters.tone).toBeNull();
    }
    expect(view.entries[0].metrics.rent1.tone).toBe('best');
  });
  it('ranks selected housing using independent entered paychecks and personal goals', () => {
    const alpha = {
      city: { ...city('Alpha, TX', 1200), r2: 2000 },
      salary: 80000,
      actualTakeHomeMonthly: 4000
    };
    const beta = {
      city: { ...city('Beta, TX', 1000), r2: 2400 },
      salary: 80000,
      actualTakeHomeMonthly: 4500
    };
    const view = analyzeComparison([alpha, beta], {
      housing: 'shared-2br',
      monthlyExpenses: 1000,
      monthlySavings: 500
    });
    expect(view.entries[0].rent.amount).toBe(1000);
    expect(view.entries[0].metrics.after.number).toBe(1500);
    expect(view.briefs.rent.leaders[0].city.name).toBe('Alpha, TX');
    expect(view.briefs.afterRent.leaders[0].city.name).toBe('Beta, TX');
    expect(view.affordabilityMetrics.find((metric) => metric.key === 'after')?.label).toContain(
      'savings'
    );
  });
  it('excludes missing facts from ranking while displaying genuine zero values', () => {
    const missing = city('Missing, ZZ', 1200);
    const zero = city('Zero, ZZ', 1200);
    missing.citySnapshot = {
      population: 100000,
      householdIncome: 60000,
      commuteMinutes: null,
      renterShare: null,
      rentalVacancy: null
    };
    zero.citySnapshot = {
      population: 100000,
      householdIncome: 60000,
      commuteMinutes: 0,
      renterShare: 0,
      rentalVacancy: 0
    };
    const view = analyzeComparison([
      { city: missing, salary: 80000 },
      { city: zero, salary: 80000 }
    ]);
    for (const key of ['commute', 'renters', 'vacancy'] as const) {
      expect(view.entries[0].metrics[key]).toMatchObject({ number: null, value: '—', tone: null });
      expect(view.entries[1].metrics[key]).toMatchObject({ number: 0, tone: null });
    }
    expect(view.entries[1].metrics.commute.value).toBe('0 min');
    expect(view.entries[1].metrics.vacancy.value).toBe('0%');
  });

  it('turns numeric city salary entries into a complete decision view', () => {
    const view = analyzeComparison([entry('Alpha, ZZ', 80_000, 1_200)]);
    const result = view.entries[0];

    expect(result.metrics.rent1.value).toBe('$1,200/mo');
    expect(result.metrics.rent1.number).toBe(1_200);
    expect(result.rent.metricLabel).toBe('Estimated median 1BR rent');
    expect(result.rentProvenance).toBe('Alpha, ZZ · June 2026');
    expect(result.taxContext).toBe('varies');
    expect(result.rentBudget.value).toBe('$2,000/mo');
    expect(result.fit.label).toBe('$800 under budget');
    expect(view.briefs.afterRent.leaders.map((leader) => leader.city.name)).toEqual(['Alpha, ZZ']);
  });

  it('marks an over-budget rent as a bad fit', () => {
    const view = analyzeComparison([entry('Expensive, ZZ', 60_000, 2_000)]);

    expect(view.entries[0].fit).toEqual({ label: '$500 over budget', tone: 'bad' });
  });

  it('excludes unavailable rent from rent decisions and returns all tied leaders', () => {
    const view = analyzeComparison([
      entry('Alpha, ZZ', 80_000, 1_200),
      entry('Beta, ZZ', 80_000, 1_200),
      entry('Gamma, ZZ', 80_000, null)
    ]);

    expect(view.briefs.rent.eligibleCount).toBe(2);
    expect(view.briefs.rent.status).toBe('tie');
    expect(view.briefs.rent.leaders.map((leader) => leader.city.name)).toEqual([
      'Alpha, ZZ',
      'Beta, ZZ'
    ]);
    expect(view.entries[2].metrics.rent1.value).toBe('—');
  });

  it('ranks available metric values even when another entry is missing one', () => {
    const view = analyzeComparison([
      entry('Alpha, ZZ', 80_000, 1_200),
      entry('Beta, ZZ', 80_000, 1_500),
      entry('Gamma, ZZ', 80_000, null)
    ]);

    expect(view.entries[0].metrics.rent1.tone).toBe('best');
    expect(view.entries[0].metrics.rent1.toneLabel).toBe('Lowest');
    expect(view.entries[1].metrics.rent1.tone).toBe('worst');
    expect(view.entries[1].metrics.rent1.toneLabel).toBe('Highest');
    expect(view.entries[2].metrics.rent1.tone).toBeNull();
  });

  it('returns take-home and after-rent decisions with their own eligibility', () => {
    const view = analyzeComparison([
      entry('Alpha, ZZ', 80_000, 1_200),
      entry('Beta, ZZ', 80_000, null)
    ]);

    expect(view.briefs.afterRent.status).toBe('decided');
    expect(view.briefs.afterRent.eligibleCount).toBe(1);
    expect(view.briefs.afterRent.leaders.map((leader) => leader.city.name)).toEqual(['Alpha, ZZ']);
    expect(view.briefs.takeHome.status).toBe('tie');
    expect(view.briefs.takeHome.leaders.map((leader) => leader.city.name)).toEqual([
      'Alpha, ZZ',
      'Beta, ZZ'
    ]);
  });

  it('reports when no city is eligible for a rent decision', () => {
    const view = analyzeComparison([entry('Gamma, ZZ', 80_000, null)]);

    expect(view.briefs.rent.status).toBe('not-enough-data');
    expect(view.briefs.rent.leaders).toEqual([]);
    expect(view.briefs.rent.detail).toContain('rent estimates');
  });

  it('treats non-finite salaries as missing decision values', () => {
    const view = analyzeComparison([entry('Gamma, ZZ', Number.NaN, 1_200)]);

    expect(view.briefs.takeHome.status).toBe('not-enough-data');
    expect(view.briefs.takeHome.leaders).toEqual([]);
    expect(view.entries[0].metrics.salary.value).toBe('—');
  });
  it('compares everyday prices and what is left after rent at local prices', () => {
    const view = analyzeComparison([
      { city: { ...city('Cheap, TX', 1000), priceIndex: 95 }, salary: 80000 },
      { city: { ...city('Pricey, CA', 1000), priceIndex: 112.4 }, salary: 80000 }
    ]);
    const [cheap, pricey] = view.entries;
    expect(cheap.metrics.prices.value).toBe('5% below');
    expect(pricey.metrics.prices.value).toBe('12% above');
    expect(cheap.metrics.prices.tone).toBe('best');
    const after = cheap.metrics.after.number!;
    expect(cheap.metrics.afterAtPrices.number).toBe(Math.round((after * 100) / 95));
    expect(cheap.metrics.afterAtPrices.tone).toBe('best');
    expect(view.affordabilityMetrics.map((metric) => metric.key)).toContain('afterAtPrices');
    expect(view.affordabilityMetrics.find((metric) => metric.key === 'afterAtPrices')?.label).toBe(
      'Take-home after 1BR, adjusted for local prices'
    );
  });
  it('leaves price rows out when no place has price data', () => {
    const view = analyzeComparison([
      entry('Alpha, TX', 80000, 1000),
      entry('Beta, TX', 80000, 1200)
    ]);
    const keys = view.affordabilityMetrics.map((metric) => metric.key);
    expect(keys).not.toContain('prices');
    expect(keys).not.toContain('afterAtPrices');
  });
});
