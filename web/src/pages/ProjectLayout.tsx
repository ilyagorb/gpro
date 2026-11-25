import { PanelLeftClose, PanelLeftOpen, Save } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "../components/Logo";
import { ProjectProvider, STAGES, stageUnlocked, useProject } from "../components/ProjectProvider";
import PythonStatus from "../components/PythonStatus";
import { api, Stage } from "../lib/api";
import { usePersistentState } from "../lib/persist";
import { canPickFile, getSaveRecord, saveProject, SaveRecord } from "../lib/saveFile";
import ExportPage from "./ExportPage";
import MapPage from "./MapPage";
import PickPage from "./PickPage";
import ProcessPage from "./ProcessPage";
import SetupPage from "./SetupPage";

/** A project: header with save and stage navigation, a summary sidebar, and the current stage. */
export default function ProjectLayout({ projectId, stage }: { projectId: string; stage: string }) {
  return (
    <ProjectProvider projectId={projectId}>
      <Shell projectId={projectId} current={stage} />
    </ProjectProvider>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Shell({ projectId, current }: { projectId: string; current: string }) {
  const { project, error } = useProject();
  const [sidebarOpen, setSidebarOpen] = usePersistentState("gpro.sidebar", true);
  const [record, setRecord] = useState<SaveRecord | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Remember where each project was left so the home page can resume it.
  const loadedId = project?.id;
  useEffect(() => {
    if (loadedId !== projectId || !STAGES.some((s) => s.key === current)) return;
    api.setLastStage(projectId, current as Stage).catch(() => {});
  }, [loadedId, projectId, current]);

  useEffect(() => {
    let alive = true;
    setRecord(undefined);
    getSaveRecord(projectId).then((r) => alive && setRecord(r ?? null));
    return () => { alive = false; };
  }, [projectId]);

  const save = useCallback(async (asNew = false) => {
    if (!project || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await saveProject(project.id, project.name, asNew);
      if (r) setRecord(r);
    } catch (e) {
      setSaveError(`Could not save: ${(e as Error)?.message ?? e}`);
    } finally {
      setSaving(false);
    }
  }, [project, saving]);

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  let status = "";
  let statusTitle = "";
  if (record === null) {
    status = "Only in this browser";
    statusTitle = "Not saved to a file yet";
  } else if (record && project) {
    const changed = project.updated_at > record.projectUpdatedAt;
    status = changed ? "Unsaved changes" : `Saved ${time(record.savedAt)}`;
    statusTitle = `${record.fileName}${changed ? ": changed since the last save" : ""}`;
  }

  const nSteps = project
    ? Math.max(...Object.values(project.pipelines).map((pl) => pl.steps.filter((s) => s.enabled).length), 0)
    : 0;
  const currentIdx = STAGES.findIndex((s) => s.key === current);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg/95 px-4 py-2.5">
        <a href="#/" className="flex shrink-0 items-center text-ink transition-colors hover:text-accent" title="All projects">
          <Logo />
        </a>
        <span className="text-faint">/</span>
        <span className="min-w-0 max-w-[40vw] truncate text-sm font-medium">{project?.name ?? "…"}</span>
        {project?.is_example && (
          <span className="rounded border border-line px-1.5 py-0.5 text-xs tracking-wide text-muted uppercase">Example</span>
        )}

        <div className="ml-auto flex items-center gap-3 lg:order-last lg:ml-0">
          {project && (
            <div className="flex items-center gap-2">
              <button className="btn !py-1" disabled={saving} onClick={() => save()}
                title={canPickFile() ? "Save to a project file (Ctrl+S)" : "Download the project file (Ctrl+S)"}>
                <Save size={16} /> Save
              </button>
              {canPickFile() && record && (
                <button className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline" disabled={saving}
                  onClick={() => save(true)} title="Save to a different file">
                  Save as…
                </button>
              )}
              <span className={`hidden text-xs sm:inline ${status === "Unsaved changes" ? "text-accent" : "text-faint"}`} title={statusTitle}>
                {status}
              </span>
            </div>
          )}
          <PythonStatus />
        </div>

        <nav className="order-last flex w-full flex-wrap items-center gap-y-1 lg:order-none lg:w-auto lg:flex-1 lg:justify-center">
          {STAGES.map((s, i) => {
            const unlocked = stageUnlocked(project, s.key);
            const active = current === s.key;
            const done = i < currentIdx;
            return (
              <div key={s.key} className="flex items-center">
                {i > 0 && <span className={`mx-1 h-px w-3 sm:w-5 ${done || active ? "bg-accent-lo" : "bg-line"}`} />}
                <a
                  href={unlocked ? `#/p/${projectId}/${s.key}` : undefined}
                  aria-disabled={!unlocked}
                  aria-current={active ? "step" : undefined}
                  className={`flex items-center gap-2 rounded-full border px-2.5 py-1 text-sm transition-colors sm:px-3 ${
                    active
                      ? "border-accent bg-accent/10 text-accent-hi"
                      : unlocked
                        ? "border-line text-soft hover:border-accent-lo hover:text-ink"
                        : "cursor-not-allowed border-transparent text-faint"
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ${
                      active ? "bg-accent text-accent-ink" : done ? "bg-accent-lo/60 text-ink" : "bg-raised text-muted"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className={active ? "" : "hidden sm:inline"}>{s.label}</span>
                </a>
              </div>
            );
          })}
        </nav>
      </header>

      {(error || saveError) && (
        <div className="border-b border-danger/50 bg-danger/10 px-4 py-2 text-sm text-danger">{error ?? saveError}</div>
      )}

      <div className="flex flex-1">
        <aside className={`shrink-0 border-r border-line text-sm transition-all ${sidebarOpen ? "w-52 space-y-3 p-4 xl:w-60" : "w-10 p-1.5"}`}>
          <div className="flex items-center justify-between">
            {sidebarOpen && <div className="label">Project</div>}
            <button
              className="icon-btn"
              title={sidebarOpen ? "Hide panel" : "Show panel"}
              aria-label={sidebarOpen ? "Hide panel" : "Show panel"}
              onClick={() => setSidebarOpen((o) => !o)}
            >
              {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </button>
          </div>
          {sidebarOpen && project && (
            <>
              <Row k="Lines" v={String(project.lines.length)} />
              <Row k="Velocity" v={`${project.velocity_m_per_ns.toFixed(3)} m/ns`} />
              <Row k="Pipeline" v={nSteps === 0 ? "no filters" : `${nSteps} filter${nSteps === 1 ? "" : "s"}`} />
              <Row k="Picks" v={String(project.picks.length)} />
              <Row k="Utilities" v={String(project.utilities.length)} />
              {project.lines[0] && (
                <div className="space-y-0.5 rounded bg-well p-2 text-xs leading-relaxed">
                  <Row k="Sample interval" v={`${project.lines[0].dt_ns.toPrecision(4)} ns`} />
                  <Row k="Sampling rate" v={`${project.lines[0].fs_mhz.toFixed(1)} MHz`} />
                  <Row k="Nyquist" v={`${project.lines[0].nyq_mhz.toFixed(1)} MHz`}
                    title="The highest frequency these samples can record" />
                  <Row k="Time window" v={`${project.lines[0].twtt_ns.toFixed(1)} ns`} />
                </div>
              )}
            </>
          )}
        </aside>
        <main className="min-w-0 flex-1 p-4 sm:p-5">
          {!project ? (
            <p className="text-muted">Loading…</p>
          ) : !stageUnlocked(project, current) ? (
            <p className="text-muted">Load files in Setup first.</p>
          ) : current === "process" ? (
            <ProcessPage />
          ) : current === "pick" ? (
            <PickPage />
          ) : current === "map" ? (
            <MapPage />
          ) : current === "export" ? (
            <ExportPage />
          ) : (
            <SetupPage />
          )}
        </main>
      </div>
    </div>
  );
}

function Row({ k, v, title }: { k: string; v: string; title?: string }) {
  return (
    <div className="flex justify-between gap-2" title={title}>
      <span className="text-muted">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}
