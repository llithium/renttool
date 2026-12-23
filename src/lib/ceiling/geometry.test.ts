import { describe, expect, it } from 'vitest';
import usMap from '$lib/data/us-map.json';
import { SEED_CITIES } from '$lib/data/cities';
import {
  bestTurn,
  fromScreen,
  mapPoint,
  neighboursOf,
  placeLabels,
  smoothOutline,
  spacedOut,
  toScreen,
  UNITS_PER_MILE,
  type Point
} from './geometry';

const land = usMap.land as unknown as Point[][];

function inside([x, y]: Point, ring: readonly Point[]): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
}

describe('the home map', () => {
  it('puts cities on the drawn country', () => {
    expect(mapPoint(40.7634, -111.8911)[0]).toBeCloseTo(244.15, 1);
    expect(mapPoint(40.7634, -111.8911)[1]).toBeCloseTo(202.16, 1);
    const mainland = SEED_CITIES.filter(
      (city) => city.lat != null && city.lng != null && !['AK', 'HI'].includes(city.state)
    );
    const onLand = mainland.filter((city) =>
      land.some((ring) => inside(mapPoint(city.lat!, city.lng!), ring))
    );
    // The outline is simplified, so a few places on the coast fall just outside it.
    expect(onLand.length / mainland.length).toBeGreaterThan(0.95);
  });

  it('keeps a mile the same length everywhere', () => {
    const [ax, ay] = mapPoint(39.7392, -104.9903);
    const [bx, by] = mapPoint(40.015, -105.2705);
    // Denver to Boulder is 24 miles in a straight line.
    expect(Math.hypot(ax - bx, ay - by) / UNITS_PER_MILE).toBeCloseTo(24, 0);
  });

  it('tucks Alaska and Hawaii onto the canvas', () => {
    for (const [lat, lng] of [
      [61.2, -149.9],
      [21.3, -157.86]
    ]) {
      const [x, y] = mapPoint(lat, lng);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(260);
      expect(y).toBeGreaterThan(440);
      expect(y).toBeLessThan(540);
    }
  });

  it('smooths the outline with no corner sharper than 45 degrees', () => {
    const coast = land.reduce((a, b) => (b.length > a.length ? b : a));
    const edge = smoothOutline(coast, 17);
    expect(edge.length).toBeGreaterThan(40);
    expect(edge.length).toBeLessThan(coast.length);
    for (let i = 0; i < edge.length; i++) {
      const a = edge.at(i - 1)!;
      const b = edge[i];
      const c = edge[(i + 1) % edge.length];
      const turn = Math.abs(
        Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])
      );
      expect(Math.min(turn, Math.PI * 2 - turn)).toBeLessThan(Math.PI / 4);
    }
  });
});

describe('choosing what stands up', () => {
  const at = (id: string, x: number, y: number) => ({ id, x, y });

  it('spaces places out, first come first kept', () => {
    const kept = spacedOut([at('a', 0, 0), at('b', 5, 0), at('c', 30, 0)], 20);
    expect(kept.map((place) => place.id)).toEqual(['a', 'c']);
  });

  it('picks a few neighbours that are neither on top of the city nor far away', () => {
    const centre = at('centre', 0, 0);
    const near = neighboursOf(
      centre,
      [
        centre,
        at('close', 3, 0),
        at('a', 12, 0),
        at('b', 14, 2),
        at('c', -12, 0),
        at('far', 90, 0)
      ],
      20,
      8,
      2
    );
    expect(near.map((place) => place.id)).toEqual(['a', 'c']);
  });

  it('turns the view so places in a line do not hide each other', () => {
    const line: Point[] = [
      [0, 0],
      [0, 10],
      [0, 20]
    ];
    expect(Math.abs(bestTurn(line))).toBeGreaterThan(0.8);
    expect(bestTurn([[0, 0]])).toBeCloseTo(0.08);
  });
});

describe('labels over saved places', () => {
  it('keeps every label on screen and off the others', () => {
    const places = [
      { id: 'a', x: 100, y: 300, r: 40, top: 200 },
      { id: 'b', x: 160, y: 310, r: 40, top: 210 },
      { id: 'c', x: 700, y: 300, r: 40, top: 60 }
    ];
    const sizes = new Map(places.map((place) => [place.id, [150, 60] as const]));
    const boxes = [
      ...placeLabels(places, sizes, { width: 800, top: 50, bottom: 560 }, new Map()).values()
    ];
    expect(boxes).toHaveLength(3);
    for (const [x, y, w, h] of boxes) {
      expect(x).toBeGreaterThanOrEqual(8);
      expect(x + w).toBeLessThanOrEqual(792);
      expect(y).toBeGreaterThanOrEqual(50);
      expect(y + h).toBeLessThanOrEqual(560);
    }
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        expect(
          a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1]
        ).toBe(true);
  });
});

describe('the view of the map', () => {
  const view = { x: 480, y: 270, yaw: 0.4, tilt: 0.7, ox: 200, oy: 500, scale: 1.3 };

  it('finds the place under any point it drew', () => {
    for (const [x, y] of [
      [480, 270],
      [300, 150],
      [700, 420]
    ]) {
      const [sx, sy] = toScreen(view, x, y);
      const [backX, backY] = fromScreen(view, sx, sy);
      expect(backX).toBeCloseTo(x);
      expect(backY).toBeCloseTo(y);
    }
  });

  it('brings the near side round to the right as the turn gets smaller', () => {
    const near = (yaw: number) => toScreen({ ...view, yaw }, 480, 400)[0];
    expect(near(-0.2)).toBeGreaterThan(near(0));
  });
});
