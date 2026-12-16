import { describe, expect, it } from 'vitest';
import {
  commuteFromSearch,
  commuteSearchRadius,
  isLocation,
  matchesCommute,
  parseAddresses,
  parseCommuteTown,
  parseDurations,
  sortByBalance,
  writeCommuteSearch
} from './commute';

describe('commute filtering', () => {
  it('rounds up route times, preserves missing routes, and applies an inclusive limit', () => {
    expect(parseDurations({ code: 'Ok', durations: [[0], [1800], [1801], [null]] }, 4)).toEqual([
      0,
      30,
      31,
      null
    ]);
    const filter = { minutes: { close: 0, boundary: 30, far: 31, unknown: null }, maximum: 30 };
    expect(
      ['close', 'boundary', 'far', 'unknown', 'missing'].filter((label) =>
        matchesCommute(label, filter)
      )
    ).toEqual(['close', 'boundary']);
    expect(matchesCommute('unknown', null)).toBe(true);
  });
  it.each([
    null,
    { code: 'NoRoute' },
    { code: 'Ok', durations: [[-1]] },
    { code: 'Ok', durations: [['20']] },
    { code: 'Ok', durations: [] },
    { code: 'Ok', durations: [[1, 2]] }
  ])('rejects invalid route tables: %j', (body) => {
    expect(parseDurations(body, 1)).toBeNull();
  });
  it('validates coordinates without coercing strings', () => {
    expect(isLocation({ lat: 0, lng: 0 })).toBe(true);
    for (const input of [
      null,
      { lat: '41', lng: 0 },
      { lat: NaN, lng: 0 },
      { lat: 91, lng: 0 },
      { lat: 0, lng: -181 }
    ])
      expect(isLocation(input)).toBe(false);
  });
  it('keeps US street addresses and discards malformed, foreign and duplicate results', () => {
    const feature = {
      properties: {
        countrycode: 'US',
        housenumber: '233',
        street: 'S Wacker Dr',
        city: 'Chicago',
        state: 'Illinois'
      },
      geometry: { coordinates: [-87.636, 41.878] }
    };
    expect(
      parseAddresses({
        features: [
          null,
          {},
          { ...feature, properties: { countrycode: 'DE' } },
          feature,
          feature,
          { ...feature, geometry: { coordinates: [500, 91] } }
        ]
      })
    ).toEqual([{ label: '233 S Wacker Dr, Chicago, Illinois', lat: 41.878, lng: -87.636 }]);
  });
});

describe('commute town search', () => {
  it('sizes the search radius to the drive limit, within sensible bounds', () => {
    expect(commuteSearchRadius(5)).toBe(8);
    expect(commuteSearchRadius(30)).toBe(26);
    expect(commuteSearchRadius(60)).toBe(51);
    expect(commuteSearchRadius(240)).toBe(80);
  });
  it('accepts well-formed towns and rejects anything else', () => {
    const town = {
      label: 'Golden, CO',
      city: 'Golden',
      state: 'CO',
      lat: 39.75,
      lng: -105.22,
      miles: 12.4,
      minutes: 24,
      pop: 20000
    };
    expect(parseCommuteTown(town)).toEqual(town);
    expect(parseCommuteTown({ ...town, pop: null })).toEqual({ ...town, pop: null });
    expect(parseCommuteTown({ ...town, minutes: null })).toBeNull();
    expect(parseCommuteTown({ ...town, state: 'Colorado' })).toBeNull();
    expect(parseCommuteTown({ ...town, lat: 200 })).toBeNull();
    expect(parseCommuteTown('Golden')).toBeNull();
  });
});

describe('commute search links', () => {
  it('round-trips the job and drive limit through link parameters', () => {
    const search = new URLSearchParams('salary=58000');
    writeCommuteSearch(search, {
      destination: { lat: 39.753217123, lng: -104.99986361, label: '1701 Wynkoop St, Denver' },
      maximum: 45
    });
    expect(search.toString()).toBe(
      'salary=58000&job=1701+Wynkoop+St%2C+Denver&jlat=39.7532&jlng=-104.9999&drive=45'
    );
    expect(commuteFromSearch(search)).toEqual({
      destination: { lat: 39.7532, lng: -104.9999, label: '1701 Wynkoop St, Denver' },
      maximum: 45
    });
    writeCommuteSearch(search, { destination: null, maximum: 45 });
    expect(search.toString()).toBe('salary=58000');
  });
  it('ignores links without usable coordinates and defaults odd limits', () => {
    expect(commuteFromSearch(new URLSearchParams('job=Somewhere'))).toBeNull();
    expect(commuteFromSearch(new URLSearchParams('jlat=&jlng=&job=x'))).toBeNull();
    expect(commuteFromSearch(new URLSearchParams('jlat=200&jlng=10'))).toBeNull();
    expect(commuteFromSearch(new URLSearchParams('jlat=40&jlng=-111&drive=7'))).toEqual({
      destination: { lat: 40, lng: -111, label: 'Your job' },
      maximum: 30
    });
  });
});

describe('best balance sort', () => {
  it('weighs rent and drive time equally, scaled across the towns', () => {
    const towns = [
      { name: 'close but pricey', rent: 2000, minutes: 5 },
      { name: 'cheap but far', rent: 1000, minutes: 45 },
      { name: 'middle', rent: 1300, minutes: 15 },
      { name: 'pricey and far', rent: 1900, minutes: 40 }
    ];
    expect(sortByBalance(towns).map((town) => town.name)).toEqual([
      'middle',
      'close but pricey',
      'cheap but far',
      'pricey and far'
    ]);
  });

  it('differs from sorting by rent alone', () => {
    const towns = [
      { name: 'cheapest', rent: 1000, minutes: 60 },
      { name: 'balanced', rent: 1050, minutes: 10 }
    ];
    expect(sortByBalance(towns)[0].name).toBe('balanced');
  });

  it('puts towns without rent last, quickest first, and breaks ties by drive', () => {
    const towns = [
      { name: 'no rent, far', rent: null, minutes: 40 },
      { name: 'no rent, close', rent: null, minutes: 5 },
      { name: 'a', rent: 1500, minutes: 30 },
      { name: 'b', rent: 1000, minutes: 30 }
    ];
    expect(sortByBalance(towns).map((town) => town.name)).toEqual([
      'b',
      'a',
      'no rent, close',
      'no rent, far'
    ]);
    expect(sortByBalance([])).toEqual([]);
  });
});
