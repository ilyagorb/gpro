/** GainView: the amplitude-decay counterpart to the bandpass equaliser.
 *
 *  The mean |amplitude| is plotted against time: raw decays steeply, a
 *  well-chosen gain flattens it. The gain curve itself is drawn on the same
 *  axes, so the parameter and its effect share a coordinate system.
 *
 *  Reading it: a corrected curve that bends *upward* at depth means the gain has
 *  outrun the signal and is amplifying noise.
 *
 *   - Exponential gain is a pure multiplication in time, so the predicted curve
 *     is exact arithmetic and tracks the sliders instantly.
 *   - AGC divides by a local RMS computed per trace, so it cannot be predicted
 *     from the mean curve alone. Its predicted curve is a *model* run on that
 *     curve, drawn against the measured result so the gap is visible.
 */

import { Power } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { T } from "../lib/theme";
import type { EQPatch } from "./BandpassEQ";
import FloatingPanel, { PanelRect } from "./FloatingPanel";

type GainKind = "exponential_gain" | "agc";

interface Props {
  lineId: string;
  stepIndex: number;
  /** Changes whenever a preceding step does, so "before" is re-measured. */
  beforeKey: string;
  enabled: boolean;
  kind: GainKind;
  dbPerNs: number;
  maxDb: number;
  windowNs: number;
  onChange: (patch: EQPatch) => void;
  onClose: () => void;
}

const mL = 58, mR = 14, mT = 16, mB = 28;
const CONTROLS_H = 104;

/** The exponential gain, sample by sample (same formula as gpro.filters.exponential_gain). */
function exponentialCurve(n: number, dtNs: number, dbPerNs: number, maxDb: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.pow(10, Math.min(dbPerNs * i * dtNs, maxDb) / 20));
}

/** AGC modelled on the mean curve: divide by a running RMS with a floor
 *  (same formula as gpro.filters.agc, on one trace rather than each). */
function agcModel(env: number[], dtNs: number, windowNs: number): number[] {
  const n = env.length;
  const w = Math.max(3, Math.round(windowNs / dtNs));
  const sq = env.map((v) => v * v);
  const floor = 1e-3 * Math.sqrt(sq.reduce((a, b) => a + b, 0) / Math.max(1, n));
  return env.map((_, i) => {
    const lo = Math.max(0, i - (w >> 1)), hi = Math.min(n, lo + w);
    let acc = 0;
    for (let j = lo; j < hi; j++) acc += sq[j];
    return 1 / Math.max(Math.sqrt(acc / Math.max(1, hi - lo)), floor, 1e-12);
  });
}

