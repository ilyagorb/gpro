import { Eye, EyeOff, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { T } from "../../lib/theme";
import { clamp, font, paintCart, paintGround, paintPipe, paintRadargram, paintWavefront, useCanvas } from "./radar";
import { Pipe, pipeEcho, synthesize } from "./synth";

const X = 6, WINDOW = 40, V = 0.1, DEPTH = (V * WINDOW) / 2; // 2 m: the ground goes as deep as the window reaches
const NX = 240, NT = 200; // a trace every 2.5 cm
const PIPES: Pipe[] = [
  { x: 1.7, d: 0.55, dia: 0.1, kind: "metal" },
  { x: 4.3, d: 1.1, dia: 0.16, kind: "air" },
];
const HEARD = 0.45; // past about 63 degrees off vertical the echo is too weak to record (as in synth.ts)
const SWING_NS = 8; // how long the path takes to swing down once the echo is back
const TAIL_NS = 40; // how long an echo keeps spreading and fading after it is back at the antenna
const FADE_NS = 90; // the pulse going down keeps going past the pipes and fades out over this long
const LOOP_NS = 125, RATE = 0.012; // one pulse every 125 simulated ns (room for the swing and the fading), 0.012 ns per real ms
const smoothstep = (x: number) => { const s = clamp(x, 0, 1); return s * s * (3 - 2 * s); };

/**
 * Drag the cart along the ground; the traces it records build the radargram
 * below. A click anywhere else sends a new pulse. A pulse keeps going out from
 * the antenna as a ring, as in parts 1 and 2: in every direction, strongest
 * straight down. A dot follows it along the path to each pipe and back,
 * labelled with the time that takes. Once it is back, the path swings down to
 * vertical: the radar draws the echo straight below the cart, as deep as the
 * pipe is far. Those points, left behind as the cart moves, are the hyperbola.
 */
export default function SurveyDemo() {
  const synth = useMemo(() => synthesize({ length: X, window: WINDOW, v: V, nx: NX, nt: NT, pipes: PIPES, layers: [1.75], seed: 11 }), []);
  const [show, setShow] = useState(true);
  const [count, setCount] = useState(0);
  const cart = useRef(0.9);
  const lit = useRef(new Uint8Array(NX));
  const box = useRef({ ml: 0, pw: 1, top: 0 });
  const restart = useRef(false);
  const sim = useRef(-1); // ns since the last pulse left; negative when nothing moves

  const { ref, repaint } = useCanvas((ctx, w, h, u) => {
    const ml = 2.7 * u, top = 2.3 * u, gap = 1.6 * u, bottom = 1.3 * u;
    const pw = w - ml - 0.4 * u, ph = (pw * DEPTH) / X;
    const ry = top + ph + gap, rh = Math.max(4 * u, h - ry - bottom), ppm = ph / DEPTH, ppx = pw / X, sx = ppx / ppm;
    box.current = { ml, pw, top };
    const px = (x: number) => ml + (x / X) * pw;
    const py = (d: number) => top + d * ppm;
    const cx = px(cart.current), t = sim.current;
    const heard = PIPES.map((p) => {
      const e = pipeEcho(p, cart.current, V);
      // the point of the pipe nearest to the antenna
      const R = p.dia / 2, zc = p.d + R, dxp = cart.current - p.x, len = Math.hypot(zc, dxp);
      const hit = e.t / 2; // when the ring gets there
      return {
        ...e, p, hit, hx: px(p.x + (R * dxp) / len), hy: py(zc - (R * zc) / len),
        glow: t >= hit ? clamp(1 - (t - hit) / 7, 0, 1) : 0,
        back: t >= e.t ? clamp(1 - (t - e.t) / 9, 0, 1) : 0,
      };
    }).filter((e) => e.cos > HEARD);

    // the ground
    paintGround(ctx, ml, top, pw, ph);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ml, top, pw, ph);
    ctx.clip();
    ctx.lineWidth = 1;
    for (let m = 0.5; m < X; m += 0.5) {
      ctx.strokeStyle = m % 1 ? "rgba(236, 230, 218, 0.05)" : "rgba(236, 230, 218, 0.1)";
      ctx.beginPath();
      ctx.moveTo(Math.round(px(m)) + 0.5, top);
      ctx.lineTo(Math.round(px(m)) + 0.5, top + ph);
      ctx.stroke();
    }
    for (let m = 0.5; m < DEPTH; m += 0.5) {
      ctx.strokeStyle = m % 1 ? "rgba(236, 230, 218, 0.05)" : "rgba(236, 230, 218, 0.1)";
      ctx.beginPath();
      ctx.moveTo(ml, Math.round(py(m)) + 0.5);
      ctx.lineTo(ml + pw, Math.round(py(m)) + 0.5);
      ctx.stroke();
    }
    if (show) {
      ctx.beginPath();
      for (let k = 0; k <= 60; k++) ctx.lineTo(px((k / 60) * X), py(synth.layerDepth[0]((k / 60) * X)));
      ctx.lineTo(px(X), top + ph);
      ctx.lineTo(px(0), top + ph);
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.fill();
      ctx.fillStyle = T.faint;
      for (const s of synth.stones) {
        ctx.beginPath();
        ctx.arc(px(s.x), py(s.d), 0.13 * u, 0, 2 * Math.PI);
        ctx.fill();
      }
    }

    // straight below the antenna
    ctx.strokeStyle = T.crosshair;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, top + ph);
    ctx.stroke();
    ctx.setLineDash([]);

    // where the radar draws each pipe, for every trace recorded so far: the hyperbola
    ctx.fillStyle = T.accent;
    for (const p of PIPES) {
      for (let i = 0; i < NX; i += 2) {
        if (!lit.current[i]) continue;
        const e = pipeEcho(p, (i + 0.5) * synth.dx, V);
        if (e.cos <= HEARD) continue;
        ctx.globalAlpha = 0.25 + 0.55 * e.cos;
        ctx.fillRect(px((i + 0.5) * synth.dx) - 1, py(e.dist) - 1, 2.2, 2.2);
      }
    }
    ctx.globalAlpha = 1;

    // the pulse on its way down
    ctx.lineWidth = 2;
    if (t >= 0) {
      const r = V * t * ppm;
      ctx.strokeStyle = T.accent;
      for (const k of [0, 1]) paintWavefront(ctx, cx, top, r - k * 0.4 * u, clamp(1 - t / FADE_NS, 0, 1) ** 1.5 * (k ? 0.35 : 0.9), sx);
    } else {
      // nothing moves: the pulse frozen where it touches each pipe
      ctx.strokeStyle = T.accent;
      for (const e of heard) paintWavefront(ctx, cx, top, e.dist * ppm, 0.5, sx);
    }
    // the echo of each pipe on its way back
    ctx.strokeStyle = T.accentHi;
    for (const e of heard) {
      if (t <= e.hit || t > e.t + TAIL_NS) continue;
      const age = (t - e.hit) / (e.t + TAIL_NS - e.hit);
      ctx.globalAlpha = 0.9 * (1 - age) ** 1.5;
      const rr = V * (t - e.hit);
      ctx.beginPath();
      ctx.ellipse(e.hx, e.hy, rr * ppx, rr * ppm, 0, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (show) {
      for (const p of PIPES) {
        const e = heard.find((q) => q.p === p);
        paintPipe(ctx, px(p.x), py(p.d + p.dia / 2), u, e?.glow ?? 0, (p.dia / 2) * ppm);
      }
    }

    // for each pipe heard, in order: the pulse goes along the path to the pipe and back, which takes
    // e.t ns; only then does the path swing down to vertical, to where the radar draws the echo
    ctx.font = font(u);
    ctx.textBaseline = "middle";
    const still = t < 0;
    for (const e of heard) {
      const L = e.dist, y = top + L * ppm;
      const a0 = Math.atan2((e.hy - top) / ppm, (e.hx - cx) / ppx), a1 = Math.PI / 2;
      const swing = still ? 1 : t < e.t ? 0 : smoothstep((t - e.t) / SWING_NS);
      const a = a0 + (a1 - a0) * swing;
      const going = !still && t < e.hit, coming = !still && t >= e.hit && t < e.t;
      const side = e.hx >= cx ? 1 : -1;

      if (show) {
        // the path, bright while the pulse is on it
        ctx.strokeStyle = T.accentHi;
        ctx.lineWidth = going || coming ? 2 : 1;
        ctx.globalAlpha = going || coming ? 0.95 : 0.45;
        ctx.beginPath();
        ctx.moveTo(cx, top);
        ctx.lineTo(going ? cx + (e.hx - cx) * (t / e.hit) : e.hx, going ? top + (e.hy - top) * (t / e.hit) : e.hy);
        ctx.stroke();
        if (going || coming) {
          const f = going ? t / e.hit : 1 - (t - e.hit) / e.hit;
          ctx.globalAlpha = 1;
          ctx.fillStyle = T.accentHi;
          ctx.beginPath();
          ctx.arc(cx + (e.hx - cx) * f, top + (e.hy - top) * f, 0.24 * u, 0, 2 * Math.PI);
          ctx.fill();
        }
        // its time, written along it
        const mx = (cx + e.hx) / 2, my = (top + e.hy) / 2;
        ctx.globalAlpha = 1;
        ctx.fillStyle = T.ink;
        ctx.textAlign = side > 0 ? "left" : "right";
        ctx.fillText(`${e.t.toFixed(0)} ns there and back`, mx + side * 0.7 * u, my);
        // the same length swung down to vertical
        if (swing > 0 && Math.abs(a - a0) > 0.01) {
          ctx.strokeStyle = T.accentHi;
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.6;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.ellipse(cx, top, L * ppx, L * ppm, 0, Math.min(a0, a), Math.max(a0, a));
          ctx.stroke();
          ctx.setLineDash([]);
          if (swing < 1) {
            ctx.globalAlpha = 0.9;
            ctx.beginPath();
            ctx.moveTo(cx, top);
            ctx.lineTo(cx + L * Math.cos(a) * ppx, top + L * Math.sin(a) * ppm);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }

      // where the radar draws it: an empty ring until the echo is back and the path has swung down
      ctx.beginPath();
      ctx.arc(cx, y, 0.28 * u, 0, 2 * Math.PI);
      if (swing >= 1 || !show) {
        ctx.fillStyle = T.accentHi;
        ctx.fill();
      } else {
        ctx.strokeStyle = T.accentHi;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (swing >= 1 || !show) {
        ctx.fillStyle = show ? T.soft : T.ink;
        ctx.textAlign = side > 0 ? "right" : "left";
        ctx.fillText(show ? "drawn here" : `${e.t.toFixed(0)} ns`, cx - side * 0.7 * u, y);
      }
      ctx.textAlign = "left";
    }
    ctx.restore();
    paintCart(ctx, cx, top, u);
    ctx.fillStyle = T.faint;
    for (const s of [-1, 1]) {
      const ax = cx + s * 2.1 * u, ay = top - 0.55 * u;
      ctx.beginPath();
      ctx.moveTo(ax, ay - 0.28 * u);
      ctx.lineTo(ax, ay + 0.28 * u);
      ctx.lineTo(ax + s * 0.35 * u, ay);
      ctx.fill();
    }

    // the radargram: only the traces recorded so far
    ctx.fillStyle = T.well;
    ctx.fillRect(ml, ry, pw, rh);
    paintRadargram(ctx, ml, ry, pw, rh, NX, NT, (i, j) => (lit.current[i] ? synth.data[j * NX + i] : NaN));
    ctx.fillStyle = T.crosshair;
    ctx.fillRect(cx, ry, 1, rh);
    ctx.lineWidth = 1.5;
    for (const e of heard) {
      if (e.t >= WINDOW) continue;
      // lights up when the echo is back at the antenna
      ctx.beginPath();
      ctx.arc(cx, ry + (e.t / WINDOW) * rh, 0.3 * u, 0, 2 * Math.PI);
      if (e.back > 0) {
        ctx.globalAlpha = e.back;
        ctx.fillStyle = T.accentHi;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = T.accentHi;
      ctx.stroke();
    }

    ctx.fillStyle = T.faint;
    ctx.fillText("Radargram", ml, ry - 0.7 * u);
    if (count === 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = T.muted;
      ctx.fillText("Drag the cart along the ground", ml + pw / 2, ry + rh / 2);
      ctx.fillStyle = T.faint;
    }
    ctx.textAlign = "right";
    for (let m = 0.5; m < DEPTH; m += 0.5) ctx.fillText(`${m} m`, ml - 0.5 * u, py(m));
    for (let k = 10; k < WINDOW; k += 10) ctx.fillText(`${k} ns`, ml - 0.5 * u, ry + (k / WINDOW) * rh);
    ctx.textAlign = "center";
    for (let m = 1; m < X; m++) ctx.fillText(`${m} m`, px(m), ry + rh + 0.75 * u);
    ctx.textAlign = "left";
  });

  /** Put the cart at x, recording every trace it passes. */
  const moveTo = (x: number) => {
    const index = (m: number) => clamp(Math.round((m / X) * NX - 0.5), 0, NX - 1);
    const a = index(Math.min(x, cart.current)), b = index(Math.max(x, cart.current));
    lit.current.fill(1, a, b + 1);
    cart.current = x;
    setCount(lit.current.reduce((n, v) => n + v, 0));
    repaint();
  };

  /** Dragging the cart moves it; a click anywhere else sends a new pulse. */
  const dragging = useRef(false);
  const onCart = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), b = box.current;
    const u = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const cx = b.ml + (cart.current / X) * b.pw;
    return Math.abs(mx - cx) < 2.6 * u && my > b.top - 2.4 * u && my < b.top + 0.6 * u;
  };
  const onPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    if (e.type === "pointerdown") {
      if (onCart(e)) {
        dragging.current = true;
        c.setPointerCapture(e.pointerId);
      } else {
        restart.current = true;
      }
      return;
    }
    if (!dragging.current) {
      c.style.cursor = onCart(e) ? "ew-resize" : "pointer";
      return;
    }
    const r = c.getBoundingClientRect();
    moveTo(clamp(((e.clientX - r.left - box.current.ml) / box.current.pw) * X, 0, X));
  };
  const release = () => { dragging.current = false; };

  // pulses keep going out while the demo is on screen
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0, start = 0;
    const tick = (now: number) => {
      start ||= now;
      if (restart.current) {
        restart.current = false;
        start = now;
      }
      sim.current = ((now - start) * RATE) % LOOP_NS;
      repaint();
      raf = requestAnimationFrame(tick);
    };
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(raf);
      if (entry.isIntersecting) raf = requestAnimationFrame(tick);
    });
    seen.observe(ref.current!);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div>
      <canvas ref={ref} className="block w-full select-none" style={{ touchAction: "pan-y", aspectRatio: "3 / 2", minHeight: "24rem" }}
        onPointerMove={onPointer} onPointerDown={onPointer} onPointerUp={release} onPointerCancel={release} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => setShow(!show)}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />} {show ? "Hide the ground" : "Show the ground"}
        </button>
        <button className="btn" disabled={count === 0} onClick={() => { lit.current.fill(0); setCount(0); }}>
          <RotateCcw size={16} /> Clear
        </button>
        <span className="text-sm text-muted">Drag the cart by its arrows. Click anywhere else for a new pulse.</span>
        <span className="ml-auto text-sm text-muted">{count} of {NX} traces recorded</span>
      </div>
    </div>
  );
}
