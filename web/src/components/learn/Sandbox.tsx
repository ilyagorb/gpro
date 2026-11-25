import { Eye, EyeOff, Layers, Plus, RectangleHorizontal, RotateCcw, Shuffle, Trash2 } from "lucide-react";
import { ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { T } from "../../lib/theme";
import { clamp, font, paintAxes, paintCart, paintRadargram, paintWiggle, useCanvas } from "./radar";
import { Material, Plate, synthesize } from "./synth";

/* ---- the scene ------------------------------------------------------------ */

const LENGTH = 6; // m along the line
const DEPTH = 2.5; // m of ground shown
const ACROSS = 0.8; // m shown on each side of the line in the view from above
const NX = 240; // a trace every 2.5 cm

type SoilKey = "dry" | "damp" | "wet" | "clay";
/** absorb: echoes lose 1/e every so many ns with the 500 MHz antenna (see synth.ts) */
const SOILS: { key: SoilKey; label: string; v: number; absorb: number; wet: number }[] = [
  { key: "dry", label: "Dry sand", v: 0.15, absorb: 200, wet: 0 },
  { key: "damp", label: "Damp soil", v: 0.1, absorb: 90, wet: 0.5 },
  { key: "wet", label: "Wet sand", v: 0.065, absorb: 45, wet: 1 },
  { key: "clay", label: "Wet clay", v: 0.075, absorb: 12, wet: 0.9 },
];

/** f is the frequency of the pulse once in the ground, GHz: lower than the antenna's name. */
const ANTENNAS = [
  { mhz: 250, label: "250 MHz", f: 0.21 },
  { mhz: 500, label: "500 MHz", f: 0.42 },
  { mhz: 1000, label: "1000 MHz", f: 0.84 },
];

const SIZES = [20, 40, 75, 110, 160, 250, 400, 630, 1000]; // mm, common pipe and duct sizes
const PIPE_KINDS: { key: Material; label: string }[] = [
  { key: "metal", label: "Metal" },
  { key: "air", label: "Plastic, empty" },
  { key: "water", label: "Plastic, with water" },
];

type SlabKind = "concrete" | "metal";
type LayerKind = "wetter" | "drier";

/**
 * angle is the direction of the pipe seen from above, in degrees from the survey line: 90 is
 * square across, 30 and 150 are the same slant leaning opposite ways.
 */
type Pipe = { id: number; type: "pipe"; x: number; d: number; dia: number; kind: Material; angle: number };
type Item =
  | Pipe
  | { id: number; type: "slab"; x: number; d: number; width: number; kind: SlabKind }
  | { id: number; type: "layer"; d: number; kind: LayerKind };

interface Scene { items: Item[]; soil: SoilKey; antenna: number; window: number; stones: number }

const EXAMPLE: Scene = {
  soil: "damp", antenna: 500, window: 50, stones: 30,
  items: [
    { id: 1, type: "pipe", x: 1.1, d: 0.5, dia: 0.11, kind: "metal", angle: 90 },
    { id: 2, type: "pipe", x: 2.5, d: 0.85, dia: 0.25, kind: "air", angle: 90 },
    { id: 3, type: "pipe", x: 3.6, d: 0.35, dia: 0.04, kind: "metal", angle: 55 },
    { id: 4, type: "pipe", x: 4.9, d: 0.65, dia: 0.16, kind: "water", angle: 90 },
    { id: 5, type: "layer", d: 1.6, kind: "wetter" },
  ],
};

const SLAB_THICK: Record<SlabKind, number> = { concrete: 0.15, metal: 0.02 };
const PIPE_FILL: Record<Material, string> = { metal: "#9aa1a8", air: "#3a342b", water: "#4d7a9c" };
const PIPE_EDGE: Record<Material, string> = { metal: "#d3d7da", air: "#cdc4b5", water: "#8fb4cf" };
const SLAB_FILL: Record<SlabKind, string> = { concrete: "#8a8174", metal: "#9aa1a8" };
const NAMES: Record<Item["type"], string> = { pipe: "Pipe", slab: "Slab", layer: "Soil layer" };

const STORE = "gpro.sandbox";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const onLine = (x: unknown) => isNum(x) && x >= 0 && x <= LENGTH;

/** True for an item the editor can draw and edit. */
function validItem(it: Item | null): boolean {
  if (!it || !isNum(it.id) || !isNum(it.d)) return false;
  if (it.type === "pipe") return onLine(it.x) && isNum(it.dia) && isNum(it.angle) && PIPE_KINDS.some((k) => k.key === it.kind);
  if (it.type === "slab") return onLine(it.x) && isNum(it.width) && it.kind in SLAB_THICK;
  return it.type === "layer" && (it.kind === "wetter" || it.kind === "drier");
}

/** The scene saved in this browser, or the example when there is none or it does not fit. */
function loadScene(): Scene {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? "null") as Scene | null;
    if (s && Array.isArray(s.items) && s.items.every(validItem) && isNum(s.window) && isNum(s.stones)
      && SOILS.some((x) => x.key === s.soil) && ANTENNAS.some((a) => a.mhz === s.antenna)) return s;
  } catch { /* no storage, or not valid JSON */ }
  return EXAMPLE;
}

const soilOf = (s: Scene) => SOILS.find((x) => x.key === s.soil)!;
const antennaOf = (s: Scene) => ANTENNAS.find((a) => a.mhz === s.antenna)!;
const nextId = (items: Item[]) => items.reduce((m, it) => Math.max(m, it.id), 0) + 1;
/** The angle between pipe and line, 15..90, whichever way the pipe leans. */
const crossing = (angle: number) => Math.round(angle <= 90 ? angle : 180 - angle);
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Samples per trace: enough for the pulse, but no more than the screen can show. */
const samplesFor = (s: Scene) => clamp(Math.round(s.window / ((0.2 * 0.42) / antennaOf(s).f)), 120, 620);

