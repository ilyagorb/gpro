/** RadargramCanvas — renders a quantized radargram on <canvas> with a pick
 * overlay. All interaction (crosshair, zoom, picking) is local and instant;
 * the array arrives once from the processing worker.
 *
 * Coordinate model: trace k and sample s (time s * dt) sit at the centre of
 * their image cell, so a click in the middle of a cell reads exactly (k, s * dt).
 * A zoom window {t0, t1, s0, s1} is in cell edges (0 … nTraces, 0 … nSamples).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Radargram } from "../lib/api";
import { COLORMAPS, ColormapName } from "../lib/colormaps";
import { T } from "../lib/theme";

export interface PickMarker {
  id: string;
  trace_idx: number;
  time_ns: number;
  color?: string;
  selected?: boolean;
}

interface Props {
  gram: Radargram | null;
  colormap?: ColormapName;
  picks?: PickMarker[];
  /** Polyline overlays in data coords (e.g. utility links), [{color, points}]. */
  polylines?: { color: string; points: { trace_idx: number; time_ns: number }[] }[];
  height?: number;
  depthAxis?: { velocity: number } | null;
  /** Gridlines over the section: y = time/depth, x = trace (both default on). */
  gridX?: boolean;
  gridY?: boolean;
  onPick?: (traceIdx: number, timeNs: number) => void;
  /** Called when a click lands within hit-distance of an existing pick. */
  onPickClick?: (pickId: string) => void;
  /** Crosshair position in data coords (null when the cursor leaves). */
  onCursor?: (cursor: { trace: number; time: number } | null) => void;
  title?: string;
  /** Trace to mark with a thin dashed line (the one a trace window shows). */
  markTrace?: number | null;
}

/** Height of the title/cursor-readout strip above the canvas. Callers that size
 *  the component to a fixed box (FloatingPanel) must subtract it from `height`. */
export const CANVAS_HEADER_H = 24;

const MARGIN = { left: 52, top: 8, right: 8, bottom: 30 };
/** Centre line of the rotated y-axis title, left of the tick labels. */
const AXIS_TITLE_X = 11;

