/** PipelineEditor: the filter rack, generated entirely from the filter
 * catalogue. Describing a new filter in gpro/catalog.py adds a card here
 * with zero frontend changes.
 */

import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Code, GripVertical, Info, Plus, RotateCcw, SlidersHorizontal, Trash2, TrendingUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage, PipelineStep, ProcessorDesc, ProcessorParam } from "../lib/api";
import BandpassEQ, { EQPatch } from "./BandpassEQ";
import FilterInfo from "./FilterInfo";
import GainView from "./GainView";
import NotchEQ from "./NotchEQ";

interface Props {
  processors: ProcessorDesc[];
  steps: PipelineStep[];
  nyqMhz?: number;
  /** Line the previews are measured on — enables the spectrum and gain editors. */
  lineId?: string;
  nominalMhz?: number | null;
  /** Per-line values for settings with `default_from`
   *  (e.g. { time_zero_ns } from the HD file's TIMEZERO AT POINT). */
  paramDefaults?: Record<string, unknown>;
  /** instance_id of the step whose run failed, with the message */
  failed?: { id: string; message: string } | null;
  onChange: (steps: PipelineStep[]) => void;
}

let counter = 0;
const newInstanceId = (key: string) => `${key}_${Date.now().toString(36)}_${counter++}`;

const CUSTOM_TEMPLATE = `def process(data, dt_ns, dx_m):
    # data: 2-D array, data[sample, trace]
    # dt_ns: time between samples (ns), dx_m: distance between traces (m)
    # np (NumPy) is available; return the new 2-D array.
    return data - np.mean(data, axis=0)
`;

function defaultParams(desc: ProcessorDesc, nyqMhz: number | undefined, overrides?: Record<string, unknown>) {
  // Frequency defaults that do not fit below Nyquist are scaled down together,
  // so a bandpass keeps its low cut below its high cut.
  const freqs = desc.params.filter((p) => p.maximum_from === "nyquist_mhz" && typeof p.default === "number")
    .map((p) => p.default as number);
  const top = Math.max(0, ...freqs);
  const shrink = nyqMhz && top >= nyqMhz ? (nyqMhz * 0.9) / top : 1;
  return Object.fromEntries(desc.params.map((p) => {
    if (p.default_from && overrides?.[p.default_from] !== undefined) return [p.name, overrides[p.default_from]];
    if (shrink < 1 && p.maximum_from === "nyquist_mhz" && typeof p.default === "number")
      return [p.name, Math.max(1, Math.round(p.default * shrink))];
    return [p.name, p.default];
  }));
}

