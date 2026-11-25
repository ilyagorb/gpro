/** B-scan planes for the 3D map: the processed radargram of one line of a
 * group, shown as a vertical plane at its position on the site. Drag the plane
 * (or use the slider on the Map page) across the group; with interpolation off
 * it jumps line to line, with it on neighbouring radargrams cross-fade.
 */

import { useThree, type ThreeEvent } from "@react-three/fiber";
import { Line as DreiLine } from "@react-three/drei";
import * as THREE from "three";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, ProjectState, Radargram } from "../lib/api";
import { COLORMAPS, ColormapName } from "../lib/colormaps";
import { GROUP_COLORS } from "../lib/theme";
import { groupLines, lineEndpoints } from "./MapView";
import { clampi, frameLoop, makeRgbaTexture, TexQuad, type ThreeHandles, type V3 } from "./three";

const MAX_TEX = 4096;

/** Fetch + cache processed radargrams by line id. Returns null while in
 *  flight; re-renders the caller when one arrives. */
export function useGramCache() {
  const cache = useRef(new Map<string, Radargram | null>());
  const pending = useRef(new Set<string>());
  const [, bump] = useReducer((x: number) => x + 1, 0);
  return useCallback((lineId: string): Radargram | null => {
    const hit = cache.current.get(lineId);
    if (hit !== undefined) return hit;
    if (!pending.current.has(lineId)) {
      pending.current.add(lineId);
      api.fetchRadargram(lineId, { processed: true, clipPct: 99, envelope: false })
        .then((g) => cache.current.set(lineId, g))
        .catch(() => cache.current.set(lineId, null))
        .finally(() => { pending.current.delete(lineId); bump(); });
    }
    return null;
  }, []);
}

/** Radargram → colormapped texture: u → trace, v → sample (v=0 at surface).
 *  flip reverses trace order (snake collection, odd lines). Oversized grams
 *  are stride-decimated to the GPU texture limit. */
function bakeGram(gram: Radargram, lut: Uint8Array, flip: boolean) {
  const sx = Math.max(1, Math.ceil(gram.nTraces / MAX_TEX));
  const sy = Math.max(1, Math.ceil(gram.nSamples / MAX_TEX));
  const w = Math.floor(gram.nTraces / sx), h = Math.floor(gram.nSamples / sy);
  const rgba = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) {
    const src = r * sy * gram.nTraces;
    for (let c = 0; c < w; c++) {
      const v = gram.data[src + (flip ? gram.nTraces - 1 - c * sx : c * sx)];
      const o = (r * w + c) * 4;
      rgba[o] = lut[v * 3];
      rgba[o + 1] = lut[v * 3 + 1];
      rgba[o + 2] = lut[v * 3 + 2];
      rgba[o + 3] = 255;
    }
  }
  return makeRgbaTexture(rgba, w, h);
}

function GramQuad({ gram, lut, flip, corners, opacity, renderOrder, ...handlers }: {
  gram: Radargram;
  lut: Uint8Array;
  flip: boolean;
  corners: [V3, V3, V3, V3];
  opacity: number;
  renderOrder?: number;
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOver?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOut?: (e: ThreeEvent<PointerEvent>) => void;
}) {
  const tex = useMemo(() => bakeGram(gram, lut, flip), [gram, lut, flip]);
  useEffect(() => () => tex.dispose(), [tex]);
  return <TexQuad corners={corners} tex={tex} opacity={opacity} renderOrder={renderOrder} {...handlers} />;
}

/** Axis coordinate of the point where `ray` meets the plane that contains
 *  `through` and the drag axis and faces the camera. Null when the ray runs
 *  (almost) along the axis or the point is behind the camera. */
function axisCoordUnderRay(ray: THREE.Ray, through: THREE.Vector3, axis: THREE.Vector3) {
  const d = ray.direction;
  const nrm = d.clone().addScaledVector(axis, -d.dot(axis));
  const denom = d.dot(nrm);
  if (Math.abs(denom) < 1e-6) return null;
  const th = through.clone().sub(ray.origin).dot(nrm) / denom;
  if (th <= 0) return null;
  return ray.origin.clone().addScaledVector(d, th).dot(axis);
}

export interface BScanRigProps {
  project: ProjectState;
  gid: "group_1" | "group_2";
  /** site centre mapped to the scene origin (match the host scene) */
  cx: number;
  cy: number;
  zEx: number;
  velocity: number;
  /** fractional line index of the plane */
  pos: number;
  onPos: (v: number) => void;
  interp: boolean;
  opacity: number;
  colormap: ColormapName;
  three: React.MutableRefObject<ThreeHandles | null>;
  getGram: (lineId: string) => Radargram | null;
}

/** One group's B-scan plane. Press on it with the left button and drag to move
 *  it across the group; release anywhere to drop it, Esc to put it back. The
 *  drag listens on the window, so it always ends, even when the pointer leaves
 *  the canvas. The host scene must render a <ThreeBridge out={three}/> so the
 *  drag can suspend OrbitControls. */
