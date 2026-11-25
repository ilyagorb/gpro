import { useEffect, useRef } from "react";
import { ANTENNA, Cart, LOGO_AMBER, useSvgId } from "./Logo";

/*
 * A strip of made-up radargram: a surface wave, two soil layers, noise and a
 * few buried pipes, which show as hyperbolas. It is hidden until scanned.
 * Moving the pointer over it (or dragging on a touch screen) pushes a small
 * cart along the top; the ground the cart passes over fades in, stays for a
 * moment, then fades out again. A pipe gets a ring once the cart has passed
 * over its apex, which fades with the ground. The trace under the cart is
 * drawn as a wiggle.
 *
 * Each trace has a heat that is raised when the cart passes (a gaussian
 * around the cart, so the edge is soft) and falls linearly; heat above 1 is
 * the hold time. The shown level eases toward smoothstep(heat), quickly on
 * the way up, and follows it exactly on the way down.
 *
 * Kept small in memory: the ground is a formula, not stored samples. It is
 * drawn once, at full contrast, into a canvas of about one pixel per two
 * screen pixels. The hiding is a canvas one pixel high, stretched over it,
 * holding page colour with one alpha per trace; only that row is redrawn
 * while the cart moves. The wiggle and rings are a few SVG elements.
 */

const RISE_MS = 160; // time constant of the fade in of a scanned trace
const HOLD_MS = 1200; // how long a scanned trace stays at full contrast
const FADE_MS = 2600; // length of the eased fade out, after the hold
const REVEAL_PX = 24; // width of the lit stripe (gaussian sigma)
const FOLLOW_MS = 80; // how quickly the cart catches up with the pointer
const WIGGLE_PX = 22; // wiggle trace: horizontal size of amplitude 1
const BG = [13, 12, 10]; // page background
const CART_VIEW = { x: 606, w: 288 }; // viewBox of the small cart
const P = 9, S = 6.5; // reflection pulse: period and gaussian envelope, px

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smooth = (x: number) => x * x * (3 - 2 * x); // 0..1, flat at both ends

/** Amplitude -1..1 to colour: black troughs, warm grey at zero, amber peaks. */
const LUT = (() => {
  const stops: [number, number[]][] = [
    [-1, [0, 0, 0]], [-0.35, [14, 12, 10]], [0, [33, 29, 24]],
    [0.35, [128, 88, 38]], [0.7, [236, 165, 60]], [1, [255, 216, 145]],
  ];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 127.5 - 1;
    let s = 0;
    while (s < stops.length - 2 && v > stops[s + 1][0]) s++;
    const [v0, c0] = stops[s], [v1, c1] = stops[s + 1];
    const f = clamp((v - v0) / (v1 - v0), 0, 1);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = c0[c] + f * (c1[c] - c0[c]);
  }
  return lut;
})();

interface Pipe { x: number; y: number; a: number; found: number } // apex in CSS px; found = time, 0 if not
interface Scene { w: number; h: number; nx: number; nt: number; phase: number[]; pipes: Pipe[] }

/** Small seeded generator, so the ground looks the same on every visit. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Noise in -0.5..0.5 that depends only on the sample, so a trace can be rebuilt any time. */
export function hash(i: number, j: number) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
}

function makeScene(w: number, h: number): Scene {
  const rand = rng(1112);
  const phase = Array.from({ length: 6 }, () => rand() * 2 * Math.PI);
  const pipes: Pipe[] = [];
  // spaced unevenly: a random gap after each, sometimes two close together
  for (let x = 60 + 120 * rand(); x < w - 30; x += rand() < 0.25 ? 45 + 25 * rand() : 150 + 260 * rand()) {
    pipes.push({ x, y: h * (0.3 + 0.45 * rand()), a: 0.6 + 0.5 * rand(), found: 0 });
  }
  return { w, h, nx: Math.max(120, Math.round(w / 2)), nt: Math.max(60, Math.round(h / 1.5)), phase, pipes };
}

