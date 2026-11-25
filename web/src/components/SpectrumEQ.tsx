/** SpectrumEQ: the shared rig behind the bandpass equaliser and the notch
 *  editor. It owns everything those two have in common:
 *
 *    · a floating window (not a modal) so the radargrams stay visible and live;
 *    · the measured "before" spectrum — the pipeline truncated just above this
 *      step, which is the *input to this one filter* rather than the whole
 *      pipeline's before/after the Process page already shows;
 *    · the computed "after" — after(f) = before(f) · |H(f)|. Both filters are
 *      linear, so that is exact arithmetic, and it follows the handles
 *      instantly instead of waiting for the pipeline to re-run;
 *    · a linear/log frequency axis, draggable handles, and a controls footer.
 *
 *  A caller supplies the response function, the handles, and the footer. See
 *  BandpassEQ.tsx and NotchEQ.tsx — both are thin.
 */

import { Power } from "lucide-react";
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { T } from "../lib/theme";
import FloatingPanel, { PanelRect } from "./FloatingPanel";

interface EQHandle {
  key: string;
  /** position on the frequency axis, MHz */
  f: number;
  /** one or two characters drawn in the knob */
  label: string;
  /** height of the knob down the plot, 0 (top) … 1 (bottom). Default 0.5. */
  at?: number;
  /** value printed above the plot; omit for none */
  readout?: string;
  title?: string;
  onDrag: (f: number) => void;
}

interface EQMarker {
  f: number;
  text: string;
  color?: string;
}

export interface EQContext {
  /** measured input to this filter, null while loading or on error */
  before: { f: number[]; a: number[] } | null;
  /** frequency of the largest bin of `before` */
  peak: number | null;
  /** bin spacing of the measured spectrum, MHz — its resolution limit */
  binMhz: number | null;
  logAxis: boolean;
  setLogAxis: (v: boolean) => void;
}

interface Props {
  title: string;
  detail: string;
  lineId: string;
  /** index of this step — everything above it makes the "before" */
  stepIndex: number;
  /** changes whenever a preceding step does, so "before" is re-measured */
  beforeKey: string;
  nyqMhz: number;
  /** visible slice of the frequency axis; defaults to the whole band */
  view?: { lo: number; hi: number };
  enabled: boolean;
  onToggle: () => void;
  /** |H(f)|, 0…1, already squared if the filter runs zero-phase */
  response: (f: number) => number;
  /** shaded regions in MHz — the passband, or the stopband */
  bands?: { from: number; to: number }[];
  handles: EQHandle[];
  /** reference lines; as a function when they depend on the measured spectrum */
  markers?: EQMarker[] | ((ctx: EQContext) => EQMarker[]);
  controls: (ctx: EQContext) => ReactNode;
  onClose: () => void;
}

const mL = 46, mR = 14, mT = 16, mB = 26;
const CONTROLS_H = 96;

/** 1-2-5 ×10ⁿ ticks inside [f0, f1] — the usual log-axis ladder. */
function logTicks(f0: number, f1: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(f0)); e <= Math.ceil(Math.log10(f1)); e++)
    for (const m of [1, 2, 5]) {
      const v = m * Math.pow(10, e);
      if (v >= f0 && v <= f1) out.push(v);
    }
  return out;
}

/** Frequency of the sharpest narrowband spike in a spectrum, with how far it
 *  stands above a running-median baseline. A ratio near 1 means "nothing to
 *  notch"; interference typically stands well above 1.8. */
export function findSpike(freqs: number[], amp: number[],
                          windowFrac = 0.06): { f: number; ratio: number } | null {
  const n = amp.length;
  if (n < 16) return null;
  const half = Math.max(2, Math.floor((n * windowFrac) / 2));
  const lo = Math.max(1, Math.floor(n * 0.02));
  let bestI = -1, bestR = 0;
  for (let i = lo; i < n - 1; i++) {
    const win = amp.slice(Math.max(0, i - half), i + half + 1).slice().sort((a, b) => a - b);
    const med = win[win.length >> 1] || 1e-12;
    const r = amp[i] / med;
    if (r > bestR) { bestR = r; bestI = i; }
  }
  return bestI < 0 ? null : { f: freqs[bestI], ratio: bestR };
}

