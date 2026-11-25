/** The theory of a filter and the Python code that runs it. */

import { X } from "lucide-react";
import { useState } from "react";
import type { PipelineStep, ProcessorDesc } from "../lib/api";
import { CodeBlock } from "./CodeBlock";
import { Markdown } from "./Markdown";

export default function FilterInfo({ desc, step, onClose }: { desc: ProcessorDesc; step?: PipelineStep; onClose: () => void }) {
  const [tab, setTab] = useState<"theory" | "code">("theory");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-8" onClick={onClose}>
      <div className="panel flex max-h-[85vh] w-full max-w-3xl flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <h3 className="text-lg font-semibold">{desc.label}</h3>
          <div className="ml-auto inline-flex overflow-hidden rounded border border-line">
            {(["theory", "code"] as const).map((t) => (
              <button key={t}
                className={`px-3 py-1 text-sm capitalize ${tab === t ? "bg-accent text-accent-ink" : "text-muted hover:bg-hover"}`}
                onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <button className="icon-btn" title="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {tab === "theory" ? (
            <Markdown source={desc.theory || desc.description} />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">
                This is the function that runs for this step, from <span className="font-mono">gpro/filters.py</span>.
                It uses plain NumPy and SciPy, so you can copy it into your own scripts.
              </p>
              <CodeBlock code={desc.code} title={`gpro.filters.${desc.step_key}`} maxHeight={420} />
              <p className="text-sm text-muted">With the current settings:</p>
              <CodeBlock code={callSnippet(desc, step)} title="your_script.py" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** How to call a filter in a script, with a step's current settings. */
function callSnippet(desc: ProcessorDesc, step?: PipelineStep): string {
  const literal = (v: unknown) =>
    typeof v === "boolean" ? (v ? "True" : "False") : typeof v === "string" ? JSON.stringify(v) : String(v);
  const positional = ["data", ...desc.context_args].join(", ");
  const keywords = desc.params.map((p) => `${p.name}=${literal(step?.params[p.name] ?? p.default)}`);
  const oneLine = `data = ${desc.step_key}(${[positional, ...keywords].join(", ")})`;
  const call = oneLine.length <= 64
    ? oneLine
    : `data = ${desc.step_key}(\n    ${positional},\n${keywords.map((k) => `    ${k},`).join("\n")}\n)`;
  return `from gpro.filters import ${desc.step_key}\n\n${call}`;
}