function build(s: Scene) {
  const soil = soilOf(s), ant = antennaOf(s);
  const plates: Plate[] = [];
  for (const it of s.items) {
    if (it.type !== "slab") continue;
    const x0 = it.x - it.width / 2, x1 = it.x + it.width / 2;
    if (it.kind === "metal") plates.push({ x0, x1, d: it.d, a: 1.05, ring: true, multiples: 3 });
    else {
      // concrete: a moderate echo from the top, and a weaker reversed one from the bottom
      plates.push({ x0, x1, d: it.d, a: 0.5 });
      plates.push({ x0, x1, d: it.d + SLAB_THICK.concrete, a: -0.28 });
    }
  }
  // no stone inside a pipe or a slab
  const keepStone = (x: number, d: number) => s.items.every((it) =>
    it.type === "pipe" ? Math.hypot(x - it.x, d - it.d - it.dia / 2) > it.dia / 2 + 0.06
      : it.type === "slab" ? Math.abs(x - it.x) > it.width / 2 + 0.06 || d < it.d - 0.06 || d > it.d + SLAB_THICK[it.kind] + 0.06
        : true);
  return synthesize({
    length: LENGTH, window: s.window, v: soil.v, nx: NX, nt: samplesFor(s), f: ant.f,
    // higher frequencies die out faster
    absorb: soil.absorb * (0.42 / ant.f),
    pipes: s.items.flatMap((it) => it.type === "pipe" ? [{ x: it.x, d: it.d, dia: it.dia, kind: it.kind, angle: it.angle }] : []),
    layers: s.items.flatMap((it) => it.type === "layer" ? [{ d: it.d, a: it.kind === "wetter" ? 0.6 : -0.6, seed: it.id * 977 + 13 }] : []),
    plates, stones: s.stones, stoneSeed: 101, stoneDepth: DEPTH, keepStone, seed: 7,
  });
}

/** A few random things, no two pipes touching. */
function randomScene(s: Scene): Scene {
  const r = Math.random;
  const pick = <V,>(xs: V[]) => xs[Math.floor(r() * xs.length)];
  const items: Item[] = [];
  let id = 1;
  const want = 2 + Math.floor(r() * 3);
  for (let tries = 0; tries < 200 && items.length < want; tries++) {
    const dia = pick(SIZES.slice(0, 7)) / 1000, x = 0.5 + (LENGTH - 1) * r(), d = 0.25 + 1.3 * r();
    const clear = items.every((it) => it.type !== "pipe" || Math.hypot(x - it.x, d + dia / 2 - it.d - it.dia / 2) > (dia + it.dia) / 2 + 0.3);
    if (!clear) continue;
    items.push({ id: id++, type: "pipe", x, d, dia, kind: pick(PIPE_KINDS).key, angle: r() < 0.65 ? 90 : 30 + 10 * Math.floor(r() * 13) });
  }
  if (r() < 0.3) items.push({ id: id++, type: "slab", x: 1 + 4 * r(), d: 0.15 + 0.15 * r(), width: 0.5 + r(), kind: pick(["concrete", "metal"] as SlabKind[]) });
  if (r() < 0.6) items.push({ id: id++, type: "layer", d: 1.2 + 1.0 * r(), kind: r() < 0.6 ? "wetter" : "drier" });
  return { ...s, items, stones: 10 + Math.floor(40 * r()) };
}

/* ---- layout shared by drawing and the pointer ----------------------------- */

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/**
 * All three views share their left and right edges, so a place on the line is at the same x in
 * each. The two views of the ground are drawn to scale, a metre one way as long as a metre the
 * other, so their heights follow the width.
 */
function frame(w: number, u: number) {
  const ml = 3.4 * u, pw = w - ml - 0.6 * u, scale = pw / LENGTH;
  return { ml, pw, scale, px: (x: number) => ml + x * scale };
}
function planFrame(w: number, u: number) {
  const f = frame(w, u), top = 0.4 * u, ph = 2 * ACROSS * f.scale;
  // y is metres to the left of the line, drawn upwards
  return { ...f, top, ph, height: Math.round(top + ph + 0.4 * u), py: (y: number) => top + (ACROSS - y) * f.scale };
}
function groundFrame(w: number, u: number) {
  const f = frame(w, u), top = 2.4 * u, ph = DEPTH * f.scale;
  return { ...f, top, ph, height: Math.round(top + ph + 1.6 * u), py: (d: number) => top + d * f.scale };
}

/** Make a canvas as tall as its view needs; true when it already is. */
function fits(ctx: CanvasRenderingContext2D, h: number, height: number, repaint: () => void) {
  if (Math.abs(h - height) <= 0.5) return true;
  ctx.canvas.style.height = `${height}px`;
  requestAnimationFrame(repaint);
  return false;
}

function groundColor(wet: number, k = 1) {
  return `rgb(${[46 - 24 * wet, 37 - 18 * wet, 26 - 11 * wet].map((c) => Math.round(c * k)).join(",")})`;
}

/** Where the round handle that turns a pipe is in the view from above, in px. */
function turnHandle(p: Pipe, g: ReturnType<typeof planFrame>) {
  const reach = 0.62 * ACROSS, cot = Math.cos(rad(p.angle)) / Math.sin(rad(p.angle));
  let x = p.x + reach * cot, y = reach;
  if (x < 0.1 || x > LENGTH - 0.1) { x = p.x - reach * cot; y = -reach; }
  return { hx: g.px(x), hy: g.py(y) };
}

