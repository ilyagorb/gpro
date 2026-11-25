import { Check, Copy } from "lucide-react";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import { useMemo, useState } from "react";

hljs.registerLanguage("python", python);

/** Python source with syntax highlighting and a copy button. */
export function CodeBlock({ code, title, maxHeight = 420 }: { code: string; title?: string; maxHeight?: number }) {
  const [copied, setCopied] = useState(false);
  const html = useMemo(() => hljs.highlight(code, { language: "python" }).value, [code]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the code can still be selected by hand */
    }
  };
  return (
    <div className="code-block overflow-hidden rounded border border-line bg-well">
      <div className="flex items-center justify-between border-b border-line bg-raised px-3 py-1">
        <span className="truncate font-mono text-sm text-muted">{title ?? "python"}</span>
        <button className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink" onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-auto p-3 font-mono text-[0.8rem] leading-snug text-soft" style={{ maxHeight }}>
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}
