/** Map3D — three.js (react-three-fiber) view of the survey for connecting
 * picks: lines at the surface, picks at depth, utility polylines, and optional
 * B-scan planes. Orbit to rotate/pan/zoom, click a pick to toggle it,
 * shift+drag to box-select picks into the active utility, drag a B-scan plane
 * to move it across its group.
 *
 * The page owns the settings (so they can be remembered) and the size: this
 * component fills its parent.
 *
 * Scene convention: site (x, y, z_depth) → three (x−cx, z·zEx, −(y−cy)),
 * i.e. three-Y is up, ground plane at y=0, plan view matches the 2D map.
 */

import { Canvas, useThree } from "@react-three/fiber";
import { Line as DreiLine, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pick, ProjectState, Utility } from "../lib/api";
import type { ColormapName } from "../lib/colormaps";
import { GROUP_COLORS, T } from "../lib/theme";
import { BScanRig, useGramCache } from "./BScanPlanes";
import { groupLines, lineEndpoints } from "./MapView";
import { ThreeBridge, type ThreeHandles } from "./three";

export interface BScanSettings {
  on: boolean;
  /** fractional line index per group */
  pos: Record<string, number>;
  interp: boolean;
  opacity: number;
  colormap: ColormapName;
}

/** Saved camera. `span`, `cx`, `cy` identify the survey it belongs to. */
export interface SavedCamera {
  pos: [number, number, number];
  target: [number, number, number];
  span: number;
  cx: number;
  cy: number;
}

interface Props {
  project: ProjectState;
  showPicks?: boolean;
  showUtilities?: boolean;
  selectedPickIds?: Set<string>;
  onPickClick?: (pick: Pick) => void;
  onBoxSelect?: (pickIds: string[]) => void;
  /** depth exaggeration */
  zEx: number;
  bscan: BScanSettings;
  onBsPos: (gid: string, v: number) => void;
  initialCamera?: SavedCamera | null;
  onCameraChange?: (c: SavedCamera) => void;
  /** change this number to send the camera back to the default view */
  resetSignal?: number;
}

interface PxRect { x0: number; y0: number; x1: number; y1: number }