/* ---- the editor ------------------------------------------------------------ */

type Drag = { what: "cart" } | { what: "move"; id: number; dx: number; dd: number } | { what: "turn"; id: number };

export default function Sandbox() {
  const [scene, setScene] = useState<Scene>(loadScene);
  const [sel, setSel] = useState<number | null>(null);
  const [hidden, setHidden] = useState(false);
  const [marks, setMarks] = useState(false);
  const [at, setAt] = useState(LENGTH / 2); // the trace shown on the right, m
  const drag = useRef<Drag | null>(null);

  const later = useDeferredValue(scene);
  const synth = useMemo(() => build(later), [later]);
  const soil = soilOf(scene);
  const nt = synth.spec.nt;
  const selected = scene.items.find((it) => it.id === sel) ?? null;
  const reach = (soil.v * scene.window) / 2;

  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(scene)); } catch { /* fine without */ }
  }, [scene]);

  const update = (id: number, patch: Partial<Item>) =>
    setScene((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)) }));
  const remove = (id: number) => {
    setScene((s) => ({ ...s, items: s.items.filter((it) => it.id !== id) }));
    setSel(null);
  };
  const add = (make: (id: number) => Item) => {
    const it = make(nextId(scene.items));
    setHidden(false);
    setScene({ ...scene, items: [...scene.items, it] });
    setSel(it.id);
  };

  // Delete removes the selected thing, unless you are typing somewhere
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sel === null || hidden || (e.key !== "Delete" && e.key !== "Backspace")) return;
      if ((e.target as HTMLElement)?.closest?.("input, select, textarea")) return;
      e.preventDefault();
      remove(sel);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sel, hidden]);

  // each layer's wobble comes from the synthesis, which runs a moment behind; it is shifted to the layer's current depth
  const wobble = new Map<number, (x: number) => number>();
  later.items.filter((it) => it.type === "layer").forEach((it, k) => {
    const depth = synth.layerDepth[k];
    if (depth) wobble.set(it.id, (x) => depth(x) - it.d);
  });
  const layerAt = (it: Extract<Item, { type: "layer" }>, x: number) => it.d + (wobble.get(it.id)?.(x) ?? 0);

  /* ---- the view from above ---- */
  const plan = useCanvas((ctx, w, h, u) => {
    const g = planFrame(w, u);
    if (!fits(ctx, h, g.height, () => plan.repaint())) return;
    const { ml, pw, top, ph, px, py, scale } = g;
    ctx.fillStyle = groundColor(soil.wet, 0.85);
    ctx.fillRect(ml, top, pw, ph);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ml, top, pw, ph);
    ctx.clip();
    gridLines(ctx, g, ACROSS * scale, ph);

    if (!hidden) {
      for (const it of scene.items) {
        if (it.type !== "slab") continue;
        ctx.fillStyle = SLAB_FILL[it.kind];
        ctx.globalAlpha = 0.55;
        ctx.fillRect(px(it.x - it.width / 2), top, it.width * scale, ph);
        ctx.globalAlpha = 1;
        if (it.id === sel) {
          ctx.strokeStyle = T.accentHi;
          ctx.lineWidth = 2;
          ctx.strokeRect(px(it.x - it.width / 2), top + 1, it.width * scale, ph - 2);
        }
      }
      // pipes: a band as wide as the pipe, running the way it lies
      for (const it of scene.items) {
        if (it.type !== "pipe") continue;
        const cx = px(it.x), cy = py(0), dx = Math.cos(rad(it.angle)), dy = -Math.sin(rad(it.angle));
        const L = 2 * (ACROSS / Math.sin(rad(it.angle))) * scale;
        const band = () => { ctx.beginPath(); ctx.moveTo(cx - dx * L, cy - dy * L); ctx.lineTo(cx + dx * L, cy + dy * L); };
        if (it.id === sel) {
          band();
          ctx.strokeStyle = T.accentHi;
          ctx.lineWidth = Math.max(2, it.dia * scale) + 4;
          ctx.stroke();
        }
        band();
        ctx.strokeStyle = PIPE_EDGE[it.kind];
        ctx.lineWidth = Math.max(2, it.dia * scale);
        ctx.stroke();
        if (it.dia * scale > 4) {
          band();
          ctx.strokeStyle = PIPE_FILL[it.kind];
          ctx.lineWidth = it.dia * scale - 2;
          ctx.stroke();
        }
      }
    }

    // the survey line, and the radar on it (about 0.6 by 0.4 m), see-through so nothing hides under it
    ctx.strokeStyle = T.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(ml, py(0));
    ctx.lineTo(ml + pw, py(0));
    ctx.stroke();
    ctx.setLineDash([]);
    const cw = Math.max(0.6 * scale, 1.2 * u), ch = Math.max(0.4 * scale, 0.8 * u);
    ctx.beginPath();
    ctx.roundRect(px(at) - cw / 2, py(0) - ch / 2, cw, ch, 0.15 * u);
    ctx.fillStyle = "rgba(232, 163, 61, 0.22)";
    ctx.fill();
    ctx.strokeStyle = T.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (!hidden) {
      // the angle where each slanted pipe meets the line
      ctx.font = font(u, 0.62);
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      for (const it of scene.items) {
        if (it.type !== "pipe" || it.angle === 90) continue;
        const cx = px(it.x), cy = py(0), r = Math.max(1.5 * u, it.dia * scale + 0.8 * u), a = rad(it.angle);
        const [a0, a1] = it.angle < 90 ? [-a, 0] : [Math.PI, 2 * Math.PI - a];
        ctx.strokeStyle = ctx.fillStyle = it.id === sel ? T.accentHi : T.response;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a1);
        ctx.stroke();
        const mid = (a0 + a1) / 2;
        ctx.fillText(`${crossing(it.angle)}°`, cx + Math.cos(mid) * (r + 0.9 * u), cy + Math.sin(mid) * (r + 0.7 * u));
      }
    }

    if (!hidden && selected?.type === "pipe") {
      const { hx, hy } = turnHandle(selected, g);
      ctx.beginPath();
      ctx.arc(hx, hy, 0.42 * u, 0, 2 * Math.PI);
      ctx.fillStyle = T.bg;
      ctx.fill();
      ctx.strokeStyle = T.accentHi;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();

    ctx.font = font(u, 0.62);
    ctx.fillStyle = T.faint;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("Line", ml - 0.5 * u, py(0));
    if (hidden) {
      ctx.textAlign = "center";
      ctx.fillStyle = T.muted;
      ctx.fillText("Hidden", ml + pw / 2, top + ph * 0.25);
    }
    ctx.textAlign = "left";
  });

  const hitPlan = (mx: number, my: number, w: number): Drag | null => {
    const u = rem(), g = planFrame(w, u), pad = 0.4 * u;
    if (Math.abs(mx - g.px(at)) < Math.max(0.3 * g.scale, 0.6 * u) + 2 && Math.abs(my - g.py(0)) < Math.max(0.2 * g.scale, 0.4 * u) + 2) return { what: "cart" };
    if (hidden) return null;
    if (selected?.type === "pipe") {
      const { hx, hy } = turnHandle(selected, g);
      if (Math.hypot(mx - hx, my - hy) < 0.7 * u) return { what: "turn", id: selected.id };
    }
    const x = (mx - g.ml) / g.scale;
    for (const it of [...scene.items].reverse()) {
      if (it.type === "pipe") {
        // distance from the pointer to the middle of the band
        const ox = mx - g.px(it.x), oy = my - g.py(0), a = rad(it.angle);
        if (Math.abs(ox * Math.sin(a) + oy * Math.cos(a)) <= (it.dia * g.scale) / 2 + pad) return { what: "move", id: it.id, dx: x - it.x, dd: 0 };
      } else if (it.type === "slab" && Math.abs(x - it.x) <= it.width / 2) {
        return { what: "move", id: it.id, dx: x - it.x, dd: 0 };
      }
    }
    return null;
  };

  const onPlan = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const g = planFrame(r.width, rem());
    const x = (mx - g.ml) / g.scale;
    if (e.type === "pointerdown") {
      const h = hitPlan(mx, my, r.width);
      drag.current = h;
      if (h && h.what !== "cart") setSel(h.id);
      if (!h) setSel(null);
      else c.setPointerCapture(e.pointerId);
      return;
    }
    if (e.type === "pointerup" || e.type === "pointercancel") { drag.current = null; return; }
    const dr = drag.current;
    if (!dr) {
      const h = hitPlan(mx, my, r.width);
      c.style.cursor = h?.what === "turn" ? "grab" : h?.what === "cart" ? "ew-resize" : h ? "ew-resize" : "default";
      return;
    }
    if (dr.what === "cart") setAt(clamp(x, 0, LENGTH));
    else if (dr.what === "move") update(dr.id, { x: clamp(x - dr.dx, 0, LENGTH) });
    else {
      const it = scene.items.find((i) => i.id === dr.id);
      if (it?.type !== "pipe") return;
      // the direction from where the pipe crosses the line to the pointer, folded into 15..165 degrees
      let deg = (Math.atan2(g.py(0) - my, mx - g.px(it.x)) * 180) / Math.PI;
      if (deg < 0) deg += 180;
      update(it.id, { angle: Math.round(clamp(deg, 15, 165)) });
    }
  };

  /* ---- the ground under the line ---- */
  const ground = useCanvas((ctx, w, h, u) => {
    const g = groundFrame(w, u);
    if (!fits(ctx, h, g.height, () => ground.repaint())) return;
    const { ml, pw, top, ph, px, py, scale } = g;
    const grad = ctx.createLinearGradient(0, top, 0, top + ph);
    grad.addColorStop(0, groundColor(soil.wet));
    grad.addColorStop(1, groundColor(soil.wet, 0.5));
    ctx.fillStyle = grad;
    ctx.fillRect(ml, top, pw, ph);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ml, top, pw, ph);
    ctx.clip();

    if (!hidden) {
      // below each layer the soil is a shade wetter (darker) or drier (lighter)
      const layers = scene.items.filter((it) => it.type === "layer");
      const trace = (it: (typeof layers)[number]) => {
        ctx.beginPath();
        for (let k = 0; k <= 80; k++) ctx.lineTo(px((k / 80) * LENGTH), py(layerAt(it, (k / 80) * LENGTH)));
      };
      for (const it of layers) {
        trace(it);
        ctx.lineTo(ml + pw, top + ph);
        ctx.lineTo(ml, top + ph);
        ctx.fillStyle = it.kind === "wetter" ? "rgba(0, 0, 0, 0.26)" : "rgba(255, 236, 200, 0.07)";
        ctx.fill();
      }
      gridLines(ctx, g, 0, ph);
      for (const it of layers) {
        trace(it);
        ctx.strokeStyle = it.id === sel ? T.accentHi : T.faint;
        ctx.lineWidth = it.id === sel ? 2 : 1;
        ctx.stroke();
      }
      ctx.fillStyle = T.faint;
      for (const s of synth.stones) {
        // stones about 6 cm across
        ctx.beginPath();
        ctx.arc(px(s.x), py(s.d), Math.max(1.2, 0.03 * scale), 0, 2 * Math.PI);
        ctx.fill();
      }
      for (const it of scene.items) {
        if (it.type !== "slab") continue;
        const x0 = px(it.x - it.width / 2), y0 = py(it.d), th = Math.max(2, SLAB_THICK[it.kind] * scale);
        ctx.fillStyle = SLAB_FILL[it.kind];
        ctx.fillRect(x0, y0, it.width * scale, th);
        if (it.id === sel) {
          ctx.strokeStyle = T.accentHi;
          ctx.lineWidth = 2;
          ctx.strokeRect(x0 - 1.5, y0 - 1.5, it.width * scale + 3, th + 3);
        }
      }
      // pipes at their real size: the outline is the outside of the pipe
      for (const it of scene.items) {
        if (it.type !== "pipe") continue;
        const r = (it.dia / 2) * scale, cx = px(it.x), cy = py(it.d + it.dia / 2), on = it.id === sel;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.2, r), 0, 2 * Math.PI);
        ctx.fillStyle = r < 2.5 ? PIPE_EDGE[it.kind] : PIPE_FILL[it.kind];
        ctx.fill();
        if (r >= 2.5) {
          ctx.strokeStyle = PIPE_EDGE[it.kind];
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        if (on || r < 0.3 * u) {
          // a ring to find and grab a pipe a few pixels wide; not part of the pipe
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(r, 0.3 * u) + 0.25 * u, 0, 2 * Math.PI);
          ctx.strokeStyle = on ? T.accentHi : T.faint;
          ctx.lineWidth = on ? 1.5 : 1;
          if (!on) ctx.setLineDash([2, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      // the selected thing's depth, measured down from the surface
      if (selected && selected.type !== "layer") {
        const x = px(selected.x), y = py(selected.d);
        ctx.strokeStyle = ctx.fillStyle = T.accentHi;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = font(u, 0.62);
        ctx.textBaseline = "middle";
        const right = selected.x < LENGTH - 1;
        ctx.textAlign = right ? "left" : "right";
        const side = right ? 1 : -1;
        if (y - top > 1.2 * u) ctx.fillText(`${selected.d.toFixed(2)} m`, x + side * 0.4 * u, top + (y - top) / 2);
        if (selected.type === "pipe") {
          const r = Math.max((selected.dia / 2) * scale, 0.3 * u) + 0.6 * u;
          ctx.fillText(`${Math.round(selected.dia * 1000)} mm`, x + side * r, py(selected.d + selected.dia / 2));
        }
      }
    } else {
      gridLines(ctx, g, 0, ph);
      ctx.font = font(u, 0.75);
      ctx.fillStyle = T.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Hidden", ml + pw / 2, top + ph / 2);
    }

    // how deep the time window reaches
    if (reach < DEPTH) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
      ctx.fillRect(ml, py(reach), pw, top + ph - py(reach));
      ctx.strokeStyle = ctx.fillStyle = T.response;
      ctx.globalAlpha = 0.75;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ml, py(reach));
      ctx.lineTo(ml + pw, py(reach));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = font(u, 0.62);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("Below the time window", ml + 0.4 * u, py(reach) + 0.25 * u);
      ctx.globalAlpha = 1;
    }

    // straight below the antenna
    ctx.strokeStyle = T.crosshair;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(px(at), top);
    ctx.lineTo(px(at), top + ph);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    ctx.fillStyle = T.muted;
    ctx.fillRect(ml, top - 1, pw, 1.5);
    paintCart(ctx, px(at), top, u);
    depthAxis(ctx, g, u);
  });

  /** The thing under the pointer in the ground, topmost first. */
  const hitGround = (mx: number, my: number, w: number): Drag | null => {
    const u = rem(), g = groundFrame(w, u), pad = 0.35 * u;
    if (Math.abs(mx - g.px(at)) < 1.3 * u && my < g.top && my > g.top - 2 * u) return { what: "cart" };
    if (hidden) return null;
    const x = (mx - g.ml) / g.scale, d = (my - g.top) / g.scale;
    const items = [...scene.items].reverse();
    for (const it of items) {
      if (it.type !== "pipe") continue;
      const r = (it.dia / 2) * g.scale;
      if (Math.hypot(mx - g.px(it.x), my - g.py(it.d + it.dia / 2)) <= Math.max(r, 0.3 * u) + pad) return { what: "move", id: it.id, dx: x - it.x, dd: d - it.d };
    }
    for (const it of items) {
      if (it.type !== "slab") continue;
      const y0 = g.py(it.d), y1 = y0 + Math.max(2, SLAB_THICK[it.kind] * g.scale);
      if (Math.abs(x - it.x) <= it.width / 2 + pad / g.scale && my >= y0 - pad && my <= y1 + pad) return { what: "move", id: it.id, dx: x - it.x, dd: d - it.d };
    }
    for (const it of items) {
      if (it.type === "layer" && Math.abs(g.py(layerAt(it, x)) - my) < 0.6 * u) return { what: "move", id: it.id, dx: 0, dd: d - it.d };
    }
    return null;
  };

  const onGround = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const g = groundFrame(r.width, rem());
    const x = (mx - g.ml) / g.scale, d = (my - g.top) / g.scale;

    if (e.type === "pointerdown") {
      const h = hitGround(mx, my, r.width);
      drag.current = h;
      if (h?.what === "move") setSel(h.id);
      if (!h) setSel(null);
      else c.setPointerCapture(e.pointerId);
      return;
    }
    if (e.type === "pointerup" || e.type === "pointercancel") { drag.current = null; return; }
    const dr = drag.current;
    if (!dr) {
      const h = hitGround(mx, my, r.width);
      const it = h?.what === "move" ? scene.items.find((i) => i.id === h.id) : null;
      c.style.cursor = h?.what === "cart" ? "ew-resize" : it?.type === "layer" ? "ns-resize" : it ? "grab" : "default";
      return;
    }
    if (dr.what === "cart") { setAt(clamp(x, 0, LENGTH)); return; }
    if (dr.what !== "move") return;
    const it = scene.items.find((i) => i.id === dr.id);
    if (!it) return;
    const nd = d - dr.dd;
    if (it.type === "layer") update(it.id, { d: clamp(nd, 0.45, DEPTH - 0.1) });
    else if (it.type === "pipe") update(it.id, { x: clamp(x - dr.dx, 0, LENGTH), d: clamp(nd, 0.05, DEPTH - it.dia) });
    else update(it.id, { x: clamp(x - dr.dx, 0, LENGTH), d: clamp(nd, 0.05, DEPTH - 0.2) });
  };

  /* ---- the radargram ---- */
  const plot = useCanvas((ctx, w, h, u) => {
    const { ml, pw } = frame(w, u), top = 0.5 * u, ph = h - 1.8 * u;
    ctx.fillStyle = T.well;
    ctx.fillRect(ml, top, pw, ph);
    paintRadargram(ctx, ml, top, pw, ph, NX, nt, (i, j) => synth.data[j * NX + i]);
    const win = synth.spec.window;
    paintAxes(ctx, u, ml, top, pw, ph, LENGTH, win, win > 70 ? 20 : 10);
    const px = (x: number) => ml + (x / LENGTH) * pw, ty = (t: number) => top + (t / win) * ph;

    if (marks && !hidden) {
      // where each thing is drawn: its top, at the time the pulse takes to get there and back straight down
      const v = synth.spec.v;
      ctx.save();
      ctx.beginPath();
      ctx.rect(ml, top, pw, ph);
      ctx.clip();
      ctx.strokeStyle = T.pick;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      for (const it of later.items) {
        ctx.beginPath();
        if (it.type === "pipe") ctx.arc(px(it.x), ty((2 * it.d) / v), 0.55 * u, 0, 2 * Math.PI);
        else if (it.type === "slab") {
          ctx.moveTo(px(it.x - it.width / 2), ty((2 * it.d) / v));
          ctx.lineTo(px(it.x + it.width / 2), ty((2 * it.d) / v));
        } else {
          for (let k = 0; k <= 80; k++) ctx.lineTo(px((k / 80) * LENGTH), ty((2 * layerAt(it, (k / 80) * LENGTH)) / v));
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = T.crosshair;
    ctx.fillRect(px(at), top, 1, ph);
  });

  const onPlot = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.type === "pointermove" && e.buttons === 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const { ml, pw } = frame(r.width, rem());
    setAt(clamp(((e.clientX - r.left - ml) / pw) * LENGTH, 0, LENGTH));
  };

  /* ---- the trace under the cart ---- */
  const trace = useCanvas((ctx, w, h, u) => {
    const top = 0.5 * u, ph = h - 1.8 * u;
    ctx.fillStyle = T.well;
    ctx.fillRect(0, top, w, ph);
    const i = clamp(Math.round((at / LENGTH) * NX - 0.5), 0, NX - 1);
    paintWiggle(ctx, w * 0.45, top, ph, w * 0.28, nt, (j) => synth.data[j * NX + i]);
    ctx.font = font(u, 0.62);
    ctx.fillStyle = T.faint;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`Trace at ${at.toFixed(1)} m`, w / 2, top + ph + 0.75 * u);
  });

  const set = (patch: Partial<Scene>) => setScene((s) => ({ ...s, ...patch }));

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="panel min-w-0 self-start p-3 sm:p-4">
        <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
          <Heading>Top view</Heading>
          <div className="hidden sm:block" />
          <canvas ref={plan.ref} className="block h-24 w-full select-none" style={{ touchAction: "none" }}
            onPointerDown={onPlan} onPointerMove={onPlan} onPointerUp={onPlan} onPointerCancel={onPlan}
            onPointerLeave={(e) => { if (!drag.current) e.currentTarget.style.cursor = "default"; }} />
          <p className="hidden self-center text-[11px] leading-snug text-muted sm:block">
            {selected?.type === "pipe" && !hidden ? "Drag the round handle to turn the pipe." : "The dashed line is where the cart travels."}
          </p>

          <div className="mt-3"><Heading>Side view</Heading></div>
          <div className="hidden sm:block" />
          <canvas ref={ground.ref} className="block h-56 w-full select-none" style={{ touchAction: "none" }}
            onPointerDown={onGround} onPointerMove={onGround} onPointerUp={onGround} onPointerCancel={onGround}
            onPointerLeave={(e) => { if (!drag.current) e.currentTarget.style.cursor = "default"; }} />
          <Legend />

          <div className="mt-3"><Heading>Radargram</Heading></div>
          <div className="hidden sm:block" />
          <canvas ref={plot.ref} className="block h-[17rem] w-full cursor-crosshair select-none sm:h-[20rem]" style={{ touchAction: "pan-y" }}
            onPointerDown={onPlot} onPointerMove={onPlot} />
          <canvas ref={trace.ref} className="hidden h-[20rem] w-full sm:block" />
        </div>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3 border-t border-line pt-3">
          <Value label="Velocity">{soil.v.toFixed(3)} m/ns</Value>
          <Value label="Deepest view">{reach.toFixed(2)} m</Value>
          <Value label="Samples per trace">{nt}</Value>
          <Value label="Trace spacing">{((LENGTH / NX) * 100).toFixed(1)} cm</Value>
          <label className="ml-auto flex items-center gap-1.5 self-end text-sm text-muted">
            <input type="checkbox" checked={marks} disabled={hidden} onChange={(e) => setMarks(e.target.checked)} />
            Mark the tops on the radargram
          </label>
        </div>
      </div>

      <aside className="space-y-4">
        <div className="panel p-4">
          <div className="label mb-2">Add</div>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={() => add((id) => ({ id, type: "pipe", x: at, d: 0.6, dia: 0.11, kind: "metal", angle: 90 }))}>
              <Plus size={16} /> Pipe
            </button>
            <button className="btn" onClick={() => add((id) => ({ id, type: "slab", x: at, d: 0.3, width: 0.8, kind: "concrete" }))}>
              <RectangleHorizontal size={16} /> Slab
            </button>
            <button className="btn" onClick={() => add((id) => ({ id, type: "layer", d: 1.2, kind: "wetter" }))}>
              <Layers size={16} /> Layer
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            New things appear under the cart. Drag things to move them. Drag the cart to see the trace at another spot.
          </p>
        </div>

        <div className="panel p-4">
          {selected && !hidden ? (
            <Selected item={selected} onChange={(p) => update(selected.id, p)} onRemove={() => remove(selected.id)} />
          ) : (
            <>
              <div className="label mb-2">Selected</div>
              <p className="text-sm text-muted">
                {hidden
                  ? "The ground is hidden. Work out what is buried from the radargram, then show the ground to check."
                  : "Click something in the ground to change it."}
              </p>
            </>
          )}
        </div>

        <div className="panel space-y-4 p-4">
          <Field label="Ground">
            <Choice options={SOILS.map((s) => ({ key: s.key, label: s.label }))} value={scene.soil} onChange={(soil) => set({ soil })} />
          </Field>
          <Slider label="Stones" value={scene.stones} min={0} max={100} step={5} shown={String(scene.stones)}
            onChange={(stones) => set({ stones })} />
          <Field label="Antenna">
            <Choice options={ANTENNAS.map((a) => ({ key: a.mhz, label: a.label }))} value={scene.antenna} onChange={(antenna) => set({ antenna })} />
          </Field>
          <Slider label="Time window" value={scene.window} min={15} max={100} step={5} shown={`${scene.window} ns`}
            onChange={(window) => set({ window })} />
        </div>

        <div className="flex flex-wrap gap-2">
          <button className="btn" title="Bury a few random things and hide the ground"
            onClick={() => { setScene(randomScene(scene)); setSel(null); setHidden(true); setMarks(false); }}>
            <Shuffle size={16} /> Random
          </button>
          <button className="btn" onClick={() => setHidden(!hidden)}>
            {hidden ? <Eye size={16} /> : <EyeOff size={16} />} {hidden ? "Show the ground" : "Hide the ground"}
          </button>
          <button className="btn" title="Go back to the starting scene"
            onClick={() => { setScene(EXAMPLE); setSel(null); setHidden(false); }}>
            <RotateCcw size={16} /> Reset
          </button>
          <button className="btn hover:!text-danger" disabled={scene.items.length === 0} title="Remove everything you buried"
            onClick={() => { set({ items: [] }); setSel(null); setHidden(false); }}>
            <Trash2 size={16} /> Clear
          </button>
        </div>
      </aside>
    </div>
  );
}

