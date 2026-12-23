/** Plain geometry for the home page's 3D rent map. No drawing and no DOM here. */

export type Point = readonly [x: number, y: number];
/** Left, top, width, height. */
export type Box = [x: number, y: number, width: number, height: number];

const RADIANS = Math.PI / 180;

// Albers equal-area conic for the lower 48, matching the outline in us-map.json
// (parallels 29.5 and 45.5, centred on 96 W, fitted to 960 x 540).
const CONE = 0.6028370046288243;
const CURVE = 1.351221325417899;
const SCALE = 1182.6050201769183;
const ORIGIN_X = 489.3262340176293;
const ORIGIN_Y = -1250.5451055336985;

/** Map units in one mile. */
export const UNITS_PER_MILE = 0.30167;

function albers(lat: number, lng: number): Point {
  const turn = CONE * (lng + 96) * RADIANS;
  const reach = Math.sqrt(CURVE - 2 * CONE * Math.sin(lat * RADIANS)) / CONE;
  return [ORIGIN_X + SCALE * reach * Math.sin(turn), ORIGIN_Y + SCALE * reach * Math.cos(turn)];
}

/** Where a place sits on the map. Alaska and Hawaii are tucked below California. */
export function mapPoint(lat: number, lng: number): Point {
  if (lat > 50) return [70 + (lng + 150) * 1.5, 500 - (lat - 61) * 3];
  if (lng < -130) return [190 + (lng + 157) * 8, 505 - (lat - 21) * 8];
  return albers(lat, lng);
}

/**
 * A simple, rounded version of an outline. Points within `slack` of a straight
 * run are dropped, then bays shallower than `bay` are filled in so the edge
 * never folds back on itself.
 */
export function smoothOutline(line: readonly Point[], slack: number, bay = 3600): Point[] {
  if (line.length < 4) return [...line];
  const keep = new Set([0, line.length - 1]);
  const spans: [number, number][] = [[0, line.length - 1]];
  while (spans.length) {
    const [from, to] = spans.pop()!;
    const [ax, ay] = line[from];
    const [bx, by] = line[to];
    const length = Math.hypot(bx - ax, by - ay);
    let farthest = 0;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = line[i];
      const distance =
        length < 1
          ? Math.hypot(x - ax, y - ay)
          : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length;
      if (distance > farthest) {
        farthest = distance;
        at = i;
      }
    }
    if (farthest > slack) {
      keep.add(at);
      spans.push([from, at], [at, to]);
    }
  }

  let points = [...keep].sort((a, b) => a - b).map((index) => line[index]);
  // A closed outline ends where it began, which would leave a corner of its own.
  if (Math.hypot(points[0][0] - points.at(-1)![0], points[0][1] - points.at(-1)![1]) < 1)
    points.pop();
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  for (let i = 0; i < points.length && points.length > 4; i++) {
    const [a, b, c] = [points.at(i - 1)!, points[i], points[(i + 1) % points.length]];
    const [ax, ay, bx, by] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    const bend = (ax * by - ay * bx) * Math.sign(area);
    // Shallow bays, and spits so thin that the edge doubles back on itself.
    const shallow = bend < 0 && bend > -bay;
    const folded = ax * bx + ay * by < -0.7 * Math.hypot(ax, ay) * Math.hypot(bx, by);
    if (shallow || folded) {
      points.splice(i, 1);
      i = -1;
    }
  }

  // Cut the corners three times, which leaves a smooth curve.
  for (let pass = 0; pass < 3; pass++) {
    points = points.flatMap((p, i): Point[] => {
      const q = points[(i + 1) % points.length];
      return [
        [p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25],
        [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]
      ];
    });
  }
  return points;
}

interface Spot {
  readonly x: number;
  readonly y: number;
}

const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** The places, taken in order, that sit at least `gap` from every place already taken. */
export function spacedOut<T extends Spot>(places: readonly T[], gap: number): T[] {
  const taken: T[] = [];
  for (const place of places)
    if (taken.every((other) => apart(other, place) >= gap)) taken.push(place);
  return taken;
}

/** Up to `count` places near one, spread out enough to stand side by side. */
export function neighboursOf<T extends Spot>(
  centre: T,
  places: readonly T[],
  reach: number,
  gap: number,
  count: number
): T[] {
  const taken: T[] = [];
  for (const place of places) {
    const distance = apart(centre, place);
    if (place === centre || distance < gap || distance > reach) continue;
    if (taken.some((other) => apart(other, place) < gap)) continue;
    taken.push(place);
    if (taken.length === count) break;
  }
  return taken;
}