/** Trace i of the scene, written into out (length nt). */
function trace(s: Scene, i: number, out: Float32Array) {
  const { w, h, nx, nt, phase: ph } = s;
  const dy = h / nt, x = ((i + 0.5) * w) / nx;
  out.fill(0);
  const add = (t: number, a: number) => {
    for (let j = Math.max(0, Math.floor((t - 2.5 * S) / dy)); j <= Math.min(nt - 1, Math.ceil((t + 2.5 * S) / dy)); j++) {
      const tau = (j + 0.5) * dy - t;
      out[j] += a * Math.cos((2 * Math.PI * tau) / P) * Math.exp(-((tau / S) ** 2));
    }
  };
  add(6, 0.95 + 0.05 * Math.sin(x / 37 + ph[0])); // surface
  add(h * 0.27 + 6 * Math.sin(x / 150 + ph[1]) + 3 * Math.sin(x / 47 + ph[2]), 0.3 * (0.55 + 0.45 * Math.sin(x / 110 + ph[3])));
  add(h * 0.8 + 9 * Math.sin(x / 260 + ph[4]), 0.2 * (0.6 + 0.4 * Math.sin(x / 170 + ph[5])));
  for (const p of s.pipes) {
    const t = Math.hypot(p.y, (x - p.x) * 1.9);
    if (t < h + 3 * S) add(t, p.a * (p.y / t) ** 3);
  }
  // noise, smoothed a little so it looks band-limited, growing with depth
  for (let j = 0; j < nt; j++) {
    const v = 0.4 * hash(i, j) + 0.2 * (hash(i, j - 1) + hash(i, j + 1)) + 0.1 * (hash(i - 1, j) + hash(i + 1, j));
    out[j] += (0.25 + 0.5 * (j / nt)) * v;
  }
}