export default function SpectrumEQ({
  title, detail, lineId, stepIndex, beforeKey, nyqMhz, view,
  enabled, onToggle, response, bands, handles, markers,
  controls, onClose,
}: Props) {
  const [before, setBefore] = useState<{ f: number[]; a: number[] } | null>(null);
  const [busy, setBusy] = useState(true);
  const [drag, setDrag] = useState<string | null>(null);
  const [logAxis, setLogAxis] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  const [rect, setRect] = useState<PanelRect>(() => ({
    x: Math.max(24, Math.round(window.innerWidth * 0.28)),
    y: 96, w: 860, h: 470, z: 60,
  }));

  /** Measured input to this filter: the pipeline truncated just above it. */
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const b = await api.getSpectrum(lineId, stepIndex);
      setBefore({ f: b.freqs_mhz, a: b.processed ?? b.raw });
    } catch {
      setBefore(null);
    } finally {
      setBusy(false);
    }
  }, [lineId, stepIndex]);

  // Re-measure only when a *preceding* step changes, after the pipeline is saved.
  useEffect(() => {
    const t = setTimeout(load, 600);
    return () => clearTimeout(t);
  }, [load, beforeKey]);

  const peak = before ? before.f[before.a.indexOf(Math.max(...before.a))] : null;
  const binMhz = before && before.f.length > 1 ? before.f[1] - before.f[0] : null;

  const vLo = Math.max(0, view?.lo ?? 0);
  const vHi = Math.min(nyqMhz, view?.hi ?? nyqMhz);
  const ctx: EQContext = { before, peak, binMhz, logAxis, setLogAxis };
  const marks = typeof markers === "function" ? markers(ctx) : markers;

  return (
    // pass-through overlay: the window floats over everything, the page stays live
    <div className="pointer-events-none fixed inset-0 z-40">
      <FloatingPanel className="pointer-events-auto" rect={rect} minW={560} minH={360}
        onChange={(r) => setRect((v) => ({ ...v, ...r }))}
        onFocus={() => {}} onClose={onClose}
        title={title} detail={detail}
        controls={
          <button onClick={onToggle}
            className={`btn ${enabled ? "btn-primary" : ""}`}
            title={enabled ? "Bypass the filter" : "Enable the filter"}>
            <Power size={14} />{enabled ? "Active" : "Bypassed"}
          </button>
        }>
        {({ w, h }) => {
          const plotH = Math.max(120, h - CONTROLS_H);
          const plotW = Math.max(80, w - mL - mR);
          const innerH = plotH - mT - mB;

          // frequency ↔ pixel, on whichever axis is selected
          const fMin = Math.max(vLo, vHi / 500, 1e-6);
          const lg = (f: number) => Math.log(Math.max(f, fMin));
          const span = lg(vHi) - lg(fMin);
          const X = (f: number) => logAxis
            ? mL + ((lg(f) - lg(fMin)) / span) * plotW
            : mL + ((f - vLo) / Math.max(1e-9, vHi - vLo)) * plotW;
          const fOf = (px: number) => logAxis
            ? Math.exp(lg(fMin) + ((px - mL) / plotW) * span)
            : vLo + ((px - mL) / plotW) * (vHi - vLo);

          const resp = (f: number) => (enabled ? response(f) : 1);
          const after = before ? before.a.map((v, i) => v * resp(before.f[i])) : null;
          // scale to the tallest bin *in view*, so a zoomed axis fills the plot
          const inView = before ? before.a.filter((_, i) => before.f[i] >= vLo && before.f[i] <= vHi) : [];
          const maxA = Math.max(...(inView.length ? inView : [1]), 1e-12);
          const Y = (a: number) => mT + (1 - a / maxA) * innerH;

          const area = (f: number[], a: number[]) => {
            const pts = a.map((v, i) => [X(f[i]), Y(v)] as const).filter(([x]) => Number.isFinite(x));
            if (pts.length === 0) return "";
            return `M${pts[0][0].toFixed(1)},${(mT + innerH).toFixed(1)}` +
              pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join("") +
              `L${pts[pts.length - 1][0].toFixed(1)},${(mT + innerH).toFixed(1)}Z`;
          };

          const respPath = Array.from({ length: 400 }, (_, i) => {
            const t = i / 399;
            const f = logAxis ? Math.exp(lg(fMin) + t * span) : vLo + t * (vHi - vLo);
            return `${i === 0 ? "M" : "L"}${X(f).toFixed(1)},${(mT + (1 - resp(f)) * innerH).toFixed(1)}`;
          }).join("");

          const ticks = logAxis ? logTicks(fMin, vHi) : [0, 0.25, 0.5, 0.75, 1].map((t) => vLo + t * (vHi - vLo));

          function pointerFreq(e: React.PointerEvent) {
            const r = svgRef.current!.getBoundingClientRect();
            return Math.min(vHi, Math.max(vLo, fOf(e.clientX - r.left)));
          }

          const dragged = handles.find((k) => k.key === drag);

          return (
            <div className="flex h-full flex-col">
              <svg ref={svgRef} width={w} height={plotH} className="shrink-0 select-none"
                style={{ background: T.well, display: "block", touchAction: "none" }}
                onPointerMove={(e) => { if (dragged) dragged.onDrag(pointerFreq(e)); }}
                onPointerUp={() => setDrag(null)}
                onPointerLeave={() => setDrag(null)}>
                {enabled && bands?.map((b, i) => (
                  <rect key={i} x={X(b.from)} y={mT} width={Math.max(0, X(b.to) - X(b.from))} height={innerH}
                    fill={`${T.accent}14`} />
                ))}

                {before && <path d={area(before.f, before.a)} fill={`${T.raw}30`} stroke={`${T.raw}aa`} strokeWidth={1} />}
                {before && after && <path d={area(before.f, after)} fill={`${T.processed}33`} stroke={T.processed} strokeWidth={1.3} />}

                {enabled && <path d={respPath} fill="none" stroke={T.response} strokeWidth={1.4} strokeDasharray="5 3" />}

                {marks?.map((m, i) => (
                  <g key={i}>
                    <line x1={X(m.f)} y1={mT} x2={X(m.f)} y2={mT + innerH} stroke={m.color ?? T.muted} strokeWidth={1} strokeDasharray="2 4" />
                    <text x={X(m.f) + 4} y={mT + 14 + i * 14} fill={m.color ?? T.muted} fontSize="11">{m.text}</text>
                  </g>
                ))}

                {enabled && handles.map((k) => {
                  const cy = mT + (k.at ?? 0.5) * innerH;
                  return (
                    <g key={k.key} style={{ cursor: "ew-resize" }}
                      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(k.key); }}>
                      {k.title && <title>{k.title}</title>}
                      <line x1={X(k.f)} y1={mT} x2={X(k.f)} y2={mT + innerH} stroke={T.accentHi} strokeWidth={drag === k.key ? 2.5 : 1.5} />
                      <rect x={X(k.f) - 9} y={mT} width={18} height={innerH} fill="transparent" />
                      <circle cx={X(k.f)} cy={cy} r={7} fill={T.well} stroke={T.accentHi} strokeWidth={2} />
                      <text x={X(k.f)} y={cy + 3} fill={T.accentHi} fontSize="11" textAnchor="middle">{k.label}</text>
                      {k.readout !== undefined && (
                        <text x={X(k.f)} y={mT - 4} fill={T.accentHi} fontSize="11" textAnchor="middle">{k.readout}</text>
                      )}
                    </g>
                  );
                })}

                {ticks.map((f, i) => (
                  <text key={`${f}-${i}`} x={X(f)} y={plotH - 8} fill={T.faint} fontSize="11"
                    textAnchor={i === ticks.length - 1 ? "end" : i === 0 && !logAxis ? "start" : "middle"}>
                    {f.toFixed(f < 10 ? 1 : 0)}{i === ticks.length - 1 ? " MHz" : ""}
                  </text>
                ))}
                <text x={6} y={mT + 11} fill={T.raw} fontSize="11">before</text>
                <text x={6} y={mT + 25} fill={T.processed} fontSize="11">after</text>
                {enabled && <text x={6} y={mT + 40} fill={T.response} fontSize="11">response</text>}
                {busy && (
                  <text x={mL + plotW / 2} y={mT + innerH / 2} fill={T.muted} fontSize="13" textAnchor="middle">Measuring…</text>
                )}
              </svg>

              <div className="flex flex-wrap items-end gap-x-4 gap-y-2 overflow-auto p-2 text-sm">{controls(ctx)}</div>
            </div>
          );
        }}
      </FloatingPanel>
    </div>
  );
}

/** The log-frequency checkbox, worded the same in every editor built on this rig. */
export function LogAxisToggle({ logAxis, setLogAxis }: EQContext) {
  return (
    <label className="flex items-center gap-1.5 pb-1 text-sm">
      <input type="checkbox" checked={logAxis} onChange={(e) => setLogAxis(e.target.checked)} />
      <span title="Shows frequency on a log scale. Filter slopes then look symmetric.">
        log frequency axis
      </span>
    </label>
  );
}