export function BScanRig({
  project: p, gid, cx, cy, zEx, velocity, pos, onPos, interp, opacity, colormap, three, getGram,
}: BScanRigProps) {
  const dragging = useRef(false);
  const endDrag = useRef<(() => void) | null>(null);
  const live = useRef({ n: 0, interp, onPos }); // latest values for the window listeners
  const lastShown = useRef<{ gram: Radargram; i: number } | null>(null);
  const [hovered, setHovered] = useState(false);
  const invalidate = useThree((s) => s.invalidate); // the canvas redraws only on request
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => () => endDrag.current?.(), []);

  const geom = p.geometry[gid];
  const lines = useMemo(() => groupLines(p, gid), [p, gid]);
  const lut = COLORMAPS[colormap];

  const n = lines.length;
  live.current = { n, interp, onPos };
  const az = ((geom?.azimuth_deg ?? 0) * Math.PI) / 180;
  const pdx = Math.cos(az), pdy = -Math.sin(az); // site cross axis
  const axis = useMemo(() => new THREE.Vector3(pdx, 0, -pdy), [pdx, pdy]);
  const spacing = geom?.line_spacing_m || 0.5;

  if (!geom || n === 0) return null;

  // without interpolation the plane sits on a line, never between two
  const t = Math.min(Math.max(interp ? pos : Math.round(pos), 0), n - 1);
  const i0 = clampi(Math.floor(t), 0, n - 1);
  const i1 = Math.min(i0 + 1, n - 1);
  const f = t - i0;
  const lineA = lines[i0], lineB = lines[i1];
  const blend = interp && f > 0.001 && i1 !== i0;

  const corners = (line: typeof lineA, gram: Radargram | null): [V3, V3, V3, V3] => {
    const e = lineEndpoints(geom, t, line.n_traces);
    // Texture column c holds trace c * sx and row r holds sample r * sy (see
    // bakeGram). Each is centred on its own position and depth, so the quad
    // reaches half a cell past the first and last of them.
    const nTraces = gram?.nTraces ?? line.n_traces, nSamples = gram?.nSamples ?? line.n_samples;
    const sx = Math.max(1, Math.ceil(nTraces / MAX_TEX)), sy = Math.max(1, Math.ceil(nSamples / MAX_TEX));
    const w = Math.floor(nTraces / sx), h = Math.floor(nSamples / sy);
    const cellM = sx * geom.trace_spacing_m;
    const cellZ = (sy * (gram?.dtNs ?? line.dt_ns) * velocity) / 2;
    const ux = Math.sin(az), uy = Math.cos(az); // along the line, from its first trace
    const at = (d: number, z: number): V3 => [e.x0 + d * ux - cx, -z * zEx, -(e.y0 + d * uy - cy)];
    const d0 = -0.5 * cellM, d1 = (w - 0.5) * cellM, z0 = -0.5 * cellZ, z1 = (h - 0.5) * cellZ;
    return [at(d0, z0), at(d1, z0), at(d0, z1), at(d1, z1)];
  };
  const flip = (i: number) => Boolean(geom.snake && i % 2 === 1);

  function dragStart(e: ThreeEvent<PointerEvent>) {
    if (e.button !== 0 || dragging.current) return; // other buttons still pan the view
    e.stopPropagation();
    const controls = three.current?.controls;
    if (controls) controls.enabled = false;
    dragging.current = true;
    three.current?.setCursor("grabbing");

    // The grabbed point stays under the cursor: the plane moves by how far the
    // cursor moves along the drag axis, not to wherever the cursor is.
    const pointerId = e.pointerId;
    const startPos = t;
    const grabPoint = e.point.clone();
    const grabCoord = grabPoint.dot(axis);
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2);
      raycaster.setFromCamera(ndc, camera);
      const c = axisCoordUnderRay(raycaster.ray, grabPoint, axis);
      if (c === null) return;
      const { n, interp, onPos } = live.current;
      const next = Math.min(Math.max(startPos + (c - grabCoord) / spacing, 0), n - 1);
      onPos(interp ? next : Math.round(next));
      invalidate();
    };
    const finish = (cancel: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
      endDrag.current = null;
      dragging.current = false;
      if (controls) controls.enabled = true;
      three.current?.setCursor("");
      setHovered(false);
      if (cancel) live.current.onPos(startPos);
      invalidate();
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(false); };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") finish(true); };
    const blur = () => finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    endDrag.current = () => finish(false);
    invalidate();
  }
  function hover(on: boolean) {
    return (e: ThreeEvent<PointerEvent>) => {
      if (dragging.current) return;
      e.stopPropagation();
      setHovered(on);
      three.current?.setCursor(on ? "grab" : "");
    };
  }

  // While the next radargram is being processed, keep showing the last one,
  // so the plane never disappears from under the cursor.
  const fetchedA = getGram(lineA.id);
  if (fetchedA) lastShown.current = { gram: fetchedA, i: i0 };
  const shownA = lastShown.current;
  const gramB = blend ? getGram(lineB.id) : null;
  const cornersA = corners(lineA, shownA?.gram ?? null);

  return (
    <group>
      {shownA && (
        <GramQuad gram={shownA.gram} lut={lut} flip={flip(shownA.i)} corners={cornersA} opacity={opacity} renderOrder={1}
          onPointerDown={dragStart} onPointerOver={hover(true)} onPointerOut={hover(false)} />
      )}
      {gramB && <GramQuad gram={gramB} lut={lut} flip={flip(i1)} corners={corners(lineB, gramB)} opacity={opacity * f} renderOrder={2} />}
      <DreiLine points={frameLoop(cornersA)} color={GROUP_COLORS[gid]} lineWidth={hovered ? 2.5 : 1.2} />
    </group>
  );
}