export default function PipelineEditor({
  processors, steps, nyqMhz, lineId, nominalMhz, paramDefaults, failed, onChange,
}: Props) {
  const [infoFor, setInfoFor] = useState<{ desc: ProcessorDesc; step?: PipelineStep } | null>(null);
  /** instance_id of the step whose editor (equaliser / notch / gain) is open */
  const [editorFor, setEditorFor] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [autoOrder, setAutoOrder] = useState(() => localStorage.getItem("gpro.autoOrderFilters") !== "0");
  function toggleAutoOrder(v: boolean) {
    localStorage.setItem("gpro.autoOrderFilters", v ? "1" : "0");
    setAutoOrder(v);
  }
  // live drag preview: while dragging, the list shows the would-be order and
  // only commits it on release
  const [dragId, setDragId] = useState<string | null>(null);
  const [previewSteps, setPreviewSteps] = useState<PipelineStep[] | null>(null);
  const previewRef = useRef<PipelineStep[] | null>(null);
  const shown = previewSteps ?? steps;
  const byKey = Object.fromEntries(processors.map((p) => [p.step_key, p]));
  const useCount = steps.reduce<Record<string, number>>((m, s) => {
    m[s.step_key] = (m[s.step_key] ?? 0) + 1;
    return m;
  }, {});

  // Every step carries every setting, so what the widgets show is exactly what
  // runs. Fill in any that are missing (e.g. in a project saved before the
  // setting existed) once.
  useEffect(() => {
    if (processors.length === 0) return;
    let changed = false;
    const next = steps.map((st) => {
      const desc = byKey[st.step_key];
      if (!desc) return st;
      const full = defaultParams(desc, nyqMhz, paramDefaults);
      const missing = Object.keys(full).filter((k) => st.params[k] === undefined);
      if (missing.length === 0) return st;
      changed = true;
      return { ...st, params: { ...st.params, ...Object.fromEntries(missing.map((k) => [k, full[k]])) } };
    });
    if (changed) onChange(next);
  }, [steps, processors]); // eslint-disable-line react-hooks/exhaustive-deps

  function patch(i: number, p: EQPatch) {
    const next = steps.slice();
    next[i] = {
      ...next[i],
      ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
      ...(p.params ? { params: { ...next[i].params, ...p.params } } : {}),
    };
    onChange(next);
  }
  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= steps.length) return;
    const next = steps.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }
  const isDefault = (st: PipelineStep) => {
    const desc = byKey[st.step_key];
    if (!desc) return true;
    const full = defaultParams(desc, nyqMhz, paramDefaults);
    return Object.keys(full).every((k) => JSON.stringify(st.params[k]) === JSON.stringify(full[k]));
  };
  function resetStep(i: number) {
    const desc = byKey[steps[i].step_key];
    if (!desc) return;
    const next = steps.slice();
    next[i] = { ...steps[i], params: defaultParams(desc, nyqMhz, paramDefaults) };
    onChange(next);
  }
  function resetAll() {
    if (!confirm("Reset the settings of every filter to their defaults? Filters and their order stay.")) return;
    onChange(steps.map((st) => {
      const desc = byKey[st.step_key];
      return desc ? { ...st, params: defaultParams(desc, nyqMhz, paramDefaults) } : st;
    }));
  }
  function clearAll() {
    if (!confirm("Remove all filters from the pipeline?")) return;
    onChange([]);
  }
  function remove(i: number) { onChange(steps.filter((_, k) => k !== i)); }
  function add(key: string) {
    if (key === "custom") {
      onChange([...steps, { step_key: "custom", instance_id: newInstanceId(key), enabled: true, params: {}, code: CUSTOM_TEMPLATE }]);
      return;
    }
    const desc = byKey[key];
    const step: PipelineStep = {
      step_key: key, instance_id: newInstanceId(key), enabled: true,
      params: defaultParams(desc, nyqMhz, paramDefaults),
    };
    if (!autoOrder) { onChange([...steps, step]); return; }
    // Drop it at its place in the standard flow rather than on the end, so
    // adding background removal below a gain still lands it above the gain.
    const at = steps.findIndex((st) => (byKey[st.step_key]?.stage ?? 1000) > desc.stage);
    const next = steps.slice();
    next.splice(at === -1 ? steps.length : at, 0, step);
    onChange(next);
  }
  function dragStart(id: string) {
    setDragId(id);
    previewRef.current = steps;
    setPreviewSteps(steps);
  }
  function dragOverCard(idx: number) {
    if (!dragId) return;
    const cur = previewRef.current ?? steps;
    const from = cur.findIndex((s) => s.instance_id === dragId);
    if (from === -1 || from === idx) return;
    const next = cur.slice();
    const [moved] = next.splice(from, 1);
    next.splice(idx, 0, moved);
    previewRef.current = next;
    setPreviewSteps(next);
  }
  function dragEnd() {
    const final = previewRef.current;
    setDragId(null); setPreviewSteps(null); previewRef.current = null;
    if (final && final.some((s, i) => s.instance_id !== steps[i]?.instance_id)) onChange(final);
  }

  const editorIdx = steps.findIndex((st) => st.instance_id === editorFor);
  const editorStep = steps[editorIdx];
  const num = (st: PipelineStep, k: string) => {
    const v = st.params[k];
    return typeof v === "number" ? v : Number(byKey[st.step_key]?.params.find((p) => p.name === k)?.default ?? 0);
  };

  return (
    <div className="space-y-3">
      {/* add-filter drawer, sitting on top of the rack */}
      {processors.length > 0 && (
        <div className="panel overflow-hidden">
          <button className="flex w-full items-center gap-2 px-3 py-2 text-base font-medium hover:bg-raised"
            onClick={() => setAddOpen((v) => !v)}>
            <span className="text-accent">{addOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
            Add filter
            <span className="ml-auto text-sm font-normal text-muted">{steps.length} in pipeline</span>
          </button>
          {addOpen && (
            <div className="space-y-2 border-t border-line px-3 pt-2 pb-3">
              <div className="label">Standard processing order</div>
              <ol className="space-y-1">
                {[...processors].sort((a, b) => a.stage - b.stage).map((p, n) => {
                  const used = useCount[p.step_key] ?? 0;
                  return (
                    <li key={p.step_key}>
                      <button className="btn flex w-full items-center gap-2" title={`Step ${n + 1} of the standard order`}
                        onClick={() => add(p.step_key)}>
                        <span className="w-4 text-right text-faint tabular-nums">{n + 1}</span>
                        <span className="flex-1 text-left">{p.label}</span>
                        {used > 0 && <span className="text-accent">×{used}</span>}
                        <Plus size={14} className="text-muted" />
                      </button>
                    </li>
                  );
                })}
              </ol>
              <button className="btn flex w-full items-center gap-2" onClick={() => add("custom")}
                title="Write a step in Python">
                <Code size={14} className="w-4 text-faint" />
                <span className="flex-1 text-left">Custom step</span>
                <Plus size={14} className="text-muted" />
              </button>
              <label className="flex items-start gap-2 pt-1 text-sm text-muted">
                <input type="checkbox" checked={autoOrder} className="mt-0.5" onChange={(e) => toggleAutoOrder(e.target.checked)} />
                <span>Insert new filters in the standard order (off: add at the end)</span>
              </label>
            </div>
          )}
        </div>
      )}

      {steps.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button className="btn" title="Reset every filter to its default settings" onClick={resetAll}>
            <RotateCcw size={14} />Restore defaults
          </button>
          <button className="btn hover:text-danger" title="Remove all filters" onClick={clearAll}>
            <Trash2 size={14} />Clear
          </button>
        </div>
      )}

      {shown.map((step, i) => {
        const custom = step.step_key === "custom";
        const desc = byKey[step.step_key];
        if (!desc && !custom) return null;
        const nth = shown.slice(0, i + 1).filter((s) => s.step_key === step.step_key).length;
        const error = failed?.id === step.instance_id ? failed.message : null;
        return (
          <div key={step.instance_id}
            className={`panel p-3 transition-transform ${dragId === step.instance_id ? "border-accent opacity-60" : ""} ${
              error ? "border-danger/60" : ""} ${step.enabled ? "" : "opacity-60"}`}
            onDragOver={(e) => { e.preventDefault(); dragOverCard(i); }}
            onDrop={(e) => e.preventDefault()}>
            {/* only the header is draggable, so sliders keep working */}
            <div className="mb-2 flex cursor-grab items-center gap-2 active:cursor-grabbing" draggable
              onDragStart={(e) => { e.dataTransfer.setData("text/plain", step.instance_id); dragStart(step.instance_id); }}
              onDragEnd={dragEnd}>
              <GripVertical size={16} className="shrink-0 text-faint" aria-label="Drag to reorder" />
              <span className="flex-1 text-base font-medium">
                {custom ? "Custom step" : desc.label}
                {(useCount[step.step_key] ?? 0) > 1 && <span className="text-sm font-normal text-muted"> #{nth}</span>}
              </span>
              <Switch on={step.enabled} label="Filter on/off" onChange={(v) => patch(i, { enabled: v })} />
              {!custom && (
                <button className="icon-btn" title="Theory and code" onClick={() => setInfoFor({ desc, step })}><Info size={16} /></button>
              )}
              {!custom && (
                <button className="icon-btn" title="Restore default settings" disabled={isDefault(step)} onClick={() => resetStep(i)}>
                  <RotateCcw size={16} />
                </button>
              )}
              <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
              <button className="icon-btn" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
              <button className="icon-btn hover:text-danger" title="Remove filter" onClick={() => remove(i)}><X size={16} /></button>
            </div>
            {error && <p className="mb-2 rounded bg-danger/10 px-2 py-1 font-mono text-xs text-danger">{error}</p>}
            {custom ? (
              <CustomStep step={step} onChange={(code) => { const next = steps.slice(); next[i] = { ...step, code }; onChange(next); }} />
            ) : (
              <>
                <p className="mb-2 text-sm text-muted">{desc.description}</p>
                <div className="space-y-2">
                  {desc.params.map((p) => (
                    <ParamWidget key={p.name} param={p} values={step.params} nyqMhz={nyqMhz}
                      onChange={(v) => patch(i, { params: { [p.name]: v } })} />
                  ))}
                  {step.step_key === "bandpass" && lineId && nyqMhz && (
                    <button className="btn btn-primary mt-1 w-full" title="Drag the cutoffs on the spectrum"
                      onClick={() => setEditorFor(step.instance_id)}><SlidersHorizontal size={14} />Open equaliser</button>
                  )}
                  {step.step_key === "notch" && lineId && nyqMhz && (
                    <button className="btn btn-primary mt-1 w-full" title="Find the interference on the spectrum"
                      onClick={() => setEditorFor(step.instance_id)}><SlidersHorizontal size={14} />Open notch editor</button>
                  )}
                  {(step.step_key === "exponential_gain" || step.step_key === "agc") && lineId && (
                    <button className="btn btn-primary mt-1 w-full" title="Amplitude decay and the gain curve"
                      onClick={() => setEditorFor(step.instance_id)}><TrendingUp size={14} />Open gain view</button>
                  )}
                </div>
              </>
            )}
          </div>
        );
      })}

      {editorStep && lineId && editorStep.step_key === "bandpass" && nyqMhz && (
        <BandpassEQ lineId={lineId} stepIndex={editorIdx} nyqMhz={nyqMhz} nominalMhz={nominalMhz ?? null}
          beforeKey={JSON.stringify(steps.slice(0, editorIdx))}
          enabled={editorStep.enabled}
          low={num(editorStep, "low_mhz")} high={num(editorStep, "high_mhz")} order={num(editorStep, "order")}
          zeroPhase={editorStep.params["zero_phase"] !== false}
          onChange={(p) => patch(editorIdx, p)} onClose={() => setEditorFor(null)} />
      )}
      {editorStep && lineId && editorStep.step_key === "notch" && nyqMhz && (
        <NotchEQ lineId={lineId} stepIndex={editorIdx} nyqMhz={nyqMhz}
          beforeKey={JSON.stringify(steps.slice(0, editorIdx))}
          enabled={editorStep.enabled} freq={num(editorStep, "frequency_mhz")} q={num(editorStep, "quality")}
          onChange={(p) => patch(editorIdx, p)} onClose={() => setEditorFor(null)} />
      )}
      {editorStep && lineId && (editorStep.step_key === "exponential_gain" || editorStep.step_key === "agc") && (
        <GainView lineId={lineId} stepIndex={editorIdx} kind={editorStep.step_key}
          beforeKey={JSON.stringify(steps.slice(0, editorIdx))}
          enabled={editorStep.enabled}
          dbPerNs={num(editorStep, "db_per_ns")} maxDb={num(editorStep, "max_db")} windowNs={num(editorStep, "window_ns")}
          onChange={(p) => patch(editorIdx, p)} onClose={() => setEditorFor(null)} />
      )}

      {infoFor && <FilterInfo desc={infoFor.desc} step={infoFor.step} onClose={() => setInfoFor(null)} />}
    </div>
  );
}