/* ---- drawing helpers ------------------------------------------------------ */

/**
 * A grid of squares `step` metres a side: lines along and down are the same distance apart, so
 * the grid shows that the view is to scale. The horizontal lines pass through `origin` px below
 * the top of the view (the surface, or the survey line seen from above).
 */
function gridLines(ctx: CanvasRenderingContext2D, g: ReturnType<typeof frame> & { top: number }, origin: number, height: number, step = 0.5) {
  ctx.lineWidth = 1;
  for (let k = 1; k * step < LENGTH - 0.001; k++) {
    // whole metres a little brighter, to match the labels
    ctx.strokeStyle = Number.isInteger(k * step) ? "rgba(236, 230, 218, 0.16)" : "rgba(236, 230, 218, 0.08)";
    ctx.beginPath();
    ctx.moveTo(Math.round(g.px(k * step)) + 0.5, g.top);
    ctx.lineTo(Math.round(g.px(k * step)) + 0.5, g.top + height);
    ctx.stroke();
  }
  const cell = step * g.scale;
  for (let k = Math.ceil(-origin / cell); origin + k * cell < height - 1; k++) {
    if (k === 0 || origin + k * cell < 1) continue; // the surface or the line itself is drawn on its own
    const y = Math.round(g.top + origin + k * cell) + 0.5;
    ctx.strokeStyle = Number.isInteger(k * step) ? "rgba(236, 230, 218, 0.16)" : "rgba(236, 230, 218, 0.08)";
    ctx.beginPath();
    ctx.moveTo(g.ml, y);
    ctx.lineTo(g.ml + g.pw, y);
    ctx.stroke();
  }
}

