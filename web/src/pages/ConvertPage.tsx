import { zipSync } from "fflate";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Download, Minus, Trash2, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import Logo from "../components/Logo";
import PythonStatus from "../components/PythonStatus";
import { download } from "../lib/api";
import {
  convertGroup, FormatInfo, inspectFiles, loadFormats, Preview, Radargram, takeHandOff,
} from "../lib/convert";
import { usePersistentState } from "../lib/persist";
import { navigate } from "../lib/router";
import { errorText } from "../python/client";

interface Status { state: "working" | "done" | "error"; notes: string[]; message?: string }
interface Result { name: string; bytes: Uint8Array }

const stemOf = (name: string) => name.replace(/\.[^.]*$/, "").toLowerCase();

function num(v: number | null | undefined, digits = 3, unit = "") {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return `${Number(v.toPrecision(digits))}${unit ? ` ${unit}` : ""}`;
}

/** Save one file as it is, several as a zip. */
function save(files: Result[], zipName: string) {
  if (files.length === 1) {
    download(files[0].name, files[0].bytes as BlobPart, "application/octet-stream");
    return;
  }
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) {
    let name = f.name;
    for (let n = 2; name in entries; n++) name = f.name.replace(/(\.[^.]*)?$/, `_${n}$1`);
    entries[name] = f.bytes;
  }
  download(zipName, zipSync(entries, { level: 0 }) as BlobPart, "application/zip");
}