export default function Map3D({
  project: p, showPicks = true, showUtilities = true, selectedPickIds, onPickClick, onBoxSelect,
  zEx, bscan, onBsPos, initialCamera = null, onCameraChange, resetSignal = 0,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<Pick | null>(null);
  const [boxRect, setBoxRect] = useState<PxRect | null>(null); // live rubber band
  const [pendingBox, setPendingBox] = useState<PxRect | null>(null); // resolved on mouseup
  const boxing = useRef(false);
  const liveBox = useRef<PxRect | null>(null);

  const { on: bscans, pos: bsPos, interp: bsInterp, opacity: bsOpacity, colormap: bsColormap } = bscan;
  const three = useRef<ThreeHandles | null>(null);
  const getGram = useGramCache();

  const groups = useMemo(() => (p.survey_mode === "cross_grid" ? ["group_1", "group_2"] : ["group_1"]), [p.survey_mode]);
  const nLinesOf = (gid: string) => groupLines(p, gid).length;

  const { center, span, segsByGroup } = useMemo(() => {
    const segs: Record<string, number[]> = {};
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (x: number, y: number) => {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    };
    for (const gid of groups) {
      const geom = p.geometry[gid];
      if (!geom) continue;
      segs[gid] = [];
      groupLines(p, gid).forEach((l, i) => {
        const e = lineEndpoints(geom, i, l.n_traces);
        segs[gid].push(e.x0, e.y0, e.x1, e.y1);
        grow(e.x0, e.y0); grow(e.x1, e.y1);
      });
    }
    for (const pk of p.picks) grow(pk.x, pk.y);
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 10; maxY = 10; }
    return {
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      span: Math.max(maxX - minX, maxY - minY, 1),
      segsByGroup: segs,
    };
  }, [p, groups]);

  const toScene = useCallback((x: number, y: number, z: number): [number, number, number] =>
    [x - center.x, z * zEx, -(y - center.y)], [center, zEx]);

  // How deep the scene goes (deepest radargram or pick, exaggerated), so the
  // default view frames the B-scans too and not just the surface lines.
  const depthScene = useMemo(() => {
    const twtt = bscans ? Math.max(0, ...p.lines.map((l) => l.twtt_ns)) : 0;
    const pickDepth = Math.max(0, ...p.picks.map((pk) => Math.abs(pk.z)));
    return Math.max((twtt * p.velocity_m_per_ns) / 2, pickDepth) * zEx;
  }, [p.lines, p.picks, p.velocity_m_per_ns, zEx, bscans]);
  const home = useMemo(() => defaultView(span, depthScene), [span, depthScene]);

  // ---- shift+drag box selection (pixels relative to the canvas wrapper) ----
  function px(e: React.PointerEvent) {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function onPointerDownCapture(e: React.PointerEvent) {
    if (!e.shiftKey || !onBoxSelect) return;
    e.stopPropagation(); // keep OrbitControls out of it
    boxing.current = true;
    const v = px(e);
    liveBox.current = { x0: v.x, y0: v.y, x1: v.x, y1: v.y };
    setBoxRect(liveBox.current);
  }
  function onPointerMoveCapture(e: React.PointerEvent) {
    if (!boxing.current || !liveBox.current) return;
    e.stopPropagation();
    const v = px(e);
    liveBox.current = { ...liveBox.current, x1: v.x, y1: v.y };
    setBoxRect(liveBox.current);
  }
  function onPointerUpCapture(e: React.PointerEvent) {
    if (!boxing.current) return;
    e.stopPropagation();
    boxing.current = false;
    const r = liveBox.current;
    liveBox.current = null;
    setBoxRect(null);
    if (r && Math.abs(r.x1 - r.x0) > 4 && Math.abs(r.y1 - r.y0) > 4) {
      setPendingBox({ x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) });
    }
  }

  const utilOfPick = useMemo(() => {
    const m = new Map<string, Utility>();
    for (const u of p.utilities) for (const pid of u.pick_ids) m.set(pid, u);
    return m;
  }, [p.utilities]);
  const pickById = useMemo(() => new Map(p.picks.map((pk) => [pk.id, pk])), [p.picks]);

  // memoize + dispose line geometries (recreating per render leaks GPU buffers)
  const surfGeoms = useMemo(() =>
    Object.entries(segsByGroup).map(([gid, flat]) => [gid, surfaceSegments(flat, toScene)] as const), [segsByGroup, toScene]);
  const stemGeom = useMemo(() => stemSegments(p.picks, toScene), [p.picks, toScene]);
  useEffect(() => () => surfGeoms.forEach(([, g]) => g.dispose()), [surfGeoms]);
  useEffect(() => () => stemGeom.dispose(), [stemGeom]);

  const pickR = Math.max(span * 0.008, 0.03);

  return (
    <div ref={wrapRef} className="relative h-full w-full select-none"
      style={{ background: T.well, cursor: hovered ? "pointer" : "grab" }}
      onPointerDownCapture={onPointerDownCapture} onPointerMoveCapture={onPointerMoveCapture} onPointerUpCapture={onPointerUpCapture}>
      {/* frameloop "demand": the scene redraws only when something changes, so an idle view costs nothing.
          React updates, OrbitControls and the B-scan drag (BScanRig) all request a redraw. */}
      <Canvas frameloop="demand" dpr={[1, 1.5]}
        camera={{ position: home.pos, fov: 50, near: span * 0.002, far: Math.max(span, depthScene) * 30 }}>
        <ThreeBridge out={three} />
        <ambientLight intensity={0.8} />
        <directionalLight position={[span, span * 2, span]} intensity={0.9} />

        {bscans && groups.map((gid) => nLinesOf(gid) > 0 && (
          <BScanRig key={`bs${gid}`} project={p} gid={gid as "group_1" | "group_2"}
            cx={center.x} cy={center.y} zEx={zEx} velocity={p.velocity_m_per_ns}
            pos={Math.min(bsPos[gid] ?? 0, nLinesOf(gid) - 1)}
            onPos={(v) => onBsPos(gid, v)}
            interp={bsInterp} opacity={bsOpacity} colormap={bsColormap} three={three} getGram={getGram} />
        ))}

        <gridHelper args={[span * 1.4, 14, T.line, "#1f1b16"]} />

        {/* survey lines on the surface */}
        {surfGeoms.map(([gid, geom]) => (
          <lineSegments key={gid} geometry={geom}>
            <lineBasicMaterial color={GROUP_COLORS[gid]} transparent opacity={0.5} />
          </lineSegments>
        ))}

        {/* pick stems: surface → depth */}
        {showPicks && p.picks.length > 0 && (
          <lineSegments geometry={stemGeom}>
            <lineBasicMaterial color={T.pick} transparent opacity={0.25} />
          </lineSegments>
        )}

        {/* utility polylines at depth */}
        {showUtilities && p.utilities.map((u) => {
          const pts = u.pick_ids.map((pid) => pickById.get(pid)).filter(Boolean) as Pick[];
          if (pts.length < 2) return null;
          return <DreiLine key={u.id} lineWidth={2.5} color={u.color} points={pts.map((pk) => toScene(pk.x, pk.y, pk.z))} />;
        })}

        {/* picks */}
        {showPicks && p.picks.map((pk) => {
          const u = utilOfPick.get(pk.id);
          const sel = selectedPickIds?.has(pk.id);
          return (
            <group key={pk.id} position={toScene(pk.x, pk.y, pk.z)}>
              <mesh
                onClick={(e) => { e.stopPropagation(); onPickClick?.(pk); }}
                onPointerOver={(e) => { e.stopPropagation(); setHovered(pk); }}
                onPointerOut={() => setHovered((h) => (h?.id === pk.id ? null : h))}>
                <sphereGeometry args={[pickR * (sel ? 1.25 : 1), 14, 14]} />
                <meshStandardMaterial color={u ? u.color : T.pick} emissive={u ? u.color : T.pick} emissiveIntensity={sel ? 0.7 : 0.45} />
              </mesh>
              {/* dark outline: the back faces of a slightly larger sphere, so a
                  pick stays visible in front of white parts of a B-scan */}
              <mesh raycast={() => null}>
                <sphereGeometry args={[pickR * (sel ? 1.25 : 1) * 1.3, 14, 14]} />
                <meshBasicMaterial color="#000000" side={THREE.BackSide} transparent opacity={0.85} />
              </mesh>
              {sel && (
                <mesh>
                  <sphereGeometry args={[pickR * 1.8, 12, 12]} />
                  <meshBasicMaterial color="#ffffff" wireframe transparent opacity={0.55} />
                </mesh>
              )}
            </group>
          );
        })}

        <BoxSelector box={pendingBox} picks={p.picks} toScene={toScene}
          onResolve={(ids) => { setPendingBox(null); if (ids.length > 0) onBoxSelect?.(ids); }} />

        <OrbitControls makeDefault enableDamping dampingFactor={0.12} />
        <CameraRig span={span} cx={center.x} cy={center.y} home={home} initial={initialCamera} resetSignal={resetSignal} onChange={onCameraChange} />
      </Canvas>

      {boxRect && (
        <div className="pointer-events-none absolute border border-accent bg-accent/15"
          style={{
            left: Math.min(boxRect.x0, boxRect.x1), top: Math.min(boxRect.y0, boxRect.y1),
            width: Math.abs(boxRect.x1 - boxRect.x0), height: Math.abs(boxRect.y1 - boxRect.y0),
          }} />
      )}
      {hovered && (
        <div className="pointer-events-none absolute left-2 top-2 rounded border border-line bg-panel/90 px-2 py-1 font-mono text-sm">
          {`depth ${Math.abs(hovered.z).toFixed(2)} m${utilOfPick.get(hovered.id) ? `, ${utilOfPick.get(hovered.id)!.name}` : ""}`}
        </div>
      )}
    </div>
  );
}

