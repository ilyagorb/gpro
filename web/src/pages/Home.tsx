import { ArrowRightLeft, ChevronRight, FolderOpen, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import LearnCard from "../components/LearnCard";
import LogoIntro from "../components/LogoIntro";
import { resumeStage, STAGES } from "../components/ProjectProvider";
import PythonStatus from "../components/PythonStatus";
import SandboxCard from "../components/SandboxCard";
import ScanBand from "../components/ScanBand";
import { api, ExampleInfo, ProjectState } from "../lib/api";
import { handOff } from "../lib/convert";
import { navigate } from "../lib/router";
import { usePythonStatus } from "../python/client";

interface Row { id: string; name: string; n_lines: number; updated_at: string; last_stage: ProjectState["last_stage"] }

const WORDS = ["source", "anywhere", "data", "now"];

const CSS = `
@keyframes gpro-word-in { from { opacity: 0; transform: translateY(60%); } to { opacity: 1; transform: none; } }
.gpro-word { animation: gpro-word-in 0.45s ease-out both; }
@media (prefers-reduced-motion: reduce) { .gpro-word { animation: none; } }
`;

/** "open" plus a word that changes every few seconds. All words are laid out
 *  in the same grid cell, hidden, so the width is that of the longest one. */
function CyclingWord() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % WORDS.length), 2800);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="inline-grid overflow-hidden align-bottom">
      {WORDS.map((w) => (
        <span key={w} aria-hidden className="invisible [grid-area:1/1]">{w}</span>
      ))}
      <span key={i} className="gpro-word text-accent [grid-area:1/1]" aria-live="off">{WORDS[i]}</span>
    </span>
  );
}

function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${Math.round(n / 1024 / 1024)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** The home page: create or open a project, the example, the course, the sandbox and the converter. */
export default function Home() {
  const [projects, setProjects] = useState<Row[] | null>(null);
  const [example, setExample] = useState<ExampleInfo | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [used, setUsed] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const persistAsked = useRef(false);
  const python = usePythonStatus();

  const load = () =>
    Promise.all([api.listProjects(), api.getExample()])
      .then(([ps, ex]) => { setProjects(ps); setExample(ex); setError(null); })
      .catch(() => setError("Browser storage is not available. Private windows often block it."));
  useEffect(() => { load(); }, []);

  // Ask the browser not to evict our data, and show how much there is.
  const hasData = (projects?.length ?? 0) > 0 || Boolean(example?.exists);
  useEffect(() => {
    if (projects === null) return;
    const storage = navigator.storage;
    if (!storage) return;
    if (hasData && !persistAsked.current) {
      persistAsked.current = true;
      storage.persist?.().catch(() => {});
    }
    storage.estimate?.().then((e) => setUsed(e.usage ?? null)).catch(() => {});
  }, [projects, hasData]);

  /** Run an action that ends in a project, surfacing failures instead of
   *  navigating to an id that doesn't exist. */
  async function go(fn: () => Promise<ProjectState>, stage?: string) {
    setBusy(true);
    setError(null);
    try {
      const p = await fn();
      navigate(`/p/${p.id}/${stage ?? resumeStage(p)}`);
    } catch (e) {
      setError(String((e as Error)?.message ?? (e as { error?: string })?.error ?? e));
      setBusy(false);
    }
  }

  const openFile = (f: File) => go(async () => api.openProjectFile(new Uint8Array(await f.arrayBuffer())));

  return (
    <div
      className="relative min-h-screen overflow-hidden"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        // the converter card takes files of its own
        setDragging(!(e.target as Element).closest?.("[data-convert-drop]"));
      }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (!f || busy) return;
        if (/\.zip$/i.test(f.name)) openFile(f);
        else setError("Drop a .gpro.zip project file. To add radar files, open a project and use Setup.");
      }}
    >
      <style>{CSS}</style>
      <div className="pointer-events-none absolute -top-48 right-0 h-[40rem] w-[46rem]"
        style={{ background: "radial-gradient(closest-side, rgb(154 107 40 / 0.14), transparent)" }} />

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-bg/80 text-lg text-accent-hi">
          <Upload size={22} className="mr-2" /> Drop a project file to open it
        </div>
      )}

      <header className="relative mx-auto flex max-w-6xl items-center justify-end px-4 py-4 sm:px-8 sm:py-5">
        <PythonStatus />
      </header>

      <section className="relative mx-auto grid max-w-6xl items-center gap-8 px-4 pb-4 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-16 lg:pb-8">
        <LogoIntro className="w-full max-w-[16rem] sm:max-w-[20rem] lg:order-last lg:max-w-none" />
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-panel/70 px-3 py-1 text-xs text-muted">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" /> Runs in your browser. Files stay on this computer.
          </div>
          <h1 className="text-4xl leading-tight font-light tracking-tight text-ink sm:text-5xl">
            Ground Penetrating Radar
            <br />
            <span className="text-muted">open </span><CyclingWord />
          </h1>

          <div className="mt-8 flex max-w-2xl flex-wrap gap-2 sm:mt-10">
            <input type="text" className="min-w-0 flex-[1_1_14rem] !py-2" placeholder="New project name" value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && name.trim() && !busy) go(() => api.createProject(name.trim()), "setup"); }} />
            <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={() => go(() => api.createProject(name.trim()), "setup")}>
              Create project
            </button>
            <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()} title="Open a .gpro.zip project file, or drop it on this page">
              <FolderOpen size={16} /> Open project
            </button>
            <input ref={fileRef} type="file" accept=".zip" hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) openFile(f);
              }} />
          </div>

          {error && <div className="panel mt-4 max-w-2xl border-danger/50 p-3 text-sm text-danger">{error}</div>}
        </div>
      </section>

      <ScanBand />

      <main className="relative mx-auto max-w-6xl px-4 pb-16 sm:px-8">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr] lg:gap-10 xl:grid-cols-[1fr_1.4fr_19rem]">
          <div className="space-y-8 self-start">
            <ExampleCard info={example} busy={busy || python.state !== "ready"} waiting={python.state !== "ready"}
              onOpen={() => go(api.openExample)}
              onReset={() => go(api.resetExample, "setup")} />
            <LearnCard />
            <SandboxCard />
          </div>

          <section>
            <div className="label mb-3">Projects</div>
            <div className="space-y-2.5">
              {projects?.map((p) => {
                const stage = STAGES.find((s) => s.key === resumeStage(p));
                return (
                  <div key={p.id}
                    className="panel group flex items-center gap-2 transition-colors hover:border-accent-lo hover:bg-raised">
                    <button className="flex min-w-0 flex-1 items-center gap-3 p-4 text-left"
                      onClick={() => navigate(`/p/${p.id}/${resumeStage(p)}`)}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-medium text-ink">{p.name}</span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {p.n_lines} line{p.n_lines === 1 ? "" : "s"} · last open on {stage?.label} · {new Date(p.updated_at).toLocaleDateString()}
                        </span>
                      </span>
                      <ChevronRight size={18} className="shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                    </button>
                    <button className="icon-btn mr-3 hover:!text-danger" title="Delete project" aria-label={`Delete ${p.name}`}
                      onClick={async () => {
                        if (!confirm(`Delete project "${p.name}"? This removes all its data from this browser.`)) return;
                        try { await api.deleteProject(p.id); } catch (e) { setError(String(e)); }
                        load();
                      }}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                );
              })}
              {projects?.length === 0 && <p className="text-sm text-muted">No projects yet. Name one above to start.</p>}
            </div>
            {used !== null && hasData && (
              <p className="mt-4 text-xs text-faint">{formatBytes(used)} stored in this browser</p>
            )}
          </section>

          <ConverterCard />
        </div>
      </main>

      <footer className="relative mx-auto max-w-6xl px-4 pb-6 text-center text-xs text-faint sm:px-8">
        © 2026 Ilya Gorbunov, University of Twente
      </footer>
    </div>
  );
}

