/** MapView: top-down SVG of the survey in site (X, Y) metres, with the survey
 * lines, the picks (coloured by utility) and the utility polylines.
 *
 * Optional interactions:
 *  - onPickClick: click a pick marker
 *  - onBoxSelect: drag on empty space to select the picks inside a box
 *  - onGroupMove: drag a survey line to move its whole group
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { Geometry, LineMeta, Pick, ProjectState, Utility } from "../lib/api";
import { GROUP_COLORS, T } from "../lib/theme";

/** Site coordinates of both ends of the lineIndex-th line of a group. Lines run
 *  along the azimuth and are stacked to its right, line_spacing_m apart. */
export function lineEndpoints(geom: Geometry, lineIndex: number, nTraces: number) {
  const az = (geom.azimuth_deg * Math.PI) / 180;
  const ux = Math.sin(az), uy = Math.cos(az);
  const px = Math.cos(az), py = -Math.sin(az);
  const len = (nTraces - 1) * geom.trace_spacing_m;
  const cross = lineIndex * geom.line_spacing_m;
  const x0 = geom.origin_x + cross * px, y0 = geom.origin_y + cross * py;
  return { x0, y0, x1: x0 + len * ux, y1: y0 + len * uy };
}

/** The lines of one group in survey order; every line when the survey is not a cross grid. */
export function groupLines(p: ProjectState, gid: string): LineMeta[] {
  const sorted = [...p.lines].sort((a, b) => a.position - b.position);
  return p.survey_mode === "cross_grid" ? sorted.filter((l) => l.group_id === gid) : sorted;
}

export interface MapBounds { minX: number; minY: number; maxX: number; maxY: number }

/** Site bounds of all lines + picks, padded by `padFrac` of the span.
 * Used to freeze the view while dragging groups in the layout editor. */
export function computeLayoutBounds(p: ProjectState, padFrac = 0.4): MapBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  };
  const gids = p.survey_mode === "cross_grid" ? ["group_1", "group_2"] : ["group_1"];
  for (const gid of gids) {
    const geom = p.geometry[gid];
    if (!geom) continue;
    groupLines(p, gid).forEach((l, i) => {
      const e = lineEndpoints(geom, i, l.n_traces);
      grow(e.x0, e.y0); grow(e.x1, e.y1);
    });
  }
  for (const pk of p.picks) grow(pk.x, pk.y);
  if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 10; maxY = 10; }
  const padX = Math.max((maxX - minX) * padFrac, 2);
  const padY = Math.max((maxY - minY) * padFrac, 2);
  return { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY };
}

interface Props {
  project: ProjectState;
  height?: number;
  /** Fill the parent (which sets the size) and draw at real pixel size,
   *  instead of a fixed 900-wide drawing scaled to the width. */
  fill?: boolean;
  showPicks?: boolean;
  showUtilities?: boolean;
  selectedPickIds?: Set<string>;
  onPickClick?: (pick: Pick) => void;
  /** Rubber-band selection: drag on empty space, get picks inside the box. */
  onBoxSelect?: (pickIds: string[]) => void;
  /** Drag a survey line to translate its group; called with site-space deltas. */
  onGroupMove?: (gid: string, dxWorld: number, dyWorld: number) => void;
  /** Freeze bounds (e.g. while dragging groups, so the view doesn't rescale). */
  boundsOverride?: MapBounds;
  /** Fine grid at the line-spacing pitch (layout editor snapping aid). */
  snapGrid?: { pitch: number; originX: number; originY: number };
}

