import { useMemo, useState } from "react";
import { T } from "../../lib/theme";
import { C, clamp, font, paintAxes, paintRadargram, paintWiggle, useCanvas, useReal } from "./radar";
import { Material, synthesize } from "./synth";

const X = 4, WINDOW = 40, V = 0.1, DEPTH = (V * WINDOW) / 2; // the plot is 2 m deep
const NX = 240, NT = 240;
const PIPE_X = 2, PIPE_D = 0.7;
const WATER_V = 0.033;
const SIZES = [20, 40, 75, 110, 160, 250, 400, 630, 1000]; // mm, common pipe and duct sizes
const MATERIALS: { key: Material; label: string }[] = [
  { key: "metal", label: "Metal" },
  { key: "air", label: "Plastic, empty" },
  { key: "water", label: "Plastic, with water" },
];
const NOTES: Record<Material, string> = {
  metal: "Nothing gets through metal, so the bottom of the pipe does not show.",
  air: "The echo from the bottom is drawn above the real bottom. The depth scale assumes soil all the way down, and the pulse crosses the air in the pipe three times faster than this soil.",
  water: "The echo from the bottom is drawn below the real bottom. The depth scale assumes soil all the way down, and the pulse is three times slower in water than in this soil.",
};

/** One pipe in made-up ground: choose what it is made of and how big it is. */
export default function ObjectsDemo() {
  const [kind, setKind] = useState<Material>("metal");
  const [si, setSi] = useState(4);
  const [outline, setOutline] = useState(true);
  const dia = SIZES[si] / 1000;
  // the same ground every time, so only the pipe changes
  const synth = useMemo(() => synthesize({
    length: X, window: WINDOW, v: V, nx: NX, nt: NT, layers: [1.75], stones: 26, seed: 5,
    pipes: [{ x: PIPE_X, d: PIPE_D, dia, kind }],
  }), [kind, dia]);
  // where the echo of the bottom is drawn, as a depth: the time inside the pipe counted at the speed of soil
  const echoDepth = kind === "metal" ? null : PIPE_D + (dia * V) / (kind === "air" ? C : WATER_V);

  const { ref } = useCanvas((ctx, w, h, u) => {
    const ml = 2.9 * u, top = 0.5 * u, bottom = 1.3 * u;
    const tw = Math.min(12 * u, w * 0.34);
    const pw = w - ml - tw - 1.2 * u, ph = h - top - bottom;
    const ppm = ph / DEPTH, y = (d: number) => top + d * ppm;
    paintRadargram(ctx, ml, top, pw, ph, NX, NT, (i, j) => synth.data[j * NX + i]);
    paintAxes(ctx, u, ml, top, pw, ph, X, DEPTH, 0.5, "m");
    const px = ml + (PIPE_X / X) * pw;
    const tx = ml + pw + 1.2 * u, mid = tx + tw * 0.72;

    // the trace straight over the pipe
    ctx.fillStyle = T.well;
    ctx.fillRect(tx, top, tw, ph);
    ctx.fillStyle = T.crosshair;
    ctx.fillRect(px, top, 1, ph);
    const i = clamp(Math.round((PIPE_X / X) * NX - 0.5), 0, NX - 1);
    paintWiggle(ctx, mid, top, ph, tw * 0.2, NT, (j) => synth.data[j * NX + i]);

    if (outline) {
      // the pipe to scale: the plot is wider than deep, so a round pipe is drawn as an ellipse
      const rx = Math.max(1.5, ((dia / 2) / X) * pw), ry = Math.max(1.5, (dia / 2) * ppm);
      ctx.strokeStyle = T.response;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(px, y(PIPE_D + dia / 2), rx, ry, 0, 0, 2 * Math.PI);
      ctx.stroke();
      // its top and bottom, carried across to the trace
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      for (const d of [PIPE_D, PIPE_D + dia]) {
        if (d >= DEPTH) continue;
        ctx.moveTo(px, y(d));
        ctx.lineTo(tx + tw, y(d));
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.font = font(u, 0.62);
      ctx.fillStyle = T.response;
      const apart = dia * ppm >= 1.1 * u && PIPE_D + dia < DEPTH;
      ctx.textBaseline = "bottom";
      ctx.fillText(apart ? "Top" : "Pipe", tx + 0.4 * u, y(PIPE_D) - 0.15 * u);
      if (apart) ctx.fillText("Bottom", tx + 0.4 * u, y(PIPE_D + dia) - 0.15 * u);
    }
    if (echoDepth !== null && echoDepth < DEPTH - 0.05 && Math.abs(echoDepth - PIPE_D - dia) * ppm > 1.2 * u && (echoDepth - PIPE_D) * ppm > 1.2 * u) {
      ctx.font = font(u, 0.62);
      ctx.textBaseline = "middle";
      ctx.fillStyle = T.muted;
      ctx.fillText("Echo of the bottom", tx + 0.4 * u, y(echoDepth) + 0.5 * u);
    }
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex flex-wrap gap-2">
          {MATERIALS.map((m) => (
            <button key={m.key} className={`btn ${m.key === kind ? "border-accent text-accent-hi" : ""}`} aria-pressed={m.key === kind}
              onClick={() => setKind(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
        <label className="block min-w-0 flex-[1_1_12rem]">
          <span className="flex items-baseline justify-between gap-2">
            <span className="label">Diameter</span>
            <span className="font-mono text-sm text-ink">{SIZES[si]} mm</span>
          </span>
          <input type="range" className="mt-1 w-full" min={0} max={SIZES.length - 1} step={1} value={si}
            onChange={(e) => setSi(Number(e.target.value))} />
        </label>
        <label className="flex items-center gap-1.5 pb-1 text-sm text-muted">
          <input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} />
          Show the pipe
        </label>
      </div>
      <canvas ref={ref} className="block h-[21rem] w-full" />
      <p className="mt-3 max-w-2xl text-sm text-soft">
        The pipe top is at {PIPE_D.toFixed(2)} m and its bottom at {(PIPE_D + dia).toFixed(2)} m. {NOTES[kind]}
      </p>
    </div>
  );
}

/** A real metal pipe from the dataset: click to move the trace. */
export function RealSteel() {
  const real = useReal("fit-2");
  const steel = real?.hyperbolas.find((f) => f.truth);
  const [x, setX] = useState<number | null>(null);
  const at = x ?? steel?.x ?? 0;
  const layout = (w: number, u: number) => {
    const ml = 2.9 * u, tw = Math.min(12 * u, w * 0.34);
    return { ml, tw, pw: w - ml - tw - 1.2 * u };
  };

  const { ref } = useCanvas((ctx, w, h, u) => {
    const top = 0.5 * u, bottom = 1.3 * u, ph = h - top - bottom;
    const { ml, tw, pw } = layout(w, u);
    const tx = ml + pw + 1.2 * u;
    ctx.fillStyle = T.well;
    ctx.fillRect(ml, top, pw, ph);
    ctx.fillRect(tx, top, tw, ph);
    if (!real) return;
    paintRadargram(ctx, ml, top, pw, ph, real.nx, real.nt, (i, j) => real.data[j * real.nx + i]);
    paintAxes(ctx, u, ml, top, pw, ph, real.length, real.window);
    if (steel) {
      ctx.strokeStyle = T.pick;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ml + (steel.x / real.length) * pw, top + ((steel.t + 1.2) / real.window) * ph, 1.1 * u, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.fillStyle = T.crosshair;
    ctx.fillRect(ml + (at / real.length) * pw, top, 1, ph);
    const i = clamp(Math.round(at / real.dx), 0, real.nx - 1);
    paintWiggle(ctx, tx + tw * 0.5, top, ph, tw * 0.3, real.nt, (j) => real.data[j * real.nx + i]);
  });

  const move = (e: React.PointerEvent) => {
    if (!real || (e.type === "pointermove" && e.buttons === 0)) return;
    const r = ref.current!.getBoundingClientRect();
    const { ml, pw } = layout(r.width, parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    setX(clamp(((e.clientX - r.left - ml) / pw) * real.length, 0, real.length));
  };

  return (
    <div>
      <canvas ref={ref} className="block h-[18rem] w-full cursor-crosshair select-none" style={{ touchAction: "pan-y" }}
        onPointerDown={move} onPointerMove={move} />
      {steel && (
        <p className="mt-3 max-w-2xl text-sm text-soft">
          {steel.truth} The circled echo is at that depth. It is strong, and the same bands repeat underneath it. Click
          the radargram to see the trace at that point.
        </p>
      )}
    </div>
  );
}
