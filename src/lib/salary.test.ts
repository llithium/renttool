import { describe, expect, it } from 'vitest';
import {
  formatSalaryInput,
  normalizeSalary,
  parseSalaryInput,
  sanitizeSalaryInput,
  showSalaryDraft
} from './salary';

describe('salary input', () => {
  it('treats short values as thousands', () => {
    expect(parseSalaryInput('63')).toBe(63_000);
    expect(formatSalaryInput('63')).toBe('63,000');
  });

  it('does not expand full salary values', () => {
    expect(parseSalaryInput('63,000')).toBe(63_000);
    expect(formatSalaryInput('63000')).toBe('63,000');
  });

  it('sanitizes pasted and typed input', () => {
    expect(sanitizeSalaryInput(' $63k / year ')).toBe('63');
    expect(parseSalaryInput('USD 72.5k')).toBe(725_000);
    expect(parseSalaryInput('no salary')).toBeNull();
  });

  it('normalizes before validating committed salaries', () => {
    expect(normalizeSalary(0.1)).toBeNull();
    expect(normalizeSalary(63_000.4)).toBe(63_000);
    expect(normalizeSalary(Infinity)).toBeNull();
  });
});

describe('showSalaryDraft', () => {
  function field(value: string, caret = value.length) {
    const doc = { activeElement: null as unknown };
    const input = {
      value,
      selectionStart: caret,
      ownerDocument: doc,
      caret: -1,
      setSelectionRange(start: number) {
        this.caret = start;
      }
    };
    doc.activeElement = input;
    return input;
  }

  it('drops letters and leading zeros from the field', () => {
    const letters = field('60,000s');
    showSalaryDraft(letters as unknown as HTMLInputElement, '60,000');
    expect(letters.value).toBe('60,000');

    const zeros = field('000');
    showSalaryDraft(zeros as unknown as HTMLInputElement, '0');
    expect(zeros.value).toBe('0');
  });

  it('keeps the caret after the same digit', () => {
    const input = field('6x0,000', 2);
    showSalaryDraft(input as unknown as HTMLInputElement, '60,000');
    expect(input.caret).toBe(1);
  });

  it('leaves a field that already matches alone', () => {
    const input = field('60,000', 2);
    showSalaryDraft(input as unknown as HTMLInputElement, '60,000');
    expect(input.caret).toBe(-1);
  });
});
