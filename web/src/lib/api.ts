/** The app's data layer.
 *
 * Projects live in the browser (IndexedDB), the original GPR files next to
 * them. Processing runs in Python (the gpro package, in a web worker). Every
 * mutation returns the full, freshly derived project state, so pages can just
 * replace what they hold.
 */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { python, type PythonError } from "../python/client";
import { packagesFor } from "./convert";
import { db } from "./db";
import { UTILITY_COLORS } from "./theme";

/* ------------------------------------------------------------------ types */

export interface LineMeta {
  id: string;
  group_id: "group_1" | "group_2";
  position: number;
  name: string;
  format: string;
  n_traces: number;
  n_samples: number;
  dt_ns: number;
  twtt_ns: number;
  fs_mhz: number;
  nyq_mhz: number;
  nominal_freq_mhz: number | null;
  antenna_sep_m: number | null;
  timezero_ns: number | null;
  trace_spacing_m_hd: number | null;
}

export interface Geometry {
  origin_x: number;
  origin_y: number;
  azimuth_deg: number;
  trace_spacing_m: number;
  line_spacing_m: number;
  snake: boolean;
}

export interface PipelineStep {
  /** a gpro filter name, or "custom" for the user's own Python */
  step_key: string;
  instance_id: string;
  enabled: boolean;
  params: Record<string, unknown>;
  code?: string;
}

export interface Pick {
  id: string;
  line_id: string;
  trace_idx: number;
  time_ns: number;
  x: number;
  y: number;
  z: number;
  v_used: number;
}

export interface Utility {
  id: string;
  name: string;
  color: string;
  pick_ids: string[];
}

/** Workflow stage keys — also the route segment under #/p/{id}/. */
export type Stage = "setup" | "process" | "pick" | "map" | "export";

export interface ProjectState {
  id: string;
  name: string;
  is_example: boolean;
  last_stage: Stage;
  /** ISO time of the last change to the project */
  updated_at: string;
  survey_mode: "single" | "cross_grid";
  velocity_m_per_ns: number;
  lines: LineMeta[];
  geometry: Record<string, Geometry>;
  pipelines: Record<string, { steps: PipelineStep[] }>;
  picks: Pick[];
  utilities: Utility[];
}

export interface ExampleInfo {
  name: string;
  exists: boolean;
  id: string | null;
  n_lines: number;
  last_stage: Stage;
  updated_at: string | null;
}

/** One setting of a filter, as described by gpro.catalog. */
export interface ProcessorParam {
  name: string;
  label: string;
  kind: "number" | "choice" | "switch";
  minimum: number | null;
  maximum: number | null;
  step: number | null;
  unit: string;
  choices: string[];
  help: string;
  show_if: Record<string, unknown> | null;
  maximum_from: string | null;
  default_from: string | null;
  default: unknown;
}

export interface ProcessorDesc {
  step_key: string;
  label: string;
  /** Position in a standard GPR flow; the rack sorts new steps by it. */
  stage: number;
  description: string;
  theory: string;
  code: string;
  context_args: string[];
  params: ProcessorParam[];
}

export interface Radargram {
  data: Uint8Array; // row-major (nSamples × nTraces)
  nSamples: number;
  nTraces: number;
  dtNs: number;
  twttNs: number;
  envelope: boolean;
}

/* ------------------------------------------------------------- storage */

interface FileRef {
  id: string;
  name: string;
  size: number;
}

type StoredLine = Omit<LineMeta, "twtt_ns" | "fs_mhz" | "nyq_mhz"> & { files: FileRef[] };

interface StoredPick {
  id: string;
  line_id: string;
  trace_idx: number;
  time_ns: number;
}

interface StoredProject {
  schema: 1;
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  is_example: boolean;
  /** version of the bundled example data; set on the example project only */
  example_version?: number;
  last_stage: Stage;
  survey_mode: "single" | "cross_grid";
  velocity_m_per_ns: number;
  lines: StoredLine[];
  geometry: Record<string, Geometry>;
  pipelines: Record<string, { steps: PipelineStep[] }>;
  picks: StoredPick[];
  utilities: Utility[];
}

