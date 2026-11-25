/**
 * A made-up radargram that looks like a real one: what a 500 MHz cart records
 * in sandy ground, after time zero, dewow, background removal and gain.
 * Everything is an echo of one pulse (see `wavelet`):
 *
 * - the ground surface, a little uneven, with a faint ringing band under it;
 * - stones, most of them near the surface, each a small hyperbola;
 * - soil layers with rough, patchy boundaries;
 * - pipes: metal, or plastic that is empty or full of water;
 * - plates: flat reflectors of limited width, with edges and multiples;
 * - noise with the bandwidth of the antenna, growing with depth because the
 *   gain lifts it together with the weak deep echoes.
 *
 * Amplitudes are in display units: 1 is full white or black.
 */
import { hash, rng } from "../ScanBand";
import { C, clamp, wavelet } from "./radar";

export type Material = "metal" | "air" | "water";

/**
 * A pipe: x where the line crosses it and d the depth of its top, in m; dia in m. angle is how
 * the line crosses it in degrees, 90 (the default) for square across.
 */
export interface Pipe { x: number; d: number; dia: number; kind: Material; angle?: number }
export interface Stone { x: number; d: number }
/** A soil layer boundary: its mean depth in m, and the signed strength of its echo. With a seed
 *  its wobble is its own, so adding or removing other layers does not change its shape. */
export interface Layer { d: number; a: number; seed?: number }
/**
 * Something flat from x0 to x1 at depth d (m): a metal plate, a slab, or a pipe the
 * line runs along. a is the signed strength of its echo; `ring` adds the cycles a
 * metal echo rings for, and `multiples` the echoes that bounce between it and the
 * surface and come back at two, three... times its time.
 */
export interface Plate { x0: number; x1: number; d: number; a: number; ring?: boolean; multiples?: number }

export interface SynthSpec {
  /** line length in m and time window in ns */
  length: number;
  window: number;
  /** velocity in the ground, m/ns */
  v: number;
  nx: number;
  nt: number;
  pipes: Pipe[];
  /** each soil layer boundary: its mean depth in m (random polarity), or a Layer */
  layers?: (number | Layer)[];
  /** the two patchy layers just under the surface (paving sand, road base); on by default */
  shallow?: boolean;
  plates?: Plate[];
  /** wet clay or salty ground: echoes lose 1/e of their strength every `absorb` ns */
  absorb?: number;
  /** number of stones */
  stones?: number;
  /** with a seed the stones are placed on their own, so the rest of the scene does not move them,
   *  and adding stones keeps the ones already there */
  stoneSeed?: number;
  /** the deepest a stone can be, m; by default the bottom of the time window */
  stoneDepth?: number;
  /** false for a stone that would sit inside something else; it is left out, and the others stay where they were */
  keepStone?: (x: number, d: number) => boolean;
  /** pulse frequency in the ground, GHz: 0.42 (the default) for the 500 MHz antenna of the real data */
  f?: number;
  noise?: number;
  seed?: number;
}

export interface Synth {
  spec: SynthSpec;
  dx: number;
  dt: number;
  /** amplitude of trace i, sample j at data[j * nx + i] */
  data: Float32Array;
  stones: Stone[];
  /** depth of each layer boundary at x */
  layerDepth: ((x: number) => number)[];
}

const WATER_V = 0.033; // m/ns

/** Echoes lose strength with time even after gain. */
const fade = (t: number) => 1 / (1 + t / 40);

