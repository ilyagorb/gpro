/**
 * Velocity from hyperbolas: the user fits curves by hand to point reflections
 * on the processed radargrams, and uses the mean of the fitted velocities.
 *
 * Fits are kept per project in localStorage, each with a key of the workflow
 * it was made on, so a fit made before (say) a time-zero correction is flagged.
 */
import { ChevronLeft, ChevronRight, Trash2, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, errorMessage, PipelineStep, ProjectState, Radargram } from "../lib/api";
import { ColormapName } from "../lib/colormaps";
import { clampV, depthOf, Fit, permittivity } from "../lib/hyperbola";
import { usePersistentState } from "../lib/persist";
import HyperbolaCanvas from "./HyperbolaCanvas";
import { groupLines } from "./MapView";

type GroupId = "group_1" | "group_2";

/** A short key that changes whenever the enabled steps or their settings do. */
function workflowKey(steps: PipelineStep[]): string {
  const s = JSON.stringify(steps.filter((x) => x.enabled !== false).map((x) => [x.step_key, x.params, x.code ?? ""]));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName);

export default function VelocityFitter({ project: p, onUse, onClose }: {
  project: ProjectState;
  onUse: (v: number) => void;
  onClose: () => void;
}) {
  const crossGrid = p.survey_mode === "cross_grid";
  const [lineId, setLineId] = usePersistentState<string | null>(`gpro.vfit.${p.id}.line`, null);
  const [stored, setFits] = usePersistentState<Fit[]>(`gpro.vfit.${p.id}`, []);
  const [colormap, setColormap] = usePersistentState<ColormapName>("gpro.pick.colormap", "gray");
  const [clipPct, setClipPct] = usePersistentState("gpro.pick.clip", 99);
  const [loaded, setLoaded] = useState<{ lineId: string; gram: Radargram } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** the curve being dragged, before it is stored */
  const [draft, setDraft] = useState<Fit | null>(null);

  const groupOf = useCallback((lid: string): GroupId => {
    const l = p.lines.find((x) => x.id === lid);
    return crossGrid && l ? l.group_id : "group_1";
  }, [p.lines, crossGrid]);
  const wfOf = useCallback((lid: string) => workflowKey(p.pipelines[groupOf(lid)]?.steps ?? []), [p.pipelines, groupOf]);

  const ordered = useMemo(() => (crossGrid
    ? [...groupLines(p, "group_1"), ...groupLines(p, "group_2")]
    : groupLines(p, "group_1")), [p, crossGrid]);
  const line = ordered.find((l) => l.id === lineId) ?? ordered[0] ?? null;
  const lineIdx = line ? ordered.indexOf(line) : -1;
  const lineSteps = line ? p.pipelines[groupOf(line.id)]?.steps ?? [] : [];
  const currentWf = line ? wfOf(line.id) : "";
  const hasTimeZero = lineSteps.some((s) => s.step_key === "time_zero" && s.enabled !== false);
  const hasSteps = lineSteps.some((s) => s.enabled !== false);
  const dx = line ? p.geometry[groupOf(line.id)]?.trace_spacing_m ?? 0.05 : 0.05;
  // never show one line's curves on another line's radargram
  const gram = loaded && loaded.lineId === line?.id ? loaded.gram : null;

  useEffect(() => {
    if (!line) return;
    let alive = true;
    api.fetchRadargram(line.id, { processed: true, clipPct })
      .then((g) => { if (alive) { setLoaded({ lineId: line.id, gram: g }); setFailure(null); } })
      .catch((e) => { if (alive) { setLoaded(null); setFailure(errorMessage(e, lineSteps)); } });
    return () => { alive = false; };
    // the workflow key stands in for lineSteps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line?.id, clipPct, currentWf]);

  // fits on lines that were removed are dropped; the dragged one shows its draft
  const fits = useMemo(() => stored
    .filter((f) => p.lines.some((l) => l.id === f.line_id))
    .map((f) => (draft && f.id === draft.id ? draft : f)), [stored, p.lines, draft]);
  const onLine = useMemo(() => fits.filter((f) => f.line_id === line?.id), [fits, line?.id]);
  const sel = fits.find((f) => f.id === selected) ?? null;

  const vs = fits.map((f) => f.v);
  const vMean = vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
  const vSd = vs.length > 1 ? Math.sqrt(vs.reduce((a, v) => a + (v - vMean!) ** 2, 0) / (vs.length - 1)) : null;
  const stale = new Set(fits.filter((f) => f.wf !== wfOf(f.line_id)).map((f) => f.id));
  const newV = sel?.v ?? vMean ?? p.velocity_m_per_ns;

  const update = useCallback((id: string, patch: Partial<Fit>) =>
    setFits((all) => all.map((f) => (f.id === id ? { ...f, ...patch } : f))), [setFits]);
  const remove = useCallback((id: string) => {
    setFits((all) => all.filter((f) => f.id !== id));
    setSelected((s) => (s === id ? null : s));
  }, [setFits]);

  function goLine(id: string) {
    setLineId(id);
    setSelected((s) => (fits.find((f) => f.id === s)?.line_id === id ? s : null));
  }

  function create(trace: number, t0: number) {
    if (!line) return;
    const f: Fit = { id: crypto.randomUUID().slice(0, 8), line_id: line.id, trace, t0, v: newV, wf: currentWf };
    setFits((all) => [...all, f]);
    setSelected(f.id);
  }

  // keyboard: nudge, resize, remove, deselect
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const s = sel && sel.line_id === line?.id ? sel : null;
      const big = e.shiftKey ? 5 : 1;
      const dt = gram?.dtNs ?? 0.1;
      if (e.key === "Escape") { if (selected) setSelected(null); else onClose(); return; }
      if (!s) return;
      let patch: Partial<Fit> | null = null;
      if (e.key === "Delete" || e.key === "Backspace") { remove(s.id); e.preventDefault(); return; }
      if (e.key === "ArrowLeft") patch = { trace: Math.max(0, s.trace - big) };
      if (e.key === "ArrowRight") patch = { trace: Math.min((gram?.nTraces ?? 1) - 1, s.trace + big) };
      if (e.key === "ArrowUp") patch = { t0: Math.max(0, s.t0 - big * dt) };
      if (e.key === "ArrowDown") patch = { t0: s.t0 + big * dt };
      if (e.key === "+" || e.key === "=" || e.key === "]") patch = { v: clampV(s.v + 0.001 * big) };
      if (e.key === "-" || e.key === "_" || e.key === "[") patch = { v: clampV(s.v - 0.001 * big) };
      if (patch) { e.preventDefault(); update(s.id, patch); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, line?.id, selected, gram, onClose, remove, update]);

  const lineName = (lid: string) => p.lines.find((l) => l.id === lid)?.name ?? "";
  const count = (lid: string) => fits.filter((f) => f.line_id === lid).length;
  const option = (l: { id: string; name: string }) => (
    <option key={l.id} value={l.id}>{l.name}{count(l.id) ? `  (${count(l.id)})` : ""}</option>
  );

  return (
    <div className="fixed inset-0 z-50 flex bg-black/70 p-3" onClick={onClose}>
      <div className="panel flex min-h-0 w-full flex-col" role="dialog" aria-label="Fit velocity" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <h3 className="text-lg font-semibold">Fit velocity</h3>
          <span className="hidden text-sm text-muted md:inline">
            Fit a curve to each hyperbola you can find. The project velocity is their mean.
          </span>
          <button className="icon-btn ml-auto" title="Close (Esc)" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="flex min-h-0 flex-1 gap-5 p-4">
          {/* radargram */}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {!hasSteps ? (
              <Notice projectId={p.id}>
                {crossGrid ? "No filters are set for this group yet." : "No filters are set yet."} Apply time-zero correction first. Dewow, background removal
                and gain make hyperbolas easier to see.
              </Notice>
            ) : !hasTimeZero && (
              <Notice projectId={p.id}>
                {crossGrid ? "This group's pipeline" : "The pipeline"} has no time-zero correction. Times then start at the top of the record, not at the
                ground surface, and every fitted velocity comes out wrong.
              </Notice>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <div className="flex items-center gap-1">
                <button className="icon-btn" disabled={lineIdx <= 0} title="Previous line"
                  onClick={() => goLine(ordered[lineIdx - 1].id)}><ChevronLeft size={18} /></button>
                <select value={line?.id ?? ""} onChange={(e) => goLine(e.target.value)} title="Line">
                  {crossGrid ? (
                    <>
                      <optgroup label="Group 1">{groupLines(p, "group_1").map(option)}</optgroup>
                      <optgroup label="Group 2">{groupLines(p, "group_2").map(option)}</optgroup>
                    </>
                  ) : ordered.map(option)}
                </select>
                <button className="icon-btn" disabled={lineIdx < 0 || lineIdx >= ordered.length - 1} title="Next line"
                  onClick={() => goLine(ordered[lineIdx + 1].id)}><ChevronRight size={18} /></button>
              </div>
              <select value={colormap} onChange={(e) => setColormap(e.target.value as ColormapName)} title="Colormap">
                <option value="gray">gray</option><option value="bone">bone</option>
                <option value="seismic">seismic</option><option value="viridis">viridis</option>
              </select>
              <label className="flex items-center gap-2 text-muted" title="Cuts off the strongest amplitudes. Lower means more contrast.">
                Clip
                <input type="range" min={90} max={100} step={0.5} value={clipPct} onChange={(e) => setClipPct(Number(e.target.value))} />
              </label>
            </div>

            {failure && <div className="rounded border border-danger/50 bg-danger/10 px-3 py-2 font-mono text-sm text-danger">{failure}</div>}

            <div className="min-h-[18rem] flex-1">
              <HyperbolaCanvas gram={gram} colormap={colormap} dx={dx} fits={onLine} selected={selected} newV={newV}
                resetKey={line?.id ?? ""}
                onSelect={setSelected}
                onCreate={create}
                onEdit={(f, done) => {
                  if (done) { update(f.id, { trace: f.trace, t0: f.t0, v: f.v }); setDraft(null); } else setDraft(f);
                }} />
            </div>

            <p className="text-sm text-muted">
              Click to place a curve. Drag its top to move it and a tail to fit the width. Scroll to zoom, drag to pan.
              Keys: arrows move the selected curve, + and − change its velocity (Shift for bigger steps), Delete
              removes it.
            </p>
          </div>

          {/* results */}
          <div className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto">
            <section className="panel space-y-2 p-3">
              <div className="label">Selected curve</div>
              {sel ? (
                <>
                  <div className="text-sm text-muted">{lineName(sel.line_id)}, at {(sel.trace * dx).toFixed(2)} m</div>
                  <div className="flex items-center gap-2">
                    <input type="number" step={0.001} min={0.02} max={0.3} className="w-24"
                      key={`${sel.id}${sel.v.toFixed(3)}`} defaultValue={sel.v.toFixed(3)}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 0.02 && v <= 0.3) update(sel.id, { v });
                      }} />
                    <span className="text-sm text-muted">m/ns</span>
                    <button className="icon-btn ml-auto hover:text-danger" title="Remove (Delete)" onClick={() => remove(sel.id)}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <input type="range" className="w-full" min={0.03} max={0.2} step={0.001} value={sel.v}
                    onChange={(e) => update(sel.id, { v: Number(e.target.value) })} />
                  <div className="space-y-1 text-sm">
                    <Row k="Top" v={`${sel.t0.toFixed(1)} ns`} />
                    <Row k="Depth" v={`${depthOf(sel).toFixed(2)} m`} />
                    <Row k="Permittivity" v={permittivity(sel.v).toFixed(1)} />
                  </div>
                  {stale.has(sel.id) && (
                    <p className="text-sm text-accent">The pipeline changed after this curve was fitted. Check that it still fits.</p>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">Click a curve to select it, or click a hyperbola to place a new one.</p>
              )}
            </section>

            <section className="panel space-y-2 p-3">
              <div className="label">Result</div>
              <div className="space-y-1 text-sm">
                <Row k="Curves" v={String(fits.length)} />
                <Row k="Mean" v={vMean === null ? "–" : `${vMean.toFixed(3)} m/ns`} />
                <Row k="Spread (1 SD)" v={vSd === null ? "–" : `± ${vSd.toFixed(3)} m/ns`} />
                <Row k="Current project velocity" v={`${p.velocity_m_per_ns.toFixed(3)} m/ns`} />
              </div>
              {fits.length === 1 && <p className="text-sm text-muted">One curve is a start. Fit several, on different lines.</p>}
              <button className="btn btn-primary w-full justify-center" disabled={vMean === null}
                onClick={() => vMean !== null && onUse(Math.round(vMean * 1000) / 1000)}>
                {vMean === null ? "Use the mean" : `Use ${vMean.toFixed(3)} m/ns`}
              </button>
            </section>

            <section className="flex min-h-0 flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="label">All curves</span>
                <button className="text-sm text-muted hover:text-danger disabled:opacity-40" disabled={fits.length === 0}
                  onClick={() => { if (confirm(`Remove all ${fits.length} curves?`)) { setFits([]); setSelected(null); } }}>
                  Remove all
                </button>
              </div>
              <div className="panel divide-y divide-line">
                {fits.map((f) => (
                  <button key={f.id}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-sm hover:bg-hover ${f.id === selected ? "bg-accent/10" : ""}`}
                    onClick={() => { setLineId(f.line_id); setSelected(f.id); }}>
                    <span className="min-w-0 flex-1 truncate text-muted">{lineName(f.line_id)}</span>
                    <span>{f.v.toFixed(3)}</span>
                    <span className="w-14 text-right text-muted">{depthOf(f).toFixed(2)} m</span>
                    {stale.has(f.id)
                      ? <span title="The pipeline changed after this curve was fitted"><TriangleAlert size={14} className="text-accent" /></span>
                      : <span className="w-3.5" />}
                  </button>
                ))}
                {fits.length === 0 && <p className="px-3 py-3 text-sm text-muted">None yet.</p>}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Notice({ projectId, children }: { projectId: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded border border-accent/50 bg-accent/5 px-3 py-2 text-sm text-soft">
      <TriangleAlert size={16} className="mt-0.5 shrink-0 text-accent" />
      <span>
        {children}{" "}
        <a className="text-accent underline-offset-2 hover:underline" href={`#/p/${projectId}/process`}>Open Process</a>
      </span>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted">{k}</span>
      <span className="font-mono">{v}</span>
    </div>
  );
}
