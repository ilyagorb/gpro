/** Shared pieces of the crash course demos: the pulse, canvas helpers, drawing, and the real radargrams. */
import { useEffect, useRef, useState } from "react";
import { COLORMAPS } from "../../lib/colormaps";
import { T } from "../../lib/theme";
import { LOGO_AMBER } from "../Logo";
import REAL from "./realData.json";

/** Speed of light, m/ns. */
export const C = 0.2998;

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * The radar pulse, shaped like the one in the real data of this course (a
 * 500 MHz antenna): a small negative lobe, a large positive, a larger
 * negative and a smaller positive one (about -0.13, 0.65, -1, 0.45). tau in
 * ns, with the first large lobe at 0; f in GHz.
 */
export function wavelet(tau: number, f = 0.42) {
  const k = 0.42 / f; // stretch for other frequencies
  const s = tau - 0.25 / f;
  return (-Math.sin(2 * Math.PI * f * s) * Math.exp(-(((s - 0.4 * k) / (1.5 * k)) ** 2))) / 0.985;
}

export const font = (u: number, size = 0.68) => `${size * u}px Inter, ui-sans-serif, system-ui, sans-serif`;

/**
 * A canvas that follows its CSS size. `draw` gets the size in CSS pixels and
 * `u`, the pixels in one rem. It runs after every render, on resize, and when
 * `repaint` is called (from an animation or a pointer handler).
 */
export function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number, u: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const paint = useRef(() => {});
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    paint.current = () => {
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawRef.current(ctx, w, h, parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    };
    const ro = new ResizeObserver(() => paint.current());
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { paint.current(); });
  return { ref, repaint: () => paint.current() };
}

let scratch: HTMLCanvasElement | null = null;

/** Draw nx by nt amplitudes (-1..1, black to white) into a rectangle. NaN is left empty. `smooth` false draws every value as a block. */
export function paintRadargram(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  nx: number, nt: number, amp: (i: number, j: number) => number, smooth = true,
) {
  const lut = COLORMAPS.gray;
  scratch ??= document.createElement("canvas");
  if (scratch.width !== nx || scratch.height !== nt) { scratch.width = nx; scratch.height = nt; }
  const sctx = scratch.getContext("2d")!;
  const img = sctx.createImageData(nx, nt);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nt; j++) {
      const a = amp(i, j);
      if (Number.isNaN(a)) continue;
      const li = clamp(((a + 1) * 127.5) | 0, 0, 255) * 3, k = (j * nx + i) * 4;
      img.data[k] = lut[li];
      img.data[k + 1] = lut[li + 1];
      img.data[k + 2] = lut[li + 2];
      img.data[k + 3] = 255;
    }
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = smooth;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(scratch, 0, 0, nx, nt, x, y, w, h);
}

/** A wiggle trace: the positive half filled. Amplitudes are drawn sideways from x, `scale` px per unit. */
export function paintWiggle(
  ctx: CanvasRenderingContext2D, x: number, y: number, h: number, scale: number, n: number, amp: (j: number) => number,
) {
  const area = new Path2D(), line = new Path2D();
  area.moveTo(x, y);
  for (let j = 0; j < n; j++) {
    const a = clamp(amp(j), -1.6, 1.6), py = y + ((j + 0.5) / n) * h;
    area.lineTo(x + Math.max(0, a) * scale, py);
    line.lineTo(x + a * scale, py);
  }
  area.lineTo(x, y + h);
  ctx.fillStyle = "rgba(246, 166, 53, 0.8)";
  ctx.fill(area);
  ctx.strokeStyle = "rgba(236, 230, 218, 0.85)";
  ctx.lineWidth = 1;
  ctx.stroke(line);
}

/** Axis labels left of a plot (time in ns, or depth in m) and below it (distance). */
export function paintAxes(
  ctx: CanvasRenderingContext2D, u: number, px: number, py: number, pw: number, ph: number,
  length: number, window: number, step = 10, unit = "ns",
) {
  const xStep = Math.max(1, Math.ceil((2.6 * u) / (pw / length))); // whole metres, at least 2.6 rem apart
  ctx.font = font(u);
  ctx.textBaseline = "middle";
  ctx.fillStyle = T.faint;
  ctx.textAlign = "right";
  for (let t = step; t < window - step / 4; t += step) ctx.fillText(`${+t.toFixed(2)} ${unit}`, px - 0.5 * u, py + (t / window) * ph);
  ctx.textAlign = "center";
  for (let m = xStep; m < length; m += xStep) ctx.fillText(`${m} m`, px + (m / length) * pw, py + ph + 0.75 * u);
  ctx.textAlign = "left";
}

/** A block of ground with the surface on top. wet: 0 dry and light, 1 wet and dark. */
export function paintGround(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, wet = 0.5) {
  const top = [46 - 24 * wet, 37 - 18 * wet, 26 - 11 * wet];
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, `rgb(${top.join(",")})`);
  g.addColorStop(1, `rgb(${top.map((c) => Math.round(c * 0.45)).join(",")})`);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = T.muted;
  ctx.fillRect(x, y - 1, w, 1.5);
}

