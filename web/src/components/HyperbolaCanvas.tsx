/**
 * A radargram for fitting hyperbolas by hand.
 *
 *   hover empty ground  a faint curve shows what a click would place
 *   click               place a curve there
 *   drag a curve's top  move it
 *   drag a tail         change its width (velocity): the curve follows the pointer
 *   drag empty ground   pan;  wheel  zoom around the pointer
 *
 * Coordinates follow RadargramCanvas: trace k and sample s sit at the centre
 * of their image cell, and the view window is in cell edges.
 */
import { Maximize } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Radargram } from "../lib/api";
import { COLORMAPS, ColormapName } from "../lib/colormaps";
import { Fit, halfWidthAt, timeAt, velocityThrough } from "../lib/hyperbola";
import { T } from "../lib/theme";

const M = { left: 54, top: 8, right: 12, bottom: 34 };
const HIT = 9; // px
const TAIL_HANDLE_PX = 56; // tail grips sit this far below the apex

type Part = "apex" | "tail";
interface Hit { fit: Fit; part: Part }
interface View { k0: number; k1: number; s0: number; s1: number }

type Drag =
  | { kind: "apex"; fit: Fit; offK: number; offT: number; last: Fit }
  | { kind: "tail"; fit: Fit; last: Fit }
  | { kind: "press"; x: number; y: number }
  | { kind: "pan"; x: number; y: number; view: View };

interface Props {
  gram: Radargram | null;
  colormap: ColormapName;
  /** trace spacing, m */
  dx: number;
  /** curves on this line */
  fits: Fit[];
  selected: string | null;
  /** velocity of a newly placed curve */
  newV: number;
  /** the view resets when this changes (another line) */
  resetKey: string;
  onSelect: (id: string | null) => void;
  onCreate: (trace: number, t0: number) => void;
  /** called while dragging (done = false) and once at the end (done = true) */
  onEdit: (fit: Fit, done: boolean) => void;
}

/** How far from the apex a curve is drawn, in traces. A real hyperbola fades
 *  out not far below its top; the selected curve reaches further. */
function reach(f: Pick<Fit, "t0" | "v">, long: boolean, dx: number) {
  return halfWidthAt(f, f.t0 + (long ? Math.max(20, 1.5 * f.t0) : Math.max(10, 0.8 * f.t0)), dx);
}

