import { Shovel } from "lucide-react";
import { useMemo } from "react";
import { navigate } from "../lib/router";
import { paintRadargram, useCanvas } from "./learn/radar";
import { synthesize } from "./learn/synth";

const NX = 160, NT = 72;

/** The way into the sandbox: a small made-up radargram and a button. */
export default function SandboxCard() {
  const synth = useMemo(() => synthesize({
    length: 4, window: 36, v: 0.1, nx: NX, nt: NT, stones: 10, seed: 3, layers: [1.5],
    pipes: [{ x: 1.1, d: 0.45, dia: 0.1, kind: "metal" }, { x: 2.8, d: 0.8, dia: 0.2, kind: "air" }],
  }), []);
  const { ref } = useCanvas((ctx, w, h) => paintRadargram(ctx, 0, 0, w, h, NX, NT, (i, j) => synth.data[j * NX + i]));
  return (
    <div className="panel p-5 transition-colors hover:border-accent-lo">
      <div className="label mb-2">Sandbox</div>
      <canvas ref={ref} className="block h-24 w-full cursor-pointer rounded" onClick={() => navigate("/sandbox")} />
      <p className="mt-3 text-sm text-muted">Bury pipes, slabs and soil layers, and see the radargram they make.</p>
      <button className="btn mt-3 w-full" onClick={() => navigate("/sandbox")}>
        <Shovel size={16} /> Open the sandbox
      </button>
    </div>
  );
}
