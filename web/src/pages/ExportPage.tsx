import { Download } from "lucide-react";
import { useState } from "react";
import { useProject } from "../components/ProjectProvider";
import { api, download, errorMessage, picksCsv, picksGeojson, utilitiesGeojson } from "../lib/api";

/** Export stage: downloads for the processing script, picks, utilities and the project. */
export default function ExportPage() {
  const { project: p } = useProject();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!p) return <p className="text-muted">Loading…</p>;
  const safe = p.name.replace(/[^\w-]+/g, "_") || "project";

  async function run(key: string, fn: () => Promise<void> | void) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  // one script per distinct pipeline
  const separate = p.survey_mode === "cross_grid"
    && JSON.stringify(p.pipelines.group_2?.steps) !== JSON.stringify(p.pipelines.group_1?.steps);
  const scriptGroups = separate ? ["group_1", "group_2"] : ["group_1"];

  const items: { key: string; title: string; desc: string; disabled?: boolean; action: () => Promise<void> | void }[] = [
    ...scriptGroups.map((gid) => ({
      key: `script-${gid}`,
      title: `Processing script (Python)${separate ? (gid === "group_1" ? ", group 1" : ", group 2") : ""}`,
      desc: "A script with the file reader and every filter in the pipeline, with your settings. Needs NumPy, SciPy and Matplotlib.",
      action: async () => {
        const label = separate ? (gid === "group_1" ? "group 1" : "group 2") : undefined;
        const { code, fileName } = await api.workflowScript(p.id, gid, label);
        download(fileName, code, "text/x-python");
      },
    })),
    {
      key: "picks.csv", title: "Picks (CSV)",
      desc: "Each pick with trace, time, local X, Y, Z, depth, velocity and utility.",
      action: () => download(`${safe}_picks.csv`, picksCsv(p), "text/csv"),
    },
    {
      key: "picks.geojson", title: "Picks (GeoJSON points)",
      desc: "Points in local survey metres, not GPS coordinates.",
      action: () => download(`${safe}_picks.geojson`, JSON.stringify(picksGeojson(p), null, 1), "application/geo+json"),
    },
    {
      key: "utilities.geojson", title: "Utilities (GeoJSON lines)",
      desc: "Each utility as a 3D line with depth statistics.",
      disabled: p.utilities.length === 0,
      action: () => download(`${safe}_utilities.geojson`, JSON.stringify(utilitiesGeojson(p), null, 1), "application/geo+json"),
    },
    {
      key: "project.json", title: "Project settings (JSON)",
      desc: "Settings, pipeline, picks and utilities, without the radar files.",
      action: () => download(`${safe}.json`, JSON.stringify(p, null, 1), "application/json"),
    },
    {
      key: "project.zip", title: "Project file (.gpro.zip)",
      desc: "Everything, radar files included. Open it from the home page on any computer.",
      action: async () => download(`${safe}.gpro.zip`, (await api.projectFile(p.id)) as BlobPart, "application/zip"),
    },
  ];

  return (
    <div className="max-w-2xl space-y-3">
      {items.map((it) => (
        <div key={it.key} className={`panel flex items-center gap-4 p-4 ${it.disabled ? "opacity-50" : ""}`}>
          <div className="flex-1">
            <div className="text-sm font-medium">{it.title}</div>
            <div className="mt-0.5 text-xs text-muted">{it.desc}</div>
          </div>
          <button className={`btn ${it.disabled ? "" : "btn-primary"}`} disabled={it.disabled || busy !== null}
            onClick={() => run(it.key, it.action)}>
            <Download size={16} />{busy === it.key ? "Preparing…" : "Download"}
          </button>
        </div>
      ))}
      {error && <p className="text-xs text-danger">{error}</p>}
      <p className="pt-2 text-xs text-muted">
        {p.picks.length} picks, {p.utilities.length} utilities. Coordinates are in the local survey frame, in metres.
      </p>
    </div>
  );
}