function niceStep(span: number, count: number) {
  const raw = span / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export default function HyperbolaCanvas({
  gram, colormap, dx, fits, selected, newV, resetKey, onSelect, onCreate, onEdit,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cvsRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ w: 800, h: 400 });
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [baked, setBaked] = useState(0);
  const drag = useRef<Drag | null>(null);
  const [dragKind, setDragKind] = useState<Drag["kind"] | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setView(null), [resetKey, gram?.nTraces, gram?.nSamples]);

  useEffect(() => {
    if (!gram) return;
    const off = imgRef.current ?? document.createElement("canvas");
    imgRef.current = off;
    off.width = gram.nTraces;
    off.height = gram.nSamples;
    const ctx = off.getContext("2d")!;
    const img = ctx.createImageData(gram.nTraces, gram.nSamples);
    const lut = COLORMAPS[colormap];
    for (let i = 0; i < gram.data.length; i++) {
      const v = gram.data[i] * 3, o = i * 4;
      img.data[o] = lut[v]; img.data[o + 1] = lut[v + 1]; img.data[o + 2] = lut[v + 2]; img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    setBaked((n) => n + 1);
  }, [gram, colormap]);

  const full: View | null = gram ? { k0: 0, k1: gram.nTraces, s0: 0, s1: gram.nSamples } : null;
  const win = view ?? full;
  const pw = Math.max(size.w - M.left - M.right, 10);
  const ph = Math.max(size.h - M.top - M.bottom, 10);
  const dt = gram?.dtNs ?? 1;

  // data <-> pixels
  const kToX = useCallback((k: number) => (win ? M.left + ((k + 0.5 - win.k0) / (win.k1 - win.k0)) * pw : 0), [win, pw]);
  const tToY = useCallback((t: number) => (win ? M.top + ((t / dt + 0.5 - win.s0) / (win.s1 - win.s0)) * ph : 0), [win, ph, dt]);
  const xToK = useCallback((x: number) => (win ? win.k0 + ((x - M.left) / pw) * (win.k1 - win.k0) - 0.5 : 0), [win, pw]);
  const yToT = useCallback((y: number) => (win ? (win.s0 + ((y - M.top) / ph) * (win.s1 - win.s0) - 0.5) * dt : 0), [win, ph, dt]);
  const inPlot = (x: number, y: number) => x >= M.left && x <= M.left + pw && y >= M.top && y <= M.top + ph;
  const maxK = (gram?.nTraces ?? 1) - 1;
  const maxT = ((gram?.nSamples ?? 1) - 1) * dt;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  /** Where the grips of a curve's tails sit: a fixed distance below its apex on screen. */
  const tailGrips = useCallback((f: Fit) => {
    const th = Math.min(yToT(tToY(f.t0) + TAIL_HANDLE_PX), maxT);
    if (th <= f.t0) return [];
    const hw = halfWidthAt(f, th, dx);
    return [{ k: f.trace - hw, t: th }, { k: f.trace + hw, t: th }];
  }, [yToT, tToY, maxT, dx]);

  /** Pixel distance from (x, y) to the curve, and whether that point is near the apex. */
  const curveDist = useCallback((f: Fit, x: number, y: number, long: boolean) => {
    const k = xToK(x);
    if (Math.abs(k - f.trace) > reach(f, long, dx)) return Infinity;
    const yc = tToY(timeAt(f, k, dx));
    const slope = tToY(timeAt(f, xToK(x + 1), dx)) - yc;
    return Math.abs(y - yc) / Math.sqrt(1 + slope * slope);
  }, [xToK, tToY, dx]);

  const hitTest = useCallback((x: number, y: number): Hit | null => {
    if (!inPlot(x, y)) return null;
    const near = (k: number, t: number) => Math.hypot(kToX(k) - x, tToY(t) - y) < HIT;
    const sel = fits.find((f) => f.id === selected);
    if (sel) {
      if (near(sel.trace, sel.t0)) return { fit: sel, part: "apex" };
      if (tailGrips(sel).some((g) => near(g.k, g.t))) return { fit: sel, part: "tail" };
      if (curveDist(sel, x, y, true) < 7) return { fit: sel, part: y > tToY(sel.t0) + 14 ? "tail" : "apex" };
    }
    for (const f of fits) if (f.id !== selected && near(f.trace, f.t0)) return { fit: f, part: "apex" };
    let best: Hit | null = null, bestD = 6;
    for (const f of fits) {
      if (f.id === selected) continue;
      const d = curveDist(f, x, y, false);
      if (d < bestD) { bestD = d; best = { fit: f, part: y > tToY(f.t0) + 14 ? "tail" : "apex" }; }
    }
    return best;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fits, selected, kToX, tToY, tailGrips, curveDist, pw, ph]);

  const hoverHit = hover && !dragKind ? hitTest(hover.x, hover.y) : null;
  const ghost = hover && !dragKind && !hoverHit && gram && inPlot(hover.x, hover.y)
    ? { trace: clamp(xToK(hover.x), 0, maxK), t0: clamp(yToT(hover.y), 0, maxT), v: newV }
    : null;

  /* ---------------------------------------------------------------- draw */

  useEffect(() => {
    const cvs = cvsRef.current, img = imgRef.current;
    if (!cvs) return;
    const { w, h } = size;
    const dpr = window.devicePixelRatio || 1;
    cvs.width = Math.round(w * dpr);
    cvs.height = Math.round(h * dpr);
    cvs.style.width = `${w}px`;
    cvs.style.height = `${h}px`;
    const ctx = cvs.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, w, h);
    if (!gram || !win) return;

    if (img) {
      ctx.imageSmoothingEnabled = win.k1 - win.k0 < pw;
      ctx.drawImage(img, win.k0, win.s0, win.k1 - win.k0, win.s1 - win.s0, M.left, M.top, pw, ph);
    }
    ctx.strokeStyle = T.line;
    ctx.strokeRect(M.left + 0.5, M.top + 0.5, pw, ph);

    // axes: time down the left, distance along the bottom
    ctx.fillStyle = T.muted;
    ctx.font = "11px ui-monospace, monospace";
    const tA = Math.max(0, yToT(M.top)), tB = yToT(M.top + ph);
    const tStep = niceStep(tB - tA, 6);
    ctx.textAlign = "right";
    for (let t = Math.ceil(tA / tStep) * tStep; t <= tB; t += tStep) {
      const y = tToY(t);
      ctx.fillText(String(+t.toFixed(3)), M.left - 6, y + 3);
      ctx.fillRect(M.left - 3, y, 3, 1);
    }
    ctx.save();
    ctx.textAlign = "center";
    ctx.translate(12, M.top + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText("TWTT [ns]", 0, 0);
    ctx.restore();
    const xA = Math.max(0, xToK(M.left)) * dx, xB = xToK(M.left + pw) * dx;
    const xStep = niceStep(xB - xA, 8);
    ctx.textAlign = "center";
    for (let d = Math.ceil(xA / xStep) * xStep; d <= xB; d += xStep) {
      const x = kToX(d / dx);
      ctx.fillText(String(+d.toFixed(3)), x, size.h - 18);
      ctx.fillRect(x, M.top + ph, 1, 3);
    }
    ctx.fillText("distance [m]", M.left + pw / 2, size.h - 3);

    ctx.save();
    ctx.beginPath(); ctx.rect(M.left, M.top, pw, ph); ctx.clip();

    const trace = (f: Pick<Fit, "trace" | "t0" | "v">, long: boolean) => {
      const hw = reach(f, long, dx);
      const xa = Math.max(M.left, kToX(f.trace - hw)), xb = Math.min(M.left + pw, kToX(f.trace + hw));
      ctx.beginPath();
      for (let x = xa; ; x = Math.min(x + 2, xb)) {
        const y = tToY(timeAt(f, xToK(x), dx));
        if (x === xa) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        if (x >= xb) break;
      }
    };
    const stroke = (f: Pick<Fit, "trace" | "t0" | "v">, color: string, width: number, long = false) => {
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      trace(f, long); ctx.strokeStyle = T.markerHalo; ctx.lineWidth = width + 3; ctx.stroke();
      trace(f, long); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    };
    const label = (f: Fit, color: string) => {
      const x = kToX(f.trace), y = tToY(f.t0);
      const text = f.v.toFixed(3);
      ctx.font = "11px ui-monospace, monospace";
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = T.markerHalo;
      ctx.fillRect(x - tw / 2 - 4, y - 24, tw + 8, 15);
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.fillText(text, x, y - 13);
    };
    const dot = (x: number, y: number, r: number, color: string) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
      ctx.strokeStyle = T.markerHalo; ctx.lineWidth = 2; ctx.stroke();
    };

    const sel = fits.find((f) => f.id === selected);
    for (const f of fits) {
      if (f.id === selected) continue;
      const hot = hoverHit?.fit.id === f.id;
      stroke(f, T.pick, hot ? 2 : 1.25);
      dot(kToX(f.trace), tToY(f.t0), 3.5, T.pick);
      label(f, T.pick);
    }
    if (sel) {
      stroke(sel, T.accent, 2, true);
      for (const g of tailGrips(sel)) {
        const x = kToX(g.k), y = tToY(g.t);
        ctx.fillStyle = T.accent; ctx.strokeStyle = T.markerHalo; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.rect(x - 5, y - 5, 10, 10); ctx.fill(); ctx.stroke();
      }
      dot(kToX(sel.trace), tToY(sel.t0), 5.5, T.accent);
      label(sel, T.accentHi);
    }
    if (ghost) {
      ctx.setLineDash([6, 5]);
      trace(ghost, false); ctx.strokeStyle = T.markerHalo; ctx.lineWidth = 3; ctx.stroke();
      trace(ghost, false); ctx.strokeStyle = T.response; ctx.lineWidth = 1.25; ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }, [size, gram, win, baked, fits, selected, hoverHit?.fit.id, ghost?.trace, ghost?.t0, ghost?.v,
      pw, ph, dx, kToX, tToY, xToK, yToT, tailGrips]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ------------------------------------------------------------ pointer */

  const pos = (e: { clientX: number; clientY: number }) => {
    const r = cvsRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: React.PointerEvent) {
    if (!gram || e.button !== 0) return;
    const { x, y } = pos(e);
    if (!inPlot(x, y)) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const hit = hitTest(x, y);
    if (hit) {
      onSelect(hit.fit.id);
      drag.current = hit.part === "apex"
        ? { kind: "apex", fit: hit.fit, offK: hit.fit.trace - xToK(x), offT: hit.fit.t0 - yToT(y), last: hit.fit }
        : { kind: "tail", fit: hit.fit, last: hit.fit };
    } else {
      drag.current = { kind: "press", x, y };
    }
    setDragKind(drag.current.kind);
  }

  function move(e: React.PointerEvent) {
    const { x, y } = pos(e);
    setHover({ x, y });
    const d = drag.current;
    if (!d || !win || !full) return;
    if (d.kind === "apex") {
      d.last = { ...d.fit, trace: clamp(xToK(x) + d.offK, 0, maxK), t0: clamp(yToT(y) + d.offT, 0, maxT) };
      onEdit(d.last, false);
    } else if (d.kind === "tail") {
      const v = velocityThrough(d.fit, xToK(x), yToT(y), dx);
      if (v !== null) { d.last = { ...d.fit, v }; onEdit(d.last, false); }
    } else if (d.kind === "press") {
      if (Math.hypot(x - d.x, y - d.y) > 4) {
        drag.current = { kind: "pan", x: d.x, y: d.y, view: win };
        setDragKind("pan");
      }
    }
    const p = drag.current;
    if (p?.kind === "pan") {
      const v0 = p.view;
      const sk = ((x - p.x) / pw) * (v0.k1 - v0.k0), ss = ((y - p.y) / ph) * (v0.s1 - v0.s0);
      const shiftK = clamp(-sk, -v0.k0, full.k1 - v0.k1), shiftS = clamp(-ss, -v0.s0, full.s1 - v0.s1);
      setView({ k0: v0.k0 + shiftK, k1: v0.k1 + shiftK, s0: v0.s0 + shiftS, s1: v0.s1 + shiftS });
    }
  }

  function up(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    setDragKind(null);
    if (!d) return;
    if (d.kind === "apex" || d.kind === "tail") onEdit(d.last, true);
    else if (d.kind === "press") {
      const { x, y } = pos(e);
      onCreate(clamp(xToK(x), 0, maxK), clamp(yToT(y), 0, maxT));
    }
  }

  // wheel zoom needs a non-passive listener to stop the page scrolling
  const wheelState = useRef({ win, full, pw, ph });
  wheelState.current = { win, full, pw, ph };
  useEffect(() => {
    const el = cvsRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { win: w, full: f, pw: W, ph: H } = wheelState.current;
      if (!w || !f) return;
      const { x, y } = pos(e);
      if (x < M.left || x > M.left + W || y < M.top || y > M.top + H) return;
      e.preventDefault();
      const z = e.deltaY > 0 ? 1.2 : 1 / 1.2;
      const fx = (x - M.left) / W, fy = (y - M.top) / H;
      const zoomAxis = (a0: number, a1: number, frac: number, lo: number, hi: number, minSpan: number) => {
        const span = clamp((a1 - a0) * z, Math.min(minSpan, hi - lo), hi - lo);
        const at = a0 + frac * (a1 - a0);
        let n0 = at - frac * span;
        n0 = clamp(n0, lo, hi - span);
        return [n0, n0 + span];
      };
      const [k0, k1] = zoomAxis(w.k0, w.k1, fx, f.k0, f.k1, 12);
      const [s0, s1] = zoomAxis(w.s0, w.s1, fy, f.s0, f.s1, 12);
      setView(k1 - k0 >= f.k1 - f.k0 && s1 - s0 >= f.s1 - f.s0 ? null : { k0, k1, s0, s1 });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cursor = dragKind === "pan" ? "grabbing"
    : dragKind === "apex" ? "move"
    : dragKind === "tail" ? "ew-resize"
    : hoverHit ? (hoverHit.part === "apex" ? "move" : "ew-resize")
    : "crosshair";

  const at = hover && gram && inPlot(hover.x, hover.y)
    ? `${(clamp(xToK(hover.x), 0, maxK) * dx).toFixed(2)} m  ·  ${clamp(yToT(hover.y), 0, maxT).toFixed(1)} ns`
    : "";
  const doing = dragKind === "apex" ? "Moving the top"
    : dragKind === "tail" ? "Fitting the width"
    : dragKind === "pan" ? "Panning"
    : hoverHit ? (hoverHit.part === "apex" ? "Drag to move this curve" : "Drag to fit the width")
    : ghost ? "Click to place a curve here" : "";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-1 flex h-7 items-center gap-3 text-sm">
        <span className="text-soft">{doing}</span>
        <span className="ml-auto font-mono text-muted tabular-nums">{at}</span>
        <button className="btn !py-0.5" disabled={!view} onClick={() => setView(null)} title="Show the whole line">
          <Maximize size={14} /> Whole line
        </button>
      </div>
      <div ref={wrapRef} className="relative min-h-0 flex-1">
        <canvas ref={cvsRef} className="absolute inset-0 touch-none select-none" style={{ cursor }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up}
          onPointerCancel={() => { drag.current = null; setDragKind(null); }}
          onPointerLeave={() => !drag.current && setHover(null)} />
        {!gram && <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Loading radargram…</div>}
      </div>
    </div>
  );
}