/** The bundled example: a 7 × 3.5 m grid in Enschede centrum, pulseEKKO PRO
 *  500 MHz, 0.02 m trace step, 0.5 m line spacing. LINE00-14 run north and
 *  step east from the origin; LINE15-22 run east. Ties at the crossings put
 *  LINE15 at the south edge and LINE22 at the north edge. */
const EXAMPLE_NAME = "Example project";
const EXAMPLE_LINES = Array.from({ length: 23 }, (_, i) => `LINE${String(i).padStart(2, "0")}`);
const EXAMPLE_GEOMETRY: Record<string, Geometry> = {
  group_1: { origin_x: 0, origin_y: 0, azimuth_deg: 0, trace_spacing_m: 0.02, line_spacing_m: 0.5, snake: false },
  // lines step to the right of travel (south), so the first slot is the north edge
  group_2: { origin_x: 0, origin_y: 3.5, azimuth_deg: 90, trace_spacing_m: 0.02, line_spacing_m: 0.5, snake: false },
};
/** Bump when the bundled example files or layout change: a stored example
 *  with another version is deleted and loaded again. */
const EXAMPLE_VERSION = 3;
const isCurrentExample = (p: StoredProject) => p.is_example && p.example_version === EXAMPLE_VERSION;

const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
const now = () => new Date().toISOString();

const DEFAULT_GEOMETRY: Record<string, Geometry> = {
  group_1: { origin_x: 0, origin_y: 0, azimuth_deg: 0, trace_spacing_m: 0.05, line_spacing_m: 0.5, snake: false },
  group_2: { origin_x: 0, origin_y: 0, azimuth_deg: 90, trace_spacing_m: 0.05, line_spacing_m: 0.5, snake: false },
};

function blankProject(name: string): StoredProject {
  const t = now();
  return {
    schema: 1, id: newId(), name, created_at: t, updated_at: t,
    is_example: false, last_stage: "setup", survey_mode: "single",
    velocity_m_per_ns: 0.1, lines: [],
    geometry: structuredClone(DEFAULT_GEOMETRY),
    pipelines: { group_1: { steps: [] }, group_2: { steps: [] } },
    picks: [], utilities: [],
  };
}

/** line id -> project id, filled whenever a project passes through here */
const owner = new Map<string, string>();

async function load(pid: string): Promise<StoredProject> {
  const p = await db.getProject<StoredProject>(pid);
  if (!p) throw new Error("This project does not exist in this browser.");
  for (const l of p.lines) owner.set(l.id, p.id);
  return p;
}

const locks = new Map<string, Promise<unknown>>();

/** Read-modify-write a project, one change at a time. */
function change(pid: string, fn: (p: StoredProject) => void | Promise<void>, touch = true): Promise<StoredProject> {
  const run = (locks.get(pid) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const p = await load(pid);
      await fn(p);
      if (touch) p.updated_at = now();
      await db.putProject(p);
      for (const l of p.lines) owner.set(l.id, p.id);
      return p;
    });
  locks.set(pid, run);
  return run;
}

/* -------------------------------------------------------- derived state */

const groupOf = (p: StoredProject | ProjectState, line: { group_id: string }) =>
  p.survey_mode === "cross_grid" ? line.group_id : "group_1";

function sortedLines<T extends { position: number }>(lines: T[]): T[] {
  return [...lines].sort((a, b) => a.position - b.position);
}

function lineMeta(l: StoredLine): LineMeta {
  const { files: _files, ...meta } = l;
  const fs = 1000 / l.dt_ns;
  return { ...meta, twtt_ns: l.dt_ns * l.n_samples, fs_mhz: fs, nyq_mhz: fs / 2 };
}

/** Site position and depth of a pick (same formula as gpro.geometry.pick_position). */
function pickPosition(geom: Geometry, lineIndex: number, nTraces: number, trace: number, timeNs: number, v: number) {
  const az = (geom.azimuth_deg * Math.PI) / 180;
  const ax = Math.sin(az), ay = Math.cos(az);
  const cx = Math.cos(az), cy = -Math.sin(az);
  let along = trace * geom.trace_spacing_m;
  if (geom.snake && lineIndex % 2 === 1) along = (nTraces - 1) * geom.trace_spacing_m - along;
  const across = lineIndex * geom.line_spacing_m;
  return {
    x: geom.origin_x + along * ax + across * cx,
    y: geom.origin_y + along * ay + across * cy,
    z: (-v * timeNs) / 2,
  };
}

