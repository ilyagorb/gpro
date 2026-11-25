import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BoxSelect, Expand, GripHorizontal, Maximize2, Minimize2, Plus, RotateCcw, Trash2 } from "lucide-react";
import MapView, { groupLines } from "../components/MapView";
import { useProject } from "../components/ProjectProvider";
import type { BScanSettings, SavedCamera } from "../components/Map3D";
import { api, Pick } from "../lib/api";
import type { ColormapName } from "../lib/colormaps";
import { readStored, usePersistentState, writeStored } from "../lib/persist";
import { GROUP_COLORS, T } from "../lib/theme";

// three.js is large: load the 3D view only when it is opened
const Map3D = lazy(() => import("../components/Map3D"));

type View = "2d" | "3d";
type MapSize = "fit" | number; // a number is a height in px set by dragging the edge

const MIN_PX = 240;
const MAX_PX = 4000;

const B_DEFAULT: BScanSettings & { zEx: number } = {
  on: false, pos: { group_1: 0, group_2: 0 }, interp: false, opacity: 0.85, colormap: "gray", zEx: 3,
};
const COLORMAPS_SHOWN: ColormapName[] = ["gray", "bone", "seismic", "viridis"];

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export default function MapPage() {
  const { project: p, reload } = useProject();
  const pid = p?.id ?? "none";
  const [activeUtil, setActiveUtil] = useState<string | null>(null);

  // everything below is remembered per project
  const [viewRaw, setView] = usePersistentState<View>(`gpro.map.${pid}.view`, "2d");
  const [sizeRaw, setSize] = usePersistentState<MapSize>(`gpro.map.${pid}.size`, "fit");
  const [showPicks, setShowPicks] = usePersistentState(`gpro.map.${pid}.picks`, true);
  const [showUtilities, setShowUtilities] = usePersistentState(`gpro.map.${pid}.utilities`, true);
  const [bsRaw, setBs] = usePersistentState<Partial<typeof B_DEFAULT>>(`gpro.map.${pid}.bscan`, B_DEFAULT);

  const view: View = viewRaw === "3d" ? "3d" : "2d";
  // anything stored that is not a usable height means "fit"
  const size: MapSize = typeof sizeRaw === "number" && Number.isFinite(sizeRaw)
    ? Math.min(Math.max(sizeRaw, MIN_PX), MAX_PX) : "fit";
  const bs = {
    on: bsRaw.on === true,
    pos: { ...B_DEFAULT.pos, ...(bsRaw.pos ?? {}) },
    interp: bsRaw.interp === true,
    opacity: num(bsRaw.opacity, B_DEFAULT.opacity),
    colormap: COLORMAPS_SHOWN.includes(bsRaw.colormap as ColormapName) ? (bsRaw.colormap as ColormapName) : B_DEFAULT.colormap,
    zEx: num(bsRaw.zEx, B_DEFAULT.zEx),
  };
  const patchBs = (patch: Partial<typeof B_DEFAULT>) => setBs((prev) => ({ ...prev, ...patch }));

  // 3D camera: read once per project, written (debounced by Map3D) without re-rendering the page
  const camKey = `gpro.map.${pid}.camera`;
  const initialCamera = useMemo(() => readStored<SavedCamera | null>(camKey, null), [camKey]);
  const saveCamera = useCallback((c: SavedCamera) => writeStored(camKey, c), [camKey]);
  const [resetSignal, setResetSignal] = useState(0);

  // ---- map size: fit to screen, drag the bottom edge, fullscreen ----
  const sectionRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [fitPx, setFitPx] = useState(600);
  const [dragPx, setDragPx] = useState<number | null>(null);
  const [isFs, setIsFs] = useState(false);

  const measureFit = useCallback(() => {
    const el = frameRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    setFitPx(Math.max(360, Math.round(window.innerHeight - top - 16)));
  }, []);
  useLayoutEffect(measureFit, [measureFit, view, p === null]);
  useEffect(() => {
    window.addEventListener("resize", measureFit);
    const ro = new ResizeObserver(measureFit); // the toolbar changes height when it wraps or opens B-scan options
    if (toolbarRef.current) ro.observe(toolbarRef.current);
    return () => { window.removeEventListener("resize", measureFit); ro.disconnect(); };
  }, [measureFit, p === null]);
  useEffect(() => {
    const onFs = () => setIsFs(document.fullscreenElement === sectionRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void sectionRef.current?.requestFullscreen?.().catch(() => undefined);
  }

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = frameRef.current?.offsetHeight ?? fitPx;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const clamp = (ev: PointerEvent) => Math.round(Math.min(Math.max(startH + ev.clientY - startY, MIN_PX), MAX_PX));
    const move = (ev: PointerEvent) => setDragPx(clamp(ev));
    const up = (ev: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      setSize(clamp(ev));
      setDragPx(null);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  const frameStyle: React.CSSProperties = isFs ? { flex: "1 1 0", minHeight: 0 }
    : dragPx !== null ? { height: dragPx }
    : size === "fit" ? { height: fitPx }
    : { height: size };

  const utilOfPick = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of p?.utilities ?? []) for (const pickId of u.pick_ids) m.set(pickId, u.id);
    return m;
  }, [p?.utilities]);

  const stats = useMemo(() => {
    if (!p) return [];
    const pickById = new Map(p.picks.map((pk) => [pk.id, pk]));
    return p.utilities.map((u) => {
      const pts = u.pick_ids.map((id) => pickById.get(id)).filter(Boolean);
      const depths = pts.map((pk) => Math.abs(pk!.z));
      let length = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!, b = pts[i]!;
        length += Math.hypot(b.x - a.x, b.y - a.y);
      }
      return {
        ...u, n: pts.length, length,
        minD: depths.length ? Math.min(...depths) : null,
        maxD: depths.length ? Math.max(...depths) : null,
        meanD: depths.length ? depths.reduce((s, d) => s + d, 0) / depths.length : null,
      };
    });
  }, [p]);

  if (!p) return <p className="text-muted">Loading…</p>;

  const active = p.utilities.find((u) => u.id === activeUtil) ?? null;
  const selected = new Set(active?.pick_ids ?? []);
  const groups = p.survey_mode === "cross_grid" ? ["group_1", "group_2"] : ["group_1"];

  async function newUtility() {
    if (!p) return;
    const u = await api.createUtility(p.id, {});
    setActiveUtil(u.id);
    await reload();
  }

  async function togglePick(pk: Pick) {
    if (!active) return;
    const owner = utilOfPick.get(pk.id);
    if (owner && owner !== active.id) return; // belongs to another utility
    const ids = selected.has(pk.id) ? active.pick_ids.filter((id) => id !== pk.id) : [...active.pick_ids, pk.id]; // order = click order
    await api.patchUtility(active.id, { pick_ids: ids });
    await reload();
  }

  /** Box selection adds every free pick in the box to the active utility. */
  async function addBoxPicks(ids: string[]) {
    if (!active) return;
    const addable = ids.filter((id) => {
      const owner = utilOfPick.get(id);
      return (!owner || owner === active.id) && !selected.has(id);
    });
    if (addable.length === 0) return;
    await api.patchUtility(active.id, { pick_ids: [...active.pick_ids, ...addable] });
    await reload();
  }

  const mapProps = {
    project: p, showPicks, showUtilities, selectedPickIds: selected,
    onPickClick: active ? togglePick : undefined, onBoxSelect: active ? addBoxPicks : undefined,
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-5">
        <div className="w-72 shrink-0 space-y-3">
          <button className="btn btn-primary w-full" onClick={newUtility}><Plus size={16} />New utility</button>
          <div className="space-y-2">
            {p.utilities.map((u) => {
              const isActive = u.id === activeUtil;
              const depths = u.pick_ids.map((pickId) => p.picks.find((pk) => pk.id === pickId)).filter(Boolean).map((pk) => Math.abs(pk!.z));
              const meanDepth = depths.length ? (depths.reduce((a, b) => a + b, 0) / depths.length).toFixed(2) : null;
              return (
                <div key={u.id} className={`panel cursor-pointer p-3 ${isActive ? "border-accent" : ""}`}
                  onClick={() => setActiveUtil(isActive ? null : u.id)}>
                  <div className="flex items-center gap-2">
                    <input type="color" value={u.color} onClick={(e) => e.stopPropagation()}
                      onChange={(e) => api.patchUtility(u.id, { color: e.target.value }).then(reload)}
                      className="h-7 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent" />
                    <input type="text" defaultValue={u.name} onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => e.target.value !== u.name && api.patchUtility(u.id, { name: e.target.value }).then(reload)}
                      className="min-w-0 flex-1 !border-0 !bg-transparent !px-0 text-base font-medium" />
                    <button className="icon-btn hover:!text-danger" title="Delete utility"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Delete ${u.name}? Its picks are kept.`))
                          api.deleteUtility(u.id).then(() => {
                            if (activeUtil === u.id) setActiveUtil(null);
                            reload();
                          });
                      }}><Trash2 size={16} /></button>
                  </div>
                  <div className="mt-1 text-sm text-muted">
                    {u.pick_ids.length} pick{u.pick_ids.length === 1 ? "" : "s"}
                    {meanDepth && `, mean depth ${meanDepth} m`}
                  </div>
                  {isActive && <div className="mt-0.5 text-sm text-accent">Click picks to add or remove them.</div>}
                </div>
              );
            })}
            {p.utilities.length === 0 && (
              <p className="text-sm text-muted">Add a utility, then click its picks on the map in the order it runs.</p>
            )}
          </div>
          <div className="panel space-y-1.5 p-3 text-sm text-muted">
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 shrink-0 rounded-full border-2" style={{ borderColor: T.pick }} />Unassigned pick
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: active?.color ?? T.accent }} />In a utility
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 shrink-0 rounded-full border-2" style={{ background: active?.color ?? T.accent, borderColor: T.ink }} />In the active utility
            </div>
            {active && (
              <div className="flex items-center gap-2 pt-0.5">
                <BoxSelect size={16} className="shrink-0" />{view === "3d" ? "Shift+drag a box to add picks" : "Drag a box to add picks"}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div ref={sectionRef} className={isFs ? "flex h-screen flex-col gap-2 bg-bg p-3" : "space-y-2"}>
            <div ref={toolbarRef} className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <Seg label="View" value={view} onChange={setView} options={[{ v: "2d", t: "2D" }, { v: "3d", t: "3D" }]} />
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={showPicks} onChange={(e) => setShowPicks(e.target.checked)} />
                  Picks
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={showUtilities} onChange={(e) => setShowUtilities(e.target.checked)} />
                  Utilities
                </label>
                <span className="ml-auto text-muted">
                  {active ? `Adding picks to ${active.name}` : "Select a utility to connect picks"}
                </span>
                {view === "3d" && (
                  <button className="icon-btn" title="Reset view" onClick={() => setResetSignal((n) => n + 1)}><RotateCcw size={18} /></button>
                )}
                <button className="icon-btn" title={isFs ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
                  {isFs ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              </div>

              {view === "3d" && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={bs.on} onChange={(e) => patchBs({ on: e.target.checked })} />
                    Radargrams
                  </label>
                  <label className="flex items-center gap-2">
                    Depth scale ×
                    <input type="range" className="w-28" min={1} max={10} step={0.5} value={bs.zEx}
                      onChange={(e) => patchBs({ zEx: Number(e.target.value) })} />
                    <span className="w-8 font-mono">{bs.zEx}</span>
                  </label>
                  <span className="text-muted">
                    Drag: rotate. Wheel: zoom. Right-drag: pan.{bs.on && " Drag a radargram to move it, Esc to cancel."}
                  </span>
                </div>
              )}
              {view === "3d" && bs.on && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  {groups.map((gid) => {
                    const n = groupLines(p, gid).length;
                    if (n === 0) return null;
                    const cur = Math.min(bs.pos[gid] ?? 0, n - 1);
                    return (
                      <label key={gid} className="flex items-center gap-2">
                        <span className="inline-block h-3 w-3 rounded-full" style={{ background: GROUP_COLORS[gid] }} />
                        {gid === "group_1" ? "Group 1" : "Group 2"}
                        <input type="range" className="w-32" min={0} max={Math.max(n - 1, 0)} step={bs.interp ? 0.05 : 1} value={cur}
                          onChange={(e) => patchBs({ pos: { ...bs.pos, [gid]: Number(e.target.value) } })} />
                        <span className="w-12 font-mono">{bs.interp ? (cur + 1).toFixed(2) : `${Math.round(cur) + 1}/${n}`}</span>
                      </label>
                    );
                  })}
                  <label className="flex items-center gap-1.5" title="Blend neighbouring lines">
                    <input type="checkbox" checked={bs.interp} onChange={(e) => patchBs(e.target.checked ? { interp: true } : {
                        interp: false,
                        pos: Object.fromEntries(Object.entries(bs.pos).map(([g, v]) => [g, Math.round(v)])),
                      })} />
                    Interpolate
                  </label>
                  <label className="flex items-center gap-2">
                    Opacity
                    <input type="range" className="w-24" min={0.3} max={1} step={0.05} value={bs.opacity}
                      onChange={(e) => patchBs({ opacity: Number(e.target.value) })} />
                  </label>
                  <select value={bs.colormap} onChange={(e) => patchBs({ colormap: e.target.value as ColormapName })}>
                    {COLORMAPS_SHOWN.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              )}
            </div>

            <div ref={frameRef} className="panel relative overflow-hidden" style={frameStyle}>
              {view === "2d" ? (
                <MapView {...mapProps} fill />
              ) : (
                <Suspense fallback={<p className="p-4 text-sm text-muted">Loading 3D view…</p>}>
                  <Map3D key={p.id} {...mapProps} zEx={bs.zEx} bscan={bs}
                    onBsPos={(gid, v) => setBs((prev) => ({ ...prev, pos: { ...B_DEFAULT.pos, ...(prev.pos ?? {}), [gid]: v } }))}
                    initialCamera={initialCamera} onCameraChange={saveCamera} resetSignal={resetSignal} />
                </Suspense>
              )}
              {!isFs && (
                <button className="icon-btn absolute top-2 right-2 z-10 border border-line bg-panel/85 backdrop-blur-sm"
                  title="Fit to screen" aria-label="Fit to screen" onClick={() => setSize("fit")}>
                  <Expand size={16} />
                </button>
              )}
              {!isFs && (
                <div className="absolute inset-x-0 bottom-0 flex h-3 cursor-row-resize touch-none items-end justify-center text-faint hover:text-accent"
                  title="Drag to resize" onPointerDown={startResize}>
                  <GripHorizontal size={16} className="-mb-0.5" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {stats.length > 0 && (
        <div className="panel overflow-x-auto p-3">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted">
              <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:font-medium">
                <th className="text-left">Utility</th>
                <th className="text-right">Picks</th>
                <th className="text-right">Length (m)</th>
                <th className="text-right">Min depth (m)</th>
                <th className="text-right">Mean depth (m)</th>
                <th className="text-right">Max depth (m)</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.id} className="border-t border-line [&>td]:px-3 [&>td]:py-2 [&>td:not(:first-child)]:text-right">
                  <td>
                    <span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: s.color }} />
                    {s.name}
                  </td>
                  <td>{s.n}</td>
                  <td>{s.length.toFixed(2)}</td>
                  <td>{s.minD?.toFixed(2) ?? "-"}</td>
                  <td>{s.meanD?.toFixed(2) ?? "-"}</td>
                  <td>{s.maxD?.toFixed(2) ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {p.utilities.length > 0 && <DepthProfile />}
    </div>
  );
}

/** Small segmented button group. */
function Seg<V extends string>({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { v: V; t: string }[];
  onChange: (v: V) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded border border-line">
      {options.map((o) => (
        <button key={o.v} aria-pressed={value === o.v}
          className={`px-3 py-1 text-sm ${value === o.v ? "bg-accent font-medium text-accent-ink" : "text-muted hover:bg-hover"}`}
          onClick={() => onChange(o.v)}>
          {o.t}
        </button>
      ))}
    </div>
  );
}

/** A round step (1, 2, 5 x 10^n) that gives about `n` ticks over `range`. */
function niceStep(range: number, n: number) {
  const raw = range / n;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}
const tickText = (v: number, step: number) => v.toFixed(step < 1 ? (step < 0.1 ? 2 : 1) : 0);

/** Side view: depth of every utility along its own chainage. Drawn at the real
 *  pixel width of the panel so the text keeps its size. */
function DepthProfile() {
  const { project: p } = useProject();
  const boxRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState<{ w: number; h: number; rem: number } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setDims((d) => (d && d.w === w && d.h === h && d.rem === rem ? d : { w, h, rem }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const profiles = useMemo(() => {
    if (!p) return [];
    const pickById = new Map(p.picks.map((pk) => [pk.id, pk]));
    return p.utilities.map((u) => {
      const pts = u.pick_ids.map((id) => pickById.get(id)).filter(Boolean);
      let s = 0;
      const chain = pts.map((pk, i) => {
        if (i > 0) {
          const a = pts[i - 1]!;
          s += Math.hypot(pk!.x - a.x, pk!.y - a.y);
        }
        return { s, d: Math.abs(pk!.z) };
      });
      return { id: u.id, color: u.color, name: u.name, chain };
    }).filter((pr) => pr.chain.length >= 2);
  }, [p]);

  if (profiles.length === 0) return null;

  const maxS = Math.max(...profiles.flatMap((pr) => pr.chain.map((c) => c.s)), 1);
  const maxD = Math.max(...profiles.flatMap((pr) => pr.chain.map((c) => c.d)), 0.1);
  const dStep = niceStep(maxD, 5);
  const dMax = Math.ceil(maxD / dStep - 1e-9) * dStep;
  const sStep = niceStep(maxS, 8);
  const sMax = Math.ceil(maxS / sStep - 1e-9) * sStep;
  const dTicks: number[] = [], sTicks: number[] = [];
  for (let v = 0; v <= dMax + 1e-9; v += dStep) dTicks.push(v);
  for (let v = 0; v <= sMax + 1e-9; v += sStep) sTicks.push(v);

  const rem = dims?.rem ?? 16;
  const W = dims?.w ?? 0, H = dims?.h ?? 0;
  const mL = 3.6 * rem, mR = 1 * rem, mT = 0.9 * rem, mB = 3 * rem;
  const X = (s: number) => mL + (s / sMax) * (W - mL - mR);
  const Y = (d: number) => mT + (d / dMax) * (H - mT - mB);
  const fs = 0.8125 * rem;

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="label">Depth profile</div>
        {profiles.map((pr) => (
          <span key={pr.id} className="flex items-center gap-1.5 text-sm text-muted">
            <span className="inline-block h-3 w-3 rounded-full" style={{ background: pr.color }} />{pr.name}
          </span>
        ))}
      </div>
      <div ref={boxRef} className="panel h-72 w-full overflow-hidden" style={{ background: T.well }}>
        {W > 0 && (
          <svg width={W} height={H} className="block">
            {dTicks.map((d) => (
              <g key={`d${d}`}>
                <line x1={mL} x2={W - mR} y1={Y(d)} y2={Y(d)} stroke={T.line} />
                <text x={mL - 6} y={Y(d) + fs * 0.35} fill={T.muted} fontSize={fs} textAnchor="end">{tickText(d, dStep)}</text>
              </g>
            ))}
            {sTicks.map((s) => (
              <g key={`s${s}`}>
                <line x1={X(s)} x2={X(s)} y1={mT} y2={H - mB} stroke={T.line} strokeDasharray="2 4" />
                <text x={X(s)} y={H - mB + fs * 1.4} fill={T.muted} fontSize={fs} textAnchor="middle">{tickText(s, sStep)}</text>
              </g>
            ))}
            <line x1={mL} x2={mL} y1={mT} y2={H - mB} stroke={T.faint} />
            <line x1={mL} x2={W - mR} y1={mT} y2={mT} stroke={T.faint} />
            {profiles.map((pr) => (
              <g key={pr.id}>
                <polyline fill="none" stroke={pr.color} strokeWidth={2} strokeLinejoin="round"
                  points={pr.chain.map((c) => `${X(c.s)},${Y(c.d)}`).join(" ")} />
                {pr.chain.map((c, i) => (
                  <circle key={i} cx={X(c.s)} cy={Y(c.d)} r={3.5} fill={pr.color}>
                    <title>{`${pr.name}: ${c.d.toFixed(2)} m deep at ${c.s.toFixed(1)} m`}</title>
                  </circle>
                ))}
              </g>
            ))}
            <text x={(mL + W - mR) / 2} y={H - fs * 0.4} fill={T.soft} fontSize={fs} textAnchor="middle">Distance along utility (m)</text>
            <text transform={`translate(${fs} ${(mT + H - mB) / 2}) rotate(-90)`} fill={T.soft} fontSize={fs} textAnchor="middle">Depth (m)</text>
          </svg>
        )}
      </div>
    </div>
  );
}