interface OrbitLike {
  target: THREE.Vector3;
  update: () => unknown;
  addEventListener: (t: "change", f: () => void) => void;
  removeEventListener: (t: "change", f: () => void) => void;
}

/** The default camera: above and to the side, far enough back to see the
 *  whole survey and its depth, looking at the middle of the volume. */
function defaultView(span: number, depth: number) {
  const f = Math.max(span, depth, 1e-3);
  const target: [number, number, number] = [0, -depth * 0.4, 0];
  const pos: [number, number, number] = [f * 0.7, target[1] + f * 0.6, f * 1.0];
  return { pos, target };
}

/** Restores the saved camera, saves changes (debounced) and resets on request.
 *  A saved view that belongs to a different survey is ignored. */
function CameraRig({ span, cx, cy, home, initial, resetSignal, onChange }: {
  span: number; cx: number; cy: number;
  home: { pos: [number, number, number]; target: [number, number, number] };
  initial: SavedCamera | null;
  resetSignal: number;
  onChange?: (c: SavedCamera) => void;
}) {
  const controls = useThree((s) => s.controls) as unknown as OrbitLike | null;
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const restored = useRef(false);
  const lastReset = useRef(resetSignal);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!controls || restored.current) return;
    restored.current = true;
    const tol = span * 1e-3;
    const fits = initial && [...initial.pos, ...initial.target].every(Number.isFinite)
      && Math.abs(initial.span - span) <= tol
      && Math.abs(initial.cx - cx) <= tol && Math.abs(initial.cy - cy) <= tol
      && new THREE.Vector3(...initial.pos).distanceTo(new THREE.Vector3(...initial.target)) < span * 25;
    const view = fits ? initial! : home;
    camera.position.set(...view.pos);
    controls.target.set(...view.target);
    controls.update();
    invalidate();
  }, [controls]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!controls) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const save = () => {
      timer = null;
      onChangeRef.current?.({
        pos: camera.position.toArray() as [number, number, number],
        target: controls.target.toArray() as [number, number, number],
        span, cx, cy,
      });
    };
    const h = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    controls.addEventListener("change", h);
    return () => {
      controls.removeEventListener("change", h);
      if (timer) { clearTimeout(timer); save(); } // leaving the page: keep the latest view
    };
  }, [controls, camera, span, cx, cy]);

  useEffect(() => {
    if (resetSignal === lastReset.current) return;
    lastReset.current = resetSignal;
    if (!controls) return;
    camera.position.set(...home.pos);
    controls.target.set(...home.target);
    controls.update();
    invalidate();
  }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Resolves a screen-space box to pick ids using the live camera. */
function BoxSelector({ box, picks, toScene, onResolve }: {
  box: PxRect | null;
  picks: Pick[];
  toScene: (x: number, y: number, z: number) => [number, number, number];
  onResolve: (ids: string[]) => void;
}) {
  const { camera, size } = useThree();
  useEffect(() => {
    if (!box) return;
    const v = new THREE.Vector3();
    const ids: string[] = [];
    for (const pk of picks) {
      const [x, y, z] = toScene(pk.x, pk.y, pk.z);
      v.set(x, y, z).project(camera);
      if (v.z > 1) continue; // behind the camera
      const sx = ((v.x + 1) / 2) * size.width;
      const sy = ((1 - v.y) / 2) * size.height;
      if (sx >= box.x0 && sx <= box.x1 && sy >= box.y0 && sy <= box.y1) ids.push(pk.id);
    }
    onResolve(ids);
  }, [box]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function surfaceSegments(flat: number[], toScene: (x: number, y: number, z: number) => [number, number, number]) {
  const pos = new Float32Array((flat.length / 4) * 6);
  for (let i = 0; i < flat.length / 4; i++) {
    const a = toScene(flat[i * 4], flat[i * 4 + 1], 0);
    const b = toScene(flat[i * 4 + 2], flat[i * 4 + 3], 0);
    pos.set([...a, ...b], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return g;
}

function stemSegments(picks: Pick[], toScene: (x: number, y: number, z: number) => [number, number, number]) {
  const pos = new Float32Array(picks.length * 6);
  picks.forEach((pk, i) => {
    pos.set([...toScene(pk.x, pk.y, 0), ...toScene(pk.x, pk.y, pk.z)], i * 6);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return g;
}
