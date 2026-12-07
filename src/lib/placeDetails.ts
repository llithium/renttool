import type { CitySnapshot, LocalTax, LocalTaxPart, PlaceDetails } from '$lib/types';

/** Validators for place details that arrive from storage or the network. */

export function restoreCitySnapshot(value: unknown): CitySnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as Partial<CitySnapshot>;
  if (
    typeof snapshot.population !== 'number' ||
    !Number.isFinite(snapshot.population) ||
    snapshot.population <= 0 ||
    typeof snapshot.householdIncome !== 'number' ||
    !Number.isFinite(snapshot.householdIncome) ||
    snapshot.householdIncome <= 0 ||
    (snapshot.commuteMinutes != null &&
      (typeof snapshot.commuteMinutes !== 'number' ||
        !Number.isFinite(snapshot.commuteMinutes) ||
        snapshot.commuteMinutes < 0 ||
        snapshot.commuteMinutes > 300)) ||
    (snapshot.renterShare != null &&
      (typeof snapshot.renterShare !== 'number' ||
        !Number.isFinite(snapshot.renterShare) ||
        snapshot.renterShare < 0 ||
        snapshot.renterShare > 100)) ||
    (snapshot.rentalVacancy != null &&
      (typeof snapshot.rentalVacancy !== 'number' ||
        !Number.isFinite(snapshot.rentalVacancy) ||
        snapshot.rentalVacancy < 0 ||
        snapshot.rentalVacancy > 100))
  ) {
    return null;
  }
  return {
    population: snapshot.population,
    householdIncome: snapshot.householdIncome,
    commuteMinutes: snapshot.commuteMinutes ?? null,
    renterShare: snapshot.renterShare ?? null,
    rentalVacancy: snapshot.rentalVacancy ?? null
  };
}

function finiteRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1;
}

/** Validate stored local-tax rules; undefined means unknown, null means none. */
export function restoreLocalTax(value: unknown): LocalTax | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Partial<LocalTax>;
  if (
    !Array.isArray(record.labels) ||
    record.labels.length > 6 ||
    !record.labels.every((label) => typeof label === 'string' && label.length <= 120) ||
    !Array.isArray(record.parts) ||
    record.parts.length > 6
  )
    return undefined;
  const parts: LocalTaxPart[] = [];
  for (const raw of record.parts) {
    if (!raw || typeof raw !== 'object') return undefined;
    const part = raw as LocalTaxPart;
    const next: LocalTaxPart = {};
    if (part.base === 'wages' || part.base === 'taxable') next.base = part.base;
    if (part.rate != null) {
      if (!finiteRate(part.rate)) return undefined;
      next.rate = part.rate;
    }
    if (part.stateTaxShare != null) {
      if (!finiteRate(part.stateTaxShare)) return undefined;
      next.stateTaxShare = part.stateTaxShare;
    }
    if (part.annual != null) {
      if (
        typeof part.annual !== 'number' ||
        !Number.isFinite(part.annual) ||
        part.annual < 0 ||
        part.annual > 10_000
      )
        return undefined;
      next.annual = part.annual;
    }
    if (part.brackets != null) {
      if (
        !Array.isArray(part.brackets) ||
        part.brackets.length > 10 ||
        !part.brackets.every(
          (bracket) =>
            Array.isArray(bracket) &&
            bracket.length === 2 &&
            typeof bracket[0] === 'number' &&
            Number.isFinite(bracket[0]) &&
            bracket[0] >= 0 &&
            finiteRate(bracket[1])
        )
      )
        return undefined;
      next.brackets = part.brackets.map(([lower, rate]) => [lower, rate]);
    }
    parts.push(next);
  }
  return { labels: [...record.labels], parts };
}

/** A BEA price level (US = 100) inside a plausible range, else null. */
export function restorePriceIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 30 && value < 300
    ? value
    : null;
}

/** Place details from an /api/place response or a stored record. */
export function restorePlaceDetails(value: unknown): PlaceDetails | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const priceIndex = restorePriceIndex(record.priceIndex);
  return {
    citySnapshot: restoreCitySnapshot(record.citySnapshot),
    localTax: restoreLocalTax(record.localTax) ?? null,
    priceIndex,
    priceArea:
      priceIndex != null && typeof record.priceArea === 'string'
        ? record.priceArea.slice(0, 120)
        : null
  };
}
