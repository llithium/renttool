import { describe, expect, it } from 'vitest';
import {
  computeBudget,
  federalTax,
  ficaTax,
  localTax,
  salaryForRent,
  stateTax,
  taxNote
} from './budget';

describe('budget math', () => {
  it('applies federal brackets progressively', () => {
    expect(federalTax(16_600)).toBe(0);
    expect(federalTax(29_400)).toBeCloseTo(1_280);
    expect(federalTax(68_625)).toBeCloseTo(5_987);
  });

  it('caps Social Security and adds additional Medicare', () => {
    expect(ficaTax(100_000)).toBeCloseTo(7_650);
    expect(ficaTax(250_000)).toBeCloseTo(192_300 * 0.062 + 250_000 * 0.0145 + 50_000 * 0.009);
  });

  it('uses real state brackets instead of a flat rate', () => {
    // California 2026: $5,540 deduction, $153 credit, 1%–9.3% through $72,724 taxable.
    const low = computeBudget(50_000, { state: 'CA' });
    const high = computeBudget(200_000, { state: 'CA' });
    expect(low.stateRate).toBeLessThan(0.03);
    expect(high.stateRate).toBeGreaterThan(0.07);
    expect(stateTax(50_000, 'CA')).toBeCloseTo(
      110.79 + 303.7 + 607.52 + (44_460 - 41_452) * 0.06 - 153,
      0
    );
    expect(stateTax(80_000, 'TX')).toBe(0);
    expect(stateTax(80_000, 'WA')).toBe(0);
  });

  it('applies local taxes from a place profile', () => {
    const nyc = computeBudget(100_000, {
      name: 'New York, NY',
      state: 'NY',
      localTax: {
        labels: ['New York City income tax'],
        parts: [
          {
            brackets: [
              [0, 0.03078],
              [12_000, 0.03762],
              [25_000, 0.03819],
              [50_000, 0.03876]
            ],
            base: 'taxable'
          }
        ]
      }
    });
    // NY taxable income is $92,000 after the $8,000 standard deduction.
    const expected = 12_000 * 0.03078 + 13_000 * 0.03762 + 25_000 * 0.03819 + 42_000 * 0.03876;
    expect(nyc.localMonthly * 12).toBeCloseTo(expected, 2);
    expect(nyc.localTaxModeled).toBe(true);
    expect(nyc.localTaxLabels).toEqual(['New York City income tax']);

    const columbus = computeBudget(60_000, {
      state: 'OH',
      localTax: { labels: ['Columbus municipal income tax'], parts: [{ rate: 0.025 }] }
    });
    expect(columbus.localMonthly * 12).toBeCloseTo(1_500, 5);

    const yonkers = localTax(100_000, 'NY', {
      labels: ['Yonkers resident surcharge'],
      parts: [{ stateTaxShare: 0.1675 }]
    });
    expect(yonkers).toBeCloseTo(stateTax(100_000, 'NY') * 0.1675, 5);

    const portland = localTax(100_000, 'OR', {
      labels: ['Metro supportive housing tax'],
      parts: [{ brackets: [[125_000, 0.01]], base: 'taxable' }]
    });
    expect(portland).toBe(0);
  });

  it('marks unknown local tax as unmodeled only where local taxes exist', () => {
    expect(computeBudget(100_000, { name: 'Buffalo, NY', state: 'NY' }).localTaxModeled).toBe(
      false
    );
    expect(computeBudget(100_000, { name: 'Austin, TX', state: 'TX' }).localTaxModeled).toBe(true);
    expect(
      computeBudget(100_000, { name: 'Buffalo, NY', state: 'NY', localTax: null }).localTaxModeled
    ).toBe(true);
  });

  it('describes state and local taxes in one note', () => {
    expect(taxNote('CA')).toBe('CA 1%–13.3%');
    expect(taxNote('PA', { labels: ['Philadelphia earned income tax'], parts: [] })).toBe(
      '3.07% flat (PA) + Philadelphia earned income tax'
    );
    expect(taxNote('TX')).toBe('None (TX has no income tax on wages)');
    expect(taxNote('ZZ')).toBe('varies');
  });

  it('converts rent to the salary implied by the 30 percent rule', () => {
    expect(salaryForRent(2_000)).toBe(80_000);
  });
});