function derive(p: StoredProject): ProjectState {
  const lines = sortedLines(p.lines);
  const index = new Map<string, { line: StoredLine; i: number; geom: Geometry }>();
  for (const gid of ["group_1", "group_2"]) {
    lines.filter((l) => groupOf(p, l) === gid).forEach((l, i) =>
      index.set(l.id, { line: l, i, geom: p.geometry[gid] ?? DEFAULT_GEOMETRY[gid] }));
  }
  const v = p.velocity_m_per_ns;
  const picks: Pick[] = p.picks.flatMap((k) => {
    const at = index.get(k.line_id);
    if (!at) return [];
    return [{ ...k, ...pickPosition(at.geom, at.i, at.line.n_traces, k.trace_idx, k.time_ns, v), v_used: v }];
  });
  return {
    id: p.id, name: p.name, is_example: p.is_example, last_stage: p.last_stage, updated_at: p.updated_at,
    survey_mode: p.survey_mode, velocity_m_per_ns: v,
    lines: lines.map(lineMeta), geometry: p.geometry, pipelines: p.pipelines,
    picks, utilities: p.utilities,
  };
}

/* ------------------------------------------------- python: data on lines */

const loaded = new Map<string, Promise<void>>();

/** Make sure Python holds the raw radargram of this line. */
function ensureLine(line: StoredLine): Promise<void> {
  let promise = loaded.get(line.id);
  if (!promise) {
    promise = (async () => {
      const blobs: Uint8Array[] = [];
      for (const f of line.files) {
        const bytes = await db.getFile(f.id);
        if (!bytes) throw new Error(`${f.name} is missing from browser storage.`);
        blobs.push(bytes);
      }
      await python.call("load_line", { line_id: line.id, format: line.format, names: line.files.map((f) => f.name) },
        { blobs, packages: await packagesFor(line.format) });
    })();
    promise.catch(() => loaded.delete(line.id));
    loaded.set(line.id, promise);
  }
  return promise;
}

function forgetLine(id: string) {
  loaded.delete(id);
  python.call("unload_line", { line_id: id }).catch(() => {});
}

const toPython = (steps: PipelineStep[]) =>
  steps.map((s) => ({ id: s.instance_id, filter: s.step_key, enabled: s.enabled !== false, params: s.params, code: s.code }));

async function lineContext(lid: string) {
  let pid = owner.get(lid);
  if (!pid) {
    const all = await db.allProjects<StoredProject>();
    pid = all.find((p) => p.lines.some((l) => l.id === lid))?.id;
  }
  if (!pid) throw new Error("Unknown line.");
  const p = await load(pid);
  const line = p.lines.find((l) => l.id === lid)!;
  const gid = groupOf(p, line);
  await ensureLine(line);
  return {
    line,
    steps: p.pipelines[gid]?.steps ?? [],
    args: { line_id: line.id, dt_ns: line.dt_ns, dx_m: p.geometry[gid]?.trace_spacing_m ?? 0.05 },
  };
}

/** A readable message for a failed Python call, naming the step that failed. */
export function errorMessage(e: unknown, steps?: PipelineStep[], processors?: ProcessorDesc[]): string {
  const pe = e as PythonError;
  if (pe && typeof pe === "object" && "error" in pe) {
    const idx = steps?.findIndex((s) => s.instance_id === pe.step_id) ?? -1;
    if (idx >= 0) {
      const key = steps![idx].step_key;
      const label = key === "custom" ? "Custom step" : (processors?.find((p) => p.step_key === key)?.label ?? key);
      return `Step ${idx + 1} (${label}): ${pe.error}`;
    }
    return pe.error;
  }
  return String((e as Error)?.message ?? e);
}

/* ---------------------------------------------------------- file import */

interface FileGroup {
  name: string;
  format: string;
  files: { name: string; bytes: Uint8Array }[];
}

/** Sort the dropped files into radargrams. Python knows the formats: it pairs
 *  every data file with its companions (.HD, .RAD, .DZX ...). */
