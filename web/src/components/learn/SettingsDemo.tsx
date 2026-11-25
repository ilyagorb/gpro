import { useMemo, useState } from "react";
import { T } from "../../lib/theme";
import { font, paintAxes, paintRadargram, useCanvas } from "./radar";
import { Pipe, synthesize } from "./synth";

const SAMPLES = [16, 24, 32, 48, 64, 96, 128, 192, 256];
const SPACING = [2, 5, 10, 20, 30, 50]; // cm
const MAX_DT = 0.33; // ns: about six samples per cycle of a 500 MHz antenna
const X = 6, FRAME = 50, V = 0.1; // line length m, longest window ns, velocity m/ns
const PIPES: Pipe[] = [
  { x: 1.5, d: 0.5, dia: 0.1, kind: "metal" },
  { x: 3.4, d: 0.9, dia: 0.16, kind: "air" },
  { x: 4.9, d: 1.7, dia: 0.1, kind: "metal" },
];
const DEEPEST = (2 * (PIPES[2].d + PIPES[2].dia / 2)) / V; // ns

function Slider({ label, value, max, text, onChange }: {
  label: string; value: number; max: number; text: string; onChange: (v: number) => void;
}) {
  return (
    <label className="block min-w-0 flex-[1_1_11rem]">
      <span className="flex items-baseline justify-between gap-2">
        <span className="label">{label}</span>
        <span className="font-mono text-sm text-ink">{text}</span>
      </span>
      <input type="range" className="mt-1 w-full" min={0} max={max} step={1} value={value}
        onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: string | false }) {
  return (
    <div className="min-w-0 flex-[1_1_9rem]">
      <div className="label">{label}</div>
      <div className={`font-mono text-sm ${warn ? "text-danger" : "text-ink"}`}>{value}</div>
      {warn && <div className="text-xs text-danger">{warn}</div>}
    </div>
  );
}

/**
 * One survey line, recorded again with every change: the radargram is built
 * with exactly this window, this many samples per trace and this trace
 * spacing, so what is lost is lost as it would be in the field.
 */
export default function SettingsDemo() {
  const [win, setWin] = useState(FRAME); // ns
  const [si, setSi] = useState(7);
  const [di, setDi] = useState(0);
  const n = SAMPLES[si], dx = SPACING[di] / 100;
  const nx = Math.round(X / dx), dt = win / n;
  const lost = win < DEEPEST + 2;

  const synth = useMemo(() => synthesize({
    length: X, window: win, v: V, nx, nt: n, pipes: PIPES, layers: [2.2], stones: 30, stoneSeed: 5, stoneDepth: 2.4, seed: 11,
  }), [win, n, nx]);

  const { ref } = useCanvas((ctx, w, h, u) => {
    const ml = 2.7 * u, top = 0.5 * u, bottom = 1.3 * u;
    const pw = w - ml - 0.4 * u, ph = h - top - bottom;
    ctx.fillStyle = T.well;
    ctx.fillRect(ml, top, pw, ph);
    const rh = (ph * win) / FRAME;
    // a recorded value is drawn as a block once it is a few pixels big
    const smooth = pw / nx < 3 && rh / n < 3;
    paintRadargram(ctx, ml, top, pw, rh, nx, n, (i, j) => synth.data[j * nx + i], smooth);

    ctx.font = font(u);
    ctx.textBaseline = "middle";
    if (win < FRAME) {
      ctx.fillStyle = T.accent;
      ctx.fillRect(ml, top + rh, pw, 1);
      ctx.fillStyle = T.faint;
      if (ph - rh > 2 * u) ctx.fillText("Not recorded", ml + 0.6 * u, top + rh + 0.9 * u);
    }
    if (lost) {
      const x = ml + (PIPES[2].x / X) * pw, y = top + (DEEPEST / FRAME) * ph;
      ctx.strokeStyle = T.muted;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(x, y, 0.5 * u, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = T.muted;
      ctx.textAlign = "right";
      ctx.fillText(`Echo at ${DEEPEST.toFixed(0)} ns`, x - 0.9 * u, y);
      ctx.textAlign = "left";
    }
    paintAxes(ctx, u, ml, top, pw, ph, X, FRAME);
  });

  return (
    <div>
      <p className="mb-3 text-sm text-muted">A 500 MHz antenna over ground with a velocity of {V.toFixed(3)} m/ns.</p>
      <div className="mb-4 flex flex-wrap gap-x-6 gap-y-3">
        <Slider label="Time window" value={(win - 10) / 5} max={(FRAME - 10) / 5} text={`${win} ns`} onChange={(k) => setWin(10 + 5 * k)} />
        <Slider label="Samples per trace" value={si} max={SAMPLES.length - 1} text={String(n)} onChange={setSi} />
        <Slider label="Trace spacing" value={di} max={SPACING.length - 1} text={`${SPACING[di]} cm`} onChange={setDi} />
      </div>
      <canvas ref={ref} className="block h-[19rem] w-full" />
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
        <Fact label="Deepest view" value={`${((V * win) / 2).toFixed(2)} m`} warn={lost && "The deepest pipe is below the window"} />
        <Fact label="Sampling interval" value={`${dt.toFixed(2)} ns`}
          warn={dt > MAX_DT + 0.005 && `A 500 MHz antenna needs a sample at least every ${MAX_DT} ns`} />
        <Fact label={`Traces on ${X} m`} value={String(nx)} />
      </div>
    </div>
  );
}
