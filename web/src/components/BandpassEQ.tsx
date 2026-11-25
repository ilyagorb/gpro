/** BandpassEQ: a DAW-style equaliser for the bandpass filter, tailored to GPR.
 *
 *  The window, the measured "before", the computed "after" and the axes all
 *  come from SpectrumEQ; this file supplies the Butterworth response, the two
 *  cutoff handles, and the footer.
 *
 *  The frequency axis switches between linear and log. A Butterworth's skirts
 *  are symmetric per *octave*, not per MHz, so on a linear axis the low cut
 *  looks far steeper than the high cut even at identical order. Log spacing
 *  shows the symmetry that is really there, which is why mixing consoles use it.
 */

import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import SpectrumEQ, { LogAxisToggle } from "./SpectrumEQ";

export interface EQPatch {
  enabled?: boolean;
  params?: Record<string, unknown>;
}

interface Props {
  lineId: string;
  /** Index of the bandpass step — everything above it makes the "before". */
  stepIndex: number;
  /** Changes whenever a preceding step does, so "before" is re-measured. */
  beforeKey: string;
  nyqMhz: number;
  nominalMhz: number | null;
  enabled: boolean;
  low: number;
  high: number;
  order: number;
  zeroPhase: boolean;
  onChange: (patch: EQPatch) => void;
  onClose: () => void;
}

const ORDER_MIN = 1, ORDER_MAX = 10;
/** Minimum passband width, as a fraction of nyquist. A band narrower than about
 *  1 % of nyquist makes zero-phase filtering wipe out the signal while the drawn
 *  response still looks healthy — so the editor refuses to go there. */
const MIN_BW_FRAC = 0.03;

/** Magnitude of the digital Butterworth bandpass that scipy.signal.butter
 *  designs (the filter gpro.filters.bandpass runs): the low-pass prototype
 *  mapped onto the band, with every frequency pre-warped by tan(pi f / fs).
 *  Zero-phase runs the filter twice, so the response squares. */
function bandpassResponse(f: number, lo: number, hi: number, order: number, zeroPhase: boolean, nyqMhz: number): number {
  if (f <= 0 || f >= nyqMhz) return 0;
  const warp = (x: number) => Math.tan((Math.PI * x) / (2 * nyqMhz));
  const w = warp(f), wl = warp(lo), wh = warp(hi);
  if (!(wh > wl && wl > 0)) return 0;
  const x = (w * w - wl * wh) / (w * (wh - wl));
  const mag = 1 / Math.sqrt(1 + Math.pow(x * x, order));
  return zeroPhase ? mag * mag : mag;
}

export default function BandpassEQ({
  lineId, stepIndex, beforeKey, nyqMhz, nominalMhz, enabled,
  low, high, order, zeroPhase, onChange, onClose,
}: Props) {
  // typed inputs are held as text so a half-typed number doesn't snap back
  const [loText, setLoText] = useState(String(Math.round(low)));
  const [hiText, setHiText] = useState(String(Math.round(high)));
  useEffect(() => { setLoText(String(Math.round(low))); }, [low]);
  useEffect(() => { setHiText(String(Math.round(high))); }, [high]);

  // A bypassed filter would show two identical curves, which looks broken.
  // Opening the editor is a clear enough intent to switch it on.
  useEffect(() => {
    if (!enabled) onChange({ enabled: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const minBW = Math.max(1, nyqMhz * MIN_BW_FRAC);
  const set = (params: Record<string, unknown>) => onChange({ params });

  /** Keep the band wide enough to actually pass signal (see MIN_BW_FRAC). */
  function setEdge(which: "low" | "high", f: number) {
    if (which === "low") set({ low_mhz: Math.round(Math.max(1, Math.min(f, high - minBW))) });
    else set({ high_mhz: Math.round(Math.min(nyqMhz * 0.999, Math.max(f, low + minBW))) });
  }

  function commit(which: "low" | "high", text: string) {
    const v = Number(text);
    if (Number.isFinite(v)) setEdge(which, v);
  }

  return (
    <SpectrumEQ
      title="Bandpass equaliser"
      detail={`Step ${stepIndex + 1}. Spectrum before and after this filter only.`}
      lineId={lineId} stepIndex={stepIndex} beforeKey={beforeKey} nyqMhz={nyqMhz}
      enabled={enabled} onToggle={() => onChange({ enabled: !enabled })}
      response={(f) => bandpassResponse(f, low, high, order, zeroPhase, nyqMhz)}
      bands={[{ from: low, to: high }]}
      handles={[
        { key: "low", f: low, label: "L", readout: String(Math.round(low)), title: "Low cutoff", onDrag: (f) => setEdge("low", f) },
        { key: "high", f: high, label: "H", readout: String(Math.round(high)), title: "High cutoff", onDrag: (f) => setEdge("high", f) },
      ]}
      markers={(ctx) => {
        const c = nominalMhz ?? ctx.peak;
        return c ? [{ f: c, text: `${nominalMhz ? "antenna" : "peak"} ${Math.round(c)} MHz` }] : [];
      }}
      onClose={onClose}
      controls={(ctx) => {
        const centre = nominalMhz ?? ctx.peak;
        return (
          <>
            <label className="flex flex-col gap-0.5">
              <span className="label">Low cut (MHz)</span>
              <input type="number" className="w-24" value={loText} min={0} max={nyqMhz}
                onChange={(e) => setLoText(e.target.value)}
                onBlur={(e) => commit("low", e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && commit("low", loText)} />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="label">High cut (MHz)</span>
              <input type="number" className="w-24" value={hiText} min={0} max={nyqMhz}
                onChange={(e) => setHiText(e.target.value)}
                onBlur={(e) => commit("high", e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && commit("high", hiText)} />
            </label>
            <label className="flex min-w-44 flex-col gap-0.5">
              <span className="label">Order: <b className="text-ink normal-case">{order}</b></span>
              <input type="range" min={ORDER_MIN} max={ORDER_MAX} step={1} value={order}
                onChange={(e) => set({ order: Number(e.target.value) })} />
            </label>
            <label className="flex items-center gap-1.5 pb-1 text-sm">
              <input type="checkbox" checked={zeroPhase} onChange={(e) => set({ zero_phase: e.target.checked })} />
              <span title="Filters forward and back, so reflections keep their time">zero-phase</span>
            </label>
            <LogAxisToggle {...ctx} />
            <button className="btn" disabled={!centre}
              onClick={() => centre && set({
                low_mhz: Math.max(1, Math.round(centre * 0.5)),
                high_mhz: Math.min(Math.round(nyqMhz * 0.999), Math.round(centre * 1.5)),
              })}
              title={centre
                ? `Band of 0.5 to 1.5 × ${Math.round(centre)} MHz`
                : "No centre frequency available"}>
              <Sparkles size={14} />Suggest
            </button>
            <div className="pb-0.5 text-sm leading-5 text-muted">
              <div>{Math.round(low)}–{Math.round(high)} MHz. Cuts stay at least {Math.round(minBW)} MHz apart.</div>
              <div>Nyquist {Math.round(nyqMhz)} MHz
                {nominalMhz ? `, antenna ${Math.round(nominalMhz)} MHz` : ""}
                {ctx.peak ? `, peak ${Math.round(ctx.peak)} MHz` : ""}</div>
            </div>
          </>
        );
      }}
    />
  );
}