/** The file converter: read GPR files, show what was found, write them in another format. */
export default function ConvertPage() {
  // Files and their readings live in a ref: reading happens in the background.
  const store = useRef({ files: new Map<string, File>(), groups: [] as Radargram[], leftovers: [] as string[] });
  const chain = useRef<Promise<void>>(Promise.resolve());
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);

  const [formats, setFormats] = useState<FormatInfo[]>([]);
  const [reading, setReading] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [results, setResults] = useState<Record<string, Result[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = usePersistentState("gpro.convert.target", "");
  const [allOptions, setAllOptions] = usePersistentState<Record<string, Record<string, string>>>("gpro.convert.options", {});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadFormats().then(setFormats).catch((e) => setMessage(errorText(e)));
  }, []);

  const writable = useMemo(() => formats.filter((f) => f.can_write), [formats]);
  const fmt = writable.find((f) => f.key === target) ?? writable[0];
  const labelOf = (key: string | null) => formats.find((f) => f.key === key)?.label ?? key ?? "unknown";
  const optionValue = (name: string, fallback: string) => allOptions[fmt?.key ?? ""]?.[name] ?? fallback;
  const currentOptions = () => Object.fromEntries((fmt?.options ?? []).map((o) => [o.name, optionValue(o.name, o.default)]));

  function add(list: File[], choices: Record<string, string> = {}) {
    if (list.length === 0) return;
    chain.current = chain.current.then(async () => {
      setReading((n) => n + 1);
      try {
        const s = store.current;
        for (const f of list) s.files.set(f.name, f);
        // Read the new files again together with those that share a name stem.
        const stems = new Set(list.map((f) => stemOf(f.name)));
        const again = [...s.files.values()].filter((f) => stems.has(stemOf(f.name)));
        const kept = Object.fromEntries(s.groups.filter((g) => g.format).map((g) => [g.data, g.format as string]));
        const found = await inspectFiles(again, { ...kept, ...choices });
        s.groups = [...s.groups.filter((g) => !stems.has(stemOf(g.data))), ...found.groups]
          .sort((a, b) => a.data.localeCompare(b.data, undefined, { numeric: true }));
        s.leftovers = [...s.leftovers.filter((n) => !stems.has(stemOf(n))), ...found.leftovers];
        setMessage(null);
      } catch (e) {
        setMessage(errorText(e));
      } finally {
        setReading((n) => n - 1);
        bump();
      }
    });
  }

  useEffect(() => { add(takeHandOff()); }, []);

  function remove(g: Radargram) {
    const s = store.current;
    g.files.forEach((n) => s.files.delete(n));
    s.groups = s.groups.filter((x) => x !== g);
    setStatus(({ [g.data]: _a, ...rest }) => rest);
    setResults(({ [g.data]: _b, ...rest }) => rest);
    bump();
  }

  function clear() {
    store.current = { files: new Map(), groups: [], leftovers: [] };
    setStatus({});
    setResults({});
    bump();
  }

  /** Convert one radargram; the result is kept so the row can be downloaded again. */
  async function run(g: Radargram): Promise<Result[] | null> {
    if (!fmt || g.error) return null;
    setStatus((s) => ({ ...s, [g.data]: { state: "working", notes: [] } }));
    try {
      const out = await convertGroup(g.files.map((n) => store.current.files.get(n)!), g.format, g.stem, fmt.key, currentOptions());
      setResults((r) => ({ ...r, [g.data]: out.files }));
      setStatus((s) => ({ ...s, [g.data]: { state: "done", notes: out.notes } }));
      return out.files;
    } catch (e) {
      setStatus((s) => ({ ...s, [g.data]: { state: "error", notes: [], message: errorText(e) } }));
      return null;
    }
  }

  async function convertOne(g: Radargram) {
    setBusy(true);
    const files = await run(g);
    setBusy(false);
    if (files) save(files, `${g.stem}_${fmt!.key}.zip`);
  }

  async function convertAll() {
    setBusy(true);
    const all: Result[] = [];
    for (const g of store.current.groups) {
      if (g.error) continue;
      const files = await run(g);
      if (files) all.push(...files);
    }
    setBusy(false);
    if (all.length) save(all, `converted_${fmt!.key}.zip`);
  }

  const { groups, leftovers } = store.current;
  const readable = groups.filter((g) => !g.error).length;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-[110rem] items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <span className="flex items-center gap-3">
          <button className="icon-btn" title="Back to the projects" aria-label="Back to the projects" onClick={() => navigate("/")}>
            <ArrowLeft size={18} />
          </button>
          <a href="#/" className="text-ink transition-colors hover:text-accent" title="All projects"><Logo /></a>
          <span className="text-base text-muted">File converter</span>
        </span>
        <PythonStatus />
      </header>

      <main className="mx-auto grid max-w-[110rem] gap-6 px-4 pb-16 sm:px-8 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="min-w-0 space-y-4">
          <div
            className={`panel border-dashed p-6 text-center transition-colors ${dragging ? "border-accent bg-accent/5" : ""}`}
            onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); add(Array.from(e.dataTransfer.files)); }}>
            <p className="mb-1 text-sm">Drop GPR files here. Companion files (.HD, .RAD, .DZX ...) are matched by name.</p>
            <p className="mb-3 text-xs text-muted">Files are not uploaded or stored. Nothing is added to your projects.</p>
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> Choose files
            </button>
            <input ref={fileRef} type="file" multiple hidden
              onChange={(e) => { if (e.target.files) add(Array.from(e.target.files)); e.target.value = ""; }} />
          </div>

          {message && <div className="panel border-danger/50 p-3 text-sm text-danger">{message}</div>}
          {reading > 0 && <p className="text-sm text-muted">Reading files. This waits for Python if it is still starting.</p>}

          {groups.length > 0 && (
            <div className="flex items-center justify-between">
              <div className="label">{groups.length} radargram{groups.length === 1 ? "" : "s"}</div>
              <button className="btn" onClick={clear}><Trash2 size={14} /> Clear</button>
            </div>
          )}

          {groups.map((g) => {
            const st = status[g.data];
            const info = g.info;
            const notes = [...(info?.notes ?? []), ...(st?.notes ?? [])];
            const headerEntries = Object.entries(info?.header ?? {});
            const isOpen = open[g.data];
            return (
              <section key={g.data} className="panel p-4">
                <div className="flex flex-col gap-4 sm:flex-row">
                  <PreviewCanvas preview={g.preview} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-base font-medium" title={g.files.join(", ")}>{g.data}</div>
                        {g.files.length > 1 && <div className="truncate text-xs text-muted">with {g.files.filter((n) => n !== g.data).join(", ")}</div>}
                      </div>
                      <button className="icon-btn hover:!text-danger" title="Remove from the list" aria-label={`Remove ${g.data}`} onClick={() => remove(g)}>
                        <X size={16} />
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <span className="label">Format</span>
                      {g.candidates.length > 1 ? (
                        <select value={g.format ?? ""} aria-label={`Format of ${g.data}`}
                          onChange={(e) => add(g.files.map((n) => store.current.files.get(n)!), { [g.data]: e.target.value })}>
                          {g.candidates.map((k) => <option key={k} value={k}>{labelOf(k)}</option>)}
                        </select>
                      ) : <span className="text-soft">{labelOf(g.format)}</span>}
                      {formats.find((f) => f.key === g.format)?.ported_from && <RgprBadge />}
                      {g.candidates.length > 1 && <span className="text-xs text-muted">{g.candidates.length} formats use this extension</span>}
                    </div>

                    {g.error ? (
                      <p className="mt-2 text-sm break-words text-danger">{g.error}</p>
                    ) : info && (
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                        <Fact k="Size" v={`${info.n_samples} × ${info.n_traces}`} hint="samples × traces" />
                        <Fact k="Δt" v={num(info.dt_ns, 4, "ns")} />
                        <Fact k="Time window" v={num(info.window_ns, 4, "ns")} />
                        <Fact k="Spacing" v={num(info.trace_spacing_m, 4, "m")} />
                        <Fact k="Antenna" v={num(info.antenna_mhz, 4, "MHz")} />
                        <Fact k="Time zero" v={num(info.time_zero_ns, 4, "ns")} />
                      </dl>
                    )}

                    {notes.map((n, i) => <p key={i} className="mt-1.5 text-xs text-muted">{n}</p>)}
                    {st?.state === "error" && <p className="mt-1.5 text-sm break-words text-danger">{st.message}</p>}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button className="btn btn-primary" disabled={busy || Boolean(g.error) || !fmt} onClick={() => convertOne(g)}>
                        {st?.state === "working" ? "Converting…" : `Convert to ${fmt?.label ?? "…"}`}
                      </button>
                      {st?.state === "done" && results[g.data] && (
                        <>
                          <span className="flex items-center gap-1 text-sm text-accent"><Check size={14} /> Done</span>
                          <button className="btn" title="Download again" onClick={() => save(results[g.data], `${g.stem}_${fmt?.key}.zip`)}>
                            <Download size={14} /> {results[g.data].length === 1 ? results[g.data][0].name : `${results[g.data].length} files (.zip)`}
                          </button>
                        </>
                      )}
                      {headerEntries.length > 0 && (
                        <button className="btn ml-auto" onClick={() => setOpen((o) => ({ ...o, [g.data]: !o[g.data] }))}>
                          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Header
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {isOpen && (
                  <dl className="mt-4 max-h-72 overflow-auto rounded border border-line bg-well p-3 text-xs">
                    {headerEntries.map(([k, v]) => (
                      <div key={k} className="grid gap-x-3 py-0.5 sm:grid-cols-[12rem_1fr]">
                        <dt className="truncate text-muted" title={k}>{k}</dt>
                        <dd className="font-mono break-words whitespace-pre-wrap text-soft">{typeof v === "string" ? v : JSON.stringify(v)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            );
          })}

          {leftovers.length > 0 && (
            <section className="panel p-4">
              <div className="label mb-2">Not used</div>
              <ul className="space-y-1 text-sm">
                {leftovers.map((n) => (
                  <li key={n} className="flex flex-wrap gap-x-2">
                    <span className="text-soft">{n}</span>
                    <span className="text-muted">no matching data file</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="min-w-0 space-y-6">
          <section className="panel space-y-3 p-4 xl:sticky xl:top-4">
            <div className="label">Output</div>
            <select className="w-full" value={fmt?.key ?? ""} aria-label="Output format" disabled={writable.length === 0}
              onChange={(e) => setTarget(e.target.value)}>
              {writable.length === 0 && <option value="">Loading formats…</option>}
              {writable.map((f) => <option key={f.key} value={f.key}>{f.label} ({f.extensions.join(", ")})</option>)}
            </select>
            {fmt?.note && <p className="text-xs text-muted">{fmt.note}</p>}
            {fmt?.options.map((o) => (
              <label key={o.name} className="flex items-center gap-3 text-sm">
                <span className="w-32 shrink-0 text-muted">{o.label}</span>
                <select className="min-w-0 flex-1" value={optionValue(o.name, o.default)}
                  onChange={(e) => setAllOptions((all) => ({ ...all, [fmt.key]: { ...all[fmt.key], [o.name]: e.target.value } }))}>
                  {o.choices.map((c, i) => <option key={c} value={c}>{o.choice_labels?.[i] ?? c}</option>)}
                </select>
              </label>
            ))}
            {(fmt?.options.length ?? 0) > 0 && (
              <p className="text-xs text-muted">Keep the defaults unless your other software needs something else.</p>
            )}
            <button className="btn btn-primary w-full justify-center" disabled={busy || readable === 0 || !fmt} onClick={convertAll}>
              <Download size={16} /> Convert all{readable > 0 ? ` (${readable})` : ""}
            </button>
            <p className="text-xs text-muted">One result is downloaded as it is, several as one .zip.</p>
          </section>

          <section className="panel p-4">
            <div className="label mb-2">Supported formats</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs text-muted">
                    <th className="py-1 pr-2 font-normal">Format</th>
                    <th className="px-2 py-1 font-normal">Read</th>
                    <th className="px-2 py-1 font-normal">Write</th>
                  </tr>
                </thead>
                <tbody>
                  {formats.map((f) => (
                    <tr key={f.key} className="border-t border-line align-top">
                      <td className="py-1.5 pr-2">
                        <div className="text-soft">{f.label}{f.ported_from && <> <RgprBadge /></>}</div>
                        <div className="text-xs text-muted">{[...f.extensions, ...f.companions].join(" ")}</div>
                        {f.note && <div className="text-xs text-faint">{f.note}</div>}
                      </td>
                      <td className="px-2 py-1.5"><Mark on={f.can_read} /></td>
                      <td className="px-2 py-1.5"><Mark on={f.can_write} /></td>
                    </tr>
                  ))}
                  {formats.length === 0 && <tr><td className="py-2 text-muted" colSpan={3}>Loading…</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">
              Formats marked RGPR are ported from{" "}
              <a className="text-accent underline-offset-2 hover:underline" href="https://github.com/emanuelhuber/RGPR"
                target="_blank" rel="noreferrer">RGPR</a>, an open-source GPR toolbox for R.
            </p>
          </section>
        </aside>
      </main>
    </div>
  );
}

function RgprBadge() {
  return (
    <span className="rounded border border-line px-1 text-xs text-accent" title="Ported from RGPR (Emanuel Huber, GPL)">
      RGPR
    </span>
  );
}

function Mark({ on }: { on: boolean }) {
  return on ? <Check size={14} className="text-accent" aria-label="yes" /> : <Minus size={14} className="text-faint" aria-label="no" />;
}

function Fact({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div className="flex gap-2" title={hint}>
      <dt className="text-muted">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}

/** The small grey radargram sent from Python (bytes 0-255, 128 = zero). */
function PreviewCanvas({ preview }: { preview: Preview | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !preview) return;
    canvas.width = preview.cols;
    canvas.height = preview.rows;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(preview.cols, preview.rows);
    for (let i = 0; i < preview.bytes.length; i++) {
      const v = preview.bytes[i];
      image.data[4 * i] = image.data[4 * i + 1] = image.data[4 * i + 2] = v;
      image.data[4 * i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [preview]);
  return (
    <div className="flex h-28 w-full shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-well sm:w-56">
      {preview ? <canvas ref={ref} className="h-full w-full" aria-label="Preview of the radargram" /> : <span className="text-xs text-faint">No preview</span>}
    </div>
  );
}