/** The bundled example lines. They live outside the project list: opening
 *  them either loads the files or drops you back on the stage you left. */
function ExampleCard({ info, busy, waiting, onOpen, onReset }: {
  info: ExampleInfo | null;
  busy: boolean;
  waiting: boolean;
  onOpen: () => void;
  onReset: () => void;
}) {
  if (!info) return null;
  const stage = STAGES.find((s) => s.key === info.last_stage);
  return (
    <div className="panel border-dashed p-5 transition-colors hover:border-accent-lo">
      <div className="label mb-2">Example</div>
      <div className="text-lg font-medium">{info.name}</div>
      <div className="mt-1.5 text-sm text-muted">
        {info.exists ? (
          <>
            {info.n_lines} lines · last open on <b className="font-medium text-soft">{stage?.label ?? info.last_stage}</b>
            {info.updated_at && <> · {new Date(info.updated_at).toLocaleDateString()}</>}
          </>
        ) : (
          "A 23-line grid from the centre of Enschede. The line positions are already set. Processing and picking are up to you."
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy} onClick={onOpen}>
          {waiting ? "Starting Python…" : info.exists ? `Resume: ${stage?.label ?? info.last_stage}` : "Open example"}
        </button>
        {info.exists && (
          <button className="btn" disabled={busy} title="Delete your work on the example and load it again"
            onClick={() => confirm("Start the example over? All work on it is lost.") && onReset()}>
            Start over
          </button>
        )}
      </div>
    </div>
  );
}

/** A side card: files dropped or chosen here open the converter. They never
 *  become a project, and the page's own drop handler does not see them. */
function ConverterCard() {
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const open = (files: File[]) => {
    if (files.length) handOff(files);
    navigate("/convert");
  };
  return (
    <aside className="panel self-start p-5 lg:col-span-2 xl:col-span-1">
      <div className="label mb-2">Converter</div>
      <p className="text-sm text-muted">Change GPR files from one format to another. No project needed.</p>
      <div data-convert-drop
        className={`mt-4 rounded border border-dashed p-4 text-center text-sm transition-colors ${over ? "border-accent bg-accent/5" : "border-line"}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); open(Array.from(e.dataTransfer.files)); }}>
        <button className="text-soft hover:text-accent-hi" onClick={() => fileRef.current?.click()}>
          <Upload size={16} className="mr-1.5 inline align-text-bottom" />Drop files or click to choose
        </button>
        <input ref={fileRef} type="file" multiple hidden
          onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; open(f); }} />
      </div>
      <button className="btn mt-3 w-full justify-center" onClick={() => navigate("/convert")}>
        <ArrowRightLeft size={16} /> Open converter
      </button>
    </aside>
  );
}