async function groupUploads(files: File[]): Promise<{ groups: FileGroup[]; errors: { file: string; error: string }[] }> {
  const byName = new Map(files.map((f) => [f.name, f]));
  const { meta } = await python.call<{ groups: { data: string; files: string[]; candidates: string[] }[]; leftovers: string[] }>(
    "group_names", { names: files.map((f) => f.name) });
  const groups: FileGroup[] = [];
  for (const g of meta.groups) {
    const members = await Promise.all(g.files.map(async (n) => ({ name: n, bytes: new Uint8Array(await byName.get(n)!.arrayBuffer()) })));
    groups.push({ name: g.data, format: g.candidates.length === 1 ? g.candidates[0] : "auto", files: members });
  }
  const errors = meta.leftovers.map((file) => ({ file, error: "not a GPR data file, or its data file is missing" }));
  groups.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { groups, errors };
}

interface LineInfo {
  format?: string;
  n_samples: number;
  n_traces: number;
  dt_ns: number;
  trace_spacing_m: number | null;
  antenna_mhz: number | null;
  antenna_separation_m: number | null;
  time_zero_ns: number | null;
}

/** Store the files, let Python read them, and add them to the project as lines. */
async function ingest(p: StoredProject, groups: FileGroup[], group: (g: FileGroup) => "group_1" | "group_2" = () => "group_1") {
  const created: string[] = [];
  const errors: { file: string; error: string }[] = [];
  let position = Math.max(-1, ...p.lines.map((l) => l.position)) + 1;
  for (const g of groups) {
    const id = newId();
    try {
      const { meta } = await python.call<LineInfo>(
        "load_line", { line_id: id, format: g.format, names: g.files.map((f) => f.name) },
        { blobs: g.files.map((f) => f.bytes), packages: await packagesFor(g.format) });
      // headers store spacing as floats: 0.020000000000000018 is meant as 0.02
      if (meta.trace_spacing_m) meta.trace_spacing_m = Number(meta.trace_spacing_m.toPrecision(6));
      const refs: FileRef[] = [];
      for (const f of g.files) {
        const fid = newId();
        await db.putFile(fid, f.bytes);
        refs.push({ id: fid, name: f.name, size: f.bytes.byteLength });
      }
      loaded.set(id, Promise.resolve());
      p.lines.push({
        id, group_id: group(g), position: position++, name: g.name, format: g.format === "auto" ? meta.format ?? "auto" : g.format,
        n_traces: meta.n_traces, n_samples: meta.n_samples, dt_ns: meta.dt_ns,
        nominal_freq_mhz: meta.antenna_mhz, antenna_sep_m: meta.antenna_separation_m,
        timezero_ns: meta.time_zero_ns, trace_spacing_m_hd: meta.trace_spacing_m, files: refs,
      });
      owner.set(id, p.id);
      created.push(id);
      // the HD trace spacing becomes the default of every untouched geometry
      if (meta.trace_spacing_m) {
        for (const geom of Object.values(p.geometry)) {
          if (Math.abs(geom.trace_spacing_m - 0.05) < 1e-9) geom.trace_spacing_m = meta.trace_spacing_m;
        }
      }
    } catch (e) {
      errors.push({ file: g.name, error: errorMessage(e) });
    }
  }
  return { created, errors };
}

async function deleteStored(p: StoredProject) {
  for (const l of p.lines) {
    forgetLine(l.id);
    for (const f of l.files) await db.deleteFile(f.id);
  }
  await db.deleteProject(p.id);
}

/* ------------------------------------------------------------- catalog */

let processors: Promise<ProcessorDesc[]> | null = null;

interface CatalogFilter {
  name: string;
  label: string;
  order: number;
  summary: string;
  theory: string;
  code: string;
  context_args: string[];
  settings: ProcessorParam[];
}

/* -------------------------------------------------------- render cache */

/** Rendered radargrams, most recently used last. A 500 × 2000 line is 1 MB. */
const gramCache = new Map<string, Promise<Radargram>>();
const GRAM_CACHE_SIZE = 40;

/* ----------------------------------------------------------------- api */

