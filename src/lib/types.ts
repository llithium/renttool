/** Source of the rent figures currently shown for a city. */
export type RentSource = 'apartment-list' | 'census-acs' | 'hud-fmr' | 'none';

/** What the rent number represents. Sources are not directly interchangeable. */
export type RentMetric = 'estimated-median' | 'census-adjusted' | 'fair-market-rent' | 'unknown';

/** One piece of a local income tax. `base` picks gross wages or state taxable income. */
export interface LocalTaxPart {
  /** Flat share of the base. */
  rate?: number;
  /** Marginal rates as [lower bound, rate]; income below the first bound is untaxed. */
  brackets?: [number, number][];
  /** Share of the state income tax (Yonkers-style surcharge). */
  stateTaxShare?: number;
  /** Fixed yearly amount, e.g. an occupational privilege tax. */
  annual?: number;
  base?: 'wages' | 'taxable';
}

/** Local (county, city, district) income taxes that apply to residents of a place. */
export interface LocalTax {
  labels: string[];
  parts: LocalTaxPart[];
}

/** Structured city-level facts from a dated ACS 5-year release. */
export interface CitySnapshot {
  population: number;
  householdIncome: number;
  commuteMinutes: number | null;
  renterShare: number | null;
  rentalVacancy: number | null;
}

/** A city record: curated context merged with bundled rent figures. */
export interface City {
  /** Canonical "City, ST" key. */
  name: string;
  city: string;
  state: string;
  /** 1BR rent, monthly USD; interpreted according to rentMetric. */
  r1: number | null;
  /** 2BR rent, monthly USD; interpreted according to rentMetric. */
  r2: number | null;
  /** 1BR year-over-year change, percent. null = unknown. */
  yoy: number | null;
  /** State/local income-tax note. */
  tax: string;
  /** Place population estimate when available. */
  pop: number | null;
  /** Provider for the population estimate. */
  populationSource: 'acs' | 'apartment-list' | 'simplemaps' | null;
  /** Structured, bundled ACS place facts. */
  citySnapshot: CitySnapshot | null;
  /** Local income taxes for residents. null = none; undefined = not known for this place. */
  localTax?: LocalTax | null;
  /** BEA price level for everything except housing, US average = 100. */
  priceIndex?: number | null;
  /** The metro area (or state nonmetro portion) the price level describes. */
  priceArea?: string | null;
  lat?: number;
  lng?: number;
  /** Where r1/r2/yoy came from. */
  source: RentSource;
  /** Statistical meaning, geography, and vintage of the rent figures. */
  rentMetric: RentMetric;
  rentArea: string;
  rentYear: string;
}

/** Autocomplete suggestion returned by /api/city-suggest or the local seed index. */
export interface CitySuggestion {
  label: string; // "City, ST"
  city: string;
  state: string;
  /** Remote suggestions include coordinates; bundled seed matches may not. */
  lat?: number;
  lng?: number;
}

/** One credited photo per city, resolved from the checked-in manifest. */
interface CityImageBase {
  id: string;
  url: string;
  alt: string;
  photoUrl: string;
  photographerName: string;
  photographerUrl: string;
  sourceUrl: string;
  /** Vertical focal point (0–100%) when a wide crop needs adjustment. */
  focusY?: number;
}

export type CityImage = CityImageBase &
  (
    | { source: 'unsplash' }
    | {
        source: 'wikimedia';
        title: string;
        licenseName: string;
        licenseUrl: string;
        articleUrl: string;
        width: number;
        height: number;
      }
  );

/** A nearby place returned by /api/nearby (bundled SimpleMaps places). */
export interface NearbyPlace {
  label: string; // "City, ST"
  city: string;
  state: string;
  lat: number;
  lng: number;
  miles: number;
  /** Urban-population estimate from the bundled places dataset. */
  pop: number | null;
}

/** Result of resolving rent and place data for an off-list city. */
export interface LookupResult {
  r1: number | null;
  r2: number | null;
  yoy: number | null;
  source: RentSource;
  rentMetric: RentMetric;
  rentArea: string;
  rentYear: string;
  lat?: number;
  lng?: number;
  /** Place details from the bundled Census, BEA and local-tax profile, when found. */
  profile?: PlaceDetails;
}

/** Census facts, price level and local taxes for a place outside the rent snapshot. */
export interface PlaceDetails {
  citySnapshot: CitySnapshot | null;
  localTax: LocalTax | null;
  priceIndex: number | null;
  priceArea: string | null;
}

/** One cell in a StatGrid: a figure with its label and an optional colour cue. */
export interface Stat {
  label: string;
  value: string;
  tone?: 'up' | 'down';
}

/** Computed rent budget for a salary, with an estimated take-home breakdown. */
export interface Budget {
  grossMonthly: number;
  maxRent: number; // 30% rule
  comfyRent: number; // 25% rule
  takeHomeMonthly: number; // after federal + FICA + state + modeled local tax
  federalMonthly: number; // federal income tax
  ficaMonthly: number; // Social Security + Medicare
  stateMonthly: number; // state income tax
  stateRate: number; // effective state rate (state tax / gross)
  localMonthly: number; // modeled city/county income tax
  localRate: number; // effective local rate (local tax / gross)
  localTaxModeled: boolean; // false means a possible local tax is not included
  localTaxLabels: string[]; // what the local tax line is made of
  effRate: number; // total tax / gross, for the summary label
}
