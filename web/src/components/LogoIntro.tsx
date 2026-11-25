import { useLayoutEffect, useRef, useState } from "react";
import { ANTENNA, Cart, GROUND, Letter, LETTERS, LOGO_AMBER, useSvgId, WAVES } from "./Logo";

/** The intro plays on the first visit to the home page after a page load. */
let played = false;

const GHOST = 0.09; // letters before they are found
const CART_FROM = -330; // logo units left of the final position
const CART = [120, 1720]; // ms: cart rolls in and stops
const PING = 1780; // ms: the wavefront leaves the antenna
const PING_R0 = 30;
const PING_R1 = 430;
const PING_SPEED = 0.5; // logo units per ms
/** Wavefront radius at which each letter lights: the nearer letters go first. */
const LIGHT_R: Record<Letter, number> = { G: 252, P: 136, R: 141, o: 306 };
const LIGHT_MS = 260;
const GLOW_MS = 900;
const END = PING + (Math.max(...Object.values(LIGHT_R)) - PING_R0) / PING_SPEED + GLOW_MS;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;

/** Lower half of a circle around the antenna, from 10 to 170 degrees. */
function arc(r: number) {
  const a0 = (10 * Math.PI) / 180, a1 = (170 * Math.PI) / 180;
  const { x, y } = ANTENNA;
  return `M${x + r * Math.cos(a0)} ${y + r * Math.sin(a0)}A${r} ${r} 0 0 1 ${x + r * Math.cos(a1)} ${y + r * Math.sin(a1)}`;
}

/**
 * The full logo. On first show the cart rolls in over the ground, sending
 * short pulses while it moves; once it stops, a wavefront goes down and each
 * letter lights up when the front reaches it.
 */
export default function LogoIntro({ className }: { className?: string }) {
  const [animate] = useState(
    () => !played && !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  // the glow filter and the wavefront exist only while the intro runs
  const [running, setRunning] = useState(animate);
  const glowId = useSvgId("glow");
  const ground = useRef<SVGPathElement>(null);
  const cart = useRef<SVGGElement>(null);
  const waves = useRef<(SVGPathElement | null)[]>([]);
  const ping = useRef<SVGPathElement>(null);
  const letters = useRef<Partial<Record<Letter, SVGPathElement | null>>>({});
  const glows = useRef<Partial<Record<Letter, SVGPathElement | null>>>({});

  useLayoutEffect(() => {
    if (!animate) return;
    played = true;

    const frame = (t: number) => {
      ground.current?.setAttribute("transform", `translate(458 0) scale(${easeOut(t / 650)} 1) translate(-458 0)`);

      const p = clamp01((t - CART[0]) / (CART[1] - CART[0]));
      cart.current?.setAttribute("transform", `translate(${CART_FROM * (1 - easeOut(p))} 0)`);
      cart.current?.setAttribute("opacity", String(easeOut(p / 0.3)));

      // short pulses while rolling, then both waves stay on
      waves.current.forEach((el, i) => {
        const phase = (t - CART[0]) / 300 - i * 0.3;
        const pulse = phase < 0 ? 0 : Math.exp(-5 * (phase - Math.floor(phase)));
        const on = easeOut((t - CART[1] - i * 120) / 220);
        el?.setAttribute("opacity", String((0.12 + 0.55 * pulse) * (1 - on) + on));
      });

      const r = PING_R0 + (t - PING) * PING_SPEED;
      if (t < PING || r > PING_R1) {
        ping.current?.setAttribute("opacity", "0");
      } else {
        ping.current?.setAttribute("d", arc(r));
        ping.current?.setAttribute("opacity", String(0.8 * (1 - (r - PING_R0) / (PING_R1 - PING_R0)) ** 1.3));
      }

      for (const k of Object.keys(LETTERS) as Letter[]) {
        const t0 = PING + (LIGHT_R[k] - PING_R0) / PING_SPEED;
        letters.current[k]?.setAttribute("opacity", String(GHOST + (1 - GHOST) * easeOut((t - t0) / LIGHT_MS)));
        const q = (t - t0) / GLOW_MS;
        const glow = q <= 0 || q >= 1 ? 0 : q < 0.18 ? q / 0.18 : (1 - (q - 0.18) / 0.82) ** 2;
        glows.current[k]?.setAttribute("opacity", String(0.85 * glow));
      }
    };

    frame(0);
    let raf = 0;
    let start = 0;
    const tick = (now: number) => {
      start ||= now; // starts on the first frame, so a background tab waits until shown
      const t = now - start;
      frame(Math.min(t, END));
      if (t < END) raf = requestAnimationFrame(tick);
      else setRunning(false);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      frame(END);
    };
  }, [animate]);

  return (
    <svg viewBox="370 238 795 485" className={className} overflow="visible" fill={LOGO_AMBER} role="img" aria-label="GPRo">
      {running && <defs>
        <filter id={glowId} x="-30%" y="-60%" width="160%" height="220%">
          <feGaussianBlur stdDeviation="13" />
        </filter>
      </defs>}
      <path ref={ground} d={GROUND} />
      <g ref={cart}>
        <Cart />
        {WAVES.map((d, i) => <path key={i} ref={(el) => { waves.current[i] = el; }} d={d} />)}
      </g>
      {running && <path ref={ping} d="M0 0" fill="none" stroke={LOGO_AMBER} strokeWidth="4" strokeLinecap="round" opacity="0" />}
      {running && (Object.keys(LETTERS) as Letter[]).map((k) => (
        <path key={`glow-${k}`} ref={(el) => { glows.current[k] = el; }} d={LETTERS[k]} fillRule="evenodd"
          fill="#ffc56b" filter={`url(#${glowId})`} opacity="0" />
      ))}
      {(Object.keys(LETTERS) as Letter[]).map((k) => (
        <path key={k} ref={(el) => { letters.current[k] = el; }} d={LETTERS[k]} fillRule="evenodd" />
      ))}
    </svg>
  );
}