export const api = {
  async listProjects() {
    const all = await db.allProjects<StoredProject>();
    return all
      .filter((p) => !p.is_example)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((p) => ({ id: p.id, name: p.name, n_lines: p.lines.length, updated_at: p.updated_at, last_stage: p.last_stage }));
  },
  async createProject(name: string) {
    const p = blankProject(name);
    await db.putProject(p);
    return derive(p);
  },
  getProject: async (id: string) => derive(await load(id)),
  patchProject: async (id: string, body: ProjectPatch) =>
    derive(await change(id, (p) => void Object.assign(p, body))),
  async deleteProject(id: string) {
    await deleteStored(await load(id));
    await db.deleteHandle(id).catch(() => {});
  },
  setLastStage: async (id: string, last_stage: Stage) => {
    await change(id, (p) => void (p.last_stage = last_stage), false);
  },

  async getExample(): Promise<ExampleInfo> {
    const ex = (await db.allProjects<StoredProject>()).find(isCurrentExample);
    return {
      name: EXAMPLE_NAME,
      exists: Boolean(ex), id: ex?.id ?? null, n_lines: ex?.lines.length ?? 0,
      last_stage: ex?.last_stage ?? "setup", updated_at: ex?.updated_at ?? null,
    };
  },
  /** Resume the example project, loading the bundled files on first use.
   *  A stored example with another EXAMPLE_VERSION is replaced. */
  async openExample(): Promise<ProjectState> {
    const all = (await db.allProjects<StoredProject>()).filter((p) => p.is_example);
    const current = all.find(isCurrentExample);
    if (current) return derive(await load(current.id));
    for (const old of all) await deleteStored(old);

    const fetchFile = async (name: string) => {
      const res = await fetch(new URL(`example/${name}`, document.baseURI));
      if (!res.ok) throw new Error(`Could not load the example file ${name}.`);
      return { name, bytes: new Uint8Array(await res.arrayBuffer()) };
    };
    const groups: FileGroup[] = await Promise.all(EXAMPLE_LINES.map(async (line) => ({
      name: `${line}.DT1`, format: "dt1",
      files: await Promise.all([fetchFile(`${line}.DT1`), fetchFile(`${line}.HD`)]),
    })));
    const p = blankProject(EXAMPLE_NAME);
    p.is_example = true;
    p.example_version = EXAMPLE_VERSION;
    p.survey_mode = "cross_grid";
    // the velocity is left for the user to fit on a hyperbola
    const { errors } = await ingest(p, groups, (g) => (g.name < "LINE15" ? "group_1" : "group_2"));
    if (errors.length) {
      await deleteStored(p);
      throw new Error(errors.map((e) => `${e.file}: ${e.error}`).join("; "));
    }
    // Group 2 in reverse: its first slot is the north edge, where LINE22 is.
    for (const l of p.lines) {
      const n = Number(l.name.slice(4, 6));
      l.position = n < 15 ? n : 15 + (22 - n);
    }
    p.geometry = structuredClone(EXAMPLE_GEOMETRY);
    await db.putProject(p);
    return derive(p);
  },
  /** Discard all work on the example and load it again. */
  async resetExample(): Promise<ProjectState> {
    for (const ex of (await db.allProjects<StoredProject>()).filter((p) => p.is_example)) await deleteStored(ex);
    return api.openExample();
  },

  async uploadLines(pid: string, files: FileList | File[]) {
    const { groups, errors } = await groupUploads(Array.from(files));
    let result = { created: [] as string[], errors: [] as { file: string; error: string }[] };
    const p = await change(pid, async (p) => void (result = await ingest(p, groups)));
    return { ...derive(p), _upload: { created: result.created, errors: [...errors, ...result.errors] } };
  },
  patchLine: async (lid: string, body: { group_id?: LineMeta["group_id"]; name?: string }) =>
    derive(await change(owner.get(lid)!, (p) => {
      const line = p.lines.find((l) => l.id === lid);
      if (line) Object.assign(line, body);
    })),
  /** Give the named lines the position slots they held between them, in this order. */
  reorderLines: async (pid: string, order: string[]) =>
    derive(await change(pid, (p) => {
      const byId = new Map(p.lines.map((l) => [l.id, l]));
      const slots = order.map((id) => byId.get(id)!.position).sort((a, b) => a - b);
      order.forEach((id, i) => (byId.get(id)!.position = slots[i]));
    })),
  deleteLine: async (lid: string) => {
    const pid = owner.get(lid)!;
    const p = await change(pid, async (p) => {
      const line = p.lines.find((l) => l.id === lid);
      if (!line) return;
      const gone = new Set(p.picks.filter((k) => k.line_id === lid).map((k) => k.id));
      p.lines = p.lines.filter((l) => l.id !== lid);
      p.picks = p.picks.filter((k) => !gone.has(k.id));
      p.utilities = p.utilities.map((u) => ({ ...u, pick_ids: u.pick_ids.filter((id) => !gone.has(id)) }));
      for (const f of line.files) await db.deleteFile(f.id);
    });
    forgetLine(lid);
    return derive(p);
  },
  /** Apply one time window (ns) to every line: Δt = window / samples. */
  setTwttAll: async (pid: string, twtt_ns: number) =>
    derive(await change(pid, (p) => p.lines.forEach((l) => (l.dt_ns = twtt_ns / l.n_samples)))),

  patchGeometry: async (pid: string, gid: string, body: Partial<Geometry>) =>
    derive(await change(pid, (p) => void (p.geometry[gid] = { ...(p.geometry[gid] ?? DEFAULT_GEOMETRY[gid]), ...body }))),

  getProcessors(): Promise<ProcessorDesc[]> {
    processors ??= python.call<{ filters: CatalogFilter[] }>("catalog").then(({ meta }) =>
      meta.filters.map((f) => ({
        step_key: f.name, label: f.label, stage: f.order, description: f.summary,
        theory: f.theory, code: f.code, context_args: f.context_args, params: f.settings,
      })));
    processors.catch(() => (processors = null));
    return processors;
  },
  putPipeline: async (pid: string, gid: string, steps: PipelineStep[]) => {
    await change(pid, (p) => void (p.pipelines[gid] = { steps }));
    return { steps };
  },
  checkCustomStep: (code: string) => python.call<{ parameters: string[] }>("check_custom", { code }),

  async createPick(pid: string, body: { line_id: string; trace_idx: number; time_ns: number }): Promise<Pick> {
    const id = newId();
    const p = await change(pid, (p) => void p.picks.push({ id, ...body }));
    return derive(p).picks.find((k) => k.id === id)!;
  },
  deletePick: async (pickId: string) => {
    const pid = (await db.allProjects<StoredProject>()).find((p) => p.picks.some((k) => k.id === pickId))?.id;
    if (!pid) return;
    await change(pid, (p) => {
      p.picks = p.picks.filter((k) => k.id !== pickId);
      p.utilities = p.utilities.map((u) => ({ ...u, pick_ids: u.pick_ids.filter((id) => id !== pickId) }));
    });
  },
  deleteLinePicks: async (lid: string) =>
    derive(await change(owner.get(lid)!, (p) => {
      const gone = new Set(p.picks.filter((k) => k.line_id === lid).map((k) => k.id));
      p.picks = p.picks.filter((k) => !gone.has(k.id));
      p.utilities = p.utilities.map((u) => ({ ...u, pick_ids: u.pick_ids.filter((id) => !gone.has(id)) }));
    })),
  deleteAllPicks: async (pid: string) =>
    derive(await change(pid, (p) => {
      p.picks = [];
      p.utilities = p.utilities.map((u) => ({ ...u, pick_ids: [] }));
    })),

  async createUtility(pid: string, body: { name?: string; color?: string; pick_ids?: string[] }): Promise<Utility> {
    let util: Utility | null = null;
    await change(pid, (p) => {
      const n = p.utilities.length;
      util = {
        id: newId(), name: body.name ?? `Utility ${n + 1}`,
        color: body.color ?? UTILITY_COLORS[n % UTILITY_COLORS.length], pick_ids: body.pick_ids ?? [],
      };
      p.utilities.push(util);
    });
    return util!;
  },
  patchUtility: async (uid: string, body: Partial<Utility>) => {
    const pid = (await db.allProjects<StoredProject>()).find((p) => p.utilities.some((u) => u.id === uid))!.id;
    let util: Utility | null = null;
    await change(pid, (p) => {
      p.utilities = p.utilities.map((u) => (u.id === uid ? (util = { ...u, ...body, id: uid }) : u));
    });
    return util!;
  },
  deleteUtility: async (uid: string) => {
    const pid = (await db.allProjects<StoredProject>()).find((p) => p.utilities.some((u) => u.id === uid))?.id;
    if (pid) await change(pid, (p) => void (p.utilities = p.utilities.filter((u) => u.id !== uid)));
  },

  /** Mean |amplitude| per sample across traces — the decay curve the gain
   *  view plots. `upto` truncates the pipeline the same way the render does. */
  async getEnvelope(lid: string, upto?: number) {
    const { steps, args } = await lineContext(lid);
    const use = upto === undefined ? steps : steps.slice(0, upto);
    const { meta, arrays } = await python.call<{ dt_ns: number }>("amplitude_decay", { ...args, steps: toPython(use) });
    const amp = Array.from(arrays[0] as Float32Array);
    return { t_ns: amp.map((_, i) => i * meta.dt_ns), amp, dt_ns: meta.dt_ns };
  },

  /** `upto` limits the "processed" curve to the first N pipeline steps; asking
   *  for N and N+1 brackets a single filter. */
  async getSpectrum(lid: string, upto?: number) {
    const { steps, args } = await lineContext(lid);
    const use = upto === undefined ? steps : steps.slice(0, upto);
    const { meta, arrays } = await python.call<{ nyq_mhz: number }>("spectrum", { ...args, steps: toPython(use) });
    return {
      freqs_mhz: Array.from(arrays[0] as Float32Array),
      raw: Array.from(arrays[1] as Float32Array),
      processed: arrays[2] ? Array.from(arrays[2] as Float32Array) : undefined,
      nyq_mhz: meta.nyq_mhz,
    };
  },

  async fetchRadargram(lid: string, opts: {
    processed?: boolean; clipPct?: number; envelope?: boolean;
    /** Apply only the first N pipeline steps; omit for the whole pipeline. */
    upto?: number;
    /** Return the difference against the pipeline truncated to this many steps.
     *  With upto=N and diffFrom=N-1 that is exactly what step N did. */
    diffFrom?: number;
    /** Skip the shared cache (thumbnails keep their own small copy). */
    noCache?: boolean;
  } = {}): Promise<Radargram> {
    const { line, steps, args } = await lineContext(lid);
    let use = opts.processed === false ? [] : steps;
    if (opts.processed !== false && opts.upto !== undefined) use = use.slice(0, opts.upto);
    const diff = opts.diffFrom !== undefined ? toPython(steps.slice(0, opts.diffFrom)) : null;
    const request = {
      ...args, steps: toPython(use), diff_steps: diff, clip_pct: opts.clipPct ?? 99, envelope: opts.envelope ?? false,
    };
    // Same line, same steps, same settings: same picture. Flipping back and
    // forth between lines (or hovering them in the line browser) is then free.
    const key = JSON.stringify(request);
    const hit = opts.noCache ? undefined : gramCache.get(key);
    if (hit) {
      gramCache.delete(key);
      gramCache.set(key, hit);
      return hit;
    }
    const job = (async (): Promise<Radargram> => {
      const { meta, arrays } = await python.call<{ n_samples: number; n_traces: number }>("render", request);
      return {
        data: arrays[0] as Uint8Array,
        nSamples: meta.n_samples,
        nTraces: meta.n_traces,
        dtNs: line.dt_ns,
        // time-zero correction crops the top, so the processed window is shorter
        twttNs: line.dt_ns * meta.n_samples,
        envelope: opts.envelope ?? false,
      };
    })();
    if (opts.noCache) return job;
    gramCache.set(key, job);
    job.catch(() => gramCache.delete(key));
    while (gramCache.size > GRAM_CACHE_SIZE) gramCache.delete(gramCache.keys().next().value!);
    return job;
  },

  /** A standalone Python script that runs this pipeline on a file.
   *  `groupLabel` names the group when the two groups have their own pipelines. */
  async workflowScript(pid: string, gid: string, groupLabel?: string) {
    const p = await load(pid);
    const line = sortedLines(p.lines).find((l) => groupOf(p, l) === gid) ?? p.lines[0];
    const { meta } = await python.call<{ code: string; file_name: string }>("export_script", {
      steps: toPython(p.pipelines[gid]?.steps ?? []),
      name: groupLabel ? `${p.name} ${groupLabel}` : p.name,
      example_file: line?.files[0]?.name ?? "LINE01.DT1",
    });
    return { code: meta.code, fileName: meta.file_name };
  },

  /** The whole project, data files included, as one zip. */
  async projectFile(pid: string): Promise<Uint8Array> {
    const p = await load(pid);
    const entries: Record<string, Uint8Array> = { "project.json": strToU8(JSON.stringify(p, null, 1)) };
    for (const l of p.lines)
      for (const f of l.files) {
        const bytes = await db.getFile(f.id);
        if (bytes) entries[`files/${f.id}/${f.name}`] = bytes;
      }
    return zipSync(entries, { level: 6 });
  },
  async openProjectFile(bytes: Uint8Array): Promise<ProjectState> {
    const entries = unzipSync(bytes);
    if (!entries["project.json"]) throw new Error("Not a GPRo project file (no project.json inside).");
    const p = JSON.parse(strFromU8(entries["project.json"])) as StoredProject;
    if (p.schema !== 1) throw new Error("This project file was made by a newer version of GPRo.");
    // fresh ids, so opening a file never overwrites a project already here
    p.id = newId();
    p.is_example = false;
    for (const l of p.lines) {
      l.files = await Promise.all(l.files.map(async (f) => {
        const content = entries[`files/${f.id}/${f.name}`];
        if (!content) throw new Error(`The project file is missing ${f.name}.`);
        const id = newId();
        await db.putFile(id, content);
        return { ...f, id };
      }));
    }
    p.updated_at = now();
    await db.putProject(p);
    return derive(await load(p.id));
  },
};

