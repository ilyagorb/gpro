/** NotchEQ: the notch filter on the same rig as the bandpass equaliser.
 *
 *  Same contract as BandpassEQ: measured "before", locally computed "after",
 *  draggable handles. What differs is the response and the questions it answers,
 *  which for a notch are "where is the interference?" and "how much of the
 *  signal am I taking with it?".
 *
 *  1. **Find the spike** — largest bin relative to a running-median baseline.
 *  2. **The cost** — how much of the measured band energy the notch removes.
 *  3. **The resolution limit** — a high-Q notch can be narrower than the
 *     spectrum's own bin spacing, and then the after-curve *cannot* show the
 *     dip however deep it really is. Zoom shows the response; the readout says
 *     when the measurement can no longer follow it.
 */

import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { EQPatch } from "./BandpassEQ";
import SpectrumEQ, { EQContext, LogAxisToggle, findSpike } from "./SpectrumEQ";

interface Props {
  lineId: string;
  /** Index of the notch step — everything above it makes the "before". */
  stepIndex: number;
  /** Changes whenever a preceding step does, so "before" is re-measured. */
  beforeKey: string;
  nyqMhz: number;
  enabled: boolean;
  freq: number;
  q: number;
  onChange: (patch: EQPatch) => void;
  onClose: () => void;
}

const Q_MIN = 1, Q_MAX = 200;
/** Above this ratio over the local baseline, a bin is narrowband interference
 *  rather than signal. */
const SPIKE_RATIO = 1.8;
/** Half-width of the zoomed axis, in notch widths. */
const ZOOM_SPAN = 8;

/** Magnitude response of scipy's `iirnotch`, squared for zero-phase filtering.
 *
 *  These are the same biquad coefficients scipy designs (a pair of zeros on the
 *  unit circle at w0, poles just inside it), evaluated on the unit circle.
 */
function notchResponse(f: number, nyqMhz: number, f0: number, q: number): number {
  const w0n = f0 / nyqMhz;
  if (!(w0n > 0 && w0n < 1) || !(q > 0)) return 1;
  const w0 = w0n * Math.PI;
  const beta = Math.tan(w0 / (2 * q)); // gb = 1/√2 ⇒ √(1−gb²)/gb = 1
  const g = 1 / (1 + beta);
  const c = Math.cos(w0);
  const b = [g, -2 * g * c, g];
  const a = [1, -2 * g * c, 2 * g - 1];
  const w = (f / nyqMhz) * Math.PI;
  const mag = (cs: number[]) => {
    let re = 0, im = 0;
    for (let k = 0; k < cs.length; k++) { re += cs[k] * Math.cos(k * w); im -= cs[k] * Math.sin(k * w); }
    return Math.hypot(re, im);
  };
  const m = mag(b) / Math.max(1e-30, mag(a));
  return m * m; // the notch filter always runs forwards and backwards
}

