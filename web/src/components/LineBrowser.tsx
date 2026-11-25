/**
 * A filmstrip of lines: one card per line with a small raw thumbnail. Hovering
 * a card previews it (onPreview), clicking or the arrow keys commit it (onChange).
 */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { api } from "../lib/api";
import type { LineMeta } from "../lib/api";

interface LineBrowserProps {
  lines: LineMeta[];
  value: string | null;
  onChange: (id: string) => void;
  onPreview?: (id: string | null) => void;
  badge?: (line: LineMeta) => ReactNode;
}

/* ------------------------------------------------------------ thumbnails */

const TW = 168, TH = 72;
/** Small grayscale thumbnails, kept for the session. Key: id + traces + dt. */
const thumbs = new Map<string, Uint8Array>();
const thumbKey = (l: LineMeta) => `${l.id}|${l.n_traces}|${l.dt_ns}`;

type Job = { line: LineMeta; done: Set<() => void> };
const jobs = new Map<string, Job>();
let running = false;

/** One thumbnail at a time, so the Python worker is never flooded. */
async function runQueue() {
  if (running) return;
  running = true;
  try {
    while (jobs.size > 0) {
      const [key, job] = jobs.entries().next().value as [string, Job];
      jobs.delete(key);
      if (job.done.size === 0 || thumbs.has(key)) continue;
      try {
        const g = await api.fetchRadargram(job.line.id, { processed: false, clipPct: 99, noCache: true });
        thumbs.set(key, downsample(g.data, g.nSamples, g.nTraces));
      } catch {
        /* the placeholder stays */
      }
      job.done.forEach((f) => f());
      // let the main view's work go first
      await new Promise((r) => setTimeout(r, 30));
    }
  } finally {
    running = false;
  }
}

function downsample(data: Uint8Array, ns: number, nt: number): Uint8Array {
  const sum = new Float32Array(TW * TH);
  const cnt = new Uint32Array(TW * TH);
  for (let s = 0; s < ns; s++) {
    const y = Math.min(TH - 1, Math.floor((s * TH) / ns));
    for (let t = 0; t < nt; t++) {
      const i = y * TW + Math.min(TW - 1, Math.floor((t * TW) / nt));
      sum[i] += data[s * nt + t];
      cnt[i]++;
    }
  }
  const out = new Uint8Array(TW * TH);
  for (let i = 0; i < out.length; i++) out[i] = cnt[i] ? sum[i] / cnt[i] : 127;
  return out;
}

function Thumb({ line }: { line: LineMeta }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const key = thumbKey(line);

  const draw = useCallback(() => {
    const px = thumbs.get(key);
    const cv = cvRef.current;
    if (!px || !cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(TW, TH);
    for (let i = 0; i < px.length; i++) {
      const o = i * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = px[i];
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [key]);

  useEffect(() => {
    if (thumbs.has(key)) { draw(); return; }
    const el = boxRef.current;
    if (!el) return;
    let queued = false;
    const done = () => draw();
    const io = new IntersectionObserver((entries) => {
      if (queued || !entries.some((e) => e.isIntersecting)) return;
      queued = true;
      io.disconnect();
      const job = jobs.get(key) ?? { line, done: new Set<() => void>() };
      job.done.add(done);
      jobs.set(key, job);
      runQueue();
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => {
      io.disconnect();
      jobs.get(key)?.done.delete(done);
    };
  }, [key, line, draw]);

  return (
    <div ref={boxRef} className="h-12 w-28 overflow-hidden rounded-sm bg-well">
      <canvas ref={cvRef} width={TW} height={TH} className="h-full w-full" />
    </div>
  );
}

/* ---------------------------------------------------------------- strip */

export default function LineBrowser({
  lines, value, onChange, onPreview, badge,
}: LineBrowserProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const previewing = useRef(false);
  const idx = lines.findIndex((l) => l.id === value);

  const setPreview = useCallback((id: string | null) => {
    if (id === null && !previewing.current) return;
    previewing.current = id !== null;
    onPreview?.(id);
  }, [onPreview]);

  const commit = useCallback((id: string) => {
    window.clearTimeout(timer.current);
    setPreview(null);
    onChange(id);
  }, [onChange, setPreview]);

  const step = useCallback((to: number) => {
    if (lines.length === 0) return;
    const i = Math.min(lines.length - 1, Math.max(0, to));
    if (lines[i].id !== value) commit(lines[i].id);
  }, [lines, value, commit]);

  // latest step for the window listener
  const stepRef = useRef(step);
  stepRef.current = step;
  const idxRef = useRef(idx);
  idxRef.current = idx;
  const countRef = useRef(lines.length);
  countRef.current = lines.length;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, select, textarea") || t.isContentEditable)) return;
      const i = Math.max(0, idxRef.current);
      let to: number | null = null;
      if (e.key === "ArrowLeft" || e.key === "PageUp") to = i - 1;
      else if (e.key === "ArrowRight" || e.key === "PageDown") to = i + 1;
      else if (e.key === "Home") to = 0;
      else if (e.key === "End") to = countRef.current - 1;
      if (to === null) return;
      e.preventDefault();
      stepRef.current(to);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // wheel scrolls the strip sideways
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      if (!el || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [lines.length]);

  // keep the current card visible
  useLayoutEffect(() => {
    const el = stripRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value, lines.length]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (lines.length === 0) return null;
  if (lines.length === 1) {
    return <div className="text-sm text-muted" title={lines[0].name}>Line 1: {lines[0].name}</div>;
  }

  return (
    <div className="flex items-stretch gap-1.5">
      <button className="icon-btn" title="Previous line" aria-label="Previous line"
        disabled={idx <= 0} onClick={() => step(idx - 1)}>
        <ChevronLeft size={20} />
      </button>
      <div
        ref={stripRef}
        className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1"
        onMouseLeave={() => { window.clearTimeout(timer.current); setPreview(null); }}
      >
        {lines.map((l, i) => {
          const active = l.id === value;
          const b = badge?.(l);
          return (
            <button
              key={l.id}
              type="button"
              aria-pressed={active}
              title={`${i + 1}: ${l.name}`}
              className={`flex w-28 shrink-0 flex-col gap-1 rounded border p-1 text-left transition-colors ${
                active ? "border-accent bg-accent/15" : "border-line bg-panel hover:bg-hover"}`}
              onClick={() => commit(l.id)}
              onMouseEnter={() => {
                window.clearTimeout(timer.current);
                if (active) { setPreview(null); return; }
                timer.current = window.setTimeout(() => setPreview(l.id), 150);
              }}
              onMouseLeave={() => window.clearTimeout(timer.current)}
            >
              <Thumb line={l} />
              <span className="flex items-center gap-1 text-xs">
                <span className={`font-mono ${active ? "text-accent" : "text-ink"}`}>{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{l.name}</span>
                {b != null && b !== false && <span className="shrink-0 text-muted">{b}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <button className="icon-btn" title="Next line" aria-label="Next line"
        disabled={idx >= lines.length - 1} onClick={() => step(idx + 1)}>
        <ChevronRight size={20} />
      </button>
      <span className="self-center whitespace-nowrap font-mono text-sm text-muted">
        {idx + 1} / {lines.length}
      </span>
    </div>
  );
}
