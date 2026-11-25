import { useEffect, useRef } from "react";
import { T } from "../../lib/theme";
import { clamp, font, paintCart, paintGround, paintPipe, paintWavefront, useCanvas, wavelet } from "./radar";

const RATE = 0.014; // simulated ns per real ms: the pulse is slowed down about 70 million times
const PULSE_GHZ = 0.22; // slower than a real pulse, so its shape shows on the trace
const WINDOW_NS = 60; // time window of the trace

/** How long the rings keep fading after the echo is back at the antenna, ns. */
const tail = (twtt: number) => Math.max(12, 0.6 * twtt);
const smoothstep = (x: number) => { const s = clamp(x, 0, 1); return s * s * (3 - 2 * s); };

interface Props {
  /** Depth of the pipe, m. */
  depth: number;
  /** Velocity in the ground, m/ns. */
  v: number;
  maxDepth?: number;
  /** Show the recorded trace next to the ground. */
  trace?: boolean;
  /** Keep the pipe out of sight until a pulse reaches it. */
  hidden?: boolean;
  /** 0 dry ground, 1 wet ground: only changes the colour. */
  wet?: number;
  /** Change this number to send a pulse. */
  fire?: number;
  /** Called while the pipe is dragged, and once when it is let go. */
  onDepth?: (d: number) => void;
  onDepthEnd?: () => void;
  /** Called with the two-way time when the echo reaches the antenna. */
  onEcho?: (twtt: number) => void;
  onPress?: () => void;
  className?: string;
}

/**
 * A cart over a buried pipe. A pulse goes down as a wavefront, bounces off the
 * pipe and comes back; the trace it leaves is drawn on the right as it is recorded.
 */
