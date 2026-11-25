/**
 * Client side of the file converter: typed calls to the Python bridge and the
 * hand-off of files from the home page to the converter page.
 *
 * Nothing here touches the projects in IndexedDB.
 */
import { python } from "../python/client";

export interface FormatOption { name: string; label: string; choices: string[]; default: string; choice_labels?: string[] }

export interface FormatInfo {
  key: string;
  label: string;
  extensions: string[];
  companions: string[];
  can_read: boolean;
  can_write: boolean;
  options: FormatOption[];
  packages: string[];
  note: string;
  /** "RGPR" when the reader is translated from RGPR, else empty */
  ported_from: string;
}

export interface Summary {
  n_samples: number;
  n_traces: number;
  dt_ns: number | null;
  window_ns: number | null;
  trace_spacing_m: number | null;
  antenna_mhz: number | null;
  antenna_separation_m: number | null;
  time_zero_ns: number | null;
  header: Record<string, unknown>;
  notes: string[];
}

export interface Preview { rows: number; cols: number; bytes: Uint8Array }

export interface Radargram {
  stem: string;
  /** name of the data file; identifies the radargram */
  data: string;
  files: string[];
  candidates: string[];
  format: string | null;
  info?: Summary;
  error?: string;
  preview: Preview | null;
}

export interface Inspection { groups: Radargram[]; leftovers: string[] }

export interface Converted { files: { name: string; bytes: Uint8Array }[]; notes: string[] }

let formatsPromise: Promise<FormatInfo[]> | null = null;

/** Every format the Python package knows (cached). */
export function loadFormats(): Promise<FormatInfo[]> {
  formatsPromise ??= python.call<{ formats: FormatInfo[] }>("convert_formats").then((r) => r.meta.formats);
  formatsPromise.catch(() => { formatsPromise = null; });
  return formatsPromise;
}

/** Extra Pyodide packages the given formats need (h5py for gprMax ...). */
export async function packagesFor(...keys: (string | null | undefined)[]): Promise<string[]> {
  const wanted = keys.filter((k): k is string => Boolean(k) && k !== "auto");
  if (wanted.length === 0) return [];
  const list = await loadFormats();
  return [...new Set(list.filter((f) => wanted.includes(f.key)).flatMap((f) => f.packages))];
}

async function readAll(files: File[]) {
  return Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
}

/** Group and read the files. `choices` maps a data file name to a format key. */
export async function inspectFiles(files: File[], choices: Record<string, string> = {}): Promise<Inspection> {
  const names = files.map((f) => f.name);
  // The package list depends on which formats could read the files.
  const grouped = await python.call<{ groups: { candidates: string[] }[] }>("group_names", { names });
  const packages = await packagesFor(...grouped.meta.groups.flatMap((g) => g.candidates));
  const { meta, arrays } = await python.call<{ groups: (Omit<Radargram, "preview"> & { preview: { index: number; rows: number; cols: number } | null })[]; leftovers: string[] }>(
    "convert_inspect", { names, formats: choices }, { blobs: await readAll(files), packages });
  return {
    leftovers: meta.leftovers,
    groups: meta.groups.map((g) => ({
      ...g,
      preview: g.preview ? { rows: g.preview.rows, cols: g.preview.cols, bytes: new Uint8Array(arrays[g.preview.index].buffer) } : null,
    })),
  };
}

/** Read one radargram (its files) and write it as `target`. */
export async function convertGroup(
  files: File[], source: string | null, stem: string, target: string, options: Record<string, string>,
): Promise<Converted> {
  const { meta, arrays } = await python.call<{ names: string[]; notes: string[] }>(
    "convert_write", { names: files.map((f) => f.name), format: source, stem, target, options },
    { blobs: await readAll(files), packages: await packagesFor(source, target) });
  return {
    notes: meta.notes,
    files: meta.names.map((name, i) => ({ name, bytes: new Uint8Array(arrays[i].buffer, arrays[i].byteOffset, arrays[i].byteLength) })),
  };
}

/* ------------------------------------------------- home page -> converter */

let pending: File[] = [];

/** The home page leaves dropped files here before it opens the converter. */
export function handOff(files: File[]) {
  pending = files;
}

/** The converter takes them once. */
export function takeHandOff(): File[] {
  const files = pending;
  pending = [];
  return files;
}