/**
 * The pulse going down from an antenna at (x, y): half a circle of radius r. It goes
 * out in every direction, strongest straight down and weaker towards the sides, so
 * the line fades towards the surface. Uses the current stroke style; alpha is the
 * strength straight down. sx stretches it sideways, for a view that is not drawn to scale
 * (a metre across sx times as many pixels as a metre down).
 */
export function paintWavefront(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, sx = 1) {
  if (r <= 0 || alpha <= 0) return;
  const n = 36;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI, a1 = ((k + 1) / n) * Math.PI;
    const down = Math.sin((a0 + a1) / 2); // cos of the angle from straight down
    ctx.globalAlpha = alpha * (0.15 + 0.85 * down * down);
    ctx.beginPath();
    ctx.ellipse(x, y, r * sx, r, 0, a0 - 0.01, a1 + 0.01);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** A pipe seen end on. r is its radius in px; small pipes are drawn at a readable size. */
export function paintPipe(ctx: CanvasRenderingContext2D, x: number, y: number, u: number, glow = 0, r = 0) {
  ctx.save();
  if (glow > 0) { ctx.shadowColor = T.accentHi; ctx.shadowBlur = 1.2 * u * glow; }
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.38 * u, r), 0, 2 * Math.PI);
  ctx.fillStyle = T.raised;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = glow > 0 ? T.accentHi : T.soft;
  ctx.stroke();
  ctx.restore();
}

/** A small cart standing on the surface at (x, y), about 2 rem high. */
export function paintCart(ctx: CanvasRenderingContext2D, x: number, y: number, u: number) {
  const r = 0.32 * u, wy = y - r - 1;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = LOGO_AMBER;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.roundRect(x - 1.05 * u, wy - 0.7 * u, 2.1 * u, 0.62 * u, 0.12 * u);
  ctx.fill();
  ctx.lineWidth = 0.15 * u;
  ctx.beginPath();
  ctx.moveTo(x - 0.6 * u, wy - 0.6 * u);
  ctx.lineTo(x - 1.45 * u, wy - 1.55 * u);
  ctx.lineTo(x - 1.85 * u, wy - 1.6 * u);
  ctx.stroke();
  for (const s of [-1, 1]) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x + s * 0.68 * u, wy, r + 0.09 * u, 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.beginPath();
    ctx.arc(x + s * 0.68 * u, wy, r, 0, 2 * Math.PI);
    ctx.arc(x + s * 0.68 * u, wy, r * 0.42, 0, 2 * Math.PI, true);
    ctx.fill();
  }
  ctx.restore();
}

/* ---- real radargrams ------------------------------------------------------ */

/** A hyperbola fitted to the real data (see web/scripts/learn_data.py): x in m from the left of the crop, t in ns.
 *  A wide object has a flat top that a point hyperbola does not fit, so it has no velocity. */
export interface Fit { x: number; t: number; v?: number; depth?: number; truth?: string; wide?: boolean }

export interface RealMeta {
  file: string; site: string; line: string;
  nx: number; nt: number; dx: number; dt: number; eps: number;
  hyperbolas: Fit[];
}

export type RealName = keyof typeof REAL;
const REAL_DATA = REAL as Record<RealName, RealMeta>;

export interface Real extends RealMeta {
  /** amplitude -1..1 of trace i, sample j at data[j * nx + i] */
  data: Float32Array;
  length: number;
  window: number;
}

const realCache = new Map<string, Promise<Real>>();

async function loadReal(name: RealName): Promise<Real> {
  const meta = REAL_DATA[name];
  const blob = await (await fetch(new URL(meta.file, document.baseURI))).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = document.createElement("canvas");
  c.width = meta.nx;
  c.height = meta.nt;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = ctx.getImageData(0, 0, meta.nx, meta.nt).data;
  const data = new Float32Array(meta.nx * meta.nt);
  for (let k = 0; k < data.length; k++) data[k] = (px[k * 4] - 127.5) / 127.5;
  return { ...meta, data, length: meta.nx * meta.dx, window: meta.nt * meta.dt };
}

/** One of the real radargrams of the course, or null while it loads. */
export function useReal(name: RealName): Real | null {
  const [real, setReal] = useState<Real | null>(null);
  useEffect(() => {
    let live = true;
    setReal(null);
    if (!realCache.has(name)) realCache.set(name, loadReal(name));
    realCache.get(name)!.then((r) => { if (live) setReal(r); }, () => realCache.delete(name));
    return () => { live = false; };
  }, [name]);
  return real;
}

export const DATA_CREDIT = {
  text: "R. ter Huurne, GPR dataset with ground truth of utility surveys, 4TU.ResearchData, CC0",
  url: "https://doi.org/10.4121/96303227-5886-41c9-8607-70fdd2cfe7c1",
};
