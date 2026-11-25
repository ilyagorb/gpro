import { ChevronDown, ChevronLeft, ChevronRight, Columns3, Copy, FileText, LayoutGrid, Move, Plus, RotateCcw, Rows3, Scaling, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import FloatingPanel, { PanelRect, PANEL_HEADER_H } from "../components/FloatingPanel";
import { groupLines } from "../components/MapView";
import LineBrowser from "../components/LineBrowser";
import PipelineEditor from "../components/PipelineEditor";
import { useProject } from "../components/ProjectProvider";
import RadargramCanvas, { CANVAS_HEADER_H } from "../components/RadargramCanvas";
import { api, errorMessage, PipelineStep, ProcessorDesc, Radargram } from "../lib/api";
import { ColormapName } from "../lib/colormaps";
import { clearStored, usePersistentState } from "../lib/persist";
import { T } from "../lib/theme";
import TraceView from "../components/TraceView";
import type { PythonError } from "../python/client";

/** A window in the workspace. `mid` panels render the signal part-way through
 *  the pipeline; `cut` is how many steps have been applied. */
type PanelKind = "raw" | "proc" | "mid" | "diff" | "trace";
interface Panel {
  id: string;
  kind: PanelKind;
  cut?: number;
}

type Layout = Record<string, PanelRect>;
type SpectrumView ="lines" | "area" | "bars" | "diff";

interface SpectrumData {
  freqs_mhz: number[];
  raw: number[];
  processed?: number[];
  nyq_mhz: number;
}

interface Persisted {
  panels: Panel[];
  layout: Layout;
  specH?: number;
  specView?: SpectrumView;
  specOpen?: boolean;
  viewMode?: "free" | "pages";
}

const DEFAULT_PANELS: Panel[] = [
  { id: "raw", kind: "raw" },
  { id: "proc", kind: "proc" },
];

const GAP = 16;
/** The trace window is a short strip across the whole workspace. */
const TRACE_H = 170;
/** Docked spectrum strip: initial height, and the range the drag handle allows. */
const SPEC_H = 200, SPEC_MIN_H = 110, SPEC_MAX_H = 520;
/** Floor for tiled windows, so a crowded workspace stays legible. */
const MIN_W = 320, MIN_H = 180;
/** Width:height a stacked row aims for, so radargrams keep a sane shape. */
const ROW_ASPECT = 2.6;

/** Tile windows at an equal size. `grid` is also the default arrangement, so a
 *  fresh workspace and the Grid button produce exactly the same thing. */
function tile(panels: Panel[], mode: "grid" | "rows" | "cols", wsW: number, availH: number, prev: Layout = {}): Layout {
  const n = panels.length;
  if (!n) return {};
  const cols = mode === "cols" ? n : mode === "rows" ? 1 : Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const ch = Math.max(MIN_H, Math.floor((availH - GAP * (rows - 1)) / rows));
  // Stacked rows get their width from their height: spanning the full workspace
  // would smear a short radargram across a very wide box.
  const cw = mode === "rows"
    ? Math.min(wsW, Math.max(MIN_W, Math.round(ch * ROW_ASPECT)))
    : Math.max(MIN_W, Math.floor((wsW - GAP * (cols - 1)) / cols));
  return Object.fromEntries(panels.map((pn, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    return [pn.id, { ...prev[pn.id], x: c * (cw + GAP), y: r * (ch + GAP), w: cw, h: ch, z: prev[pn.id]?.z ?? i + 1 }];
  })) as Layout;
}

let midCounter = 0;

/** Process stage: the filter pipeline on the left, a workspace of radargram
 *  windows (raw, processed, part-way, difference, trace) and the spectrum on the right. */
export default function ProcessPage() {
  const { project: p, reload } = useProject();
  const [processors, setProcessors] = useState<ProcessorDesc[]>([]);
  const [gid, setGid] = useState<"group_1" | "group_2">("group_1");
  const pid = p?.id ?? "none";
  const [lineId, setLineId] = usePersistentState<string | null>(`gpro.process.${pid}.line`, null);
  /** Line shown while the pointer rests on a thumbnail; not committed. */
  const [previewLineId, setPreviewLineId] = useState<string | null>(null);
  const [grams, setGrams] = useState<Record<string, Radargram | null>>({});
  const [allGrams, setAllGrams] = useState<Record<string, Radargram>>({});
  const [spectrum, setSpectrum] = useState<SpectrumData | null>(null);
  const [failure, setFailure] = useState<{ id: string | null; message: string } | null>(null);

  // display options
  const [display, setDisplay] = usePersistentState(`gpro.process.${pid}.display`, {
    colormap: "gray" as ColormapName, clipPct: 99, envelope: false, depthAxis: false, viewAll: false,
  });
  const { colormap, clipPct, envelope, depthAxis, viewAll } = display;
  const setColormap = (v: ColormapName) => setDisplay((d) => ({ ...d, colormap: v }));
  const setClipPct = (v: number) => setDisplay((d) => ({ ...d, clipPct: v }));
  const setEnvelope = (v: boolean) => setDisplay((d) => ({ ...d, envelope: v }));
  const setDepthAxis = (v: boolean) => setDisplay((d) => ({ ...d, depthAxis: v }));
  const setViewAll = (v: boolean) => setDisplay((d) => ({ ...d, viewAll: v }));
  const [gridX, setGridX] = useState(() => localStorage.getItem("gpro.showGridX") !== "0");
  const [gridY, setGridY] = useState(() => localStorage.getItem("gpro.showGridY") !== "0");
  function toggleGrid(axis: "X" | "Y", v: boolean) {
    localStorage.setItem(`gpro.showGrid${axis}`, v ? "1" : "0");
    (axis === "X" ? setGridX : setGridY)(v);
  }
  /** Trace under the cursor in any radargram window; the last one is kept. */
  const [traceIdx, setTraceIdx] = useState<number | null>(null);
  const lastTrace = useRef<number | null>(null);
  const onCursor = useCallback((c: { trace: number; time: number } | null) => {
    const t = c ? Math.round(c.trace) : null;
    if (t !== lastTrace.current) {
      lastTrace.current = t;
      if (t !== null) setTraceIdx(t);
    }
  }, []);

  // workspace: which windows exist, and where they sit
  const [panels, setPanels] = useState<Panel[]>(DEFAULT_PANELS);
  const [layout, setLayout] = useState<Layout>({});
  const zTop = useRef(10);
  // Workspace width, measured — the default layout is sized to fit it.
  const [wsW, setWsW] = useState(0);
  /** Window the arrange actions measure from — set by clicking one. */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [availH, setAvailH] = useState(520);
  /** "free" floats the windows; "pages" shows one at a time. */
  const [viewMode, setViewMode] = useState<"free" | "pages">("free");
  const [pageIdx, setPageIdx] = useState(0);
  // the spectrum is docked under the workspace, not one of the movable windows
  const [specOpen, setSpecOpen] = useState(true);
  const [specH, setSpecH] = useState(SPEC_H);
  const [specView, setSpecView] = useState<SpectrumView>("lines");
  const [specW, setSpecW] = useState(800);
  const specRoRef = useRef<ResizeObserver | null>(null);
  const specRef = useCallback((el: HTMLDivElement | null) => {
    specRoRef.current?.disconnect();
    specRoRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setSpecW(el.clientWidth));
    ro.observe(el);
    specRoRef.current = ro;
    setSpecW(el.clientWidth);
  }, []);
  const needsDefault = useRef(false);
  const roRef = useRef<ResizeObserver | null>(null);
  const wsElRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    wsElRef.current = el;
    if (!el) return;
    const measure = () => {
      setWsW(el.clientWidth);
      setAvailH(Math.max(260, Math.round(window.innerHeight - el.getBoundingClientRect().top - 24)));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    roRef.current = ro;
    measure();
  }, []);

  // the observer only fires on width changes; a shorter window needs this too
  useEffect(() => {
    const onResize = () => {
      const el = wsElRef.current;
      if (!el) return;
      setWsW(el.clientWidth);
      setAvailH(Math.max(260, Math.round(window.innerHeight - el.getBoundingClientRect().top - 24)));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // cross-grid: one shared pipeline by default; per-group is opt-in
  const [separate, setSeparate] = useState(false);
  useEffect(() => {
    if (p) setSeparate(localStorage.getItem(`gpro.sepPipelines.${p.id}`) === "1");
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // local pipeline draft, saved (debounced), then re-rendered
  const [steps, setSteps] = useState<PipelineStep[] | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const crossGrid = p?.survey_mode === "cross_grid";
  const editGid = crossGrid && separate ? gid : "group_1";
  const targetGids: string[] = crossGrid && !separate ? ["group_1", "group_2"] : [editGid];

  const lines = useMemo(() => {
    if (!p) return [];
    if (crossGrid && separate) return groupLines(p, gid);
    return [...p.lines].sort((a, b) => a.position - b.position);
  }, [p, gid, crossGrid, separate]);
  const line = lines.find((l) => l.id === lineId) ?? lines[0] ?? null;
  const pipeline = p?.pipelines[editGid];
  const shownId = previewLineId ?? line?.id ?? null;
  const fetchSeq = useRef(0);

  useEffect(() => {
    api.getProcessors().then(setProcessors).catch(() => {});
  }, []);
  useEffect(() => {
    if (pipeline && steps === null) setSteps(pipeline.steps);
  }, [pipeline, steps]);

  // ── workspace layout persistence ───────────────────────────────────────────
  const layoutKey = p ? `gpro.processLayout.${p.id}` : null;
  useEffect(() => {
    if (!layoutKey) return;
    const saved = localStorage.getItem(layoutKey);
    try {
      const v = saved ? (JSON.parse(saved) as Persisted) : null;
      if (v) {
        if (v.specH) setSpecH(v.specH);
        if (v.specView) setSpecView(v.specView);
        if (v.viewMode) setViewMode(v.viewMode);
        if (v.specOpen !== undefined) setSpecOpen(v.specOpen);
      }
      if (v?.panels?.length && v?.layout) { setPanels(v.panels); setLayout(v.layout); return; }
    } catch { /* corrupt entry — fall through to the default workspace */ }
    setPanels(DEFAULT_PANELS);
    needsDefault.current = true; // applied once the workspace has been measured
  }, [layoutKey]);

  useEffect(() => {
    if (!needsDefault.current || wsW <= 0) return;
    needsDefault.current = false;
    setLayout(tile(DEFAULT_PANELS, "grid", wsW, availHeight()));
  }, [wsW]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!layoutKey || !Object.keys(layout).length) return;
    localStorage.setItem(layoutKey, JSON.stringify({ panels, layout, specH, specView, specOpen, viewMode } satisfies Persisted));
  }, [layoutKey, panels, layout, specH, specView, specOpen, viewMode]);

  const nSteps = steps?.length ?? 0;

  // A stage view only means something strictly between raw and fully processed,
  // so its cut lives in [1, nSteps-1]. Editing the pipeline can invalidate one:
  // clamp where possible, drop the panels outright when no cut is legal.
  useEffect(() => {
    setPanels((ps) => {
      let touched = false;
      const next = ps.flatMap((pn) => {
        if (pn.kind !== "mid" && pn.kind !== "diff") return [pn];
        const max = pn.kind === "diff" ? nSteps : nSteps - 1;
        if (max < 1) { touched = true; return []; }
        const cut = Math.min(Math.max(pn.cut ?? 1, 1), max);
        if (cut === pn.cut) return [pn];
        touched = true;
        return [{ ...pn, cut }];
      });
      return touched ? next : ps;
    });
  }, [nSteps]);

  function focusPanel(id: string) {
    setActiveId(id);
    setLayout((l) => (l[id] && l[id].z === zTop.current ? l : { ...l, [id]: { ...l[id], z: ++zTop.current } }));
  }
  function movePanel(id: string, r: Partial<PanelRect>) {
    setLayout((l) => ({ ...l, [id]: { ...l[id], ...r } }));
  }
  function closePanel(id: string) {
    setPanels((ps) => ps.filter((pn) => pn.id !== id));
  }
  function openPanel(kind: "raw" | "proc") {
    const d = tile([{ id: kind, kind }], "grid", wsW || 1100, availHeight())[kind];
    setPanels((ps) => [...ps, { id: kind, kind }]);
    setLayout((l) => ({ ...l, [kind]: { ...(l[kind] ?? d), z: ++zTop.current } }));
  }
  function addView(kind: "mid" | "diff") {
    if (kind === "mid" ? nSteps < 2 : nSteps < 1) return;
    const id = `${kind}${Date.now().toString(36)}_${midCounter++}`;
    const n = panels.filter((pn) => pn.kind === kind).length;
    setPanels((ps) => [...ps, { id, kind, cut: kind === "mid" ? 1 : nSteps }]);
    // drop it below the tiled windows, offset so repeats don't stack exactly
    const base = tile(panels, "grid", wsW || 1100, availHeight());
    const below = Math.max(0, ...Object.values(base).map((r) => r.y + r.h)) + GAP;
    const cell = Object.values(base)[0];
    setLayout((l) => ({ ...l, [id]: { x: n * 28, y: below + n * 28, w: cell?.w ?? 480, h: cell?.h ?? 320, z: ++zTop.current } }));
  }
  function addTrace() {
    if (panels.some((pn) => pn.kind === "trace")) return;
    const below = Math.max(0, ...panels.map((pn) => (layout[pn.id] ? layout[pn.id].y + layout[pn.id].h : 0))) + GAP;
    setPanels((ps) => [...ps, { id: "trace", kind: "trace" }]);
    setLayout((l) => ({ ...l, trace: { x: 0, y: below, w: Math.max(MIN_W, wsW || 1100), h: TRACE_H, z: ++zTop.current } }));
  }
  /** Back to the first-open workspace: Raw and Processed tiled, spectrum open, free view. */
  function resetLayout() {
    if (layoutKey) clearStored(layoutKey);
    setPanels(DEFAULT_PANELS);
    setViewMode("free");
    setPageIdx(0);
    setSpecOpen(true);
    setSpecH(SPEC_H);
    setSpecView("lines");
    setActiveId(null);
    setLayout(tile(DEFAULT_PANELS, "grid", wsW || 1100, Math.max(240, availH - (SPEC_H + GAP))));
  }
  function setCut(id: string, cut: number) {
    setPanels((ps) => ps.map((pn) => (pn.id === id ? { ...pn, cut } : pn)));
  }
  /** Height the windows may use: the measured box, less the docked spectrum. */
  function availHeight() {
    return Math.max(240, availH - (specOpen ? specH + GAP : 0));
  }
  /** Give every window the selected one's dimensions, leaving positions alone. */
  function matchSize() {
    const ref = activeId ? layout[activeId] : null;
    if (!ref) return;
    setLayout((l) => Object.fromEntries(panels.map((pn) => [pn.id, { ...l[pn.id], w: ref.w, h: ref.h }])) as Layout);
  }
  /** Tile every window at an equal size on a grid, one column, or one row. */
  function arrange(mode: "grid" | "rows" | "cols") {
    setLayout((l) => tile(panels, mode, wsW || 1100, availHeight(), l));
  }

  // ── data ───────────────────────────────────────────────────────────────────
  // Each mid panel is one more render request, so the cuts belong in the
  // dependency list — hence the flattened key rather than the object array.
  const cutKey = panels.filter((pn) => pn.kind === "mid" || pn.kind === "diff").map((pn) => `${pn.id}:${pn.cut}:${pn.kind}`).join(",");
  const hasTrace = panels.some((pn) => pn.kind === "trace");
  // the trace window needs both grams, even when their own windows are closed
  const wantRaw = hasTrace || panels.some((pn) => pn.kind === "raw");
  const wantProc = hasTrace || panels.some((pn) => pn.kind === "proc");

  const fetchGrams = useCallback(async () => {
    if (!shownId) return;
    const seq = ++fetchSeq.current;
    const previewing = previewLineId !== null;
    const jobs: { key: string; req: Promise<Radargram> }[] = [];
    if (wantRaw) jobs.push({ key: "raw", req: api.fetchRadargram(shownId, { processed: false, clipPct, envelope }) });
    if (wantProc) jobs.push({ key: "proc", req: api.fetchRadargram(shownId, { processed: true, clipPct, envelope }) });
    for (const spec of cutKey ? cutKey.split(",") : []) {
      const [id, cut, kind] = spec.split(":");
      const n = Number(cut);
      jobs.push({
        key: id,
        req: api.fetchRadargram(shownId, {
          processed: true, upto: n, clipPct, envelope,
          // a difference panel subtracts the state just above its step
          ...(kind === "diff" ? { diffFrom: Math.max(0, n - 1) } : {}),
        }),
      });
    }
    const results = await Promise.allSettled(jobs.map(async (j) => [j.key, await j.req] as const));
    if (seq !== fetchSeq.current) return; // a newer request replaced this one
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    setGrams((g) => ({ ...g, ...Object.fromEntries(ok) }));
    const bad = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    setFailure(bad ? { id: (bad.reason as PythonError)?.step_id ?? null, message: errorMessage(bad.reason) } : null);
    if (!previewing) {
      const sp = await api.getSpectrum(shownId).catch(() => null);
      if (seq === fetchSeq.current) setSpectrum(sp);
    }
  }, [shownId, previewLineId, clipPct, envelope, cutKey, wantRaw, wantProc]);

  const fetchAllGrams = useCallback(async () => {
    if (!viewAll || lines.length === 0) return;
    const entries: [string, Radargram][] = [];
    for (const l of lines) {
      try {
        entries.push([l.id, await api.fetchRadargram(l.id, { processed: true, clipPct, envelope })]);
      } catch { /* shown as an empty panel */ }
    }
    setAllGrams(Object.fromEntries(entries));
  }, [viewAll, lines, clipPct, envelope]);

  useEffect(() => { fetchGrams(); }, [fetchGrams]);
  useEffect(() => { fetchAllGrams(); }, [fetchAllGrams]);

  async function saveSteps(next: PipelineStep[]) {
    if (!p) return;
    for (const g of targetGids) await api.putPipeline(p.id, g, next);
  }

  function onStepsChange(next: PipelineStep[]) {
    setSteps(next);
    if (!p) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await saveSteps(next);
      await Promise.all([fetchGrams(), fetchAllGrams()]);
      await reload();
    }, 450);
  }

  async function toggleSeparate(next: boolean) {
    if (!p) return;
    localStorage.setItem(`gpro.sepPipelines.${p.id}`, next ? "1" : "0");
    setSeparate(next);
    setSteps(null); setLineId(null);
    if (!next) {
      // back to shared: group 1's pipeline becomes the single source of truth
      const g1 = p.pipelines.group_1;
      if (g1) await api.putPipeline(p.id, "group_2", g1.steps);
      await reload();
    }
  }

  async function cloneToOther() {
    if (!p || !steps) return;
    const other = gid === "group_1" ? "group_2" : "group_1";
    await api.putPipeline(p.id, other, steps);
    await reload();
  }

  if (!p) return <p className="text-muted">Loading…</p>;
  const commitLine = (id: string) => { setPreviewLineId(null); setLineId(id); };

  // bandpass cutoffs for the spectrum annotation
  const bpStep = steps?.find((s) => s.step_key === "bandpass" && s.enabled);
  const bandpass = bpStep && typeof bpStep.params.low_mhz === "number" && typeof bpStep.params.high_mhz === "number"
    ? [bpStep.params.low_mhz, bpStep.params.high_mhz] as [number, number] : null;

  const byKey = Object.fromEntries(processors.map((pr) => [pr.step_key, pr]));
  const stepLabel = (s: PipelineStep) => (s.step_key === "custom" ? "Custom step" : byKey[s.step_key]?.label ?? s.step_key);
  /** Bracket text for a title: the filters applied up to `n`. */
  const applied = (n: number) => {
    const on = (steps ?? []).slice(0, n).filter((s) => s.enabled);
    return on.length === 0 ? "no filters" : on.map(stepLabel).join(" → ");
  };

  const depth = depthAxis ? { velocity: p.velocity_m_per_ns } : null;
  const panelTitle = (pn: Panel) => pn.kind === "raw" ? "Raw"
    : pn.kind === "proc" ? "Processed"
    : pn.kind === "trace" ? "Trace"
    : pn.kind === "diff" ? `Step ${pn.cut} change`
    : `After step ${pn.cut}/${nSteps}`;
  const activePanel = panels.find((pn) => pn.id === activeId);
  const activeTitle = activePanel ? `"${panelTitle(activePanel)}"` : "the selected window";
  /** How many pipeline steps a window shows. */
  const panelCut = (pn: Panel) => pn.kind === "raw" ? 0 : pn.kind === "proc" ? nSteps : (pn.cut ?? 1);
  const panelDetail = (pn: Panel) => {
    if (pn.kind === "raw") return undefined;
    if (pn.kind === "trace") return traceIdx === null ? "move over a radargram" : `trace ${traceIdx}`;
    if (pn.kind === "diff") {
      const st = (steps ?? [])[panelCut(pn) - 1];
      // "changed", not "removed": a subtractive filter leaves what it took out,
      // but gain is multiplicative and this shows what it added
      return st ? `changed by ${stepLabel(st)}` : undefined;
    }
    return applied(panelCut(pn));
  };
  /** Cut selector, shown for stage views in either view mode. */
  const panelControls = (pn: Panel) =>
    pn.kind !== "mid" && pn.kind !== "diff" ? undefined : (
      <select className="text-sm" value={panelCut(pn)}
        title={pn.kind === "diff" ? "What this filter changed" : "Signal after this filter"}
        onChange={(e) => setCut(pn.id, Number(e.target.value))}>
        {(steps ?? []).slice(0, pn.kind === "diff" ? nSteps : Math.max(0, nSteps - 1)).map((st, i) => (
          <option key={st.instance_id} value={i + 1}>
            {pn.kind === "diff" ? "" : "after "}{i + 1}. {stepLabel(st)}
          </option>
        ))}
      </select>
    );
  const panelCanvas = (pn: Panel, h: number) => pn.kind === "trace" ? (
    <div className="px-1 pt-1">
      <TraceView raw={grams.raw ?? null} proc={grams.proc ?? null} traceIdx={traceIdx} height={Math.max(60, h - 8)} />
    </div>
  ) : (
    <RadargramCanvas gram={grams[pn.id] ?? null} colormap={colormap} onCursor={onCursor}
      markTrace={hasTrace ? traceIdx : null}
      height={Math.max(120, h - CANVAS_HEADER_H)} depthAxis={depth} gridX={gridX} gridY={gridY} />
  );

  const missing = (["raw", "proc"] as const).filter((k) => !panels.some((pn) => pn.kind === k));
  // The workspace grows to contain the panels, so one dragged or resized past
  // the edge stays reachable by scrolling instead of being clipped away.
  const extent = (axis: "x" | "y") => Math.max(
    axis === "y" ? 120 : wsW,
    ...panels.map((pn) => {
      const r = layout[pn.id];
      return r ? (axis === "x" ? r.x + r.w : r.y + r.h) + 24 : 0;
    }));

  return (
    <div className="flex gap-5">
      <div className="w-80 shrink-0 space-y-3">
        {crossGrid && (
          <label className="flex items-center gap-2 px-1 text-sm text-muted">
            <input type="checkbox" checked={separate} onChange={(e) => toggleSeparate(e.target.checked)} />
            Process groups separately
          </label>
        )}
        {crossGrid && separate && (
          <>
            <div className="flex gap-1">
              {(["group_1", "group_2"] as const).map((g) => (
                <button key={g} className={`btn flex-1 ${gid === g ? "btn-primary" : ""}`}
                  onClick={() => { setGid(g); setSteps(null); setLineId(null); }}>
                  {g === "group_1" ? "Group 1" : "Group 2"}
                </button>
              ))}
            </div>
            <button className="btn w-full" disabled={!steps} onClick={cloneToOther}>
              <Copy size={14} />Copy pipeline to {gid === "group_1" ? "Group 2" : "Group 1"}
            </button>
          </>
        )}
        {steps && (
          <PipelineEditor processors={processors} steps={steps}
            nyqMhz={line?.nyq_mhz} lineId={line?.id}
            nominalMhz={line?.nominal_freq_mhz ?? null}
            failed={failure?.id ? { id: failure.id, message: failure.message } : null}
            paramDefaults={{
              ...(line?.timezero_ns != null ? { time_zero_ns: Math.round(line.timezero_ns * 100) / 100 } : {}),
              // a new bandpass opens on the antenna's own band (0.5×–1.5× f_c)
              ...(line?.nominal_freq_mhz
                ? {
                    bandpass_low_mhz: Math.max(1, Math.round(line.nominal_freq_mhz * 0.5)),
                    bandpass_high_mhz: Math.min(Math.floor(line.nyq_mhz * 0.999), Math.round(line.nominal_freq_mhz * 1.5)),
                  }
                : {}),
            }}
            onChange={onStepsChange} />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-4">
        {!viewAll && (
          <LineBrowser lines={lines} value={line?.id ?? null} onChange={commitLine} onPreview={setPreviewLineId}
            badge={crossGrid && !separate ? (l) => (l.group_id === "group_1" ? "G1" : "G2") : undefined} />
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <select value={colormap} title="Colormap" onChange={(e) => setColormap(e.target.value as ColormapName)}>
            <option value="gray">gray</option><option value="bone">bone</option>
            <option value="seismic">seismic</option><option value="viridis">viridis</option>
          </select>
          <label className="flex items-center gap-2" title="Cuts off the strongest amplitudes. Lower means more contrast.">
            Clip
            <input type="range" min={90} max={100} step={0.5} value={clipPct} onChange={(e) => setClipPct(Number(e.target.value))} />
            <span className="w-12 font-mono text-sm">{clipPct}%</span>
          </label>
          <label className="flex items-center gap-2" title="Show the signal strength instead of the wave">
            <input type="checkbox" checked={envelope} onChange={(e) => setEnvelope(e.target.checked)} />
            Envelope
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={depthAxis} onChange={(e) => setDepthAxis(e.target.checked)} />
            Depth axis
          </label>
          <span className="flex items-center gap-2">
            Grid
            <label className="flex items-center gap-1" title="Vertical gridlines (traces)">
              <input type="checkbox" checked={gridX} onChange={(e) => toggleGrid("X", e.target.checked)} />x
            </label>
            <label className="flex items-center gap-1" title="Horizontal gridlines (time or depth)">
              <input type="checkbox" checked={gridY} onChange={(e) => toggleGrid("Y", e.target.checked)} />y
            </label>
          </span>
          <label className="ml-auto flex items-center gap-2">
            <input type="checkbox" checked={viewAll} onChange={(e) => setViewAll(e.target.checked)} />
            All lines
          </label>
        </div>

        {failure && (
          <div className="rounded border border-danger/50 bg-danger/10 px-3 py-2 font-mono text-sm text-danger">{failure.message}</div>
        )}

        {!viewAll && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">Windows</span>
              {missing.map((k) => (
                <button key={k} className="btn" onClick={() => openPanel(k)}><Plus size={14} />{k === "raw" ? "Raw" : "Processed"}</button>
              ))}
              <button className="btn" onClick={() => addView("diff")} disabled={nSteps < 1}
                title={nSteps < 1 ? "Needs at least one filter" : "What one filter changed"}>
                <Plus size={14} />Difference
              </button>
              <button className="btn" onClick={() => addView("mid")} disabled={nSteps < 2}
                title={nSteps < 2 ? "Needs at least 2 filters" : "Signal part-way through the pipeline"}>
                <Plus size={14} />Step view
              </button>
              <button className="btn" onClick={addTrace} disabled={hasTrace}
                title={hasTrace ? "Trace window is open" : "Raw and processed amplitude of one trace"}>
                <Plus size={14} />Trace
              </button>
              <button className={`btn ${specOpen ? "" : "opacity-60"}`} onClick={() => setSpecOpen((v) => !v)}
                title="Show or hide the spectrum">
                {specOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}Spectrum
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="label">Layout</span>
              <div className="inline-flex overflow-hidden rounded border border-line">
                {([["free", Move, "Free", "Windows float and can overlap"], ["pages", FileText, "Pages", "One window at a time"]] as const).map(([mode, Icon, text, tip]) => (
                  <button key={mode} title={tip} onClick={() => setViewMode(mode)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 text-sm transition-colors ${viewMode === mode ? "bg-accent font-medium text-accent-ink" : "bg-raised hover:bg-hover"}`}>
                    <Icon size={14} />{text}
                  </button>
                ))}
              </div>
              {viewMode === "free" && (
                <div className="inline-flex overflow-hidden rounded border border-line bg-raised">
                  {([["grid", LayoutGrid, "Tile windows on a grid"], ["cols", Columns3, "Windows side by side"], ["rows", Rows3, "Windows stacked"]] as const).map(([mode, Icon, tip]) => (
                    <button key={mode} title={tip} aria-label={tip} onClick={() => arrange(mode)}
                      className="px-2 py-1.5 text-muted transition-colors hover:bg-hover hover:text-ink">
                      <Icon size={16} />
                    </button>
                  ))}
                  <button onClick={matchSize} disabled={!activeId || !layout[activeId]} aria-label="Match size"
                    title={activeId && layout[activeId] ? `Resize all windows to match ${activeTitle}` : "Match size: click a window first"}
                    className="px-2 py-1.5 text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-30">
                    <Scaling size={16} />
                  </button>
                </div>
              )}
              <button className="btn" onClick={resetLayout} title="Restore the default windows and layout">
                <RotateCcw size={14} />Reset layout
              </button>
            </div>
          </div>
        )}

        {viewAll ? (
          <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
            {lines.map((l) => (
              <div key={l.id} className="cursor-pointer" onClick={() => { setViewAll(false); setLineId(l.id); }}>
                <RadargramCanvas gram={allGrams[l.id] ?? null} colormap={colormap}
                  title={`${l.name}${crossGrid ? ` · ${l.group_id === "group_1" ? "G1" : "G2"}` : ""}`}
                  height={240} depthAxis={depth} gridX={gridX} gridY={gridY} />
              </div>
            ))}
          </div>
        ) : viewMode === "pages" ? (
          <div ref={wsRef}>
            <PagesView panels={panels} idx={pageIdx} setIdx={setPageIdx} height={availHeight()}
              title={panelTitle} detail={panelDetail} controls={panelControls} body={panelCanvas} />
          </div>
        ) : (
          <div className="overflow-x-auto" ref={wsRef}>
            <div className="relative" style={{ width: extent("x"), height: extent("y") }}>
              {panels.map((pn) => {
                const rect = layout[pn.id];
                if (!rect) return null;
                return (
                  <FloatingPanel key={pn.id} rect={rect} minW={320}
                    onChange={(r) => movePanel(pn.id, r)} onFocus={() => focusPanel(pn.id)} onClose={() => closePanel(pn.id)}
                    active={pn.id === activeId} title={panelTitle(pn)} detail={panelDetail(pn)} controls={panelControls(pn)}>
                    {({ h }) => panelCanvas(pn, h)}
                  </FloatingPanel>
                );
              })}
            </div>
          </div>
        )}

        {!viewAll && specOpen && (
          <SpectrumDock height={specH} onHeight={setSpecH} width={specW} bodyRef={specRef}
            view={specView} onView={setSpecView} onClose={() => setSpecOpen(false)} s={spectrum} bandpass={bandpass} />
        )}
      </div>
    </div>
  );
}

/** One window per page, with tabs and prev/next — the same panel content as the
 *  free workspace, just shown one at a time and filling the available box. */
function PagesView({ panels, idx, setIdx, height, title, detail, controls, body }: {
  panels: Panel[];
  idx: number;
  setIdx: (i: number) => void;
  height: number;
  title: (pn: Panel) => string;
  detail: (pn: Panel) => string | undefined;
  controls: (pn: Panel) => React.ReactNode;
  body: (pn: Panel, h: number) => React.ReactNode;
}) {
  if (panels.length === 0) return <p className="text-sm text-muted">No windows open. Add one above.</p>;
  const i = Math.min(Math.max(idx, 0), panels.length - 1);
  const pn = panels[i];
  const step = (d: number) => setIdx((i + d + panels.length) % panels.length);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <button className="icon-btn" onClick={() => step(-1)} disabled={panels.length < 2} title="Previous window"><ChevronLeft size={18} /></button>
        <div className="flex flex-wrap gap-1">
          {panels.map((q, j) => (
            <button key={q.id} className={`btn ${j === i ? "btn-primary" : ""}`} onClick={() => setIdx(j)}>{title(q)}</button>
          ))}
        </div>
        <button className="icon-btn" onClick={() => step(1)} disabled={panels.length < 2} title="Next window"><ChevronRight size={18} /></button>
        <span className="ml-auto text-sm text-muted tabular-nums">{i + 1} / {panels.length}</span>
      </div>

      <div className="panel flex flex-col overflow-hidden" style={{ height }}>
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-raised px-2" style={{ height: PANEL_HEADER_H }}>
          <span className="text-sm font-medium whitespace-nowrap">{title(pn)}</span>
          {detail(pn) && <span className="truncate text-sm text-muted" title={detail(pn)}>[{detail(pn)}]</span>}
          <span className="ml-auto shrink-0">{controls(pn)}</span>
        </div>
        <div className="min-h-0 flex-1">{body(pn, height - PANEL_HEADER_H)}</div>
      </div>
    </div>
  );
}

/** The spectrum, docked full-width under the workspace. It is deliberately not
 *  one of the movable windows — it only needs to grow and shrink vertically. */
function SpectrumDock({ height, onHeight, width, bodyRef, view, onView, onClose, s, bandpass }: {
  height: number;
  onHeight: (h: number) => void;
  width: number;
  bodyRef: (el: HTMLDivElement | null) => void;
  view: SpectrumView;
  onView: (v: SpectrumView) => void;
  onClose: () => void;
  s: SpectrumData | null;
  bandpass: [number, number] | null;
}) {
  const drag = useRef<{ y: number; h: number } | null>(null);

  return (
    <div className="panel relative flex flex-col overflow-hidden" style={{ height }}>
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-raised px-2" style={{ height: PANEL_HEADER_H }}>
        <span className="text-sm font-medium">Spectrum</span>
        <span className="text-sm text-muted">[average of all traces]</span>
        <span className="ml-auto flex items-center gap-1.5">
          <select className="text-sm" value={view} title="Spectrum style" onChange={(e) => onView(e.target.value as SpectrumView)}>
            <option value="lines">lines</option>
            <option value="area">area</option>
            <option value="bars">bars</option>
            <option value="diff">difference</option>
          </select>
          <button className="icon-btn hover:text-danger" title="Hide spectrum" onClick={onClose}><X size={16} /></button>
        </span>
      </div>

      <div ref={bodyRef} className="min-h-0 flex-1">
        <SpectrumPlot s={s} width={width} height={height - PANEL_HEADER_H} view={view} bandpass={bandpass} />
      </div>

      {/* drag the bottom edge to change how tall the spectrum is */}
      <div className="absolute right-0 bottom-0 left-0 h-2 cursor-ns-resize hover:bg-accent/20" title="Drag to resize"
        onPointerDown={(e) => { drag.current = { y: e.clientY, h: height }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const next = drag.current.h + (e.clientY - drag.current.y);
          onHeight(Math.min(SPEC_MAX_H, Math.max(SPEC_MIN_H, Math.round(next))));
        }}
        onPointerUp={(e) => { drag.current = null; e.currentTarget.releasePointerCapture(e.pointerId); }} />
    </div>
  );
}

/** Average frequency spectrum, drawn four ways.
 *
 *  lines / area / bars all show raw against processed on a shared amplitude
 *  scale; "difference" shows processed − raw around a zero baseline, which is
 *  what actually answers "what did the filter do to the band?".
 */
function SpectrumPlot({ s, bandpass, width, height, view }: {
  s: SpectrumData | null;
  bandpass: [number, number] | null;
  width: number;
  height: number;
  view: SpectrumView;
}) {
  if (!s) return <p className="p-3 text-sm text-muted">No spectrum for this line.</p>;
  // laid out at the dock's real pixel size — scaling a fixed viewBox to fit
  // would stretch the tick labels along with the curves
  const W = Math.max(240, width), H = Math.max(90, height), mL = 40, mB = 22;
  const fMax = s.nyq_mhz;
  const proc = s.processed;
  const X = (f: number) => mL + (f / fMax) * (W - mL - 8);
  const plotTop = 8, plotBot = H - mB;

  const diff = view === "diff" && proc ? proc.map((a, i) => a - s.raw[i]) : null;
  const maxA = Math.max(...s.raw, ...(proc ?? [0]), 1e-12);
  const maxD = diff ? Math.max(...diff.map(Math.abs), 1e-12) : 1;

  // amplitude → y, either from a zero floor or around a centre line
  const Y = (a: number) => plotTop + (1 - a / maxA) * (plotBot - plotTop);
  const midY = (plotTop + plotBot) / 2;
  const YD = (d: number) => midY - (d / maxD) * ((plotBot - plotTop) / 2 - 2);

  const line = (arr: number[]) => arr.map((a, i) => `${i === 0 ? "M" : "L"}${X(s.freqs_mhz[i]).toFixed(1)},${Y(a).toFixed(1)}`).join("");
  const areaPath = (arr: number[]) =>
    `${line(arr)}L${X(s.freqs_mhz[arr.length - 1]).toFixed(1)},${plotBot}L${X(s.freqs_mhz[0]).toFixed(1)},${plotBot}Z`;

  // one bar per bin, thinned so they never collapse into a solid block
  const barStep = Math.max(1, Math.ceil(s.freqs_mhz.length / Math.max(1, (W - mL) / 4)));
  const bars = s.freqs_mhz.map((f, i) => ({ f, i })).filter(({ i }) => i % barStep === 0);
  const barW = Math.max(1, (W - mL - 8) / bars.length - 1);

  return (
    <svg width={W} height={H} style={{ background: T.well, display: "block" }}>
      {bandpass && (
        <rect x={X(bandpass[0])} y={plotTop} width={X(bandpass[1]) - X(bandpass[0])} height={plotBot - plotTop}
          fill={`${T.accent}14`} stroke={`${T.accent}55`} strokeDasharray="4 3" />
      )}

      {view === "lines" && (<>
        <path d={line(s.raw)} fill="none" stroke={`${T.raw}aa`} strokeWidth={1.2} />
        {proc && <path d={line(proc)} fill="none" stroke={T.processed} strokeWidth={1.4} />}
      </>)}

      {view === "area" && (<>
        <path d={areaPath(s.raw)} fill={`${T.raw}33`} stroke={`${T.raw}aa`} strokeWidth={1} />
        {proc && <path d={areaPath(proc)} fill={`${T.processed}33`} stroke={T.processed} strokeWidth={1.2} />}
      </>)}

      {view === "bars" && bars.map(({ f, i }) => {
        const x = X(f);
        return (
          <g key={i}>
            <rect x={x - barW / 2} y={Y(s.raw[i])} width={barW} height={Math.max(0, plotBot - Y(s.raw[i]))} fill={`${T.raw}66`} />
            {proc && (
              <rect x={x - barW / 4} y={Y(proc[i])} width={Math.max(1, barW / 2)} height={Math.max(0, plotBot - Y(proc[i]))} fill={`${T.processed}cc`} />
            )}
          </g>
        );
      })}

      {view === "diff" && diff && bars.map(({ f, i }) => {
        const x = X(f), y = YD(diff[i]);
        return (
          <rect key={i} x={x - barW / 2} y={Math.min(y, midY)} width={barW} height={Math.max(1, Math.abs(midY - y))}
            fill={diff[i] >= 0 ? `${T.processed}cc` : `${T.ember}cc`} />
        );
      })}
      {view === "diff" && <line x1={mL} y1={midY} x2={W - 8} y2={midY} stroke={T.faint} strokeWidth={1} />}
      {view === "diff" && !proc && (
        <text x={W / 2} y={midY - 8} fill={T.muted} fontSize="11" textAnchor="middle">No processed spectrum to compare</text>
      )}

      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <text key={f} x={X(f * fMax)} y={H - 6} fill={T.faint} fontSize="11" textAnchor={f === 1 ? "end" : "middle"}>
          {(f * fMax).toFixed(0)}{f === 1 ? " MHz" : ""}
        </text>
      ))}

      {view === "diff" ? (
        <>
          <text x={6} y={16} fill={T.processed} fontSize="11">gained</text>
          <text x={6} y={28} fill={T.ember} fontSize="11">lost</text>
        </>
      ) : (
        <>
          <text x={6} y={16} fill={T.raw} fontSize="11">raw</text>
          <text x={6} y={28} fill={T.processed} fontSize="11">processed</text>
        </>
      )}
    </svg>
  );
}
