import { money } from '$lib/format';
import { rentTargetFit } from '$lib/planning';
import {
  bestTurn,
  fromScreen,
  neighboursOf,
  smoothOutline,
  spacedOut,
  toScreen,
  type Box,
  type Point,
  type Standing,
  type View
} from './geometry';

/** A city on the country map, as tall as its rent. */
export interface ScenePlace {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly population: number;
  readonly rent: number | null;
  /** The most rent the salary covers there. */
  readonly ceiling: number;
  /** Alaska and Hawaii have no land drawn, so they only show up close. */
  readonly offshore: boolean;
}

/** A town on a saved job's plate, placed in miles east and south of the job. */
export interface SceneTown {
  readonly id: string;
  readonly label: string;
  readonly east: number;
  readonly south: number;
  readonly rent: number | null;
  readonly picked: boolean;
}

/** A saved job with its towns, or a saved city on its own. */
export interface SceneIsland {
  readonly id: string;
  readonly job: boolean;
  readonly x: number;
  readonly y: number;
  /** Miles from the centre to the edge of the plate. */
  readonly miles: number;
  readonly ceiling: number;
  readonly towns: readonly SceneTown[];
}

export interface MapShapes {
  readonly land: readonly (readonly Point[])[];
  readonly mesh: readonly (readonly Point[])[];
}

export interface SceneHooks {
  onplace(id: string): void;
  onisland(id: string): void;
  ontown(id: string): void;
  onback(): void;
  onhover(id: string | null, x: number, y: number): void;
  /** The map has been turned or zoomed away from where it starts, or put back. */
  onmoved(moved: boolean): void;
  /** Move the ceiling handle; returns the box it takes up, or null when it's hidden. */
  grip(x: number, y: number, opacity: number): Box | null;
  /** Place the labels over saved places; returns the box each one takes up. */
  labels(places: readonly Standing[]): ReadonlyMap<string, Box>;
}

type Paint = readonly [front: string | CanvasGradient, side: string, top: string | CanvasGradient];

interface Camera extends Omit<View, 'scale'> {
  /** Pixels per map unit, before any zooming by hand. */
  s: number;
  /** How far the map has been zoomed in by hand, from 1. */
  z: number;
  /** Pixels per dollar of rent. */
  k: number;
}

/** What the scene remembers about a tower between frames. */
interface Tower {
  sx: number;
  sy: number;
  p: number;
  depth: number;
  h: number;
  w: number;
  rise: number;
  glow: number;
  fits: boolean;
}

interface Plate {
  swell: number;
  ceiling: number;
  miles: number;
  born: number;
  sx: number;
  sy: number;
  r: number;
  glassY: number;
  k: number;
  top: number | null;
}

interface Post {
  town: SceneTown;
  sx: number;
  sy: number;
  h: number;
  w: number;
  seen: number;
  rise: number;
}

const NAVY = '#17263b';
const PAINT: Record<string, Paint> = {
  within: ['#f4a6b4', '#c47c8e', '#ffd6dd'],
  near: ['#ffffff', '#bfcbda', '#ffffff'],
  above: ['#5b7291', '#435772', '#7f95b2'],
  tip: ['#c3cfdd', '#94a5ba', '#eef3f8'],
  withinFar: ['#a97f92', '#8a6980', '#bb92a3'],
  nearFar: ['#a9b5c6', '#8593a8', '#bcc7d5'],
  aboveFar: ['#465b7c', '#374b6a', '#56698b'],
  tipFar: ['#7487a3', '#5e718d', '#8799b3'],
  glow: ['#ffe3e8', '#f4a6b4', '#ffffff']
};
const DOTS: Record<string, string> = {
  within: 'rgba(244,166,180,.62)',
  near: 'rgba(255,255,255,.75)',
  above: 'rgba(150,170,196,.5)'
};
/** Labelled on the country map, and always standing as towers. */
const LANDMARKS = new Set([
  'San Francisco, CA',
  'New York, NY',
  'Denver, CO',
  'Chicago, IL',
  'Miami, FL',
  'Seattle, WA',
  'Houston, TX'
]);
const CLOSE_UP = 6.6;
const CLOSE_TILT = 0.6;
const MOST_ZOOM = 6;
/** Beyond this the map counts as zoomed in, and dragging moves it instead of turning it. */
const ZOOMED = 1.05;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Draws the home page's rent map on a canvas: a tilted map of the country where
 * rent is height and the ceiling is a pane of glass set by salary. It only draws
 * while something is moving, and moves in one step when motion is reduced.
 */
export class CeilingScene {
  private readonly g: CanvasRenderingContext2D;
  private W = 0;
  private H = 0;
  private small = false;
  private cam: Camera | null = null;
  private goal: Camera | null = null;
  private running = false;
  private dirty = true;
  private stopped = false;
  private last = 0;
  private born = performance.now();
  private lean = 0;

  private saved = false;
  private places: readonly ScenePlace[] = [];
  private towers = new Map<string, Tower>();
  private standing = new Set<string>();
  private placedFor = '';
  private glass = 3300;
  private glassGoal = 1450;
  private hero: ScenePlace | null = null;
  private around: readonly ScenePlace[] = [];
  private focused = false;
  private zoom = 0;
  private heroPlate: { x: number; y: number; r: number; glassY: number } | null = null;

  private islands: readonly SceneIsland[] = [];
  private plates = new Map<string, Plate>();
  private rises = new Map<string, number>();
  private posts: Post[] = [];
  private island: string | null = null;

