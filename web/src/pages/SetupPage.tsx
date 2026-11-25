import { ArrowDown, ArrowUp, ArrowUpDown, BookOpen, GripVertical, Maximize, Minus, Plus, Spline, Upload, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import MapView, { computeLayoutBounds, MapBounds } from "../components/MapView";
import { useProject } from "../components/ProjectProvider";
import TheoryDialog from "../components/TheoryDialog";
import VelocityFitter from "../components/VelocityFitter";
import theoryBasics from "virtual:theory-basics";
import { api, Geometry, LineMeta, ProjectState } from "../lib/api";

/** Setup stage: load files, set survey mode, velocity and geometry, order the lines. */
export default function SetupPage() {
  const { project: p, mutate } = useProject();
  const fileRef = useRef<HTMLInputElement>(null);
  const [theory, setTheory] = useState<"velocity" | "twtt" | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<{ file: string; error: string }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [fitOpen, setFitOpen] = useState(false);

  if (!p) return <p className="text-muted">Loading…</p>;

  async function upload(files: FileList | File[]) {
    if (!p || files.length === 0) return;
    setUploading(true);
    try {
      const state = await api.uploadLines(p.id, files);
      setUploadErrors(state._upload.errors);
      await mutate(async () => state);
    } finally {
      setUploading(false);
    }
  }

  const crossGrid = p.survey_mode === "cross_grid";

  return (
    <div className="mx-auto grid max-w-[110rem] grid-cols-1 gap-6 xl:grid-cols-2">
      <div className="min-w-0 space-y-6">
        {/* upload */}
        <div
          className={`panel border-dashed p-6 text-center transition-colors ${dragOver ? "border-accent bg-accent/5" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); upload(Array.from(e.dataTransfer.files)); }}>
          <p className="mb-3 text-sm">Drop GPR files here, with their header files (<b>.DT1</b> + <b>.HD</b>, <b>.RD3</b> + <b>.RAD</b>, <b>.DZT</b>, <b>.SGY</b> ...)</p>
          <button className="btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
            <Upload size={14} />{uploading ? "Reading files…" : "Choose files"}
          </button>
          <input ref={fileRef} type="file" multiple hidden
            onChange={(e) => { if (e.target.files) upload(Array.from(e.target.files)); e.target.value = ""; }} />
          {uploadErrors.map((er) => <p key={er.file} className="mt-2 text-sm text-danger">{er.file}: {er.error}</p>)}
        </div>

        {/* survey mode + velocity */}
        <section className="panel space-y-3 p-4">
          <h2 className="text-base font-semibold">Survey</h2>
          <div className="flex items-center gap-4">
            <span className="label w-32 shrink-0">Survey mode</span>
            <select value={p.survey_mode}
              onChange={(e) => mutate(() => api.patchProject(p.id, { survey_mode: e.target.value as "single" | "cross_grid" }))}>
              <option value="single">Single direction</option>
              <option value="cross_grid">Cross-grid (two perpendicular groups)</option>
            </select>
          </div>
          <div className="flex items-center gap-4">
            <span className="label flex w-32 shrink-0 items-center gap-1">
              Velocity
              <button className="icon-btn" title="What is velocity?" onClick={() => setTheory("velocity")}><BookOpen size={16} /></button>
            </span>
            <input type="number" step={0.001} min={0.02} max={0.3} key={`v${p.velocity_m_per_ns}`} defaultValue={p.velocity_m_per_ns}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (v > 0.01 && v < 0.3 && v !== p.velocity_m_per_ns) mutate(() => api.patchProject(p.id, { velocity_m_per_ns: v }));
              }}
              className="w-28" />
            <span className="text-sm text-muted">m/ns</span>
            <button className="btn" disabled={p.lines.length === 0} onClick={() => setFitOpen(true)}
              title={p.lines.length === 0 ? "Load files first" : "Fit hyperbolas on your radargrams to find the velocity"}>
              <Spline size={14} />Fit on data
            </button>
          </div>
          {p.lines.length > 0 && (
            <div className="flex items-center gap-4">
              <span className="label flex w-32 shrink-0 items-center gap-1">
                Time window, all lines
                <button className="icon-btn" title="What is TWTT?" onClick={() => setTheory("twtt")}><BookOpen size={16} /></button>
              </span>
              <input type="number" step={1} min={1} key={`t${p.lines[0].twtt_ns}`} defaultValue={Math.round(p.lines[0].twtt_ns * 100) / 100}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0 && Math.abs(v - p.lines[0].twtt_ns) > 0.5) mutate(() => api.setTwttAll(p.id, v));
                }} className="w-28" />
              <span className="text-sm text-muted">ns. Replaces the time window from the file headers, for every line.</span>
            </div>
          )}
        </section>

        {/* line table (drag rows / arrows to reorder; order = geometry row index) */}
        {p.lines.length > 0 && <LineTable project={p} crossGrid={crossGrid} mutate={mutate} />}
      </div>

      <div className="min-w-0 space-y-6">
        {(crossGrid ? ["group_1", "group_2"] : ["group_1"]).map((gid) => (
          <GeometryEditor key={gid} gid={gid} geom={p.geometry[gid]}
            label={crossGrid ? (gid === "group_1" ? "Group 1 geometry" : "Group 2 geometry") : "Survey geometry"}
            onPatch={(body) => mutate(() => api.patchGeometry(p.id, gid, body))} />
        ))}
        {p.lines.length > 0 && (
          <section>
            <div className="mb-2 flex items-baseline gap-3">
              <h2 className="text-base font-semibold">Layout preview</h2>
              <span className="text-sm text-muted">Click to enlarge and align origins</span>
            </div>
            <div className="cursor-zoom-in hover:opacity-90" onClick={() => setLayoutOpen(true)}>
              <MapView project={p} height={360} showPicks={false} showUtilities={false} />
            </div>
          </section>
        )}
      </div>

      {theory && (
        <TheoryDialog title={theory === "velocity" ? "Velocity" : "Two-way travel time (TWTT)"}
          source={theoryBasics[theory]} onClose={() => setTheory(null)} />
      )}

      {fitOpen && (
        <VelocityFitter project={p} onClose={() => setFitOpen(false)}
          onUse={async (v) => {
            await mutate(() => api.patchProject(p.id, { velocity_m_per_ns: v }));
            setFitOpen(false);
          }} />
      )}

      {layoutOpen && (
        <LayoutEditor project={p} onClose={() => setLayoutOpen(false)}
          onConfirm={async (offsets) => {
            for (const [gid, o] of Object.entries(offsets)) {
              if (o.dx === 0 && o.dy === 0) continue;
              const geom = p.geometry[gid];
              await mutate(() => api.patchGeometry(p.id, gid, { origin_x: geom.origin_x + o.dx, origin_y: geom.origin_y + o.dy }));
            }
            setLayoutOpen(false);
          }} />
      )}
    </div>
  );
}

/** Line table with reordering: drag a row (live preview of the new order,
 * committed on release), nudge with the arrow buttons, or flip a whole group.
 * Line order is the geometry row index, so picks move with it. */
function LineTable({ project: p, crossGrid, mutate }: {
  project: ProjectState;
  crossGrid: boolean;
  mutate: (fn: () => Promise<ProjectState>) => Promise<unknown>;
}) {
  const [dragLineId, setDragLineId] = useState<string | null>(null);
  const [previewIds, setPreviewIds] = useState<string[] | null>(null);
  const previewRef = useRef<string[] | null>(null);

  const byId = useMemo(() => new Map(p.lines.map((l) => [l.id, l])), [p.lines]);
  const baseIds = useMemo(() => p.lines.map((l) => l.id), [p.lines]);
  const shownIds = previewIds ?? baseIds;

  function commitOrder(order: string[]) {
    if (order.every((id, i) => id === baseIds[i])) return;
    mutate(() => api.reorderLines(p.id, order));
  }
  function dragStart(id: string) {
    setDragLineId(id);
    previewRef.current = baseIds;
    setPreviewIds(baseIds);
  }
  function dragOverRow(idx: number) {
    if (!dragLineId) return;
    const cur = previewRef.current ?? baseIds;
    const from = cur.indexOf(dragLineId);
    if (from === -1 || from === idx) return;
    const next = cur.slice();
    next.splice(idx, 0, ...next.splice(from, 1));
    previewRef.current = next;
    setPreviewIds(next);
  }
  function dragEnd() {
    const final = previewRef.current;
    setDragLineId(null); setPreviewIds(null); previewRef.current = null;
    if (final) commitOrder(final);
  }
  function nudge(idx: number, dir: -1 | 1) {
    const j = idx + dir;
    if (j < 0 || j >= baseIds.length) return;
    const next = baseIds.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    commitOrder(next);
  }
  function flipGroup(gid: "group_1" | "group_2") {
    const ids = p.lines.filter((l) => !crossGrid || l.group_id === gid).map((l) => l.id);
    mutate(() => api.reorderLines(p.id, ids.reverse()));
  }

  return (
    <section className="panel overflow-x-auto p-4">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-base font-semibold">Lines</h2>
        <span className="text-sm text-muted">
          {crossGrid ? "Line 1 of each group starts at the group origin." : "Line 1 starts at the origin."}
        </span>
        <span className="ml-auto flex gap-1.5">
          {crossGrid ? (
            <>
              <button className="btn" title="Reverse Group 1 line order" onClick={() => flipGroup("group_1")}><ArrowUpDown size={14} />Flip G1</button>
              <button className="btn" title="Reverse Group 2 line order" onClick={() => flipGroup("group_2")}><ArrowUpDown size={14} />Flip G2</button>
            </>
          ) : (
            <button className="btn" title="Reverse the line order" onClick={() => flipGroup("group_1")}><ArrowUpDown size={14} />Flip order</button>
          )}
        </span>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-sm text-muted">
          <tr>
            <th className="w-14 py-1 pr-2">#</th><th>File</th><th>Traces</th><th>Samples</th>
            {crossGrid && <th>Group</th>}
            <th className="w-28"></th>
          </tr>
        </thead>
        <tbody>
          {shownIds.map((id, i) => {
            const l = byId.get(id) as LineMeta | undefined;
            if (!l) return null;
            return (
              <tr key={l.id} className={`border-t border-line ${dragLineId === l.id ? "bg-accent/5 opacity-60" : ""}`}
                draggable
                onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.id); dragStart(l.id); }}
                onDragOver={(e) => { e.preventDefault(); dragOverRow(i); }}
                onDrop={(e) => e.preventDefault()}
                onDragEnd={dragEnd}>
                <td className="cursor-grab py-1.5 pr-2 text-muted active:cursor-grabbing" title="Drag to reorder">
                  <span className="inline-flex items-center gap-0.5"><GripVertical size={14} className="text-faint" />{i + 1}</span>
                </td>
                <td className="font-mono text-sm">{l.name}</td>
                <td>{l.n_traces}</td>
                <td>{l.n_samples}</td>
                {crossGrid && (
                  <td>
                    <div className="inline-flex overflow-hidden rounded border border-line">
                      {(["group_1", "group_2"] as const).map((g) => (
                        <button key={g}
                          className={`px-2.5 py-1 text-sm transition-colors ${
                            l.group_id === g
                              ? g === "group_1" ? "bg-accent text-accent-ink" : "bg-ember text-accent-ink"
                              : "text-muted hover:bg-hover"}`}
                          onClick={() => l.group_id !== g && mutate(() => api.patchLine(l.id, { group_id: g }))}>
                          G{g === "group_1" ? 1 : 2}
                        </button>
                      ))}
                    </div>
                  </td>
                )}
                <td className="text-right whitespace-nowrap">
                  <button className="icon-btn" disabled={i === 0} title="Move up" onClick={() => nudge(i, -1)}><ArrowUp size={16} /></button>
                  <button className="icon-btn" disabled={i === shownIds.length - 1} title="Move down" onClick={() => nudge(i, 1)}><ArrowDown size={16} /></button>
                  <button className="icon-btn hover:text-danger" title="Remove line" onClick={() => confirm(`Remove ${l.name}?`) && mutate(() => api.deleteLine(l.id))}><X size={16} /></button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function zoomBounds(b: MapBounds, f: number): MapBounds {
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const hx = Math.max(((b.maxX - b.minX) / 2) * f, 0.25);
  const hy = Math.max(((b.maxY - b.minY) / 2) * f, 0.25);
  return { minX: cx - hx, maxX: cx + hx, minY: cy - hy, maxY: cy + hy };
}

/** Full-screen layout editor: drag any line of a group to translate that
 * whole group; Confirm writes the accumulated offset into the group origins.
 * Dragged origins snap to a grid at the group 1 line spacing, the view zooms
 * with the wheel/buttons, and the site 0-axes are highlighted. */
function LayoutEditor({ project: p, onClose, onConfirm }: {
  project: ProjectState;
  onClose: () => void;
  onConfirm: (offsets: Record<string, { dx: number; dy: number }>) => void;
}) {
  const [offsets, setOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [snap, setSnap] = useState(true);
  // Bounds frozen at open time so the view doesn't rescale mid-drag.
  const initialBounds = useMemo(() => computeLayoutBounds(p), [p]);
  const [bounds, setBounds] = useState<MapBounds>(initialBounds);
  const wheelBound = useRef<HTMLDivElement | null>(null);

  const refGeom = p.geometry.group_1;
  const pitch = refGeom?.line_spacing_m || 0.5;

  // wheel zoom needs a non-passive native listener to preventDefault
  function onWheelCapture(el: HTMLDivElement | null) {
    if (!el || wheelBound.current === el) return;
    wheelBound.current = el;
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      setBounds((b) => zoomBounds(b, e.deltaY > 0 ? 1.25 : 0.8));
    }, { passive: false });
  }

  /** Raw drag offset → effective offset (snapped to the group-1-anchored grid). */
  function effOffset(gid: string): { dx: number; dy: number } {
    const raw = offsets[gid];
    if (!raw) return { dx: 0, dy: 0 };
    const g = p.geometry[gid];
    if (!snap || !refGeom || !g) return raw;
    return {
      dx: Math.round((g.origin_x + raw.dx - refGeom.origin_x) / pitch) * pitch + refGeom.origin_x - g.origin_x,
      dy: Math.round((g.origin_y + raw.dy - refGeom.origin_y) / pitch) * pitch + refGeom.origin_y - g.origin_y,
    };
  }

  const shifted: ProjectState = {
    ...p,
    geometry: Object.fromEntries(Object.entries(p.geometry).map(([gid, g]) => {
      const e = effOffset(gid);
      return [gid, { ...g, origin_x: g.origin_x + e.dx, origin_y: g.origin_y + e.dy }];
    })),
  };

  const dirty = Object.values(offsets).some((o) => o.dx !== 0 || o.dy !== 0);
  const gids = Object.keys(offsets).filter((gid) => {
    const e = effOffset(gid);
    return e.dx !== 0 || e.dy !== 0;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onClick={onClose}>
      <div className="panel w-[min(92vw,75rem)] space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-base font-semibold">Align group origins</span>
          <span className="text-sm text-muted">Drag a line to move its whole group. Scroll to zoom. Changes apply on Confirm.</span>
          <label className="flex items-center gap-1.5 text-sm text-muted">
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
            Snap to {pitch} m grid
          </label>
          <span className="flex gap-1">
            <button className="icon-btn" title="Zoom in" onClick={() => setBounds((b) => zoomBounds(b, 0.8))}><Plus size={16} /></button>
            <button className="icon-btn" title="Zoom out" onClick={() => setBounds((b) => zoomBounds(b, 1.25))}><Minus size={16} /></button>
            <button className="icon-btn" title="Reset view" onClick={() => setBounds(initialBounds)}><Maximize size={16} /></button>
          </span>
          <span className="ml-auto flex gap-3 font-mono text-sm text-muted">
            {gids.map((gid) => {
              const o = effOffset(gid);
              return <span key={gid}>{gid === "group_1" ? "G1" : "G2"} moved {o.dx.toFixed(2)} m, {o.dy.toFixed(2)} m</span>;
            })}
          </span>
        </div>
        <div ref={onWheelCapture}>
          <MapView project={shifted} height={560} showPicks={false} showUtilities={false} boundsOverride={bounds}
            snapGrid={snap && refGeom ? { pitch, originX: refGeom.origin_x, originY: refGeom.origin_y } : undefined}
            onGroupMove={(gid, dx, dy) =>
              setOffsets((prev) => {
                const o = prev[gid] ?? { dx: 0, dy: 0 };
                return { ...prev, [gid]: { dx: o.dx + dx, dy: o.dy + dy } };
              })} />
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!dirty} onClick={() => setOffsets({})}>Reset</button>
          <button className="btn btn-primary" disabled={!dirty}
            onClick={() => onConfirm(Object.fromEntries(Object.keys(offsets).map((gid) => [gid, effOffset(gid)])))}>
            Confirm origins
          </button>
        </div>
      </div>
    </div>
  );
}

function GeometryEditor({ gid, geom, label, onPatch }: {
  gid: string;
  geom: Geometry | undefined;
  label: string;
  onPatch: (b: Partial<Geometry>) => void;
}) {
  if (!geom) return null;
  const num = (key: keyof Geometry, lab: string, step: number, unit = "m", title?: string) => (
    <label className="block" title={title}>
      <span className="label">{lab}</span>
      <div className="mt-1 flex items-center gap-1.5">
        <input type="number" step={step} defaultValue={geom[key] as number} key={`${gid}-${key}-${geom[key]}`} className="w-full"
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (v !== geom[key]) onPatch({ [key]: v });
          }} />
        <span className="w-5 text-sm text-muted">{unit}</span>
      </div>
    </label>
  );
  return (
    <section className="panel p-4">
      <h2 className="mb-3 text-base font-semibold">{label}</h2>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {num("origin_x", "Origin X", 0.1)}
        {num("origin_y", "Origin Y", 0.1)}
        {num("azimuth_deg", "Azimuth", 1, "°", "Direction of the lines, in degrees clockwise from +Y (north).")}
        {num("line_spacing_m", "Line spacing", 0.05)}
        {num("trace_spacing_m", "Trace spacing", 0.005)}
        <label className="flex items-end gap-2 pb-1.5">
          <input type="checkbox" checked={geom.snake} onChange={(e) => onPatch({ snake: e.target.checked })} />
          <span className="text-sm">Zig-zag: every second line recorded in the opposite direction</span>
        </label>
      </div>
    </section>
  );
}