/** Depth on the left with a tick at each label, and distance along the line below. */
function depthAxis(ctx: CanvasRenderingContext2D, g: ReturnType<typeof groundFrame>, u: number) {
  const step = 0.5 * g.scale < 1.4 * u ? 1 : 0.5;
  ctx.font = font(u);
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = ctx.strokeStyle = T.faint;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = step; d < DEPTH + 0.01; d += step) {
    const y = Math.round(g.py(d)) + 0.5;
    ctx.moveTo(g.ml - 0.3 * u, y);
    ctx.lineTo(g.ml, y);
    ctx.fillText(`${d} m`, g.ml - 0.5 * u, y);
  }
  const xStep = Math.max(1, Math.ceil((2.6 * u) / g.scale));
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const bottom = g.top + g.ph;
  for (let x = xStep; x < LENGTH; x += xStep) {
    const px = Math.round(g.px(x)) + 0.5;
    ctx.moveTo(px, bottom);
    ctx.lineTo(px, bottom + 0.3 * u);
    ctx.fillText(`${x} m`, px, bottom + 0.45 * u);
  }
  ctx.stroke();
  ctx.textAlign = "left";
}

/* ---- small parts --------------------------------------------------------- */

/** A title over a view, lined up with the view's left edge. */
const Heading = ({ children }: { children: ReactNode }) => <div className="label mb-1 pl-[3.4rem]">{children}</div>;