export function synthesize(spec: SynthSpec): Synth {
  const { length, window, v, nx, nt } = spec;
  const dx = length / nx, dt = window / nt;
  const F = spec.f ?? 0.42, k = 0.42 / F; // k stretches the times tied to the length of the pulse
  const data = new Float32Array(nx * nt);
  const r = rng(spec.seed ?? 7);
  const phase = () => 2 * Math.PI * r();

  /** One echo arriving at t ns on trace i. */
  const add = (i: number, t: number, a: number) => {
    if (spec.absorb) a *= Math.exp(-t / spec.absorb);
    const j0 = Math.max(0, Math.floor((t - 2 * k) / dt)), j1 = Math.min(nt - 1, Math.ceil((t + 4.5 * k) / dt));
    for (let j = j0; j <= j1; j++) data[j * nx + i] += a * wavelet((j + 0.5) * dt - t, F);
  };
  const xOf = (i: number) => (i + 0.5) * dx;

  // the surface, and the ringing band background removal leaves under it
  const ps = [phase(), phase(), phase(), phase()];
  for (let i = 0; i < nx; i++) {
    const x = xOf(i);
    add(i, 0.35 + 0.12 * Math.sin(x / 0.9 + ps[0]), 0.75 + 0.3 * Math.sin(x / 1.7 + ps[1]) + 0.2 * Math.sin(x / 0.37 + ps[2]));
    add(i, 3.3, 0.14 * Math.sin(x / 0.6 + ps[3]));
  }

  // soil layers, after two patchy ones just under the surface (paving sand, road base)
  const boundary = (z0: number, strength: number, fixed?: number, seed?: number) => {
    const own = seed === undefined ? r : rng(seed);
    const p = Array.from({ length: 5 }, () => 2 * Math.PI * own());
    const sign = fixed ?? (r() < 0.5 ? -1 : 1);
    const depth = (x: number) => z0 + 0.05 * Math.sin(x / 1.1 + p[0]) + 0.025 * Math.sin(x / 0.37 + p[1]) + 0.008 * Math.sin(x / 0.11 + p[4]);
    for (let i = 0; i < nx; i++) {
      const x = xOf(i), t = (2 * depth(x)) / v;
      // a layer given with its polarity is shown as an example, so it is never patchy enough to vanish
      const patch = fixed === undefined
        ? clamp(0.55 + 0.6 * Math.sin(x / 0.8 + p[2]) + 0.3 * Math.sin(x / 0.29 + p[3]), 0, 1.2)
        : clamp(0.8 + 0.25 * Math.sin(x / 0.8 + p[2]) + 0.15 * Math.sin(x / 0.29 + p[3]), 0.4, 1.2);
      add(i, t, sign * strength * patch * fade(t));
    }
    return depth;
  };
  if (spec.shallow ?? true) {
    boundary(0.17, 0.3);
    boundary(0.31, 0.24);
  }
  const layerDepth = (spec.layers ?? []).map((l) =>
    typeof l === "number" ? boundary(l, 0.32) : boundary(l.d, Math.abs(l.a), Math.sign(l.a), l.seed));

  // stones: most of them in the top 0.45 m
  const maxDepth = spec.stoneDepth ?? (v * window) / 2;
  const sr = spec.stoneSeed === undefined ? r : rng(spec.stoneSeed);
  const stones: Stone[] = [];
  for (let n = 0; n < (spec.stones ?? Math.round(length * 8)); n++) {
    const shallow = sr() < 0.7;
    const s = { x: sr() * length, d: shallow ? 0.08 + 0.37 * sr() : 0.45 + (maxDepth - 0.6) * sr() };
    const a = (sr() < 0.5 ? -1 : 1) * (shallow ? 0.12 + 0.3 * sr() : 0.07 + 0.18 * sr());
    if (spec.keepStone && !spec.keepStone(s.x, s.d)) continue;
    stones.push(s);
    for (let i = 0; i < nx; i++) {
      const h = Math.hypot(s.d, xOf(i) - s.x), cos = s.d / h;
      if (cos < 0.6) continue;
      const t = (2 * h) / v;
      add(i, t, a * cos ** 4 * fade(t));
    }
  }

  // pipes
  for (const p of spec.pipes) {
    const R = p.dia / 2, zc = p.d + R, across = Math.sin(((p.angle ?? 90) * Math.PI) / 180);
    for (let i = 0; i < nx; i++) {
      // crossed at a slant, the pipe is nearer to the antenna than the distance along the line
      const h = Math.hypot(zc, (xOf(i) - p.x) * across), cos = zc / h;
      if (cos < 0.45) continue;
      const t = (2 * (h - R)) / v;
      const w = cos ** 3 * Math.sqrt(0.6 / (h - R + 0.3)) * fade(t);
      if (p.kind === "metal") {
        // everything bounces back, and the echo rings for a few cycles
        add(i, t, 1.2 * w);
        add(i, t + 1 / F, 0.55 * w);
        add(i, t + 2 / F, 0.22 * w);
      } else if (p.kind === "air") {
        // soil to air flips the pulse; the far wall (air to soil) does not, and comes soon: air is fast
        add(i, t, -0.68 * w);
        add(i, t + ((4 * R) / C) * cos, 0.38 * w);
      } else {
        // soil to water keeps the pulse; the far wall flips it and comes late: water is slow
        add(i, t, 0.65 * w);
        add(i, t + ((4 * R) / WATER_V) * cos, -0.42 * w * Math.exp(-p.dia));
      }
    }
  }

  // plates: a flat echo over their width that weakens to half at the edges, where it carries on
  // down as half a hyperbola on the outside; and the multiples, the same shape again further down
  for (const pl of spec.plates ?? []) {
    const t1 = (2 * pl.d) / v, n = 1 + (pl.multiples ?? 0);
    for (let i = 0; i < nx; i++) {
      const x = xOf(i);
      let h = pl.d, s = 1;
      if (x < pl.x0 || x > pl.x1) {
        const off = x < pl.x0 ? pl.x0 - x : x - pl.x1;
        h = Math.hypot(pl.d, off);
        const cos = pl.d / h;
        if (cos < 0.5) continue;
        s = 0.5 * cos ** 3;
      } else {
        s = 0.5 + 0.5 * clamp(Math.min(x - pl.x0, pl.x1 - x) / 0.08, 0, 1);
      }
      for (let m = 1; m <= n; m++) {
        // each trip back down flips the pulse at the surface and loses some of it
        const t = (2 * h) / v + (m - 1) * t1;
        const a = pl.a * s * (-0.62) ** (m - 1) * fade(t);
        add(i, t, a);
        if (pl.ring) {
          add(i, t + 1 / F, 0.5 * a);
          add(i, t + 2 / F, 0.2 * a);
        }
      }
    }
  }

  // noise: random samples filtered to the pulse's band, smoothed across a few traces (real noise
  // streaks sideways), growing with time
  const kernel: number[] = [];
  for (let m = Math.floor((-1.6 * k) / dt); m <= Math.ceil((3.6 * k) / dt); m++) kernel.push(wavelet(m * dt, F));
  const norm = Math.sqrt(kernel.reduce((s, c) => s + c * c, 0));
  const k0 = Math.floor((-1.6 * k) / dt), seed = (spec.seed ?? 7) * 7919;
  const raw = new Float32Array(nx * nt);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nt; j++) {
      let s = 0;
      for (let m = 0; m < kernel.length; m++) s += kernel[m] * hash(i + seed, j + k0 + m);
      raw[j * nx + i] = (s / norm) * 3.4;
    }
  }
  const level = spec.noise ?? 0.08;
  const taps = [0.12, 0.22, 0.32, 0.22, 0.12];
  const gain = 1 / Math.sqrt(taps.reduce((s, c) => s + c * c, 0)) / 2;
  for (let j = 0; j < nt; j++) {
    const g = level * gain * (0.35 + (1.5 * j) / nt);
    for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let m = 0; m < 5; m++) s += taps[m] * raw[j * nx + clamp(i + m - 2, 0, nx - 1)];
      data[j * nx + i] += g * s;
    }
  }

  return { spec, dx, dt, data, stones, layerDepth };
}

/** Two-way time from an antenna at x to the nearest point of a pipe, ns, and how far off vertical it is (cos). */
export function pipeEcho(p: Pipe, x: number, v: number) {
  const R = p.dia / 2, zc = p.d + R, h = Math.hypot(zc, (x - p.x) * Math.sin(((p.angle ?? 90) * Math.PI) / 180));
  return { t: (2 * (h - R)) / v, dist: h - R, cos: zc / h };
}