/** Small on/off switch used in the filter card header. */
function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-line"}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${on ? "left-[1.1rem] bg-accent-ink" : "left-0.5 bg-muted"}`} />
    </button>
  );
}

function ParamWidget({ param: p, values, onChange, nyqMhz }: {
  param: ProcessorParam;
  values: Record<string, unknown>;
  onChange: (v: unknown) => void;
  nyqMhz?: number;
}) {
  if (p.show_if && Object.entries(p.show_if).some(([k, v]) => values[k] !== v)) return null;
  const max = p.maximum_from === "nyquist_mhz" && nyqMhz ? Math.floor(nyqMhz) : p.maximum ?? undefined;
  const v = values[p.name] ?? p.default;
  const unit = p.unit ? ` (${p.unit})` : "";

  if (p.kind === "switch") {
    return (
      <label className="flex items-center gap-2 text-sm" title={p.help}>
        <input type="checkbox" checked={Boolean(v)} onChange={(e) => onChange(e.target.checked)} />
        {p.label}
      </label>
    );
  }
  if (p.kind === "choice") {
    return (
      <label className="block text-sm" title={p.help}>
        <span className="label">{p.label}</span>
        <select className="mt-0.5 block w-full" value={String(v)} onChange={(e) => onChange(e.target.value)}>
          {p.choices.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </label>
    );
  }
  // frequencies are typed; everything with a fixed range is a slider
  if (p.maximum_from || p.minimum === null || p.maximum === null) {
    return (
      <label className="block text-sm" title={p.help}>
        <span className="label">{p.label}{unit}</span>
        <input type="number" className="mt-0.5 block w-full" min={p.minimum ?? undefined} max={max} step={p.step ?? "any"}
          value={Number(v)} onChange={(e) => onChange(Number(e.target.value))} />
      </label>
    );
  }
  return (
    <div className="text-sm" title={p.help}>
      <span className="label">{p.label}: <b className="text-ink normal-case">{String(v)}{p.unit ? ` ${p.unit}` : ""}</b></span>
      <input type="range" className="block w-full" min={p.minimum} max={max} step={p.step ?? "any"}
        value={Number(v)} onChange={(e) => onChange(Number(e.target.value))} />
      {p.help && <span className="text-xs text-faint">{p.help}</span>}
    </div>
  );
}

/** Your own Python: a function process(data, …) that returns the new data. */
function CustomStep({ step, onChange }: { step: PipelineStep; onChange: (code: string) => void }) {
  const [draft, setDraft] = useState(step.code ?? CUSTOM_TEMPLATE);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = draft !== step.code;

  async function apply() {
    try {
      const { meta } = await api.checkCustomStep(draft);
      setMessage({ ok: true, text: `process(${meta.parameters.join(", ")}) runs and returns a 2-D array` });
      onChange(draft);
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    }
  }

  return (
    <div className="space-y-2">
      <textarea className="h-44 w-full font-mono text-sm leading-snug" spellCheck={false} value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) apply();
          if (e.key === "Tab") {
            e.preventDefault();
            const el = e.currentTarget;
            const at = el.selectionStart;
            setDraft(draft.slice(0, at) + "    " + draft.slice(el.selectionEnd));
            requestAnimationFrame(() => el.setSelectionRange(at + 4, at + 4));
          }
        }} />
      <div className="flex items-center gap-2">
        <button className="btn btn-primary" disabled={!dirty} onClick={apply}>Apply (Ctrl+Enter)</button>
        {dirty && <span className="text-sm text-accent">Not applied</span>}
      </div>
      {message && (
        <pre className={`rounded px-2 py-1 text-xs whitespace-pre-wrap ${message.ok ? "bg-accent/10 text-accent-hi" : "bg-danger/10 text-danger"}`}>
          {message.text}
        </pre>
      )}
    </div>
  );
}