export default function GainView({
  lineId, stepIndex, beforeKey, enabled, kind, dbPerNs, maxDb, windowNs, onChange, onClose,
}: Props) {
  const [before, setBefore] = useState<{ t: number[]; a: number[]; dt: number } | null>(null);
  const [measured, setMeasured] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [logY, setLogY] = useState(true);

  const [rect, setRect] = useState<PanelRect>(() => ({
    x: Math.max(24, Math.round(window.innerWidth * 0.3)), y: 110, w: 820, h: 470, z: 60,
  }));

  useEffect(() => {
    if (!enabled) onChange({ enabled: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Input to this filter: the pipeline truncated just above it. */
  const loadBefore = useCallback(async () => {
    setBusy(true);
    try {
      const b = await api.getEnvelope(lineId, stepIndex);
      setBefore({ t: b.t_ns, a: b.amp, dt: b.dt_ns });
    } catch {
      setBefore(null);
    } finally {
      setBusy(false);
    }
  }, [lineId, stepIndex]);

  useEffect(() => {
    const t = setTimeout(loadBefore, 400);
    return () => clearTimeout(t);
  }, [loadBefore, beforeKey]);

  /** The real result, to check the AGC model against. Trails the sliders
   *  slightly, because it waits for the pipeline to be saved. */
  const loadMeasured = useCallback(async () => {
    try {
      setMeasured((await api.getEnvelope(lineId, stepIndex + 1)).amp);
    } catch {
      setMeasured(null);
    }
  }, [lineId, stepIndex]);

  useEffect(() => {
    if (kind !== "agc") return;
    const t = setTimeout(loadMeasured, 700);
    return () => clearTimeout(t);
  }, [loadMeasured, kind, enabled, windowNs]);

  const set = (params: Record<string, unknown>) => onChange({ params });
  const n = before?.a.length ?? 0;
  const curve = !enabled || !before ? null
    : kind === "agc" ? agcModel(before.a, before.dt, windowNs)
    : exponentialCurve(n, before.dt, dbPerNs, maxDb);
  const predicted = before && curve ? before.a.map((v, i) => v * curve[i]) : before?.a ?? null;
  const bottomGain = before ? Math.min(dbPerNs * (n - 1) * before.dt, maxDb) : 0;

  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      <FloatingPanel className="pointer-events-auto" rect={rect} minW={560} minH={380}
        onChange={(r) => setRect((v) => ({ ...v, ...r }))}
        onFocus={() => {}} onClose={onClose}
        title="Gain and amplitude decay"
        detail={`Step ${stepIndex + 1}, ${kind === "agc" ? "AGC" : "exponential"}`}
        controls={
          <button onClick={() => onChange({ enabled: !enabled })}
            className={`btn ${enabled ? "btn-primary" : ""}`}
            title={enabled ? "Bypass the filter" : "Enable the filter"}>
            <Power size={14} />{enabled ? "Active" : "Bypassed"}
          </button>
        }>
        {({ w, h }) => {
          const plotH = Math.max(140, h - CONTROLS_H);
          const plotW = Math.max(80, w - mL - mR);
          const innerH = plotH - mT - mB;
          const tMax = before?.t[before.t.length - 1] ?? 1;
          const X = (t: number) => mL + (t / tMax) * plotW;

          // amplitude axis: log makes an exponential decay a straight line
          const all = [...(before?.a ?? []), ...(predicted ?? []), ...(measured ?? [])].filter((v) => Number.isFinite(v) && v > 0);
          const hi = all.length ? Math.max(...all) : 1;
          const lo = all.length ? Math.max(Math.min(...all), hi * 1e-4) : hi * 1e-4;
          const Y = (v: number) => {
            if (!logY) return mT + (1 - v / hi) * innerH;
            const c = Math.max(v, lo);
            return mT + (1 - Math.log(c / lo) / Math.log(hi / lo)) * innerH;
          };
          const path = (arr: number[] | null) => !arr || !before ? "" : arr
            .map((v, i) => `${i === 0 ? "M" : "L"}${X(before.t[i]).toFixed(1)},${Y(v).toFixed(1)}`).join("");

          // the gain curve rides its own scale
          const gHi = curve ? Math.max(...curve, 1e-9) : 1;
          const gLo = curve ? Math.min(...curve) : 0;
          const GY = (g: number) => mT + (1 - (g - gLo) / Math.max(1e-12, gHi - gLo)) * innerH;
          const gPath = !curve || !before ? "" : curve
            .map((g, i) => `${i === 0 ? "M" : "L"}${X(before.t[i]).toFixed(1)},${GY(g).toFixed(1)}`).join("");

          const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * tMax);

          return (
            <div className="flex h-full flex-col">
              <svg width={w} height={plotH} className="shrink-0 select-none" style={{ background: T.well, display: "block" }}>
                {/* a flat corrected curve is the target; mark the level */}
                {predicted && predicted.length > 0 && (
                  <line x1={mL} x2={mL + plotW}
                    y1={Y(predicted[Math.floor(predicted.length / 2)])} y2={Y(predicted[Math.floor(predicted.length / 2)])}
                    stroke="#ffffff14" strokeWidth={1} strokeDasharray="3 4" />
                )}
                <path d={path(before?.a ?? null)} fill="none" stroke={T.raw} strokeWidth={1.4} />
                <path d={path(predicted)} fill="none" stroke={T.processed} strokeWidth={1.6} />
                {measured && kind === "agc" && (
                  <path d={path(measured)} fill="none" stroke={T.processed} strokeWidth={1.2} strokeDasharray="4 3" opacity={0.75} />
                )}
                {curve && <path d={gPath} fill="none" stroke={T.response} strokeWidth={1.3} strokeDasharray="5 3" />}

                {ticks.map((t, i) => (
                  <text key={t} x={X(t)} y={plotH - 8} fill={T.faint} fontSize="11"
                    textAnchor={i === ticks.length - 1 ? "end" : i === 0 ? "start" : "middle"}>
                    {t.toFixed(0)}{i === ticks.length - 1 ? " ns" : ""}
                  </text>
                ))}
                <text x={6} y={mT + 11} fill={T.raw} fontSize="11">before</text>
                <text x={6} y={mT + 25} fill={T.processed} fontSize="11">after</text>
                {kind === "agc" && <text x={6} y={mT + 39} fill={T.processed} fontSize="11" opacity={0.75}>measured</text>}
                {curve && <text x={6} y={mT + (kind === "agc" ? 53 : 39)} fill={T.response} fontSize="11">gain</text>}
                <text x={6} y={plotH - 8} fill={T.faint} fontSize="11">{logY ? "log |A|" : "|A|"}</text>
                {busy && (
                  <text x={mL + plotW / 2} y={mT + innerH / 2} fill={T.muted} fontSize="13" textAnchor="middle">Measuring…</text>
                )}
              </svg>

              <div className="flex flex-wrap items-end gap-x-4 gap-y-2 overflow-auto p-2 text-sm">
                {kind === "agc" ? (
                  <label className="flex min-w-44 flex-col gap-0.5">
                    <span className="label">Window: <b className="text-ink normal-case">{windowNs} ns</b></span>
                    <input type="range" min={1} max={100} step={0.5} value={windowNs}
                      onChange={(e) => set({ window_ns: Number(e.target.value) })} />
                  </label>
                ) : (
                  <>
                    <label className="flex min-w-52 flex-col gap-0.5">
                      <span className="label">Gain rate: <b className="text-ink normal-case">{dbPerNs} dB/ns</b>
                        <span className="text-faint normal-case">, {bottomGain.toFixed(0)} dB at the bottom</span>
                      </span>
                      <input type="range" min={0} max={5} step={0.05} value={dbPerNs}
                        onChange={(e) => set({ db_per_ns: Number(e.target.value) })} />
                    </label>
                    <label className="flex min-w-40 flex-col gap-0.5">
                      <span className="label">Maximum gain: <b className="text-ink normal-case">{maxDb} dB</b></span>
                      <input type="range" min={0} max={120} step={1} value={maxDb}
                        onChange={(e) => set({ max_db: Number(e.target.value) })} />
                    </label>
                  </>
                )}
                <label className="flex items-center gap-1.5 pb-1 text-sm">
                  <input type="checkbox" checked={logY} onChange={(e) => setLogY(e.target.checked)} />
                  <span title="Exponential decay plots as a straight line">log amplitude</span>
                </label>
                <div className="ml-auto max-w-72 pb-0.5 text-sm leading-5 text-muted">
                  {kind === "agc"
                    ? "The solid after line is the model. The dashed line in the same colour is the measured result."
                    : "Aim for a flat curve. A curve rising at depth means noise is being amplified."}
                </div>
              </div>
            </div>
          );
        }}
      </FloatingPanel>
    </div>
  );
}