  private hover: string | null = null;
  private gripBox: Box | null = null;
  private headBottom = 0;
  private pane: Point[][];
  private drag: {
    x: number;
    y: number;
    yaw: number;
    tilt: number;
    far: number;
    /** The place on the map being dragged along, once zoomed in. */
    spot: Point | null;
  } | null = null;
  private readonly fingers = new Map<number, Point>();
  private pinch: {
    distance: number;
    angle: number;
    twist: number;
    z: number;
    yaw: number;
    spot: Point;
  } | null = null;
  private moved = false;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly map: MapShapes,
    private readonly hooks: SceneHooks,
    private readonly still: boolean
  ) {
    this.g = canvas.getContext('2d')!;
    const mainland = map.land.reduce((a, b) => (b.length > a.length ? b : a));
    this.pane = [smoothOutline(mainland, 17)];
    this.listen();
    this.measure();
  }

  destroy(): void {
    this.stopped = true;
    for (const undo of this.cleanup) undo();
  }

  // ---- What to show

  setPlaces(places: readonly ScenePlace[], ceiling: number): void {
    this.places = places;
    this.glassGoal = ceiling;
    this.stand();
    if (this.hero) {
      const id = this.hero.id;
      this.hero = places.find((place) => place.id === id) ?? this.hero;
      this.around = this.around.map((near) => places.find((p) => p.id === near.id) ?? near);
    }
    this.wake();
  }

  /** Choose which cities stand as towers. Zooming in makes room for more of them. */
  private stand(): void {
    const level = Math.max(1, Math.round(this.goal?.z ?? 1));
    const key = `${this.places.length}:${this.small}:${level}`;
    if (key === this.placedFor) return;
    this.placedFor = key;
    const ranked = [...this.places].sort(
      (a, b) =>
        Number(LANDMARKS.has(b.id)) - Number(LANDMARKS.has(a.id)) || b.population - a.population
    );
    const drawn = ranked.filter((place) => !place.offshore);
    const gap = (this.small ? 34 : 22) / level;
    this.standing = new Set(spacedOut(drawn, gap).map((place) => place.id));
  }

  setIslands(islands: readonly SceneIsland[]): void {
    const before = this.islands.map((island) => `${island.id}${island.x}`).join();
    this.islands = islands;
    for (const id of this.plates.keys())
      if (!islands.some((island) => island.id === id)) this.plates.delete(id);
    if (this.saved && !this.island && before !== islands.map((i) => `${i.id}${i.x}`).join())
      this.aim(this.home());
    this.wake();
  }

  /** Show the country, or only the saved places. */
  show(saved: boolean): void {
    if (this.cam && this.saved === saved) return;
    this.saved = saved;
    this.focused = false;
    this.island = null;
    this.hover = null;
    this.heroPlate = null;
    if (!saved) this.born = performance.now();
    const first = !this.cam;
    this.aim(this.home(), first);
    if (first && !this.still && this.cam) {
      this.cam.s *= 0.8;
      this.cam.tilt += 0.35;
    }
  }

  /** The text above the map ends here, so the map keeps clear of it. */
  setHead(bottom: number): void {
    if (Math.abs(bottom - this.headBottom) < 1) return;
    this.headBottom = bottom;
    if ((!this.small && !this.saved) || this.closeUp()) return;
    const home = this.home();
    // Keep the map as it was left if only the words above it changed.
    this.aim(this.moved && this.goal ? { ...this.goal, ox: home.ox, oy: home.oy } : home);
  }

  /** Fly to one city and stand it on its own plate. */
  focusPlace(place: ScenePlace): void {
    this.hero = place;
    this.focused = true;
    this.hover = null;
    const reach = this.plateSize() / CLOSE_UP;
    const ranked = [...this.places].sort((a, b) => b.population - a.population);
    this.around = neighboursOf(
      place,
      ranked.filter((other) => other.rent != null && other.id !== place.id),
      reach * 0.84,
      reach * (this.small ? 0.6 : 0.36),
      this.small ? 2 : 4
    );
    const turn = bestTurn(
      [place, ...this.around].map((p): Point => [p.x - place.x, p.y - place.y])
    );
    const oy = this.view() * (this.small ? 0.36 : 0.66);
    this.aim({
      x: place.x,
      y: place.y,
      s: CLOSE_UP,
      z: 1,
      yaw: turn,
      tilt: CLOSE_TILT,
      ox: this.W * (this.small ? 0.5 : 0.4),
      oy,
      k: this.fitHeight(place.rent ?? 0, place.ceiling, oy)
    });
  }

  /** Fly to one saved job or city. */
  focusIsland(id: string): void {
    const island = this.islands.find((item) => item.id === id);
    if (!island) return;
    this.island = id;
    this.hover = null;
    const picked = island.towns.filter((town) => town.picked);
    this.aim({
      ...this.home(),
      x: island.x,
      y: island.y,
      s: 5.2,
      ox: this.W * (this.small ? 0.5 : 0.36),
      oy: this.view() * (this.small ? 0.36 : 0.62),
      tilt: CLOSE_TILT,
      yaw: island.job ? bestTurn(picked.map((town): Point => [town.east, town.south])) : 0.08
    });
  }

  back(): void {
    this.focused = false;
    this.island = null;
    this.hover = null;
    this.aim(this.home());
  }

  /** Put the map back after turning or zooming it. */
  resetView(): void {
    if (!this.closeUp()) this.aim(this.home());
  }

  setHover(id: string | null): void {
    if (id === this.hover) return;
    this.hover = id;
    this.wake();
  }

  /** Dollars of monthly rent covered by one pixel of handle movement. */
  dollarsPerPixel(): number {
    if (!this.cam) return 1;
    const plate = this.island ? this.plates.get(this.island) : null;
    return 1 / ((plate ? plate.k : this.cam.k) * Math.cos(this.cam.tilt));
  }

  /** After the ceiling moves in a close-up, keep both it and the rent on screen. */
  settle(): void {
    if (!this.focused || !this.hero || !this.goal) return;
    this.goal.k = this.fitHeight(this.hero.rent ?? 0, this.hero.ceiling, this.goal.oy);
    this.wake();
  }

  measure(): void {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    if (clientWidth === this.W && clientHeight === this.H) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const wasSmall = this.small;
    this.W = clientWidth;
    this.H = clientHeight;
    this.small = clientWidth < 960;
    this.canvas.width = clientWidth * ratio;
    this.canvas.height = clientHeight * ratio;
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (wasSmall !== this.small && this.places.length) this.setPlaces(this.places, this.glassGoal);
    if (!this.cam) return;
    if (this.focused && this.hero) this.focusPlace(this.hero);
    else if (this.island) this.focusIsland(this.island);
    else this.aim(this.home(), true);
  }

  // ---- Camera

  /** The part of the scene that fits on screen when the page is taller than it. */
  private view(): number {
    return this.small ? Math.min(this.H, window.innerHeight) : this.H;
  }

  private home(): Camera {
    const { W, H, small } = this;
    if (!this.saved) {
      if (small)
        return {
          x: 480,
          y: 270,
          s: W / 960,
          z: 1,
          yaw: 0,
          tilt: 0.72,
          ox: W * 0.5,
          // Leave room above for the tallest rent, in San Francisco.
          oy: this.headBottom + 250,
          k: 0.076
        };
      return {
        x: 480,
        y: 270,
        s: Math.min((W * 0.64) / 960, (H * 1.25) / 600),
        z: 1,
        yaw: -0.06,
        tilt: 0.7,
        ox: W * 0.655,
        oy: H * 0.62,
        k: Math.min(H, 1100) * 0.000125
      };
    }
    const xs = this.islands.map((island) => island.x);
    const ys = this.islands.map((island) => island.y);
    if (!xs.length) xs.push(480);
    if (!ys.length) ys.push(270);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [up, down] = [Math.min(...ys), Math.max(...ys)];
    return {
      x: (left + right) / 2,
      y: (up + down) / 2,
      s: clamp(
        Math.min(
          (W * (small ? 0.66 : 0.6)) / Math.max(140, right - left),
          ((H - this.headBottom) * 0.5) / Math.max(70, down - up)
        ),
        0.3,
        2.6
      ),
      z: 1,
      yaw: 0,
      tilt: small ? 1 : 0.75,
      ox: W * 0.5,
      oy: (this.headBottom + H) / 2 + (small ? 10 : 40),
      k: H * 0.00009
    };
  }

  private aim(next: Camera, jump = false): void {
    this.goal = next;
    if (jump || !this.cam || this.still) this.cam = { ...next };
    this.wake();
  }

  private project(x: number, y: number, h = 0): [number, number, number, number] {
    return toScreen(this.lens(this.cam!), x, y, h);
  }

  private lens(cam: Camera): View {
    return { ...cam, scale: cam.s * cam.z };
  }

  /** The place on the map under a point on the canvas. */
  private spotAt(sx: number, sy: number): Point {
    const goal = this.goal!;
    return fromScreen(this.lens({ ...goal, yaw: goal.yaw + this.lean }), sx, sy);
  }

  /** Slide the map so a place sits under a point on the canvas, without losing the country. */
  private hold(spot: Point, sx: number, sy: number): void {
    const goal = this.goal!;
    const home = this.home();
    const at = this.spotAt(sx, sy);
    const slack = 1 - 1 / goal.z;
    goal.x = clamp(goal.x + spot[0] - at[0], home.x - 520 * slack, home.x + 520 * slack);
    goal.y = clamp(goal.y + spot[1] - at[1], home.y - 320 * slack, home.y + 320 * slack);
    this.follow();
  }

  /** Under a finger the map moves at once, with no easing to lag behind it. */
  private follow(): void {
    const { x, y, z, yaw, tilt } = this.goal!;
    Object.assign(this.cam!, { x, y, z, yaw: yaw + this.lean, tilt });
    this.wake();
  }

  private zoomTo(z: number, spot: Point, sx: number, sy: number): void {
    this.goal!.z = clamp(z, 1, MOST_ZOOM);
    this.hold(spot, sx, sy);
    if (!this.saved) this.stand();
  }

  private closeUp(): boolean {
    return this.focused || this.island != null;
  }

  private plateSize(): number {
    const { W, small } = this;
    return Math.min(W * (small ? 0.4 : 0.23), this.view() * (small ? 0.24 : 0.33));
  }

  private fitHeight(rent: number, ceiling: number, oy: number): number {
    const cos = Math.cos(CLOSE_TILT);
    const behind = this.plateSize() * Math.sin(CLOSE_TILT);
    const usual = this.view() * (this.small ? 0.00011 : 0.0002);
    const top = this.small ? 74 : 110;
    return Math.max(
      0.01,
      Math.min(
        usual,
        rent > 0 ? (oy - top) / (rent * cos) : usual,
        ceiling > 0 ? (oy - behind - top / 2) / (ceiling * cos) : usual
      )
    );
  }

  // ---- The loop. It stops by itself when nothing is moving.

  private wake(): void {
    this.dirty = true;
    if (this.running || this.stopped || !this.cam) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((now) => this.frame(now));
  }

  private frame(now: number): void {
    if (this.stopped || !this.cam || !this.goal) {
      this.running = false;
      return;
    }
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    this.dirty = false;
    const ease = this.still ? 1 : 1 - Math.exp(-dt * 4.2);
    for (const key of ['x', 'y', 's', 'z', 'yaw', 'tilt', 'ox', 'oy', 'k'] as const) {
      const to = this.goal[key] + (key === 'yaw' ? this.lean : 0);
      const from = this.cam[key];
      const near = Math.abs(from - to) <= Math.abs(to) * 0.0004 + 0.0002;
      this.cam[key] =
        near || this.still
          ? to
          : key === 's'
            ? from * Math.pow(to / from, ease)
            : mix(from, to, ease);
      if (!near && !this.still) this.dirty = true;
    }
    if (!this.saved) {
      const waiting = !this.still && now - this.born < 900;
      if (!waiting) this.glass = this.approach(this.glass, this.glassGoal, dt, 6, 0.4);
      if (!this.still && now - this.born < 2300) this.dirty = true;
    }

    this.ground();
    if (this.saved) {
      this.drawIslands(now, dt);
      this.drawLabels();
    } else {
      this.drawPlaces(now);
    }
    this.veil();
    this.moveGrip();
    this.checkMoved();

    if (this.dirty) requestAnimationFrame((next) => this.frame(next));
    else this.running = false;
  }

  /** Keep a zoomed-in map from running under the words. */
  private veil(): void {
    const { g, W, H } = this;
    const strength = clamp((this.cam!.z - 1) * 4, 0, 1);
    if (!strength || this.closeUp()) return;
    const above = this.small || this.saved;
    const edge = above ? this.headBottom : W * 0.36;
    const fade = above
      ? g.createLinearGradient(0, edge, 0, edge + 48)
      : g.createLinearGradient(edge, 0, edge + 160, 0);
    fade.addColorStop(0, NAVY);
    fade.addColorStop(1, 'rgba(23,38,59,0)');
    g.globalAlpha = strength;
    g.fillStyle = fade;
    g.fillRect(0, 0, above ? W : edge + 160, above ? edge + 48 : H);
    g.globalAlpha = 1;
  }

  private checkMoved(): void {
    const goal = this.goal!;
    const home = this.home();
    const zoomed = !this.closeUp() && goal.z > ZOOMED;
    // Zoomed in, a finger moves the map in any direction. Otherwise up and down scrolls the page.
    this.canvas.style.touchAction = zoomed ? 'none' : '';
    const moved =
      zoomed ||
      (!this.closeUp() &&
        (Math.abs(goal.yaw - home.yaw) > 0.5 || Math.abs(goal.tilt - home.tilt) > 0.25));
    if (moved === this.moved) return;
    this.moved = moved;
    this.hooks.onmoved(moved);
  }

  /** Ease one number towards another, asking for another frame until it arrives. */
  private approach(from: number, to: number, dt: number, speed: number, close: number): number {
    if (this.still || Math.abs(from - to) <= close) return to;
    this.dirty = true;
    return mix(from, to, 1 - Math.exp(-dt * speed));
  }

  // ---- Shapes

  private oval(x: number, y: number, rx: number, ry: number): void {
    this.g.beginPath();
    this.g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }

  private trace(lines: readonly (readonly Point[])[], h: number, close: boolean): void {
    this.g.beginPath();
    for (const line of lines) {
      line.forEach(([x, y], i) => {
        const [sx, sy] = this.project(x, y, h);
        if (i) this.g.lineTo(sx, sy);
        else this.g.moveTo(sx, sy);
      });
      if (close) this.g.closePath();
    }
  }

  private ground(): void {
    const { g, map } = this;
    const cam = this.cam!;
    g.globalAlpha = 1;
    g.fillStyle = NAVY;
    g.fillRect(0, 0, this.W, this.H);
    this.trace(map.land, -7 / Math.cos(cam.tilt), true);
    g.fillStyle = '#0e1a2b';
    g.fill();
    this.trace(map.land, 0, true);
    g.fillStyle = '#22365a';
    g.fill();
    this.trace(map.mesh, 0, false);
    g.strokeStyle = 'rgba(23,38,59,.55)';
    g.lineWidth = clamp(cam.s * cam.z * 0.8, 0.8, 1.6);
    g.stroke();
  }

  private slab(x: number, top: number, base: number, w: number, paint: Paint, cap: boolean): void {
    if (base - top < 0.5) return;
    const { g } = this;
    const side = Math.max(1, w * 0.34);
    const lift = side * 0.5;
    g.fillStyle = paint[1];
    g.beginPath();
    g.moveTo(x + w / 2, base);
    g.lineTo(x + w / 2 + side, base - lift);
    g.lineTo(x + w / 2 + side, top - lift);
    g.lineTo(x + w / 2, top);
    g.fill();
    g.fillStyle = paint[0];
    g.fillRect(x - w / 2, top, w, base - top);
    if (!cap) return;
    g.fillStyle = paint[2];
    g.beginPath();
    g.moveTo(x - w / 2, top);
    g.lineTo(x - w / 2 + side, top - lift);
    g.lineTo(x + w / 2 + side, top - lift);
    g.lineTo(x + w / 2, top);
    g.fill();
  }

  private shadow(x: number, y: number, w: number): void {
    this.g.fillStyle = 'rgba(12,24,42,.32)';
    this.oval(x + w * 0.55, y + 1, w * 1.1, w * 0.4);
    this.g.fill();
  }

  /** A white pill for the city in hand, plain type for everything else. */
  private tag(
    text: string,
    x: number,
    y: number,
    strong: boolean,
    taken: Box[],
    room: number,
    always = strong
  ): Box | null {
    const { g } = this;
    g.textAlign = 'center';
    g.font = `${strong ? 700 : 500} ${strong ? 14 : 13}px "Instrument Sans", sans-serif`;
    const w = g.measureText(text).width + (strong ? 20 : 8);
    const h = strong ? 26 : 18;
    const box: Box = [clamp(x - w / 2, 4, Math.max(4, this.W - w - 4)), y - h, w, h];
    const hits = () =>
      taken.some(
        (o) =>
          box[0] < o[0] + o[2] &&
          o[0] < box[0] + w &&
          box[1] < o[1] + o[3] + 1 &&
          o[1] < box[1] + h + 1
      );
    for (let n = 0; n < room && hits(); n++) box[1] -= 8;
    if (!always && hits()) return null;
    taken.push(box);
    const middle = box[0] + w / 2;
    const line = box[1] + h / 2 + 4.7;
    if (strong) {
      g.fillStyle = '#fff';
      g.beginPath();
      g.roundRect(box[0], box[1], w, h, h / 2);
      g.fill();
      g.fillStyle = NAVY;
    } else {
      g.lineJoin = 'round';
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(23,38,59,.85)';
      g.strokeText(text, middle, line);
      g.fillStyle = '#fff';
    }
    g.fillText(text, middle, line);
    return box;
  }

  // ---- The country, and one city up close

  private tower(id: string): Tower {
    let tower = this.towers.get(id);
    if (!tower) {
      const rise = this.standing.has(id) ? 1 : 0;
      tower = { sx: 0, sy: 0, p: 1, depth: 0, h: 0, w: 0, rise, glow: 0, fits: false };
      this.towers.set(id, tower);
    }
    return tower;
  }

  /** How a rent reads while the glass is still on its way to a new salary. */
  private fit(place: ScenePlace): 'within' | 'near' | 'above' {
    const moving = this.glassGoal > 0 ? this.glass / this.glassGoal : 1;
    const fit = rentTargetFit(place.rent, place.ceiling * moving);
    return fit === 'unknown' ? 'above' : fit;
  }

  private drawPlaces(now: number): void {
    const { g } = this;
    const far = this.home().s;
    this.zoom = clamp(Math.log(this.cam!.s / far) / Math.log(CLOSE_UP / far), 0, 1);
    const country = 1 - clamp(this.zoom * 2.2, 0, 1);
    const city = clamp(this.zoom * 2 - 0.8, 0, 1);
    if (country > 0) {
      g.globalAlpha = country;
      this.drawCountry(now);
    }
    if (city > 0 && this.hero) {
      g.globalAlpha = city;
      this.drawCity(this.hero, city);
    } else this.heroPlate = null;
    g.globalAlpha = 1;
  }

  private drawCountry(now: number): void {
    const { g } = this;
    const cam = this.cam!;
    const age = (now - this.born) / 1000;
    const cos = Math.cos(cam.tilt);
    const glass = this.glass * cam.k;
    const wide = clamp(cam.s * cam.z * 5, this.small ? 3 : 5, 14);
    const list: { place: ScenePlace; t: Tower; fit: 'within' | 'near' | 'above' }[] = [];
    for (const place of this.places) {
      if (place.rent == null || place.offshore) continue;
      const t = this.tower(place.id);
      const [sx, sy, p, depth] = this.project(place.x, place.y);
      Object.assign(t, { sx, sy, p, depth, h: 0, w: 6 });
      const fit = this.fit(place);
      const fits = fit !== 'above';
      if (fits !== t.fits) {
        t.fits = fits;
        if (!this.still && age > 1) t.glow = 1;
      }
      t.glow *= 0.92;
      if (t.glow > 0.02) this.dirty = true;
      const main = this.standing.has(place.id);
      const up = main || place.id === this.hover ? 1 : 0;
      t.rise = this.still || Math.abs(t.rise - up) < 0.01 ? up : mix(t.rise, up, 0.22);
      if (t.rise !== up) this.dirty = true;
      if (!main) {
        const size = (this.small ? 1.1 : 1.7) + t.glow * 1.6;
        g.fillStyle = DOTS[fit];
        this.oval(sx, sy, size, size * 0.7);
        g.fill();
      }
      if (t.rise < 0.02) continue;
      const intro = this.still ? 1 : clamp((age - 0.15 - (place.x / 960) * 0.8) / 0.75, 0, 1);
      const grown = intro === 1 ? 1 : 1 - Math.pow(1 - intro, 3) * Math.cos(intro * 5);
      t.h = place.rent * cam.k * Math.max(0, grown) * t.rise * (1 + t.glow * 0.1);
      t.w = wide * p * (place.id === this.hover ? 1.4 : 1);
      list.push({ place, t, fit });
    }
    list.sort((a, b) => a.t.depth - b.t.depth);
    for (const { t } of list) this.shadow(t.sx, t.sy, t.w);
    for (const { t, fit } of list) {
      const top = t.sy - t.h * cos * t.p;
      const cut = t.sy - glass * cos * t.p;
      this.slab(
        t.sx,
        fit === 'above' ? Math.max(top, cut) : top,
        t.sy,
        t.w,
        t.glow > 0.4 && fit === 'within' ? PAINT.glow : PAINT[fit],
        fit !== 'above' || top >= cut
      );
    }
    this.trace(this.pane, glass, true);
    g.fillStyle = 'rgba(200,220,245,.1)';
    g.fill();
    g.strokeStyle = 'rgba(244,166,180,.85)';
    g.lineWidth = 1.5;
    g.stroke();
    for (const { t, fit } of list) {
      const top = t.sy - t.h * cos * t.p;
      const cut = t.sy - glass * cos * t.p;
      if (fit === 'above' && top < cut) this.slab(t.sx, top, cut, t.w, PAINT.tip, true);
    }
    if (this.hover) return;
    if (cam.z > 1.6) return this.nameTowers(list);
    if (this.small) return;
    const taken: Box[] = [];
    for (const { place, t } of list)
      if (LANDMARKS.has(place.id))
        this.tag(
          `${place.name} ${money(place.rent)}`,
          t.sx,
          t.sy - t.h * cos * t.p - t.w * 0.2 - 8,
          false,
          taken,
          0
        );
  }

  /** Zoomed in, name the largest cities in view, as many as fit. */
  private nameTowers(list: readonly { place: ScenePlace; t: Tower }[]): void {
    const cos = Math.cos(this.cam!.tilt);
    const [left, top] = this.small ? [0, this.headBottom + 40] : [this.W * 0.4, 72];
    const taken: Box[] = this.gripBox ? [this.gripBox] : [];
    let room = this.small ? 8 : 14;
    const largest = [...list].sort((a, b) => b.place.population - a.place.population);
    for (const { place, t } of largest) {
      const y = t.sy - t.h * cos * t.p - t.w * 0.2 - 8;
      if (t.rise < 0.9 || t.sx < left + 20 || t.sx > this.W - 20 || y < top || t.sy > this.H)
        continue;
      if (this.tag(`${place.name} ${money(place.rent)}`, t.sx, y, false, taken, 0) && !--room)
        return;
    }
  }

  private drawPlate(x: number, y: number, r: number, thick: number): void {
    const { g } = this;
    const flat = r * Math.sin(this.cam!.tilt);
    this.oval(x, y + thick, r, flat);
    g.fillStyle = '#0e1a2b';
    g.fill();
    const soil = g.createLinearGradient(0, y - flat, 0, y + flat);
    soil.addColorStop(0, '#2c4570');
    soil.addColorStop(1, '#3a5786');
    this.oval(x, y, r, flat);
    g.fillStyle = soil;
    g.fill();
  }

  private drawPane(x: number, y: number, r: number, line: number): void {
    const { g } = this;
    this.oval(x, y, r, r * Math.sin(this.cam!.tilt));
    g.fillStyle = 'rgba(205,222,245,.13)';
    g.fill();
    g.strokeStyle = '#f4a6b4';
    g.lineWidth = line;
    g.stroke();
  }

  private drawCity(hero: ScenePlace, near: number): void {
    const { g, small } = this;
    const cam = this.cam!;
    const [x, y] = this.project(hero.x, hero.y);
    const cos = Math.cos(cam.tilt);
    const ease = 1 - Math.pow(1 - near, 3);
    const r = this.plateSize() * mix(0.6, 1, ease);
    const moving = this.glassGoal > 0 ? this.glass / this.glassGoal : 1;
    const ceiling = hero.ceiling * moving;
    const glass = ceiling * cam.k * cos * ease;
    this.heroPlate = { x, y, r, glassY: y - glass };
    this.drawPlate(x, y, r, 12);
    const list = [...this.around, hero]
      .map((place) => {
        const t = this.tower(place.id);
        const [sx, sy] = this.project(place.x, place.y);
        const main = place.id === hero.id;
        const h = (place.rent ?? 0) * cam.k * cos * ease;
        const w = main ? (small ? 38 : 52) : small ? 13 : 18;
        Object.assign(t, { sx, sy, p: 1, h: (place.rent ?? 0) * cam.k * ease, w });
        const fit = rentTargetFit(place.rent, ceiling);
        return { place, main, sx, sy, h, w, fit: fit === 'unknown' ? ('above' as const) : fit };
      })
      .sort((a, b) => a.sy - b.sy);
    for (const b of list) {
      const top = b.sy - b.h;
      const under = b.fit === 'above' ? Math.max(top, b.sy - glass) : top;
      if (b.h > 0) this.shadow(b.sx, b.sy, b.w);
      let paint = PAINT[b.fit + (b.main ? '' : 'Far')];
      if (b.main && b.h > 0) {
        const skin = g.createLinearGradient(0, under, 0, b.sy);
        skin.addColorStop(0, String(paint[0]));
        skin.addColorStop(1, paint[1]);
        paint = [skin, paint[1], paint[2]];
      }
      this.slab(b.sx, under, b.sy, b.w, paint, b.fit !== 'above');
    }
    this.drawPane(x, y - glass, r, 2.4);
    for (const b of list) {
      const cut = b.sy - glass;
      if (b.fit !== 'above' || b.sy - b.h >= cut) continue;
      if (b.main) {
        g.fillStyle = 'rgba(255,255,255,.45)';
        this.oval(b.sx + b.w * 0.17, cut, b.w * 0.95, b.w * 0.38);
        g.fill();
      }
      this.slab(b.sx, b.sy - b.h, cut, b.w, b.main ? PAINT.tip : PAINT.tipFar, true);
    }
    const taken: Box[] = this.gripBox ? [this.gripBox] : [];
    const main = list.find((b) => b.main)!;
    if (hero.rent != null)
      this.tag(
        small ? money(hero.rent) : `${hero.name} ${money(hero.rent)}`,
        main.sx + main.w * 0.17,
        main.sy - main.h - main.w * 0.17 - 10,
        true,
        taken,
        6
      );
    for (const b of list)
      if (!b.main)
        this.tag(
          `${b.place.name} ${money(b.place.rent)}`,
          b.sx + 3,
          b.sy - b.h - b.w * 0.17 - 7,
          false,
          taken,
          5
        );
  }

  // ---- Saved jobs and cities

  private plate(island: SceneIsland, now: number): Plate {
    let plate = this.plates.get(island.id);
    if (!plate) {
      plate = {
        swell: 0,
        ceiling: island.ceiling * 1.8,
        miles: island.miles,
        born: now,
        sx: 0,
        sy: 0,
        r: 0,
        glassY: 0,
        k: 0.1,
        top: null
      };
      this.plates.set(island.id, plate);
    }
    return plate;
  }

  private drawIslands(now: number, dt: number): void {
    const { g, small } = this;
    const cam = this.cam!;
    const cos = Math.cos(cam.tilt);
    const sin = Math.sin(cam.tilt);
    const view = this.view();
    this.posts = [];
    const open = this.islands.find((island) => island.id === this.island);
    const order = this.islands
      .map((island) => ({ island, at: this.project(island.x, island.y) }))
      .sort((a, b) => a.at[1] - b.at[1]);
    for (const { island } of order) {
      const plate = this.plate(island, now);
      const up = open === island ? 1 : 0;
      plate.swell = this.approach(plate.swell, up, dt, 4.5, 0.002);
      plate.ceiling = this.approach(plate.ceiling, island.ceiling, dt, 7, 0.5);
      plate.miles = this.approach(plate.miles, island.miles, dt, 5, 0.02);
    }
    // Fewer places leave room to draw each one larger, as long as they don't touch.
    let closest = Infinity;
    for (const [i, a] of order.entries())
      for (const b of order.slice(i + 1))
        closest = Math.min(closest, Math.hypot(a.at[0] - b.at[0], (a.at[1] - b.at[1]) / sin));
    const room = small ? 24 + 30 / order.length : 46 + 70 / order.length;
    const size = clamp(closest * 0.52, small ? 20 : 34, room);
    for (const { island, at } of order) {
      const plate = this.plate(island, now);
      const f = plate.swell;
      const seen = open && open !== island ? 1 - this.plate(open, now).swell : 1;
      if (seen < 0.03) {
        plate.top = null;
        continue;
      }
      g.globalAlpha = seen;
      const [x, y] = at;
      const full =
        Math.min(this.W * (small ? 0.42 : 0.27), view * (small ? 0.27 : 0.36)) *
        (island.job ? 1 : 0.55);
      const r = mix(size, full, f);
      // The taller of rent and ceiling has to stay on screen up close.
      const tallest = Math.max(
        plate.ceiling,
        ...island.towns.map((t) => (t.picked ? (t.rent ?? 0) : 0))
      );
      const close = Math.min(
        view * (small ? 0.00013 : 0.0002),
        (cam.oy - full * sin - (small ? 40 : 56)) / (tallest * cos)
      );
      const k = mix(this.H * (small ? 0.00011 : 0.00012), Math.max(0.01, close), f);
      const glass = plate.ceiling * k * cos;
      Object.assign(plate, { sx: x, sy: y, r, glassY: y - glass, k });
      this.drawPlate(x, y, r, 6 + f * 6);
      if (f > 0.25 && island.job) this.drawRings(plate.miles, x, y, r, f);
      if (island.job) this.drawPin(x, y, mix(0.5, 1.15, f));

      const grown = this.still ? 1 : 1 - Math.pow(1 - clamp((now - plate.born) / 900, 0, 1), 3);
      if (grown < 1) this.dirty = true;
      const turnX = Math.cos(cam.yaw);
      const turnY = Math.sin(cam.yaw);
      const spread = (r * 0.88) / plate.miles;
      const posts: Post[] = [];
      for (const town of island.towns) {
        const seenTown = town.picked ? 1 : clamp(f * 2 - 0.6, 0, 1);
        if (seenTown <= 0.02) continue;
        const key = `${island.id}:${town.id}`;
        const goal = town.rent != null && (town.picked || this.hover === town.id) ? 1 : 0;
        const rise = this.approach(this.rises.get(key) ?? goal, goal, dt, 12, 0.01);
        this.rises.set(key, rise);
        posts.push({
          town,
          sx: x + (town.east * turnX - town.south * turnY) * spread,
          sy: y + (town.east * turnY + town.south * turnX) * spread * sin,
          h: (town.rent ?? 0) * k * cos * grown * rise,
          w: mix(size * 0.26, small ? 17 : 24, f),
          seen: seenTown * seen,
          rise
        });
      }
      posts.sort((a, b) => a.sy - b.sy);
      for (const post of posts) {
        g.globalAlpha = post.seen;
        if (post.rise < 0.98) {
          g.fillStyle = 'rgba(226,234,244,.7)';
          this.oval(post.sx, post.sy, this.hover === post.town.id ? 8 : 5, 5 * sin);
          g.fill();
        }
        if (post.rise < 0.02) continue;
        const above = (post.town.rent ?? 0) > plate.ceiling;
        const fit = rentTargetFit(post.town.rent, plate.ceiling);
        const top = post.sy - post.h;
        this.shadow(post.sx, post.sy, post.w);
        this.slab(
          post.sx,
          above ? Math.max(top, post.sy - glass) : top,
          post.sy,
          post.w,
          PAINT[fit],
          !above
        );
      }
      g.globalAlpha = seen;
      this.drawPane(x, y - glass, r, mix(1.6, 2.6, f));
      for (const post of posts) {
        const cut = post.sy - glass;
        const top = post.sy - post.h;
        if ((post.town.rent ?? 0) <= plate.ceiling || top >= cut) continue;
        g.globalAlpha = post.seen;
        g.fillStyle = 'rgba(255,255,255,.5)';
        this.oval(post.sx + post.w * 0.17, cut, post.w, post.w * 0.42);
        g.fill();
        this.slab(post.sx, top, cut, post.w, PAINT.tip, true);
      }
      plate.top = Math.min(y - glass, ...posts.map((post) => post.sy - post.h)) - 10;
      if (open === island) this.posts = posts;
      if (f > 0.55) this.tagTowns(posts, seen * clamp((f - 0.55) * 3, 0, 1));
      g.globalAlpha = 1;
    }
  }

  private drawRings(edge: number, x: number, y: number, r: number, f: number): void {
    const { g } = this;
    const sin = Math.sin(this.cam!.tilt);
    const step = edge > 24 ? 10 : edge > 7 ? 5 : 2;
    for (let miles = step; miles <= step * 2 && miles < edge; miles += step) {
      const reach = (r * 0.88 * miles) / edge;
      g.strokeStyle = `rgba(200,215,235,${0.4 * f})`;
      g.lineWidth = 1.2;
      g.setLineDash([3, 6]);
      this.oval(x, y, reach, reach * sin);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = `rgba(220,230,242,${f})`;
      g.font = '500 12px "Instrument Sans", sans-serif';
      g.textAlign = 'center';
      g.fillText(`${miles} mi`, x, y + reach * sin - 4);
    }
  }

  private drawPin(x: number, y: number, size: number): void {
    const { g } = this;
    g.save();
    g.translate(x, y);
    g.scale(size, size * 0.8);
    this.oval(0, 0, 9, 9);
    g.fillStyle = '#fff';
    g.fill();
    g.fillStyle = NAVY;
    g.fillRect(-4.5, -3, 9, 7);
    g.fillRect(-2, -5, 4, 2);
    g.restore();
  }

  private tagTowns(posts: readonly Post[], alpha: number): void {
    const { g } = this;
    const taken: Box[] = this.gripBox ? [this.gripBox] : [];
    const up = posts
      .filter((post) => post.rise > 0.6)
      .sort(
        (a, b) => Number(b.town.id === this.hover) - Number(a.town.id === this.hover) || b.sy - a.sy
      );
    for (const post of up) {
      g.globalAlpha = alpha * post.seen;
      const x = post.sx + post.w * 0.17;
      const top = post.sy - post.h - post.w * 0.17;
      const box = this.tag(post.town.label, x, top - 9, true, taken, 16);
      if (!box || box[1] + box[3] > top - 8) continue;
      g.strokeStyle = 'rgba(255,255,255,.7)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(clamp(x, box[0] + 8, box[0] + box[2] - 8), box[1] + box[3]);
      g.lineTo(x, top - 2);
      g.stroke();
    }
  }

  /** Lines from the labels outside the canvas to the places they name. */
  private drawLabels(): void {
    const { g } = this;
    const flat = Math.sin(this.cam!.tilt);
    const spots: Standing[] = [];
    if (!this.island)
      for (const island of this.islands) {
        const plate = this.plates.get(island.id);
        if (!plate || plate.top == null) continue;
        // Zoomed in, a place can be out of view, and its label goes with it.
        const inView =
          plate.sx > 0 &&
          plate.sx < this.W &&
          plate.sy > this.headBottom + 30 &&
          plate.top < this.H;
        if (inView || this.cam!.z <= ZOOMED)
          spots.push({ id: island.id, x: plate.sx, y: plate.sy, r: plate.r, top: plate.top });
      }
    const boxes = this.hooks.labels(spots);
    g.strokeStyle = 'rgba(255,255,255,.75)';
    g.lineWidth = 1.5;
    for (const spot of spots) {
      const box = boxes.get(spot.id);
      if (!box) continue;
      const bottom = spot.y + spot.r * flat;
      const x = clamp(spot.x, box[0] + 6, box[0] + box[2] - 6);
      const y = clamp((spot.top + spot.y) / 2, box[1], box[1] + box[3]);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(
        x < spot.x - spot.r ? spot.x - spot.r : x > spot.x + spot.r ? spot.x + spot.r : spot.x,
        y < spot.top ? spot.top + 4 : y > bottom ? bottom : y
      );
      g.stroke();
    }
  }

  private moveGrip(): void {
    const { small } = this;
    const flat = Math.sin(this.cam!.tilt);
    const beside = (plate: { r: number }, x: number, glassY: number): Point =>
      small ? [x, glassY - plate.r * flat] : [x - plate.r, glassY];
    if (this.saved) {
      const plate = this.island ? this.plates.get(this.island) : null;
      const [x, y] = plate ? beside(plate, plate.sx, plate.glassY) : [0, 0];
      this.gripBox = this.hooks.grip(x, y, plate ? clamp(plate.swell * 3 - 2, 0, 1) : 0);
      return;
    }
    if (this.focused && this.heroPlate) {
      const [x, y] = beside(this.heroPlate, this.heroPlate.x, this.heroPlate.glassY);
      this.gripBox = this.hooks.grip(x, y, clamp(this.zoom * 3 - 2, 0, 1));
      return;
    }
    const [x, y] = this.project(small ? 700 : 900, small ? 420 : 330, this.glass * this.cam!.k);
    this.gripBox = this.hooks.grip(x, y, 1 - clamp(this.zoom * 4, 0, 1));
  }

  // ---- Pointing and dragging

  /** Zoomed in, the map fades out behind the words, so nothing there can be picked. */
  private behindWords(x: number, y: number): boolean {
    if (this.closeUp() || this.cam!.z <= ZOOMED) return false;
    return this.small || this.saved ? y < this.headBottom : x < this.W * 0.36;
  }

  private hit(x: number, y: number): string | null {
    const cos = Math.cos(this.cam!.tilt);
    if (this.behindWords(x, y)) return null;
    if (this.saved) {
      if (!this.island) return null;
      const post = [...this.posts]
        .reverse()
        .find(
          (p) =>
            Math.abs(x - p.sx) < Math.max(p.w, 16) &&
            y < p.sy + 12 &&
            y > p.sy - p.h - (p.rise > 0.5 ? 34 : 14)
        );
      return post?.town.id ?? null;
    }
    if (this.focused) {
      const near = [...this.around].reverse().find((place) => {
        const t = this.tower(place.id);
        return Math.abs(x - t.sx) < 22 && y < t.sy + 10 && y > t.sy - t.h * cos - 30;
      });
      return near?.id ?? null;
    }
    let best: string | null = null;
    let closest = this.small ? 14 : 9;
    let depth = -Infinity;
    for (const place of this.places) {
      if (place.rent == null || place.offshore) continue;
      const t = this.tower(place.id);
      const tall = this.standing.has(place.id);
      const distance = tall
        ? Math.max(0, Math.abs(x - t.sx) - t.w / 2)
        : Math.hypot(x - t.sx, y - t.sy) * 1.3;
      if (distance > closest || y > t.sy + 8 || y < t.sy - t.h * cos * t.p - 12) continue;
      if (best && distance > closest - 2 && t.depth < depth) continue;
      best = place.id;
      closest = Math.max(distance, 1);
      depth = t.depth;
    }
    return best;
  }

  private listen(): void {
    const { canvas } = this;
    const on = <K extends keyof HTMLElementEventMap>(
      name: K,
      act: (event: HTMLElementEventMap[K]) => void
    ) => {
      // Not passive, so a pinch can be kept from zooming the whole page.
      canvas.addEventListener(name, act, { passive: false });
      this.cleanup.push(() => canvas.removeEventListener(name, act));
    };
    const point = (id: string | null, event: PointerEvent) => {
      canvas.style.cursor = id ? 'pointer' : 'grab';
      this.setHover(id);
      this.hooks.onhover(id, event.offsetX, event.offsetY);
    };
    const grab = (x: number, y: number, far = 0) => {
      const { yaw, tilt, z } = this.goal!;
      const spot = z > ZOOMED && !this.closeUp() ? this.spotAt(x, y) : null;
      this.drag = { x, y, yaw, tilt, far, spot };
    };
    on('pointerdown', (event) => {
      if (!this.goal || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      if (event.pointerType === 'touch') {
        this.fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
        if (this.fingers.size > 1) {
          this.startPinch();
          return;
        }
      }
      grab(event.offsetX, event.offsetY);
    });
    on('pointermove', (event) => {
      if (!this.cam || !this.goal) return;
      if (this.fingers.has(event.pointerId))
        this.fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
      if (this.pinch) {
        this.movePinch();
        return;
      }
      if (this.drag) {
        const dx = event.offsetX - this.drag.x;
        const dy = event.offsetY - this.drag.y;
        const started = this.drag.far > 5;
        this.drag.far = Math.max(this.drag.far, Math.hypot(dx, dy));
        if (this.drag.far <= 5) return;
        const touch = event.pointerType === 'touch';
        // A finger that sets off up or down is scrolling the page. One that sets
        // off sideways has the map, and can then tilt it too.
        if (touch && !started && !this.drag.spot && Math.abs(dy) > Math.abs(dx)) {
          this.drag = null;
          return;
        }
        if (this.drag.spot) this.hold(this.drag.spot, event.offsetX, event.offsetY);
        else {
          // The near side of the map goes the way the finger does.
          this.goal.yaw = this.drag.yaw - dx * (touch ? 0.006 : 0.004);
          this.goal.tilt = clamp(this.drag.tilt + dy * (touch ? 0.005 : 0.003), 0.35, 1.25);
          this.follow();
        }
        point(null, event);
        canvas.style.cursor = 'grabbing';
        return;
      }
      if (event.pointerType !== 'mouse') return;
      if (!this.still) {
        this.lean = (event.offsetX / this.W - 0.5) * 0.09;
        this.wake();
      }
      point(this.hit(event.offsetX, event.offsetY), event);
    });
    const letGo = (event: PointerEvent) => {
      this.fingers.delete(event.pointerId);
      const pinched = this.pinch != null;
      if (pinched) this.pinch = null;
      this.drag = null;
      // The finger left behind after a pinch carries on moving the map, and is never a tap.
      const [rest] = this.fingers.values();
      if (pinched && rest && this.goal) grab(rest[0], rest[1], Infinity);
    };
    on('pointerup', (event) => {
      const tapped = this.drag && this.drag.far <= 5;
      letGo(event);
      if (tapped) this.tap(event.offsetX, event.offsetY);
    });
    on('pointercancel', letGo);
    const twoFingers = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) event.preventDefault();
    };
    on('touchstart', twoFingers);
    on('touchmove', twoFingers);
    // Pinching on a trackpad arrives as a wheel with Ctrl held, or in Safari as a gesture.
    on('wheel', (event) => {
      if (!event.ctrlKey || !this.goal || this.closeUp()) return;
      event.preventDefault();
      const { offsetX: x, offsetY: y } = event;
      this.zoomTo(this.goal.z * Math.exp(-event.deltaY * 0.01), this.spotAt(x, y), x, y);
    });
    let from = 1;
    const gesture = (event: Event) => {
      event.preventDefault();
      if (!this.goal || this.closeUp() || this.fingers.size) return;
      const { scale, clientX, clientY } = event as MouseEvent & { scale: number };
      if (event.type === 'gesturestart') from = this.goal.z;
      const box = canvas.getBoundingClientRect();
      const [x, y] = [clientX - box.left, clientY - box.top];
      this.zoomTo(from * scale, this.spotAt(x, y), x, y);
    };
    for (const name of ['gesturestart', 'gesturechange']) {
      canvas.addEventListener(name, gesture, { passive: false });
      this.cleanup.push(() => canvas.removeEventListener(name, gesture));
    }
    on('pointerleave', (event) => {
      if (!this.drag) point(null, event);
    });
  }

  private span(): { distance: number; angle: number; x: number; y: number } {
    const [a, b] = [...this.fingers.values()];
    return {
      distance: Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])),
      angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
      x: (a[0] + b[0]) / 2,
      y: (a[1] + b[1]) / 2
    };
  }

  private startPinch(): void {
    const { distance, angle, x, y } = this.span();
    const { z, yaw } = this.goal!;
    this.drag = null;
    this.pinch = { distance, angle, twist: 0, z, yaw, spot: this.spotAt(x, y) };
  }

  private movePinch(): void {
    if (!this.pinch || this.fingers.size < 2) return;
    const { distance, angle, x, y } = this.span();
    const grown = distance / this.pinch.distance;
    if (this.closeUp()) {
      // There is nothing more to see up close, but pinching in goes back out.
      if (grown < 0.75) {
        this.pinch = null;
        this.hooks.onback();
      }
      return;
    }
    // Follow the turn between frames, so passing half a circle doesn't spin the map.
    const turned = angle - this.pinch.angle;
    this.pinch.angle = angle;
    this.pinch.twist += Math.atan2(Math.sin(turned), Math.cos(turned));
    // Fingers always twist a little; only a clear twist turns the map.
    const { twist } = this.pinch;
    this.goal!.yaw = this.pinch.yaw + Math.sign(twist) * Math.max(0, Math.abs(twist) - 0.15);
    this.zoomTo(this.pinch.z * grown, this.pinch.spot, x, y);
  }

  private tap(x: number, y: number): void {
    if (!this.cam) return;
    const id = this.hit(x, y);
    if (!this.saved) {
      if (id) this.hooks.onplace(id);
      else if (this.focused) this.hooks.onback();
      return;
    }
    if (id) {
      this.hooks.ontown(id);
      return;
    }
    const under = this.islands.find((island) => {
      const plate = this.plates.get(island.id);
      return (
        plate?.top != null &&
        Math.abs(x - plate.sx) < plate.r &&
        y < plate.sy + plate.r &&
        y > plate.top
      );
    });
    if (this.island && !under) this.hooks.onback();
    else if (!this.island && under) this.hooks.onisland(under.id);
  }

  /** Redraw once, for when the page's fonts arrive. */
  refresh(): void {
    this.wake();
  }
}