export default function PulseScene(props: Props) {
  const { depth, v, maxDepth = 3, trace = true, hidden = false, wet = 0.5, fire = 0, onDepth } = props;
  const latest = useRef(props);
  latest.current = props;
  // simulated time in ns: negative before the first pulse, Infinity when the pulse is over
  const sim = useRef(hidden ? -1 : Infinity);
  const lastFire = useRef(fire);
  const handle = useRef<HTMLDivElement>(null);
  const geom = useRef({ top: 0, ppm: 1, pr: 0 });
  const dragging = useRef(false);

  const { ref, repaint } = useCanvas((ctx, w, h, u) => {
    const t = sim.current, idle = t < 0, done = t === Infinity, moving = !idle && !done;
    // depth is to the top of the pipe, as GPR measures it: the pulse touches the top first and the echo starts there
    const twtt = (2 * depth) / v, hit = depth / v, fadeEnd = twtt + tail(twtt);
    const top = 2.3 * u, sh = h - top;
    const sw = trace ? Math.round(w * 0.6) : w;
    const pr = 0.38 * u;
    const ax = sw / 2, ppm = sh / maxDepth, py = top + depth * ppm, pc = py + pr;
    geom.current = { top, ppm, pr };

    paintGround(ctx, 0, top, sw, sh, wet);
    ctx.font = font(u);
    ctx.textBaseline = "middle";
    ctx.fillStyle = T.faint;
    for (let m = 0.5; m < maxDepth - 0.1; m += 0.5) {
      const y = top + m * ppm;
      ctx.fillRect(0, y, (m % 1 ? 0.25 : 0.5) * u, 1);
      if (m % 1 === 0) ctx.fillText(`${m} m`, 0.7 * u, y);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, sw, sh);
    ctx.clip();
    if (moving) {
      // both rings move at the same speed and are drawn the same way; they fade out slowly once the echo is home
      ctx.lineWidth = 2;
      ctx.strokeStyle = T.accent;
      const out = 0.9 * (1 - smoothstep(t / fadeEnd));
      for (const k of [0, 1]) paintWavefront(ctx, ax, top, v * t * ppm - k * 0.4 * u, out * (k ? 0.4 : 1));
      if (t > hit) {
        const r2 = v * (t - hit) * ppm;
        const back = 0.9 * (t < twtt ? 1 - 0.2 * ((t - hit) / hit) : 0.8 * (1 - smoothstep((t - twtt) / (fadeEnd - twtt))));
        ctx.strokeStyle = T.accentHi;
        for (const k of [0, 1]) {
          if (r2 - k * 0.4 * u <= 0) continue;
          ctx.globalAlpha = back * (k ? 0.4 : 1);
          ctx.beginPath();
          ctx.arc(ax, py, r2 - k * 0.4 * u, 0, 2 * Math.PI);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
    if (!idle && (!hidden || done || t > hit)) {
      const glow = moving && t > hit ? clamp(1 - (t - hit) / 14, 0, 1) * clamp((fadeEnd - t) / 4, 0, 1) : 0;
      paintPipe(ctx, ax, pc, u, glow);
      if (!hidden) {
        ctx.fillStyle = T.soft;
        ctx.fillText(`${depth.toFixed(2)} m`, ax + 0.9 * u, pc);
      }
      if (onDepth) {
        ctx.fillStyle = T.faint;
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(ax - 0.28 * u, pc + s * 0.7 * u);
          ctx.lineTo(ax + 0.28 * u, pc + s * 0.7 * u);
          ctx.lineTo(ax, pc + s * 1.05 * u);
          ctx.fill();
        }
      }
    }
    ctx.restore();
    paintCart(ctx, ax, top, u);
    if (handle.current) handle.current.style.transform = `translate(${ax - 1.25 * u}px, ${pc - 1.25 * u}px)`;

    if (!trace) {
      if (!idle) {
        ctx.font = `${0.85 * u}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.textAlign = "right";
        ctx.fillStyle = T.accentHi;
        ctx.fillText(`${Math.min(t, twtt).toFixed(0)} ns`, w - 0.7 * u, top + 1.1 * u);
        ctx.textAlign = "left";
      }
      return;
    }

    // the trace: amplitude to the right, time downwards
    const tx = sw + 1.2 * u, tw = w - tx;
    ctx.fillStyle = T.well;
    ctx.fillRect(tx, top, tw, sh);
    ctx.fillStyle = T.faint;
    ctx.fillText("One trace", tx, top - 0.8 * u);
    ctx.textAlign = "right";
    for (let k = 10; k < WINDOW_NS; k += 10) {
      const y = top + (k / WINDOW_NS) * sh;
      ctx.fillRect(tx + tw - 0.4 * u, y, 0.4 * u, 1);
      if (k % 20 === 0) ctx.fillText(`${k} ns`, tx + tw - 0.6 * u, y);
    }
    ctx.textAlign = "left";
    const mid = tx + tw * 0.4, scale = tw * 0.3;
    const strength = 1.2 / (1 + depth);
    const end = done ? sh : idle ? 0 : Math.min(sh, (t / WINDOW_NS) * sh);
    if (end > 0) {
      const area = new Path2D(), line = new Path2D();
      area.moveTo(mid, top);
      for (let y = 0; y <= end; y++) {
        const tt = (y / sh) * WINDOW_NS;
        const a = 0.9 * wavelet(tt - 1, PULSE_GHZ) + strength * wavelet(tt - twtt, PULSE_GHZ);
        area.lineTo(mid + Math.max(0, a) * scale, top + y);
        line.lineTo(mid + a * scale, top + y);
      }
      area.lineTo(mid, top + end);
      ctx.fillStyle = "rgba(246, 166, 53, 0.8)";
      ctx.fill(area);
      ctx.strokeStyle = "rgba(236, 230, 218, 0.85)";
      ctx.lineWidth = 1;
      ctx.stroke(line);
    }
    if (moving) {
      ctx.fillStyle = T.crosshair;
      ctx.fillRect(tx, top + end, tw, 1);
    } else if (done && twtt < WINDOW_NS) {
      ctx.strokeStyle = T.accent;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(ax + 4 * u, py);
      ctx.lineTo(sw, py);
      ctx.moveTo(tx, top + (twtt / WINDOW_NS) * sh);
      ctx.lineTo(mid - 0.5 * scale, top + (twtt / WINDOW_NS) * sh);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  });

  useEffect(() => {
    if (lastFire.current === fire) return;
    lastFire.current = fire;
    const twttNow = () => (2 * latest.current.depth) / latest.current.v;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      sim.current = Infinity;
      latest.current.onEcho?.(twttNow());
      repaint();
      return;
    }
    let raf = 0, start = 0, told = false;
    const tick = (now: number) => {
      start ||= now;
      const t = (now - start) * RATE, twtt = twttNow();
      if (!told && t >= twtt) {
        told = true;
        latest.current.onEcho?.(twtt);
      }
      // run until the rings have faded out, not until the window ends, so nothing vanishes at once
      if (t >= twtt + tail(twtt)) {
        sim.current = Infinity;
        repaint();
        return;
      }
      sim.current = t;
      repaint();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      sim.current = Infinity;
    };
  }, [fire]);

  const drag = (e: React.PointerEvent) => {
    if (!dragging.current || !onDepth) return;
    const y = e.clientY - ref.current!.getBoundingClientRect().top;
    const g = geom.current; // the pointer holds the middle of the pipe; its depth is to the top
    onDepth(Math.round(clamp((y - g.top - g.pr) / g.ppm, 0.3, maxDepth - 0.3) * 20) / 20);
  };
  const drop = () => {
    if (!dragging.current) return;
    dragging.current = false;
    latest.current.onDepthEnd?.();
  };

  return (
    <div className={`relative select-none ${props.className ?? ""}`}>
      <canvas ref={ref} className={`block h-full w-full ${props.onPress ? "cursor-pointer" : ""}`} onClick={props.onPress} />
      {onDepth && (
        <div ref={handle} title="Drag to move the pipe"
          className="absolute top-0 left-0 h-10 w-10 cursor-ns-resize" style={{ touchAction: "none" }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragging.current = true; }}
          onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} />
      )}
    </div>
  );
}