export default function NotchEQ({ lineId, stepIndex, beforeKey, nyqMhz, enabled, freq, q, onChange, onClose }: Props) {
  const [zoom, setZoom] = useState(false);
  const [fText, setFText] = useState(String(Math.round(freq)));
  useEffect(() => { setFText(String(Math.round(freq))); }, [freq]);

  // A bypassed filter would draw two identical curves and look broken.
  useEffect(() => {
    if (!enabled) onChange({ enabled: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Width f0 / Q, in MHz. One pass is −3 dB at its edges; the filter runs
   *  twice, so the amplitude there is halved (−6 dB). */
  const bw = freq / Math.max(Q_MIN, q);

  const setFreq = (f: number) =>
    onChange({ params: { frequency_mhz: Math.round(Math.min(nyqMhz * 0.999, Math.max(1, f))) } });

  /** Dragging a shoulder sets the width, and so Q: the shoulders sit at
   *  f0 · (1 ± 1/2Q), so Q = f0 / (2 · |f − f0|). */
  const setShoulder = (f: number) => {
    const d = Math.abs(f - freq);
    const next = d < 1e-6 ? Q_MAX : freq / (2 * d);
    onChange({ params: { quality: Math.round(Math.min(Q_MAX, Math.max(Q_MIN, next))) } });
  };

  const view = zoom ? { lo: Math.max(0, freq - ZOOM_SPAN * bw), hi: Math.min(nyqMhz, freq + ZOOM_SPAN * bw) } : undefined;

  /** Share of the measured band energy this notch removes. */
  function costPct(ctx: EQContext): number | null {
    if (!ctx.before) return null;
    let tot = 0, cut = 0;
    ctx.before.a.forEach((v, i) => {
      // energy is amplitude squared
      const r = notchResponse(ctx.before!.f[i], nyqMhz, freq, q);
      tot += v * v;
      cut += v * v * (1 - r * r);
    });
    return tot > 0 ? (100 * cut) / tot : null;
  }

  return (
    <SpectrumEQ
      title="Notch filter"
      detail={`Step ${stepIndex + 1}. Spectrum before and after this filter only.`}
      lineId={lineId} stepIndex={stepIndex} beforeKey={beforeKey} nyqMhz={nyqMhz}
      view={view}
      enabled={enabled} onToggle={() => onChange({ enabled: !enabled })}
      response={(f) => notchResponse(f, nyqMhz, freq, q)}
      bands={[{ from: freq - bw / 2, to: freq + bw / 2 }]}
      handles={[
        { key: "f", f: freq, label: "F", readout: `${Math.round(freq)} MHz`, title: "Drag to move the notch", onDrag: setFreq },
        { key: "qlo", f: freq - bw / 2, label: "Q", at: 0.24, title: "Drag to change the notch width", onDrag: setShoulder },
        { key: "qhi", f: freq + bw / 2, label: "Q", at: 0.24, title: "Drag to change the notch width", onDrag: setShoulder },
      ]}
      markers={(ctx) => {
        if (!ctx.before) return [];
        const s = findSpike(ctx.before.f, ctx.before.a);
        if (!s || s.ratio < SPIKE_RATIO) return [];
        return [{ f: s.f, text: `spike ${Math.round(s.f)} MHz (${s.ratio.toFixed(1)}×)`, color: "#f39b6d" }];
      }}
      onClose={onClose}
      controls={(ctx) => {
        const spike = ctx.before ? findSpike(ctx.before.f, ctx.before.a) : null;
        const found = spike && spike.ratio >= SPIKE_RATIO ? spike : null;
        const cost = costPct(ctx);
        // A notch narrower than a couple of bins is real, but the measured
        // after-curve cannot render it — say so rather than let it look inert.
        const unresolved = ctx.binMhz !== null && bw < 2 * ctx.binMhz;
        // On a full-band axis a high-Q notch puts the handles a few pixels apart.
        const cramped = !zoom && bw < 0.04 * nyqMhz;
        return (
          <>
            <label className="flex flex-col gap-0.5">
              <span className="label">Frequency (MHz)</span>
              <input type="number" className="w-24" value={fText} min={0} max={nyqMhz}
                onChange={(e) => setFText(e.target.value)}
                onBlur={(e) => Number.isFinite(Number(e.target.value)) && setFreq(Number(e.target.value))}
                onKeyDown={(e) => e.key === "Enter" && Number.isFinite(Number(fText)) && setFreq(Number(fText))} />
            </label>
            <label className="flex min-w-48 flex-col gap-0.5">
              <span className="label">
                Q: <b className="text-ink normal-case">{Math.round(q)}</b>
                <span className="text-muted normal-case">, width {bw < 10 ? bw.toFixed(1) : Math.round(bw)} MHz</span>
              </span>
              <input type="range" min={Q_MIN} max={Q_MAX} step={1} value={q}
                onChange={(e) => onChange({ params: { quality: Number(e.target.value) } })} />
            </label>
            <label className="flex items-center gap-1.5 pb-1 text-sm">
              <input type="checkbox" checked={zoom} onChange={(e) => setZoom(e.target.checked)} />
              <span title="Show only the frequencies around the notch">
                zoom to notch
              </span>
            </label>
            <LogAxisToggle {...ctx} />
            <button className="btn" disabled={!found}
              onClick={() => found && setFreq(found.f)}
              title={found
                ? `Go to ${Math.round(found.f)} MHz (${found.ratio.toFixed(1)}× the baseline)`
                : spike
                  ? `No narrow spike (strongest is ${spike.ratio.toFixed(2)}× the baseline)`
                  : "No spectrum measured yet"}>
              <Search size={14} />Find interference
            </button>
            <div className="pb-0.5 text-sm leading-5 text-muted">
              <div>
                {cost !== null ? `Removes ${cost.toFixed(2)}% of the signal energy.` : "Measuring…"}
                {ctx.binMhz ? ` Spectrum resolution ${ctx.binMhz < 10 ? ctx.binMhz.toFixed(1) : Math.round(ctx.binMhz)} MHz.` : ""}
                {cramped ? " Zoom to reach the Q handles." : ""}
              </div>
              {unresolved ? (
                <div className="text-accent">Narrower than the spectrum resolution. The dip is real, but the after curve cannot show it.</div>
              ) : (
                <div>
                  {found ? `Spike at ${Math.round(found.f)} MHz (${found.ratio.toFixed(1)}×)` : "No narrow spike found"}
                  {`, Nyquist ${Math.round(nyqMhz)}`}
                </div>
              )}
            </div>
          </>
        );
      }}
    />
  );
}
