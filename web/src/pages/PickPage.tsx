import { Expand, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResizeCorner } from "../components/FloatingPanel";
import LineBrowser from "../components/LineBrowser";
import { groupLines } from "../components/MapView";
import { useProject } from "../components/ProjectProvider";
import RadargramCanvas, { PickMarker } from "../components/RadargramCanvas";
import TraceView from "../components/TraceView";
import { api, errorMessage, Radargram } from "../lib/api";
import { ColormapName } from "../lib/colormaps";
import { usePersistentState } from "../lib/persist";
import { T } from "../lib/theme";

type GroupId = "group_1" | "group_2";

/** Radargram size: "fit" follows the window; a size in px is set by dragging
 *  the bottom-right corner. */
type GramSize = "fit" | { w: number; h: number };
const MIN_W = 320;
const MIN_H = 200;
const MAX_H = 2400;

const isSize = (v: unknown): v is { w: number; h: number } =>
  typeof v === "object" && v !== null
  && Number.isFinite((v as { w?: unknown }).w) && Number.isFinite((v as { h?: unknown }).h);

/** Radargram height that fits the window: about 45% of it, within limits. */
function useFitHeight() {
  const calc = () => Math.round(Math.min(640, Math.max(280, window.innerHeight * 0.45)));
  const [h, setH] = useState(calc);
  useEffect(() => {
    const on = () => setH(calc());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return h;
}

export default function PickPage() {
  const { project: p, reload, mutate } = useProject();
  const pid = p?.id ?? "none";
  const [gid, setGid] = usePersistentState<GroupId>(`gpro.pick.${pid}.group`, "group_1");
  const [lineId, setLineId] = usePersistentState<string | null>(`gpro.pick.${pid}.line`, null);
  const [previewLineId, setPreviewLineId] = useState<string | null>(null);
  const [gram, setGram] = useState<Radargram | null>(null);
  const [rawGram, setRawGram] = useState<Radargram | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [colormap, setColormap] = usePersistentState<ColormapName>("gpro.pick.colormap", "gray");
  const [clipPct, setClipPct] = usePersistentState("gpro.pick.clip", 99);
  const [depthAxis, setDepthAxis] = usePersistentState("gpro.pick.depthAxis", false);
  // "fit" follows the window; a number is a height in px set by dragging
  const [sizeRaw, setSize] = usePersistentState<GramSize>("gpro.pick.size", "fit");
  const [dragSize, setDragSize] = useState<{ w: number; h: number } | null>(null);
  const gramBoxRef = useRef<HTMLDivElement>(null);
  const fitHeight = useFitHeight();
  const customSize = isSize(sizeRaw);
  // null: fill the column's width, height from the window
  const size = dragSize ?? (customSize ? { w: Math.max(sizeRaw.w, MIN_W), h: Math.min(Math.max(sizeRaw.h, MIN_H), MAX_H) } : null);
  const gramHeight = size?.h ?? fitHeight;
  // shared with the Process page: the same section, the same preference
  const [gridX, setGridX] = useState(() => localStorage.getItem("gpro.showGridX") !== "0");
  const [gridY, setGridY] = useState(() => localStorage.getItem("gpro.showGridY") !== "0");
  function toggleGrid(axis: "X" | "Y", v: boolean) {
    localStorage.setItem(`gpro.showGrid${axis}`, v ? "1" : "0");
    (axis === "X" ? setGridX : setGridY)(v);
  }
  const [selectedPick, setSelectedPick] = useState<string | null>(null);
  const [traceIdx, setTraceIdx] = useState<number | null>(null);

  const crossGrid = p?.survey_mode === "cross_grid";
  const lines = useMemo(() => (p ? groupLines(p, gid) : []), [p, gid]);
  const line = lines.find((l) => l.id === lineId) ?? lines[0] ?? null;
  const previewing = previewLineId !== null && previewLineId !== line?.id;
  const shown = (previewing ? lines.find((l) => l.id === previewLineId) : null) ?? line;
  const shownId = shown?.id;

  const fetchGram = useCallback(async () => {
    if (!shownId) return;
    try {
      const [proc, raw] = await Promise.all([
        api.fetchRadargram(shownId, { processed: true, clipPct }),
        api.fetchRadargram(shownId, { processed: false, clipPct }),
      ]);
      setGram(proc); setRawGram(raw); setFailure(null);
    } catch (e) {
      setFailure(errorMessage(e));
    }
  }, [shownId, clipPct]);
  useEffect(() => { fetchGram(); }, [fetchGram]);

  const utilOfPick = useMemo(() => {
    const m = new Map<string, { color: string; name: string }>();
    for (const u of p?.utilities ?? []) for (const pid of u.pick_ids) m.set(pid, u);
    return m;
  }, [p?.utilities]);

  const linePicks: PickMarker[] = useMemo(() =>
    (p?.picks ?? [])
      .filter((pk) => pk.line_id === shownId)
      .map((pk) => ({
        id: pk.id, trace_idx: pk.trace_idx, time_ns: pk.time_ns,
        color: utilOfPick.get(pk.id)?.color ?? T.pick,
        selected: pk.id === selectedPick,
      })), [p?.picks, shownId, utilOfPick, selectedPick]);

  // hover updates throttled to whole traces to keep re-renders cheap
  const lastTrace = useRef<number | null>(null);
  const onCursor = useCallback((c: { trace: number; time: number } | null) => {
    const t = c ? Math.round(c.trace) : null;
    if (t !== lastTrace.current) {
      lastTrace.current = t;
      if (t !== null) setTraceIdx(t); // keep last trace when cursor leaves
    }
  }, []);

  /** Drag the bottom-right corner: width and height follow the pointer. */
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const box = gramBoxRef.current;
    const startX = e.clientX, startY = e.clientY;
    const startW = box?.offsetWidth ?? 800, startH = gramHeight;
    const maxW = box?.parentElement?.clientWidth ?? startW;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const sizeAt = (ev: PointerEvent) => ({
      w: Math.round(Math.min(Math.max(startW + ev.clientX - startX, MIN_W), maxW)),
      h: Math.round(Math.min(Math.max(startH + ev.clientY - startY, MIN_H), MAX_H)),
    });
    const move = (ev: PointerEvent) => setDragSize(sizeAt(ev));
    const up = (ev: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      if (ev.clientX !== startX || ev.clientY !== startY) setSize(sizeAt(ev));
      setDragSize(null);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  async function addPick(traceIdx: number, timeNs: number) {
    if (!p || !line || previewing) return;
    await api.createPick(p.id, { line_id: line.id, trace_idx: traceIdx, time_ns: timeNs });
    await reload();
  }

  async function deleteSelected() {
    if (!selectedPick) return;
    await api.deletePick(selectedPick);
    setSelectedPick(null);
    await reload();
  }

  async function deleteLinePicks() {
    if (!line) return;
    const n = (p?.picks ?? []).filter((pk) => pk.line_id === line.id).length;
    if (n === 0 || !confirm(`Delete all ${n} picks on ${line.name}?`)) return;
    setSelectedPick(null);
    await mutate(() => api.deleteLinePicks(line.id));
  }

  async function deleteAllPicks() {
    if (!p || p.picks.length === 0) return;
    if (!confirm(`Delete all ${p.picks.length} picks in this project? Utilities are kept but emptied.`)) return;
    setSelectedPick(null);
    await mutate(() => api.deleteAllPicks(p.id));
  }

  if (!p) return <p className="text-muted">Loading…</p>;

  const workflow = p.pipelines[crossGrid ? gid : "group_1"]?.steps ?? [];
  const hasTimeZero = workflow.some((s) => s.step_key === "time_zero" && s.enabled !== false);
  const allLinePicks = p.picks.filter((pk) => pk.line_id === line?.id);
  const pickCount = (id: string) => p.picks.filter((pk) => pk.line_id === id).length;

  return (
    <div className="flex gap-5">
      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-2">
          {crossGrid && (
            <div className="inline-flex overflow-hidden rounded border border-line text-sm">
              {(["group_1", "group_2"] as const).map((g) => (
                <button key={g} type="button" aria-pressed={gid === g}
                  className={`px-3 py-1.5 transition-colors ${gid === g ? "bg-accent font-medium text-accent-ink" : "bg-raised hover:bg-hover"}`}
                  onClick={() => { setGid(g); setLineId(null); setPreviewLineId(null); }}>
                  {g === "group_1" ? "Group 1" : "Group 2"}
                </button>
              ))}
            </div>
          )}
          <LineBrowser
            lines={lines}
            value={line?.id ?? null}
            onChange={setLineId}
            onPreview={setPreviewLineId}
            badge={(l) => { const n = pickCount(l.id); return n > 0 ? `${n}` : null; }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-base">
          <select className="text-base" value={colormap} onChange={(e) => setColormap(e.target.value as ColormapName)} title="Colormap">
            <option value="gray">gray</option><option value="bone">bone</option>
            <option value="seismic">seismic</option><option value="viridis">viridis</option>
          </select>
          <label className="flex items-center gap-2" title="Cuts off the strongest amplitudes. Lower means more contrast.">
            Clip
            <input type="range" min={90} max={100} step={0.5} value={clipPct} onChange={(e) => setClipPct(Number(e.target.value))} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={depthAxis} onChange={(e) => setDepthAxis(e.target.checked)} />
            Depth axis
          </label>
          <span className="flex items-center gap-3">
            Grid
            <label className="flex items-center gap-1.5" title="Vertical gridlines (traces)">
              <input type="checkbox" checked={gridX} onChange={(e) => toggleGrid("X", e.target.checked)} />x
            </label>
            <label className="flex items-center gap-1.5" title="Horizontal gridlines (time or depth)">
              <input type="checkbox" checked={gridY} onChange={(e) => toggleGrid("Y", e.target.checked)} />y
            </label>
          </span>
          <span className="ml-auto text-sm text-muted">Click the top of a hyperbola to add a pick.</span>
        </div>

        {!hasTimeZero && (
          <div className="rounded border border-line px-3 py-2 text-sm text-muted">
            The pipeline has no time-zero correction, so depths are measured from the top of the record and come out too deep.
          </div>
        )}

        {failure && <div className="rounded border border-danger/50 bg-danger/10 px-3 py-2 font-mono text-sm text-danger">{failure}</div>}

        <div>
          <div className="mb-1 flex items-center gap-2 text-base">
            <span className="font-medium">{shown?.name}</span>
            {previewing && <span className="rounded bg-accent/20 px-2 py-0.5 text-sm text-accent">Preview</span>}
            {customSize && (
              <button className="btn ml-auto py-0.5 text-sm" title="Fit the radargram to the window" onClick={() => setSize("fit")}>
                <Expand size={14} /> Fit
              </button>
            )}
          </div>
          <div ref={gramBoxRef} className="relative max-w-full" style={{ width: size ? size.w : "100%" }}>
            <RadargramCanvas
              gram={gram} colormap={colormap} height={gramHeight} gridX={gridX} gridY={gridY}
              picks={linePicks}
              depthAxis={depthAxis ? { velocity: p.velocity_m_per_ns } : null}
              onPick={addPick}
              onPickClick={(id) => { if (!previewing) setSelectedPick(id === selectedPick ? null : id); }}
              onCursor={onCursor}
            />
            <ResizeCorner title="Drag to resize. Double-click to fit the window."
              onPointerDown={startResize} onDoubleClick={() => setSize("fit")} />
          </div>
        </div>

        <TraceView raw={rawGram} proc={gram} traceIdx={traceIdx} picks={linePicks} height={150} />
      </div>

      <div className="w-80 shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Picks on this line ({allLinePicks.length})</span>
          <button className="btn" disabled={!selectedPick} onClick={deleteSelected}>
            <Trash2 size={16} /> Delete selected
          </button>
        </div>
        <div className="panel divide-y divide-line overflow-y-auto" style={{ maxHeight: gramHeight }}>
          {allLinePicks.map((pk) => {
            const u = utilOfPick.get(pk.id);
            return (
              <button key={pk.id}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-sm hover:bg-hover ${pk.id === selectedPick ? "bg-accent/10" : ""}`}
                onClick={() => setSelectedPick(pk.id === selectedPick ? null : pk.id)}>
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: u?.color ?? T.pick }} />
                <span className="flex-1">Trace {pk.trace_idx.toFixed(0)}, {pk.time_ns.toFixed(1)} ns, {Math.abs(pk.z).toFixed(2)} m</span>
                {u && <span className="max-w-24 truncate text-muted">{u.name}</span>}
              </button>
            );
          })}
          {allLinePicks.length === 0 && (
            <p className="px-3 py-4 text-sm text-muted">No picks yet. Click the top of a hyperbola to add one.</p>
          )}
        </div>
        <div className="space-y-2">
          <button className="btn w-full" disabled={allLinePicks.length === 0} onClick={deleteLinePicks}>
            <Trash2 size={16} /> Delete picks on this line ({allLinePicks.length})
          </button>
          <button className="btn w-full text-danger" disabled={p.picks.length === 0} onClick={deleteAllPicks}>
            <Trash2 size={16} /> Delete all picks ({p.picks.length})
          </button>
        </div>
      </div>
    </div>
  );
}
