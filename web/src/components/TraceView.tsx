/**
 * One trace (A-scan) of a radargram: raw against processed amplitude, time on
 * the x axis. Used on the Pick page under the radargram and as the optional
 * "Trace" window on the Process page. Picks on this trace show as dashed lines.
 */
import { useCallback, useRef, useState } from "react";
import type { Radargram } from "../lib/api";
import { T } from "../lib/theme";
import type { PickMarker } from "./RadargramCanvas";

export default function TraceView({ raw, proc, traceIdx, picks = [], height = 130 }: {
  raw: Radargram | null;
  proc: Radargram | null;
  /** Trace to show; the middle one when null. */
  traceIdx: number | null;
  picks?: PickMarker[];
  /** Plot height in px. The width follows the container. */
  height?: number;
}) {
  // drawn at the box's real pixel size, so the labels never stretch
  const [W, setW] = useState(900);
  const ro = useRef<ResizeObserver | null>(null);
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const obs = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)));
    obs.observe(el);
    ro.current = obs;
    setW(Math.max(200, el.clientWidth));
  }, []);

  const H = Math.max(60, height), mL = 8, mR = 8, mT = 8, mB = 18;
  const g = proc ?? raw;
  if (!g) return <div ref={boxRef} style={{ height: H }} />;

  const t = Math.min(Math.max(traceIdx ?? Math.floor(g.nTraces / 2), 0), g.nTraces - 1);

  // column t of the row-major (nSamples × nTraces) uint8 array, centred on 127.5
  const extract = (gram: Radargram) => {
    const out = new Array<number>(gram.nSamples);
    for (let s = 0; s < gram.nSamples; s++) out[s] = gram.data[s * gram.nTraces + t];
    return out;
  };
  const procTrace = proc ? extract(proc) : null;
  const rawTrace = raw && raw.nTraces === g.nTraces ? extract(raw) : null;
  // Time-zero correction cuts samples off the top, so processed sample 0 is a
  // later raw sample. The axis is processed time; the raw trace starts before 0.
  const cutNs = raw && proc ? Math.max(0, raw.nSamples - proc.nSamples) * raw.dtNs : 0;
  const tMin = rawTrace ? -cutNs : 0;
  const tMax = Math.max(proc?.twttNs ?? (raw?.twttNs ?? 0) - cutNs, 1e-9);

  const X = (ns: number) => mL + ((ns - tMin) / (tMax - tMin)) * (W - mL - mR);
  const Y = (v: number) => mT + (1 - v / 255) * (H - mT - mB);
  const path = (arr: number[], dtNs: number, startNs = 0) =>
    arr.map((v, s) => `${s === 0 ? "M" : "L"}${X(startNs + s * dtNs).toFixed(1)},${Y(v).toFixed(1)}`).join("");

  const tracePicks = picks.filter((pk) => Math.abs(pk.trace_idx - t) <= 1);
  const fs = 11;

  return (
    <div ref={boxRef} className="w-full">
      <svg width={W} height={H} style={{ background: T.well, display: "block" }}>
        <line x1={mL} y1={Y(127.5)} x2={W - mR} y2={Y(127.5)} stroke={T.line} />
        {rawTrace && <path d={path(rawTrace, raw!.dtNs, -cutNs)} fill="none" stroke={`${T.raw}99`} strokeWidth={1} />}
        {procTrace && <path d={path(procTrace, proc!.dtNs)} fill="none" stroke={T.processed} strokeWidth={1.2} />}
        {procTrace && tracePicks.map((pk) => (
          <g key={pk.id}>
            <line x1={X(pk.time_ns)} y1={mT} x2={X(pk.time_ns)} y2={H - mB} stroke={pk.color ?? T.pick}
              strokeDasharray="4 3" strokeWidth={pk.selected ? 2 : 1.2} />
            <circle cx={X(pk.time_ns)} cy={Y(procTrace[Math.min(Math.round(pk.time_ns / proc!.dtNs), procTrace.length - 1)])}
              r={3.5} fill="none" stroke={pk.color ?? T.pick} strokeWidth={1.5} />
          </g>
        ))}
        {[0.25, 0.5, 0.75].map((f) => {
          const ns = tMin + f * (tMax - tMin);
          return <text key={f} x={X(ns)} y={H - 5} fill={T.faint} fontSize={fs} textAnchor="middle">{ns.toFixed(0)} ns</text>;
        })}
        <text x={mL + 2} y={18} fill={T.raw} fontSize={fs}>raw</text>
        <text x={mL + 32} y={18} fill={T.processed} fontSize={fs}>processed</text>
        <text x={W - mR - 2} y={18} fill={T.muted} fontSize={fs} textAnchor="end">trace {t}</text>
      </svg>
    </div>
  );
}
