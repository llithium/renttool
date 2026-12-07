import { describe, expect, it } from 'vitest';
import { computeBudget } from '$lib/budget';
import { city } from '../../../tests/fixtures/city';
import { analyzeSalaryEquivalence } from './salaryEquivalence';

function entry(name: string, salary: number, r1: number | null) {
  return { city: city(name, r1), salary };
}

describe('salary equivalence', () => {
  it('solves modeled salaries against an entered reference paycheck with shared housing and goals', () => {
    const inputs = [
      { ...entry('Austin, TX', 80000, 1200), actualTakeHomeMonthly: 4000 },
      entry('Dallas, TX', 90000, 1500)
    ];
    const options = { housing: 'shared-2br', monthlyExpenses: 1000, monthlySavings: 500 } as const;
    const view = analyzeSalaryEquivalence(inputs, 'Austin, TX', options);
    expect(view.targetMonthly).toBe(1750);
    expect(view.usesActualReference).toBe(true);
    const salary = view.entries[1].requiredSalary!;
    const available = (value: number) =>
      computeBudget(value, inputs[1].city).takeHomeMonthly - inputs[1].city.r2! / 2 - 1500;
    expect(available(salary)).toBeGreaterThanOrEqual(1750);
    expect(available(salary - 1)).toBeLessThan(1750);
  });
  it('uses the committed salary exactly for the reference entry', () => {
    const view = analyzeSalaryEquivalence(
      [entry('Alpha, ZZ', 80_000, 1_200), entry('Beta, ZZ', 90_000, 1_500)],
      'alpha, zz'
    );

    expect(view.referenceName).toBe('Alpha, ZZ');
    expect(view.entries[0]).toMatchObject({
      isReference: true,
      committedSalary: 80_000,
      requiredSalary: 80_000,
      requiredSalaryValue: '$80,000'
    });
  });

  it('matches salary when rent and modeled taxes are identical', () => {
    const view = analyzeSalaryEquivalence(
      [entry('Austin, TX', 80_000, 1_200), entry('Dallas, TX', 90_000, 1_200)],
      'Austin, TX'
    );

    expect(view.entries[1].requiredSalary).toBe(80_000);
  });

  it('requires more salary for higher rent', () => {
    const view = analyzeSalaryEquivalence(
      [entry('Austin, TX', 80_000, 1_200), entry('Dallas, TX', 80_000, 1_500)],
      'Austin, TX'
    );

    expect(view.entries[1].requiredSalary).toBeGreaterThan(80_000);
  });

  it('reflects modeled state and local tax differences', () => {
    const view = analyzeSalaryEquivalence(
      [entry('Tampa, FL', 80_000, 1_200), entry('New York, NY', 80_000, 1_200)],
      'Tampa, FL'
    );

    expect(view.entries[1].requiredSalary).toBeGreaterThan(80_000);
  });

  it('finds the minimum whole-dollar salary that reaches the target', () => {
    const inputs = [entry('Austin, TX', 80_000, 1_200), entry('Dallas, TX', 82_000, 1_300)];
    const view = analyzeSalaryEquivalence(inputs, 'Austin, TX');
    const result = view.entries[1].requiredSalary;
    const target = view.targetMonthly;

    expect(result).not.toBeNull();
    expect(target).not.toBeNull();
    if (result == null || target == null) throw new Error('Expected a solvable salary.');
    expect(
      computeBudget(result, inputs[1].city).takeHomeMonthly - inputs[1].city.r1!
    ).toBeGreaterThanOrEqual(target);
    expect(
      computeBudget(result - 1, inputs[1].city).takeHomeMonthly - inputs[1].city.r1!
    ).toBeLessThan(target);
  });

  it('falls back to the first entry when the requested reference was removed', () => {
    const view = analyzeSalaryEquivalence(
      [entry('Alpha, ZZ', 80_000, 1_200), entry('Beta, ZZ', 90_000, 1_500)],
      'Deleted, ZZ'
    );

    expect(view.referenceName).toBe('Alpha, ZZ');
    expect(view.entries[0].isReference).toBe(true);
  });

  it('returns explicit unavailable values for missing or unreachable data', () => {
    const missingReferenceRent = analyzeSalaryEquivalence([
      entry('Alpha, ZZ', 80_000, null),
      entry('Beta, ZZ', 90_000, 1_500)
    ]);
    const missingTargetRent = analyzeSalaryEquivalence([
      entry('Alpha, ZZ', 80_000, 1_200),
      entry('Beta, ZZ', 90_000, null)
    ]);
    const nonfiniteReference = analyzeSalaryEquivalence([
      entry('Alpha, ZZ', Number.NaN, 1_200),
      entry('Beta, ZZ', 90_000, 1_500)
    ]);
    const unreachable = analyzeSalaryEquivalence([
      entry('Alpha, ZZ', 10_000_000, 1),
      entry('Beta, ZZ', 90_000, 2_000_000)
    ]);
    const empty = analyzeSalaryEquivalence([]);

    expect(missingReferenceRent.entries[0].unavailableReason).toBe(
      'The reference 1BR rent is unavailable.'
    );
    expect(missingTargetRent.entries[1].unavailableReason).toBe(
      'The target city’s 1BR rent is unavailable.'
    );
    expect(nonfiniteReference.entries[0].unavailableReason).toBe(
      'The reference salary is unavailable.'
    );
    expect(unreachable.entries[1].unavailableReason).toBe(
      'No salary up to the modeled maximum reaches this spending room.'
    );
    expect(empty).toMatchObject({
      referenceName: null,
      targetMonthly: null,
      targetMonthlyValue: '—',
      entries: []
    });
    for (const result of [
      missingReferenceRent,
      missingTargetRent,
      nonfiniteReference,
      unreachable
    ]) {
      expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity|\$0/);
    }
  });
});

it('accounts for each city’s expenses when matching spending room', () => {
  const base = entry('Same, TX', 80000, 1000);
  const view = analyzeSalaryEquivalence(
    [base, { ...entry('Other, TX', 80000, 1000), monthlyExpenses: 2000 }],
    null,
    { housing: '1br', monthlyExpenses: 1000, monthlySavings: 500 }
  );
  expect(view.entries[1].requiredSalary).toBeGreaterThan(80000);
});

it('scales the leftover target by everyday price levels when both are known', () => {
  const cheap = { ...city('Cheap, TX', 1_200), priceIndex: 90 };
  const pricey = { ...city('Pricey, TX', 1_200), priceIndex: 110 };
  const plain = analyzeSalaryEquivalence([
    { city: city('Cheap, TX', 1_200), salary: 80_000 },
    { city: city('Pricey, TX', 1_200), salary: 80_000 }
  ]);
  const view = analyzeSalaryEquivalence([
    { city: cheap, salary: 80_000 },
    { city: pricey, salary: 80_000 }
  ]);
  expect(plain.adjustsForPrices).toBe(false);
  expect(view.adjustsForPrices).toBe(true);
  expect(plain.entries[1].requiredSalary).toBe(80_000);
  const target = view.targetMonthly!;
  const leftover = (salary: number) => computeBudget(salary, pricey).takeHomeMonthly - 1_200;
  const required = view.entries[1].requiredSalary!;
  expect(leftover(required)).toBeGreaterThanOrEqual((target * 110) / 90);
  expect(leftover(required - 1)).toBeLessThan((target * 110) / 90);
});
