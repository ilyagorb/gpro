import { useMemo, useState } from "react";
import { T } from "../../lib/theme";
import { clamp, paintRadargram, paintWiggle, useCanvas } from "./radar";
import { Synth, SynthSpec, synthesize } from "./synth";

const X = 2.4, WINDOW = 36, V = 0.1, DEPTH = (V * WINDOW) / 2; // the plot is 1.8 m deep
const NX = 120, NT = 144;

interface Card {
  /** what you see, in a few words */
  title: string;
  /** what you see, in more detail */
  see: string;
  /** what it usually is, and why it looks like that */
  is: string;
  /** the trace drawn next to the radargram, m */
  at: number;
  spec: Partial<SynthSpec>;
}

const CARDS: Card[] = [
  {
    title: "A strong echo",
    see: "A bright hyperbola with its bands in the same order as the surface. The same bands repeat two or three times underneath.",
    is: "Metal, such as a steel pipe, a cable or the steel bars in concrete. No signal gets through metal, so nothing from inside or below the pipe shows. The bands underneath are copies of the top echo.",
    at: 1.2,
    spec: { pipes: [{ x: 1.2, d: 0.5, dia: 0.08, kind: "metal" }], stones: 4, seed: 3 },
  },
  {
    title: "The bands are reversed",
    see: "A weaker hyperbola. Its bands are the other way round from the surface: black, white, black instead of white, black, white.",
    is: "Air, such as an empty plastic pipe, a drain or a void. The pulse speeds up in air, and that flips the echo. Unless the pipe is large, the echo from its bottom comes so soon after the top that the two merge.",
    at: 1.2,
    spec: { pipes: [{ x: 1.2, d: 0.5, dia: 0.3, kind: "air" }], stones: 4, seed: 8 },
  },
  {
    title: "Two hyperbolas, one under the other",
    see: "The upper one has the same bands as the surface. The lower one is weaker, reversed, and well below the first.",
    is: "A plastic pipe full of water. The upper echo is the top of the pipe, the lower one its bottom. The pulse is slow in water, so the bottom echo arrives late and looks deeper than it is.",
    at: 1.2,
    spec: { pipes: [{ x: 1.2, d: 0.4, dia: 0.2, kind: "water" }], stones: 4, seed: 4 },
  },
  {
    title: "A flat top",
    see: "A flat echo that bends down at each end into half a hyperbola.",
    is: "Something wide, such as a tank, a concrete slab or several pipes side by side. The flat part is its top. The curve of a single pipe does not fit it, so do not measure the velocity on it.",
    at: 1.2,
    spec: { plates: [{ x0: 0.75, x1: 1.65, d: 0.5, a: 0.9, ring: true }], stones: 4, seed: 6 },
  },
  {
    title: "The same echo, again and again",
    see: "Flat bands repeating downwards, always the same distance apart and getting weaker.",
    is: "Something flat and strong close under the surface, such as a metal plate, a manhole cover or the steel mesh in concrete. The pulse bounces between it and the surface, and each repeat is one more trip down and back. Only the top band is real, and anything below is hidden.",
    at: 1.2,
    spec: { plates: [{ x0: 0.5, x1: 1.9, d: 0.25, a: 1.1, ring: true, multiples: 5 }], stones: 4, seed: 9 },
  },
  {
    title: "A straight line instead of a hyperbola",
    see: "A flat band as strong as metal, but with no curve.",
    is: "Your line runs along a pipe instead of across it. Cross the same spot at a right angle and the hyperbola appears. It is easy to mistake for a soil layer.",
    at: 1.2,
    spec: { plates: [{ x0: -1, x1: X + 1, d: 0.6, a: 0.95, ring: true }], stones: 5, seed: 12 },
  },
  {
    title: "Long wavy lines",
    see: "Bands that run across the whole radargram, roughly following the ground.",
    is: "Soil layers. If the bands are in the same order as the surface, the soil below is slower, often wetter. If they are reversed, it is faster, often drier. Here the upper line is the first kind and the lower line the second.",
    at: 0.9,
    spec: { layers: [{ d: 0.55, a: 0.6 }, { d: 1.2, a: -0.55 }], shallow: false, stones: 3, seed: 2 },
  },
  {
    title: "Many small hyperbolas",
    see: "Lots of short hyperbolas in both band orders, mostly near the surface.",
    is: "Stones, roots or rubble. Do not try to follow each one. A pipe stands out because its hyperbola is bigger and shows again at the same depth on a survey line next to this one.",
    at: 1.2,
    spec: { stones: 26, seed: 21 },
  },
  {
    title: "Nothing below a certain depth",
    see: "The bands fade out a short way down. Below that there is only grainy noise.",
    is: "Wet clay or salty ground absorbs the pulse. There is a metal pipe in this radargram that does not show at all. No echo does not mean no pipe.",
    at: 1.2,
    spec: { pipes: [{ x: 1.2, d: 0.85, dia: 0.1, kind: "metal" }], absorb: 4.5, noise: 0.13, stones: 4, seed: 14 },
  },
];

