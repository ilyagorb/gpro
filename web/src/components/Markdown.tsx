import katex from "katex";
import { Marked } from "marked";
import { useMemo } from "react";

const marked = new Marked({ gfm: true });

/** Markdown to HTML. The maths is swapped for placeholders before Markdown runs,
 *  so underscores and backslashes inside formulas are never touched by the parser. */
function render(source: string): string {
  const formulas: string[] = [];
  const keep = (tex: string, display: boolean) => {
    formulas.push(katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false }));
    return `MATHXX${formulas.length - 1}XXMATH`;
  };
  const text = source
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => `\n\n${keep(tex, true)}\n\n`)
    .replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (_, before, tex) => before + keep(tex, false));
  const html = marked.parse(text, { async: false }) as string;
  return html
    .replace(/MATHXX(\d+)XXMATH/g, (_, i) => formulas[Number(i)])
    // outside links (sources) open next to the app, not in place of it
    .replace(/<a href="(https?:)/g, '<a target="_blank" rel="noopener noreferrer" href="$1');
}

/** Markdown with maths: $inline$ and $$display$$ are typeset with KaTeX. */
export function Markdown({ source, className = "" }: { source: string; className?: string }) {
  const html = useMemo(() => render(source), [source]);
  return <div className={`prose-theory ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
