import { Check, SkipForward } from "lucide-react";
import { useRef, useState } from "react";
import { T } from "../../lib/theme";
import { clamp, Fit, paintAxes, paintRadargram, RealName, useCanvas, useReal } from "./radar";

const LINES: RealName[] = ["fit-2", "fit-1", "fit-3"];

/** The fitted hyperbola nearest to a clicked apex, if one is close. */
function nearest(fits: Fit[], x: number, t: number) {
  let best: Fit | null = null, score = 1.5;
  for (const f of fits) {
    const s = Math.abs(f.x - x) / 0.4 + Math.abs(f.t - t) / 3;
    if (s < score) { score = s; best = f; }
  }
  return best;
}

/** Fit a hyperbola to a reflection in a real radargram to get the velocity, and from it the depth. */
export default function FitDemo() {
  const [line, setLine] = useState(0);
  const real = useReal(LINES[line]);
  const [apex, setApex] = useState({ x: 3, t: 20 });
  const [v, setV] = useState(0.07);
  const [checked, setChecked] = useState<Fit | null | undefined>(undefined); // undefined: not checked yet
  const box = useRef({ ml: 0, top: 0, pw: 1, ph: 1 });
  const depth = (v * apex.t) / 2;
  const curve = (ctx: CanvasRenderingContext2D, x0: number, t0: number, vel: number, b = box.current) => {
    if (!real) return;
    const path = new Path2D();
    for (let p = 0; p <= b.pw; p += 2) {
      const t = Math.hypot(t0, (2 * ((p / b.pw) * real.length - x0)) / vel);
      path.lineTo(b.ml + p, b.top + (t / real.window) * b.ph);
    }
    ctx.stroke(path);
  };

  const { ref } = useCanvas((ctx, w, h, u) => {
    const ml = 2.7 * u, top = 0.5 * u;
    const pw = w - ml - 0.4 * u, ph = h - top - 1.3 * u;
    box.current = { ml, top, pw, ph };
    ctx.fillStyle = T.well;
    ctx.fillRect(ml, top, pw, ph);
    if (!real) return;
    paintRadargram(ctx, ml, top, pw, ph, real.nx, real.nt, (i, j) => real.data[j * real.nx + i]);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ml, top, pw, ph);
    ctx.clip();
    if (checked?.v) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = T.pick;
      curve(ctx, checked.x, checked.t, checked.v);
    }
    ctx.lineWidth = 4;
    ctx.strokeStyle = T.markerHalo;
    curve(ctx, apex.x, apex.t, v);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = T.response;
    ctx.setLineDash([7, 5]);
    curve(ctx, apex.x, apex.t, v);
    ctx.setLineDash([]);
    const ax = ml + (apex.x / real.length) * pw, ay = top + (apex.t / real.window) * ph;
    ctx.beginPath();
    ctx.arc(ax, ay, 0.3 * u, 0, 2 * Math.PI);
    ctx.fillStyle = T.response;
    ctx.fill();
    ctx.strokeStyle = T.markerHalo;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    paintAxes(ctx, u, ml, top, pw, ph, real.length, real.window);
  });

  const place = (e: React.PointerEvent) => {
    if (!real || (e.type === "pointermove" && e.buttons === 0)) return;
    const r = ref.current!.getBoundingClientRect(), b = box.current;
    setApex({
      x: clamp(((e.clientX - r.left - b.ml) / b.pw) * real.length, 0, real.length),
      t: clamp(((e.clientY - r.top - b.top) / b.ph) * real.window, 2, real.window),
    });
    setChecked(undefined);
  };

  const next = () => {
    setLine((line + 1) % LINES.length);
    setApex({ x: 3, t: 20 });
    setV(0.07);
    setChecked(undefined);
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted">
        <span>Real radargram {line + 1} of {LINES.length}</span>
        {real && <span>Sandy soil</span>}
      </div>
      <canvas ref={ref} className="block h-[21rem] w-full cursor-crosshair select-none" style={{ touchAction: "pan-y" }}
        onPointerDown={place} onPointerMove={place} />
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <label className="block min-w-0 flex-[1_1_14rem]">
          <span className="flex items-baseline justify-between gap-2">
            <span className="label">Velocity</span>
            <span className="font-mono text-sm text-ink">{v.toFixed(3)} m/ns</span>
          </span>
          <input type="range" className="mt-1 w-full" min={0.05} max={0.17} step={0.0025} value={v}
            onChange={(e) => { setV(Number(e.target.value)); setChecked(undefined); }} />
        </label>
        <div>
          <div className="label">TWTT at the top</div>
          <div className="font-mono text-sm text-ink">{apex.t.toFixed(1)} ns</div>
        </div>
        <div>
          <div className="label">Depth to the top</div>
          <div className="font-mono text-sm text-accent-hi">{depth.toFixed(2)} m</div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={!real} onClick={() => setChecked(real ? nearest(real.hyperbolas, apex.x, apex.t) : null)}>
            <Check size={16} /> Check
          </button>
          <button className="btn" onClick={next}><SkipForward size={16} /> Next radargram</button>
        </div>
      </div>
      {checked === null && <p className="mt-3 text-sm text-soft">Nothing clear enough to fit there. Click the top of another hyperbola.</p>}
      {checked?.wide && (
        <p className="mt-3 max-w-2xl text-sm text-soft">
          This echo has a flat top, which means the object is wide. The curve of a small pipe does not fit it. The cheat
          sheet in part 7 has more on that. Try another one.
        </p>
      )}
      {checked?.v !== undefined && checked.depth !== undefined && (
        <p className="mt-3 max-w-2xl text-sm text-soft">
          The magenta curve is the best fit: <b className="font-medium text-ink">{checked.v.toFixed(3)} m/ns</b>, top
          at {checked.t.toFixed(1)} ns, which makes the pipe <b className="font-medium text-ink">{checked.depth.toFixed(2)} m</b> deep.{" "}
          {Math.abs(depth - checked.depth) < 0.05
            ? "Yours is within 5 cm of that."
            : `Yours is ${(Math.abs(depth - checked.depth) * 100).toFixed(0)} cm off.`}
          {checked.truth && <> {checked.truth}</>}
        </p>
      )}
    </div>
  );
}
