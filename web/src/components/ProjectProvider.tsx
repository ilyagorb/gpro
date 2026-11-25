/** The open project, shared by the stage pages: loaded once, then replaced by
 *  the full state each change returns. Also the rules for which stages are open. */

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, ProjectState, Stage } from "../lib/api";

interface Ctx {
  project: ProjectState | null;
  error: string | null;
  reload: () => Promise<void>;
  /** Run an api call that returns full state; errors surface in the banner. */
  mutate: (fn: () => Promise<ProjectState>) => Promise<void>;
}

const ProjectCtx = createContext<Ctx | null>(null);

export function ProjectProvider({ projectId, children }: { projectId: string; children: React.ReactNode }) {
  const [project, setProject] = useState<ProjectState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setProject(await api.getProject(projectId));
      setError(null);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  }, [projectId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const mutate = useCallback(async (fn: () => Promise<ProjectState>) => {
    try {
      setProject(await fn());
      setError(null);
    } catch (e) {
      setError(String((e as Error)?.message ?? (e as { error?: string })?.error ?? e));
    }
  }, []);

  return <ProjectCtx.Provider value={{ project, error, reload, mutate }}>{children}</ProjectCtx.Provider>;
}

export function useProject(): Ctx {
  const ctx = useContext(ProjectCtx);
  if (!ctx) throw new Error("useProject outside ProjectProvider");
  return ctx;
}

/** Stage unlock rules: loading files is the only prerequisite.
 *  Processing is optional — the pipeline defaults to a pass-through, so picking,
 *  mapping and exporting work on raw data just as well. */
export function stageUnlocked(p: ProjectState | null, stage: string): boolean {
  if (!p) return false;
  return stage === "setup" || p.lines.length > 0;
}

export const STAGES: { key: Stage; label: string }[] = [
  { key: "setup", label: "Setup" },
  { key: "process", label: "Process" },
  { key: "pick", label: "Pick" },
  { key: "map", label: "Map" },
  { key: "export", label: "Export" },
];

/** Where to drop a returning visitor: their last stage, if it is still open. */
export function resumeStage(p: { last_stage: Stage; lines?: unknown[]; n_lines?: number }): Stage {
  const hasLines = (p.lines?.length ?? p.n_lines ?? 0) > 0;
  return p.last_stage === "setup" || hasLines ? p.last_stage : "setup";
}