export default function MapView({
  project: p, height: heightProp = 420, fill = false, showPicks = true, showUtilities = true,
  selectedPickIds, onPickClick, onBoxSelect, onGroupMove,
  boundsOverride, snapGrid,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!fill || !el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setBox((b) => (b && b.w === w && b.h === h ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fill]);
  const dragRef = useRef<
    | { kind: "group"; gid: string; lastX: number; lastY: number }
    | { kind: "box"; x0: number; y0: number }
    | null
  >(null);
  const [boxRect, setBoxRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const groups = useMemo(() => (p.survey_mode === "cross_grid" ? ["group_1", "group_2"] : ["group_1"]), [p.survey_mode]);

  const { segments, bounds } = useMemo(() => {
    const segs: { gid: string; lid: string; x0: number; y0: number; x1: number; y1: number; name: string }[] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (x: number, y: number) => {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    };
    for (const gid of groups) {
      const geom = p.geometry[gid];
      if (!geom) continue;
      groupLines(p, gid).forEach((l, i) => {
        const e = lineEndpoints(geom, i, l.n_traces);
        segs.push({ gid, lid: l.id, name: l.name, ...e });
        grow(e.x0, e.y0); grow(e.x1, e.y1);
      });
    }
    for (const pk of p.picks) grow(pk.x, pk.y);
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 10; maxY = 10; }
    const padX = Math.max((maxX - minX) * 0.08, 0.5);
    const padY = Math.max((maxY - minY) * 0.08, 0.5);
    return {
      segments: segs,
      bounds: boundsOverride ?? { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY },
    };
  }, [p, groups, boundsOverride]);

  const W = fill ? Math.max(box?.w ?? 900, 50) : 900;
  const height = fill ? Math.max(box?.h ?? heightProp, 50) : heightProp;
  const fs = fill ? 12 : 10; // text size in drawing units
  const k = fill ? 1.25 : 1; // marker size
  const spanX = bounds.maxX - bounds.minX, spanY = bounds.maxY - bounds.minY;
  const scale = Math.min(W / spanX, height / spanY);
  const sx = (x: number) => (x - bounds.minX) * scale;
  const sy = (y: number) => height - (y - bounds.minY) * scale; // Y up

  /** Client (mouse) coords → viewBox coords. */
  function toViewBox(e: React.MouseEvent) {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (height / r.height) };
  }

  function handleMouseDown(e: React.MouseEvent) {
    if (!onBoxSelect) return;
    const v = toViewBox(e);
    dragRef.current = { kind: "box", x0: v.x, y0: v.y };
  }

  function handleLineMouseDown(e: React.MouseEvent, gid: string) {
    if (!onGroupMove) return;
    e.stopPropagation();
    const v = toViewBox(e);
    dragRef.current = { kind: "group", gid, lastX: v.x, lastY: v.y };
  }

  function handleMouseMove(e: React.MouseEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const v = toViewBox(e);
    if (drag.kind === "group") {
      onGroupMove?.(drag.gid, (v.x - drag.lastX) / scale, -(v.y - drag.lastY) / scale);
      drag.lastX = v.x; drag.lastY = v.y;
    } else {
      setBoxRect({ x0: drag.x0, y0: drag.y0, x1: v.x, y1: v.y });
    }
  }

  function handleMouseUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "box" && boxRect) {
      const [xa, xb] = [Math.min(boxRect.x0, boxRect.x1), Math.max(boxRect.x0, boxRect.x1)];
      const [ya, yb] = [Math.min(boxRect.y0, boxRect.y1), Math.max(boxRect.y0, boxRect.y1)];
      setBoxRect(null);
      if (xb - xa > 4 && yb - ya > 4) {
        const ids = p.picks.filter((pk) => sx(pk.x) >= xa && sx(pk.x) <= xb && sy(pk.y) >= ya && sy(pk.y) <= yb).map((pk) => pk.id);
        if (ids.length > 0) onBoxSelect?.(ids);
      }
    }
  }

  const utilOfPick = useMemo(() => {
    const m = new Map<string, Utility>();
    for (const u of p.utilities) for (const pid of u.pick_ids) m.set(pid, u);
    return m;
  }, [p.utilities]);

  const pickById = useMemo(() => new Map(p.picks.map((pk) => [pk.id, pk])), [p.picks]);

  // grid lines every "nice" metre interval
  const gridStep = niceStep(Math.max(spanX, spanY) / 8);
  const gridX: number[] = [], gridY: number[] = [];
  for (let x = Math.ceil(bounds.minX / gridStep) * gridStep; x <= bounds.maxX; x += gridStep) gridX.push(x);
  for (let y = Math.ceil(bounds.minY / gridStep) * gridStep; y <= bounds.maxY; y += gridStep) gridY.push(y);

  // optional fine grid at the line-spacing pitch, anchored at the reference
  // group's origin (skipped when it would be too dense to read)
  const snapX: number[] = [], snapY: number[] = [];
  if (snapGrid && snapGrid.pitch > 0 && (spanX + spanY) / snapGrid.pitch < 320) {
    const { pitch, originX, originY } = snapGrid;
    for (let x = originX + Math.ceil((bounds.minX - originX) / pitch) * pitch; x <= bounds.maxX; x += pitch) snapX.push(x);
    for (let y = originY + Math.ceil((bounds.minY - originY) / pitch) * pitch; y <= bounds.maxY; y += pitch) snapY.push(y);
  }

  const svg = (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${height}`} width={fill ? W : undefined} height={fill ? height : undefined}
      className={fill ? "block select-none" : "panel w-full select-none"}
      style={{ background: T.well }}
      onMouseDown={handleMouseDown} onMouseMove={handleMouseMove} onMouseUp={handleMouseUp}
      onMouseLeave={() => { dragRef.current = null; setBoxRect(null); }}>
      {snapX.map((x) => <line key={`sx${x}`} x1={sx(x)} y1={0} x2={sx(x)} y2={height} stroke="#3a2f1d" strokeDasharray="2 3" />)}
      {snapY.map((y) => <line key={`sy${y}`} x1={0} y1={sy(y)} x2={W} y2={sy(y)} stroke="#3a2f1d" strokeDasharray="2 3" />)}
      {gridX.map((x) => (
        <g key={`gx${x}`}>
          <line x1={sx(x)} y1={0} x2={sx(x)} y2={height} stroke="#1f1b16" />
          <text x={sx(x) + 3} y={height - 4} fill={T.faint} fontSize={fs}>{round2(x)}</text>
        </g>
      ))}
      {gridY.map((y) => (
        <g key={`gy${y}`}>
          <line x1={0} y1={sy(y)} x2={W} y2={sy(y)} stroke="#1f1b16" />
          <text x={3} y={sy(y) - 3} fill={T.faint} fontSize={fs}>{round2(y)}</text>
        </g>
      ))}
      {/* site zero axes, visually distinct from the metre grid */}
      {bounds.minX <= 0 && bounds.maxX >= 0 && (
        <line x1={sx(0)} y1={0} x2={sx(0)} y2={height} stroke={T.ember} strokeWidth={1.5} opacity={0.5} />
      )}
      {bounds.minY <= 0 && bounds.maxY >= 0 && (
        <line x1={0} y1={sy(0)} x2={W} y2={sy(0)} stroke={T.ember} strokeWidth={1.5} opacity={0.5} />
      )}

      {segments.map((s) => (
        <g key={s.lid} className={onGroupMove ? "cursor-move" : undefined} onMouseDown={(e) => handleLineMouseDown(e, s.gid)}>
          <line x1={sx(s.x0)} y1={sy(s.y0)} x2={sx(s.x1)} y2={sy(s.y1)}
            stroke={GROUP_COLORS[s.gid]}
            strokeWidth={onGroupMove ? 4 : 1.4}
            opacity={onGroupMove ? 0.75 : 0.6} />
          <circle cx={sx(s.x0)} cy={sy(s.y0)} r={2.5 * k} fill={GROUP_COLORS[s.gid]} />
          <text x={sx(s.x0) - 6} y={sy(s.y0) + 3} fill={T.muted} fontSize={fs - 1} textAnchor="end">{s.name.replace(/\.\w+$/, "")}</text>
        </g>
      ))}

      {showUtilities && p.utilities.map((u) => {
        const pts = u.pick_ids.map((pid) => pickById.get(pid)).filter(Boolean) as Pick[];
        if (pts.length < 2) return null;
        return <polyline key={u.id} points={pts.map((pk) => `${sx(pk.x)},${sy(pk.y)}`).join(" ")}
          fill="none" stroke={u.color} strokeWidth={2.5} strokeLinejoin="round" />;
      })}

      {showPicks && p.picks.map((pk) => {
        const u = utilOfPick.get(pk.id);
        const sel = selectedPickIds?.has(pk.id);
        return (
          <g key={pk.id} className={onPickClick ? "cursor-pointer" : undefined}
            onMouseDown={(e) => onPickClick && e.stopPropagation()} onClick={() => onPickClick?.(pk)}>
            <circle cx={sx(pk.x)} cy={sy(pk.y)} r={(sel ? 7 : 4.5) * k}
              fill={u ? u.color : T.bg} stroke={sel ? T.ink : u ? u.color : T.pick} strokeWidth={sel ? 2 : 1.5} />
            <title>{`depth ${Math.abs(pk.z).toFixed(2)} m${u ? ` · ${u.name}` : ""}`}</title>
          </g>
        );
      })}

      {boxRect && (
        <rect x={Math.min(boxRect.x0, boxRect.x1)} y={Math.min(boxRect.y0, boxRect.y1)}
          width={Math.abs(boxRect.x1 - boxRect.x0)} height={Math.abs(boxRect.y1 - boxRect.y0)}
          fill={`${T.accent}22`} stroke={T.accent} strokeDasharray="4 3" />
      )}

      <text x={W - 8} y={height - 6} fill={T.faint} fontSize={fs} textAnchor="end">grid {gridStep} m</text>
    </svg>
  );
  return fill ? <div ref={wrapRef} className="h-full w-full overflow-hidden">{box && svg}</div> : svg;
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}
const round2 = (v: number) => Math.round(v * 100) / 100;