function CardPlot({ card, synth, outline }: { card: Card; synth: Synth; outline: boolean }) {
  const { ref } = useCanvas((ctx, w, h, u) => {
    const tw = Math.min(4.2 * u, w * 0.22), gap = 0.5 * u;
    const pw = w - tw - gap, ph = h;
    const y = (d: number) => (d / DEPTH) * ph, x = (m: number) => (m / X) * pw;
    paintRadargram(ctx, 0, 0, pw, ph, NX, NT, (i, j) => synth.data[j * NX + i]);
    const i = clamp(Math.round((card.at / X) * NX - 0.5), 0, NX - 1);
    ctx.fillStyle = T.crosshair;
    ctx.fillRect(x(card.at), 0, 1, ph);
    ctx.fillStyle = T.well;
    ctx.fillRect(pw + gap, 0, tw, ph);
    paintWiggle(ctx, pw + gap + tw * 0.5, 0, ph, tw * 0.32, NT, (j) => synth.data[j * NX + i]);

    if (!outline) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, pw, ph);
    ctx.clip();
    ctx.strokeStyle = ctx.fillStyle = T.response;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    for (const p of card.spec.pipes ?? []) {
      // the plot is wider than deep, so a round pipe is drawn as an ellipse
      ctx.beginPath();
      ctx.ellipse(x(p.x), y(p.d + p.dia / 2), Math.max(1.5, x(p.dia / 2)), Math.max(1.5, y(p.dia / 2)), 0, 0, 2 * Math.PI);
      ctx.stroke();
    }
    for (const p of card.spec.plates ?? []) {
      ctx.beginPath();
      ctx.moveTo(x(p.x0), y(p.d));
      ctx.lineTo(x(p.x1), y(p.d));
      ctx.stroke();
    }
    for (const depth of synth.layerDepth) {
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) ctx.lineTo(x((k / 40) * X), y(depth((k / 40) * X)));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.7;
    for (const s of synth.stones) {
      ctx.beginPath();
      ctx.arc(x(s.x), y(s.d), 0.1 * u, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  });
  return <canvas ref={ref} className="block h-40 w-full" />;
}

/** What different buried things look like on a radargram, side by side. */
export default function CheatSheet() {
  const [outline, setOutline] = useState(false);
  const synths = useMemo(() => CARDS.map((c) => synthesize({
    length: X, window: WINDOW, v: V, nx: NX, nt: NT, pipes: [], ...c.spec,
  })), []);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Each radargram is 2.4 m long and 1.8 m deep. The trace beside it is taken at the thin vertical line.</p>
        <label className="flex items-center gap-1.5 text-sm text-muted">
          <input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} />
          Show what is buried
        </label>
      </div>
      <div className="grid gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
        {CARDS.map((c, k) => (
          <figure key={c.title}>
            <CardPlot card={c} synth={synths[k]} outline={outline} />
            <figcaption className="mt-2">
              <div className="text-sm text-ink">{c.title}</div>
              <p className="mt-1 text-sm leading-relaxed text-muted"><span className="text-soft">You see: </span>{c.see}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted"><span className="text-soft">Usually: </span>{c.is}</p>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