/** The turn, in radians, that best keeps these points from hiding each other. */
export function bestTurn(points: readonly Point[]): number {
  let best = 0.08;
  let most = -Infinity;
  if (points.length < 2) return best;
  for (let step = -22; step <= 22; step++) {
    const turn = step * 0.05;
    const across = points
      .map(([x, y]) => x * Math.cos(turn) - y * Math.sin(turn))
      .sort((a, b) => a - b);
    let tightest = Infinity;
    for (let i = 1; i < across.length; i++)
      tightest = Math.min(tightest, across[i] - across[i - 1]);
    const score = tightest - Math.abs(turn) * 0.15;
    if (score > most) {
      most = score;
      best = turn;
    }
  }
  return best;
}

/** A saved place as drawn: the centre and radius of its plate, and its highest point. */
export interface Standing {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly top: number;
}

function overlap(a: Box, b: Box, gap: number): number {
  const across = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) + gap;
  const down = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) + gap;
  return Math.max(0, across) * Math.max(0, down);
}

/**
 * Find room for one label by each saved place: above it when there is space,
 * otherwise on whichever side covers the least. `previous` keeps a label where
 * it was unless another spot is clearly better, so labels don't jump about.
 */
export function placeLabels(
  places: readonly Standing[],
  sizes: ReadonlyMap<string, readonly [width: number, height: number]>,
  bounds: { width: number; top: number; bottom: number },
  previous: Map<string, number>
): Map<string, Box> {
  const placed = new Map<string, Box>();
  const bodies = places.map((p) => ({
    id: p.id,
    box: [p.x - p.r, p.top + 4, p.r * 2, p.y + p.r * 0.7 - p.top] as Box
  }));
  for (const place of [...places].sort((a, b) => a.y - b.y)) {
    const size = sizes.get(place.id);
    if (!size) continue;
    const [w, h] = size;
    const { x, y, r, top } = place;
    const below = y + r * 0.75 + 14;
    const above = top - h - 16;
    const spots: Point[] = [
      [x - w / 2, above],
      [x + r + 14, y - h * 0.8],
      [x - r - 14 - w, y - h * 0.8],
      [x - w / 2, below],
      [x - w + r, above],
      [x - r, above],
      [x - r - 10 - w, top - h * 0.6],
      [x - w * 0.8, below],
      [x - w * 0.2, below]
    ];
    let least = Infinity;
    let pick: Box = [0, 0, w, h];
    let choice = 0;
    spots.forEach(([left, up], index) => {
      const box: Box = [
        Math.max(8, Math.min(bounds.width - w - 8, left)),
        Math.max(bounds.top, Math.min(bounds.bottom - h, up)),
        w,
        h
      ];
      let cost = index * 40 + Math.abs(box[0] - left) + Math.abs(box[1] - up);
      for (const other of placed.values()) cost += overlap(box, other, 8) * 12;
      for (const body of bodies) cost += overlap(box, body.box, 4) * (body.id === place.id ? 1 : 2);
      if (previous.get(place.id) === index) cost -= 60;
      if (cost < least) {
        least = cost;
        pick = box;
        choice = index;
      }
    });
    previous.set(place.id, choice);
    placed.set(place.id, pick);
  }
  return placed;
}

/** Where the map is seen from: the place at (ox, oy), and how it is turned and tilted. */
export interface View {
  x: number;
  y: number;
  yaw: number;
  tilt: number;
  ox: number;
  oy: number;
  /** Pixels per map unit. */
  scale: number;
}

// A little perspective, which flattens out up close.
const perspective = (scale: number) => Math.max(0, Math.min(1, (5 - scale) / 4)) / 2400;

/** A place on the map, `h` pixels up, to canvas x and y, its perspective, and its depth. */
export function toScreen(
  view: View,
  x: number,
  y: number,
  h = 0
): [number, number, number, number] {
  const { scale } = view;
  const dx = (x - view.x) * scale;
  const dy = (y - view.y) * scale;
  const cos = Math.cos(view.yaw);
  const sin = Math.sin(view.yaw);
  const across = dx * cos - dy * sin;
  const away = dx * sin + dy * cos;
  const p = 1 / (1 - away * perspective(scale));
  return [
    view.ox + across * p,
    view.oy + (away * Math.sin(view.tilt) - h * Math.cos(view.tilt)) * p,
    p,
    away
  ];
}

/** The place on the ground under a point on the canvas: `toScreen` backwards. */
export function fromScreen(view: View, sx: number, sy: number): Point {
  const { scale } = view;
  const down = (sy - view.oy) / Math.sin(view.tilt);
  const away = down / (1 + down * perspective(scale));
  const across = (sx - view.ox) * (1 - away * perspective(scale));
  const cos = Math.cos(view.yaw);
  const sin = Math.sin(view.yaw);
  return [
    view.x + (across * cos + away * sin) / scale,
    view.y + (away * cos - across * sin) / scale
  ];
}