export default function RadargramCanvas({
  gram, colormap = "gray", picks = [], polylines = [],
  height = 420, depthAxis = null, gridX = true, gridY = true,
  onPick, onPickClick, onCursor, title, markTrace = null,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLCanvasElement | null>(null); // offscreen full-res image
  const cvsRef = useRef<HTMLCanvasElement>(null); // visible composited canvas
  const [width, setWidth] = useState(800);
  const [cursor, setCursor] = useState<{ trace: number; time: number } | null>(null);
  const [zoom, setZoom] = useState<{ t0: number; t1: number; s0: number; s1: number } | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [dragBox, setDragBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  // observe container width
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // a differently sized section (another line, a time-zero crop) resets the zoom
  useEffect(() => setZoom(null), [gram?.nTraces, gram?.nSamples]);

  // bake the colormapped image once per (gram, colormap)
  const [baked, setBaked] = useState(0);
  useEffect(() => {
    if (!gram) return;
    const { data, nSamples, nTraces } = gram;
    const off = imgRef.current ?? document.createElement("canvas");
    imgRef.current = off;
    off.width = nTraces;
    off.height = nSamples;
    const ctx = off.getContext("2d")!;
    const img = ctx.createImageData(nTraces, nSamples);
    const lut = COLORMAPS[colormap];
    for (let i = 0; i < data.length; i++) {
      const v = data[i] * 3;
      const o = i * 4;
      img.data[o] = lut[v];
      img.data[o + 1] = lut[v + 1];
      img.data[o + 2] = lut[v + 2];
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    setBaked((n) => n + 1);
  }, [gram, colormap]);

  const win = useMemo(() => {
    if (!gram) return null;
    return zoom ?? { t0: 0, t1: gram.nTraces, s0: 0, s1: gram.nSamples };
  }, [gram, zoom]);

  const plotW = width - MARGIN.left - MARGIN.right;
  const plotH = height - MARGIN.top - MARGIN.bottom;

  const dataToPx = useCallback((trace: number, timeNs: number) => {
    if (!gram || !win) return { x: 0, y: 0 };
    const samp = timeNs / gram.dtNs;
    return {
      x: MARGIN.left + ((trace + 0.5 - win.t0) / (win.t1 - win.t0)) * plotW,
      y: MARGIN.top + ((samp + 0.5 - win.s0) / (win.s1 - win.s0)) * plotH,
    };
  }, [gram, win, plotW, plotH]);

  /** Pixel → position in cell edges (what the zoom window is measured in). */
  const pxToCell = useCallback((x: number, y: number) => {
    if (!gram || !win) return null;
    const trace = win.t0 + ((x - MARGIN.left) / plotW) * (win.t1 - win.t0);
    const samp = win.s0 + ((y - MARGIN.top) / plotH) * (win.s1 - win.s0);
    if (trace < win.t0 || trace > win.t1 || samp < win.s0 || samp > win.s1) return null;
    return { trace, samp };
  }, [gram, win, plotW, plotH]);

  /** Pixel → (trace index, time), measured from the cell centres. */
  const pxToData = useCallback((x: number, y: number) => {
    const cell = pxToCell(x, y);
    if (!gram || !cell) return null;
    const trace = Math.min(Math.max(cell.trace - 0.5, 0), gram.nTraces - 1);
    const samp = Math.min(Math.max(cell.samp - 0.5, 0), gram.nSamples - 1);
    return { trace, time: samp * gram.dtNs };
  }, [gram, pxToCell]);

  const draw = useCallback(() => {
    const cvs = cvsRef.current, img = imgRef.current;
    if (!cvs) return;
    const dpr = window.devicePixelRatio || 1;
    cvs.width = width * dpr;
    cvs.height = height * dpr;
    cvs.style.width = `${width}px`;
    cvs.style.height = `${height}px`;
    const ctx = cvs.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, width, height);
    if (!gram || !win) return;

    if (img) {
      ctx.imageSmoothingEnabled = (win.t1 - win.t0) < plotW; // smooth when zoomed in
      ctx.drawImage(img, win.t0, win.s0, win.t1 - win.t0, win.s1 - win.s0,
        MARGIN.left, MARGIN.top, plotW, plotH);
    }

    // axes
    ctx.strokeStyle = T.line;
    ctx.strokeRect(MARGIN.left + 0.5, MARGIN.top + 0.5, plotW, plotH);
    ctx.fillStyle = T.muted;
    ctx.font = "11px ui-monospace, monospace";

    // y axis: tick labels hug the plot edge, the rotated title sits against
    // the canvas edge so the two never share a column
    const nTicksY = 6;
    ctx.textAlign = "right";
    for (let i = 0; i <= nTicksY; i++) {
      const samp = win.s0 + (i / nTicksY) * (win.s1 - win.s0);
      const tNs = Math.max(0, samp - 0.5) * gram.dtNs;
      const y = MARGIN.top + (i / nTicksY) * plotH;
      const label = depthAxis ? `${(tNs * depthAxis.velocity / 2).toFixed(2)}` : tNs.toFixed(0);
      ctx.fillText(label, MARGIN.left - 6, y + 3);
      if (gridY) {
        ctx.strokeStyle = T.lineSoft;
        ctx.beginPath(); ctx.moveTo(MARGIN.left, y); ctx.lineTo(MARGIN.left + plotW, y); ctx.stroke();
      }
    }
    ctx.save();
    ctx.textAlign = "center";
    ctx.translate(AXIS_TITLE_X, MARGIN.top + plotH / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText(depthAxis ? "depth [m]" : "TWTT [ns]", 0, 0);
    ctx.restore();

    // x axis: labels centred on their tick, nudged inward at the ends
    const nTicksX = 8;
    ctx.textAlign = "center";
    for (let i = 0; i <= nTicksX; i++) {
      const tr = win.t0 + (i / nTicksX) * (win.t1 - win.t0);
      const x = MARGIN.left + (i / nTicksX) * plotW;
      const label = Math.min(Math.max(tr - 0.5, 0), gram.nTraces - 1).toFixed(0);
      const half = ctx.measureText(label).width / 2;
      ctx.fillText(label, Math.min(Math.max(x, half + 2), width - half - 2), height - 14);
      if (gridX) {
        ctx.strokeStyle = T.lineSoft;
        ctx.beginPath(); ctx.moveTo(x, MARGIN.top); ctx.lineTo(x, MARGIN.top + plotH); ctx.stroke();
      }
    }
    ctx.fillText("trace", MARGIN.left + plotW / 2, height - 2);
    ctx.textAlign = "left";

    // Picks and utility lines are drawn twice: a dark halo, then the colour on
    // top, so they stay visible on white, black and every colormap in between.
    const haloStroke = (path: () => void, color: string, width: number) => {
      ctx.lineCap = "round";
      ctx.strokeStyle = T.markerHalo; ctx.lineWidth = width + 3;
      ctx.beginPath(); path(); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); path(); ctx.stroke();
      ctx.lineWidth = 1; ctx.lineCap = "butt";
    };

    // overlays stay inside the plot when zoomed
    ctx.save();
    ctx.beginPath(); ctx.rect(MARGIN.left, MARGIN.top, plotW, plotH); ctx.clip();

    // polylines (utility connections in time view)
    for (const pl of polylines) {
      if (pl.points.length < 2) continue;
      haloStroke(() => pl.points.forEach((p, i) => {
        const { x, y } = dataToPx(p.trace_idx, p.time_ns);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }), pl.color, 1.5);
    }

    // pick markers: a ring with four ticks, open in the middle so the apex
    // underneath stays visible
    for (const p of picks) {
      const { x, y } = dataToPx(p.trace_idx, p.time_ns);
      if (x < MARGIN.left || x > MARGIN.left + plotW) continue;
      const r = p.selected ? 7 : 5.5;
      const marker = () => {
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.moveTo(x - r - 6, y); ctx.lineTo(x - r - 2, y);
        ctx.moveTo(x + r + 2, y); ctx.lineTo(x + r + 6, y);
        ctx.moveTo(x, y - r - 6); ctx.lineTo(x, y - r - 2);
        ctx.moveTo(x, y + r + 2); ctx.lineTo(x, y + r + 6);
      };
      haloStroke(marker, p.color ?? T.pick, p.selected ? 2.5 : 1.75);
      if (p.selected) {
        ctx.strokeStyle = T.ink; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();

    // inspected trace
    if (markTrace != null) {
      const { x } = dataToPx(markTrace, 0);
      if (x >= MARGIN.left && x <= MARGIN.left + plotW) {
        ctx.strokeStyle = T.accent;
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(x, MARGIN.top); ctx.lineTo(x, MARGIN.top + plotH); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // crosshair
    if (cursor) {
      const { x, y } = dataToPx(cursor.trace, cursor.time);
      ctx.strokeStyle = T.crosshair;
      ctx.beginPath(); ctx.moveTo(x, MARGIN.top); ctx.lineTo(x, MARGIN.top + plotH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(MARGIN.left, y); ctx.lineTo(MARGIN.left + plotW, y); ctx.stroke();
    }

    // drag-zoom rectangle
    if (dragBox) {
      ctx.strokeStyle = T.accent; ctx.fillStyle = `${T.accent}22`;
      const w = dragBox.x1 - dragBox.x0, h = dragBox.y1 - dragBox.y0;
      ctx.fillRect(dragBox.x0, dragBox.y0, w, h);
      ctx.strokeRect(dragBox.x0, dragBox.y0, w, h);
    }
  }, [gram, win, width, height, plotW, plotH, picks, polylines, cursor,
      dragBox, depthAxis, gridX, gridY, markTrace, dataToPx]);

  useEffect(() => { draw(); }, [draw, baked]);

  function evtPos(e: React.MouseEvent) {
    const r = cvsRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function handleMouseDown(e: React.MouseEvent) {
    if (e.shiftKey) dragRef.current = evtPos(e);
  }

  function handleMouseMove(e: React.MouseEvent) {
    const pos = evtPos(e);
    if (dragRef.current) {
      setDragBox({ x0: dragRef.current.x, y0: dragRef.current.y, x1: pos.x, y1: pos.y });
      return;
    }
    const d = pxToData(pos.x, pos.y);
    setCursor(d ? { trace: d.trace, time: d.time } : null);
    onCursor?.(d ? { trace: d.trace, time: d.time } : null);
  }

  function handleMouseUp(e: React.MouseEvent) {
    const start = dragRef.current;
    dragRef.current = null;
    if (start && dragBox && gram && win) {
      setDragBox(null);
      const a = pxToCell(Math.min(start.x, dragBox.x1), Math.min(start.y, dragBox.y1));
      const b = pxToCell(Math.max(start.x, dragBox.x1), Math.max(start.y, dragBox.y1));
      if (a && b && Math.abs(b.trace - a.trace) > 2 && b.samp > a.samp) {
        setZoom({ t0: a.trace, t1: b.trace, s0: a.samp, s1: b.samp });
      }
      return;
    }
    const pos = evtPos(e);
    const d = pxToData(pos.x, pos.y);
    if (!d) return;
    // hit-test existing picks first
    if (onPickClick) {
      for (const p of picks) {
        const pp = dataToPx(p.trace_idx, p.time_ns);
        if (Math.hypot(pp.x - pos.x, pp.y - pos.y) < 9) { onPickClick(p.id); return; }
      }
    }
    onPick?.(d.trace, d.time);
  }

  return (
    <div ref={wrapRef} className="w-full select-none">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm text-muted">{title}</span>
        <span className="min-w-56 text-right font-mono text-sm text-muted tabular-nums">
          {cursor
            ? `trace ${Math.round(cursor.trace)}  ·  ${cursor.time.toFixed(2)} ns` +
              (depthAxis ? `  ·  ${(cursor.time * depthAxis.velocity / 2).toFixed(2)} m` : "")
            : zoom ? "Double-click to reset zoom" : "Shift+drag to zoom"}
        </span>
      </div>
      <canvas
        ref={cvsRef}
        className={onPick ? "cursor-crosshair" : "cursor-default"}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => { setCursor(null); onCursor?.(null); setDragBox(null); dragRef.current = null; }}
        onDoubleClick={() => setZoom(null)}
      />
    </div>
  );
}