/** Project fields that patchProject may change. */
type ProjectPatch = Partial<{
  name: string;
  survey_mode: ProjectState["survey_mode"];
  velocity_m_per_ns: number;
}>;

/* -------------------------------------------------------------- exports */

export function picksCsv(p: ProjectState): string {
  const lineName = new Map(p.lines.map((l) => [l.id, l]));
  const utilOf = new Map<string, string>();
  for (const u of p.utilities) for (const id of u.pick_ids) utilOf.set(id, u.name);
  const rows = p.picks.map((k) => [
    k.id, lineName.get(k.line_id)?.name ?? "", lineName.get(k.line_id)?.group_id ?? "",
    k.trace_idx.toFixed(2), k.time_ns.toFixed(3), k.x.toFixed(3), k.y.toFixed(3), k.z.toFixed(3),
    Math.abs(k.z).toFixed(3), k.v_used.toFixed(4), utilOf.get(k.id) ?? "",
  ]);
  const head = ["pick_id", "line", "group", "trace", "time_ns", "x_m", "y_m", "z_m", "depth_m", "velocity_m_ns", "utility"];
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

export function picksGeojson(p: ProjectState) {
  const utilOf = new Map<string, string>();
  for (const u of p.utilities) for (const id of u.pick_ids) utilOf.set(id, u.name);
  const lineName = new Map(p.lines.map((l) => [l.id, l.name]));
  return {
    type: "FeatureCollection",
    name: `${p.name} picks (local frame, metres)`,
    features: p.picks.map((k) => ({
      type: "Feature",
      properties: { id: k.id, line: lineName.get(k.line_id), time_ns: k.time_ns, depth_m: Math.abs(k.z), utility: utilOf.get(k.id) ?? null },
      geometry: { type: "Point", coordinates: [k.x, k.y, k.z] },
    })),
  };
}

export function utilitiesGeojson(p: ProjectState) {
  const pickById = new Map(p.picks.map((k) => [k.id, k]));
  return {
    type: "FeatureCollection",
    name: `${p.name} utilities (local frame, metres)`,
    features: p.utilities.flatMap((u) => {
      const pts = u.pick_ids.map((id) => pickById.get(id)).filter((k): k is Pick => Boolean(k));
      if (pts.length < 2) return [];
      const depths = pts.map((k) => Math.abs(k.z));
      let length = 0;
      for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      return [{
        type: "Feature",
        properties: {
          name: u.name, color: u.color, n_picks: pts.length, length_m: length,
          depth_min_m: Math.min(...depths), depth_mean_m: depths.reduce((a, b) => a + b, 0) / depths.length,
          depth_max_m: Math.max(...depths),
        },
        geometry: { type: "LineString", coordinates: pts.map((k) => [k.x, k.y, k.z]) },
      }];
    }),
  };
}

function csvCell(v: string) {
  return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

export function download(name: string, content: BlobPart, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