function Legend() {
  const row = (fill: string, edge: string, label: string, round = true) => (
    <div className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 shrink-0 border ${round ? "rounded-full" : ""}`} style={{ background: fill, borderColor: edge }} />
      <span className="truncate">{label}</span>
    </div>
  );
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2 pl-[3.4rem] text-[11px] leading-tight text-muted sm:block sm:space-y-1 sm:pt-10 sm:pl-0">
      {row(PIPE_FILL.metal, PIPE_EDGE.metal, "Metal")}
      {row(PIPE_FILL.air, PIPE_EDGE.air, "Plastic, empty")}
      {row(PIPE_FILL.water, PIPE_EDGE.water, "Plastic, with water")}
      {row(SLAB_FILL.concrete, SLAB_FILL.concrete, "Concrete", false)}
    </div>
  );
}

function Value({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="font-mono text-sm text-ink">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="label mb-1.5">{label}</div>
      {children}
    </div>
  );
}

function Choice<K extends string | number>({ options, value, onChange }: {
  options: { key: K; label: string }[]; value: K; onChange: (k: K) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.key} className={`btn !px-2.5 !py-1 ${o.key === value ? "border-accent text-accent-hi" : ""}`}
          aria-pressed={o.key === value} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Slider({ label, value, min, max, step, shown, onChange }: {
  label: string; value: number; min: number; max: number; step: number; shown: string; onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2">
        <span className="label">{label}</span>
        <span className="font-mono text-sm text-ink">{shown}</span>
      </span>
      <input type="range" className="mt-1 w-full" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Selected({ item, onChange, onRemove }: { item: Item; onChange: (p: Partial<Item>) => void; onRemove: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="label">{NAMES[item.type]}</div>
        <button className="icon-btn hover:!text-danger" title="Remove (Delete key)" aria-label={`Remove the ${NAMES[item.type].toLowerCase()}`}
          onClick={onRemove}>
          <Trash2 size={16} />
        </button>
      </div>
      {item.type === "pipe" && (
        <>
          <Choice options={PIPE_KINDS} value={item.kind} onChange={(kind) => onChange({ kind })} />
          <Slider label="Diameter" min={0} max={SIZES.length - 1} step={1} shown={`${Math.round(item.dia * 1000)} mm`}
            value={Math.max(0, SIZES.findIndex((s) => s >= Math.round(item.dia * 1000)))}
            onChange={(k) => onChange({ dia: SIZES[k] / 1000 })} />
          <Slider label="Angle to the line" min={15} max={90} step={5} shown={`${crossing(item.angle)}°`} value={crossing(item.angle)}
            onChange={(a) => onChange({ angle: item.angle > 90 ? 180 - a : a })} /* keep the way it leans */ />
          <p className="text-xs text-muted">
            Top at {item.d.toFixed(2)} m. {crossing(item.angle) < 90
              ? "The line crosses it at a slant, so its hyperbola is wider and the ground looks faster than it is."
              : "The line crosses it at a right angle."}
          </p>
        </>
      )}
      {item.type === "slab" && (
        <>
          <Choice options={[{ key: "concrete" as SlabKind, label: "Concrete" }, { key: "metal" as SlabKind, label: "Metal plate" }]}
            value={item.kind} onChange={(kind) => onChange({ kind })} />
          <Slider label="Width" min={0.2} max={4} step={0.1} shown={`${item.width.toFixed(1)} m`} value={item.width}
            onChange={(width) => onChange({ width })} />
          <p className="text-xs text-muted">Top at {item.d.toFixed(2)} m.{item.kind === "metal" && " Shallow metal sends the pulse back and forth to the surface, so it shows again further down."}</p>
        </>
      )}
      {item.type === "layer" && (
        <>
          <Choice options={[{ key: "wetter" as LayerKind, label: "Wetter below" }, { key: "drier" as LayerKind, label: "Drier below" }]}
            value={item.kind} onChange={(kind) => onChange({ kind })} />
          <p className="text-xs text-muted">
            At about {item.d.toFixed(2)} m. {item.kind === "wetter"
              ? "The pulse slows down, so the echo has the same bands as the surface."
              : "The pulse speeds up, so the bands are reversed."}
          </p>
        </>
      )}
    </div>
  );
}