export default function ScanBand({ className = "" }: { className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const cartRef = useRef<SVGSVGElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const veilRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const ringsRef = useRef<SVGGElement>(null);
  const maskRef = useRef<SVGMaskElement>(null);
  const cursorRef = useRef<SVGRectElement>(null);
  const fillRef = useRef<SVGPathElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const wiggleRef = useRef<SVGGElement>(null);
  const fadeId = useSvgId("fade");

  useEffect(() => {
    const el = root.current!, base = baseRef.current!, veil = veilRef.current!, cartEl = cartRef.current!;
    const svg = svgRef.current!, rings = ringsRef.current!;
    const bctx = base.getContext("2d")!, vctx = veil.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let scene: Scene | null = null;
    let veilRow: ImageData | null = null;
    let col = new Float32Array(0); // one trace, reused
    let heat = new Float32Array(0); // per trace: 0..1 + hold, falls by 1 per FADE_MS
    let lit = new Float32Array(0); // per trace: shown level 0..1
    let cartX = 0, prevX = 0, wiggle = 0;
    let target: number | null = null;
    let hover = false;
    let raf = 0, last = 0;

    const index = (x: number) => clamp(Math.floor((x / scene!.w) * scene!.nx), 0, scene!.nx - 1);

    const placeCart = () => {
      const w = cartEl.getBoundingClientRect().width;
      cartEl.style.transform = `translateX(${cartX - (w * (ANTENNA.x - CART_VIEW.x)) / CART_VIEW.w}px)`;
    };

    /** The ground at full contrast, fading to the page colour in the lower half. Drawn once per size. */
    const paintGround = () => {
      const { nx, nt } = scene!;
      const px = bctx.createImageData(1, nt);
      for (let i = 0; i < nx; i++) {
        trace(scene!, i, col);
        for (let j = 0; j < nt; j++) {
          const fade = clamp(2 - (2 * (j + 0.5)) / nt, 0, 1);
          const li = clamp(((col[j] + 1) * 127.5) | 0, 0, 255) * 3;
          for (let c = 0; c < 3; c++) px.data[j * 4 + c] = BG[c] + (LUT[li + c] - BG[c]) * fade;
          px.data[j * 4 + 3] = 255;
        }
        bctx.putImageData(px, i, 0);
      }
    };

    /** Page colour over each trace, transparent where the cart passed lately. */
    const paintVeil = () => {
      const d = veilRow!.data;
      for (let i = 0; i < lit.length; i++) d[i * 4 + 3] = 255 * (1 - lit[i]);
      vctx.putImageData(veilRow!, 0, 0);
    };

    const drawOverlay = (now: number) => {
      const { h, nt, pipes } = scene!;
      pipes.forEach((p, k) => {
        const ring = rings.children[k] as SVGCircleElement;
        if (!p.found) { ring.setAttribute("opacity", "0"); return; }
        const pop = reduce ? 1 : clamp((now - p.found) / 400, 0, 1);
        ring.setAttribute("r", String(4.5 + 8 * (1 - pop) ** 2));
        ring.setAttribute("opacity", String(pop * lit[index(p.x)]));
      });
      wiggleRef.current!.setAttribute("opacity", String(wiggle));
      if (wiggle < 0.01) return;
      trace(scene!, index(cartX), col);
      const dy = h / nt;
      // variable area: positive half filled, the whole trace stroked
      let area = `M${cartX} 0`, line = "";
      for (let j = 0; j < nt; j++) {
        const y = ((j + 0.5) * dy).toFixed(1);
        area += `L${(cartX + clamp(col[j], 0, 1.2) * WIGGLE_PX).toFixed(1)} ${y}`;
        line += `${j ? "L" : "M"}${(cartX + clamp(col[j], -1.2, 1.2) * WIGGLE_PX).toFixed(1)} ${y}`;
      }
      fillRef.current!.setAttribute("d", `${area}L${cartX} ${h}Z`);
      lineRef.current!.setAttribute("d", line);
      cursorRef.current!.setAttribute("x", String(Math.round(cartX)));
    };

    /** Heat the traces the cart went over between a and b, with soft edges. */
    const sweep = (a: number, b: number) => {
      const { w, nx } = scene!;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const top = 1 + HOLD_MS / FADE_MS;
      for (let i = index(lo - 3 * REVEAL_PX); i <= index(hi + 3 * REVEAL_PX); i++) {
        const x = ((i + 0.5) * w) / nx;
        const d = x < lo ? lo - x : x > hi ? x - hi : 0;
        heat[i] = Math.max(heat[i], top * Math.exp(-((d / REVEAL_PX) ** 2)));
      }
    };

    const step = (now: number) => {
      raf = 0;
      if (!scene) return;
      const dt = last ? Math.min(50, now - last) : 16;
      last = now;
      if (target !== null) {
        cartX += (target - cartX) * (reduce ? 1 : 1 - Math.exp(-dt / FOLLOW_MS));
        if (Math.abs(target - cartX) < 0.2) cartX = target;
      }
      if (cartX !== prevX) {
        sweep(prevX, cartX);
        prevX = cartX;
      }
      const cool = dt / FADE_MS, rise = reduce ? 1 : 1 - Math.exp(-dt / RISE_MS);
      let fading = false;
      for (let i = 0; i < lit.length; i++) {
        if (heat[i] > 0) heat[i] = Math.max(0, heat[i] - cool);
        const goal = smooth(Math.min(1, heat[i]));
        // up: ease in; down: follow the eased fade, which already ends flat at 0
        lit[i] = goal > lit[i] && goal - lit[i] > 0.002 ? lit[i] + (goal - lit[i]) * rise : goal;
        fading ||= heat[i] > 0 || lit[i] > 0;
      }
      for (const p of scene.pipes) {
        const l = lit[index(p.x)];
        if (!p.found && l > 0.85) p.found = now;
        else if (p.found && l < 0.01) p.found = 0; // faded out: can be found again
      }
      const goal = hover ? 1 : 0;
      wiggle = reduce || Math.abs(goal - wiggle) < 0.01 ? goal : wiggle + (goal - wiggle) * (1 - Math.exp(-dt / 140));

      placeCart();
      paintVeil();
      drawOverlay(now);
      if (fading || (target !== null && cartX !== target) || wiggle !== goal) raf = requestAnimationFrame(step);
      else last = 0;
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(step); };

    const layout = () => {
      const r = base.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height);
      if (!w || !h || (scene && scene.w === w && scene.h === h)) return;
      const old = scene;
      scene = makeScene(w, h);
      const { nx, nt } = scene;
      base.width = nx;
      base.height = nt;
      veil.width = nx;
      veil.height = 1;
      veilRow = vctx.createImageData(nx, 1);
      for (let i = 0; i < nx; i++) veilRow.data.set(BG, i * 4);
      col = new Float32Array(nt);
      heat = new Float32Array(nx);
      lit = new Float32Array(nx);
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      for (const m of [maskRef.current!, maskRef.current!.firstElementChild!]) {
        m.setAttribute("x", "-40");
        m.setAttribute("width", String(w + 80));
        m.setAttribute("height", String(h));
      }
      cursorRef.current!.setAttribute("height", String(h));
      rings.replaceChildren(...scene.pipes.map((p) => {
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        c.setAttribute("cx", String(p.x));
        c.setAttribute("cy", String(p.y));
        c.setAttribute("opacity", "0");
        return c;
      }));
      if (old) {
        cartX = (cartX * w) / old.w;
      } else {
        // park the cart where the page content starts (max-w-6xl, px-8)
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const cartW = cartEl.getBoundingClientRect().width;
        cartX = Math.max(0, (w - 72 * rem) / 2) + (w < 40 * rem ? 1 : 2) * rem + (cartW * (ANTENNA.x - CART_VIEW.x)) / CART_VIEW.w;
      }
      prevX = cartX;
      target = null;
      placeCart();
      paintGround();
      paintVeil();
      drawOverlay(performance.now());
    };

    const onMove = (e: PointerEvent) => {
      const r = base.getBoundingClientRect();
      target = clamp(e.clientX - r.left, 0, r.width);
      hover = true;
      wake();
    };
    const onLeave = () => {
      hover = false;
      wake();
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerdown", onMove);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("pointercancel", onLeave);
    const ro = new ResizeObserver(layout);
    ro.observe(base);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onMove);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("pointercancel", onLeave);
    };
  }, []);

  return (
    <div ref={root} className={`relative select-none pt-[1.8rem] ${className}`} style={{ touchAction: "pan-y" }} aria-hidden>
      <svg ref={cartRef} viewBox={`${CART_VIEW.x} 250 ${CART_VIEW.w} 231`} fill={LOGO_AMBER}
        className="pointer-events-none absolute top-[0.3rem] left-0 z-10 h-[1.8rem] w-auto">
        <Cart bold />
      </svg>
      <div className="relative h-32 sm:h-40">
        <canvas ref={baseRef} className="absolute inset-0 h-full w-full" />
        <canvas ref={veilRef} className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-x-0 top-0 h-px bg-line" />
        <svg ref={svgRef} className="absolute inset-0 h-full w-full overflow-visible will-change-transform">
          <defs>
            <linearGradient id={`${fadeId}-g`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0.5" stopColor="#fff" />
              <stop offset="1" stopColor="#000" />
            </linearGradient>
            <mask ref={maskRef} id={fadeId} maskUnits="userSpaceOnUse" y="0">
              <rect y="0" fill={`url(#${fadeId}-g)`} />
            </mask>
          </defs>
          <g mask={`url(#${fadeId})`}>
            <g ref={ringsRef} fill="none" stroke="#ffd28a" strokeWidth="1.5" />
            <g ref={wiggleRef} opacity="0">
              <rect ref={cursorRef} y="0" width="1" fill="rgba(241, 227, 194, 0.16)" />
              <path ref={fillRef} fill="rgba(246, 166, 53, 0.8)" />
              <path ref={lineRef} fill="none" stroke="rgba(236, 230, 218, 0.85)" strokeWidth="1" />
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
