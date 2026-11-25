/**
 * Hyperbolas for velocity fitting.
 *
 * A point target at trace k0, apex time t0 (counted from time zero), seen
 * from trace k with trace spacing dx, arrives at
 *
 *     t(k) = sqrt(t0² + (2 (k - k0) dx / v)²)
 */

export interface Fit {
  id: string;
  line_id: string;
  /** apex trace index (fractional) */
  trace: number;
  /** apex time, ns */
  t0: number;
  /** m/ns */
  v: number;
  /** key of the workflow the radargram was processed with when the fit was made */
  wf: string;
}

/** Velocity range the fitter allows, m/ns (air is 0.3). */
const V_MIN = 0.02;
const V_MAX = 0.3;
export const clampV = (v: number) => Math.min(V_MAX, Math.max(V_MIN, v));

/** Speed of light in vacuum, m/ns. */
const C = 0.2998;

/** Time of the curve at trace k. */
export function timeAt(f: Pick<Fit, "trace" | "t0" | "v">, k: number, dx: number): number {
  const u = (2 * (k - f.trace) * dx) / f.v;
  return Math.sqrt(f.t0 * f.t0 + u * u);
}

/** Distance in traces from the apex at which the curve reaches time t (t ≥ t0). */
export function halfWidthAt(f: Pick<Fit, "t0" | "v">, t: number, dx: number): number {
  return ((f.v / 2) * Math.sqrt(Math.max(t * t - f.t0 * f.t0, 0))) / dx;
}

/** The velocity of the curve with this apex that passes through (k, t), or
 *  null when no such curve exists (the point is above the apex or on its axis). */
export function velocityThrough(f: Pick<Fit, "trace" | "t0">, k: number, t: number, dx: number): number | null {
  const dk = Math.abs(k - f.trace);
  if (dk < 0.5 || t <= f.t0) return null;
  return clampV((2 * dk * dx) / Math.sqrt(t * t - f.t0 * f.t0));
}

export const permittivity = (v: number) => (C / v) ** 2;
export const depthOf = (f: Pick<Fit, "t0" | "v">) => (f.v * f.t0) / 2;
