/// <reference lib="webworker" />
/**
 * Runs Python in a web worker, so heavy processing never freezes the page.
 *
 * Start-up: download Pyodide (Python compiled to WebAssembly) from the CDN,
 * load NumPy and SciPy, write the gpro package into Pyodide's virtual file
 * system and import the bridge module. After that every message
 * { id, fn, args, blobs, packages? } is answered with { id, meta, arrays } or { id, error }.
 */
import pythonSources from "virtual:python-sources";

const PYODIDE_VERSION = "314.0.7";
const INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

declare const self: DedicatedWorkerGlobalScope;

interface PyProxy {
  get(key: number): unknown;
  length: number;
  destroy(): void;
  getBuffer(): { data: ArrayBufferView & { slice(): ArrayBufferView }; release(): void };
}

let bridgeCall: ((name: string, args: string, blobs: Uint8Array[]) => PyProxy) | null = null;
/** Loads extra packages (h5py for gprMax files) the first time a call needs them. */
let loadPackages: ((names: string[]) => Promise<void>) | null = null;

function status(state: "loading" | "ready" | "error", text: string) {
  self.postMessage({ type: "status", state, text });
}

const ready = (async () => {
  try {
    status("loading", "Downloading Python…");
    const { loadPyodide } = await import(/* @vite-ignore */ `${INDEX_URL}pyodide.mjs`);
    const pyodide = await loadPyodide({ indexURL: INDEX_URL });
    status("loading", "Loading NumPy and SciPy…");
    await pyodide.loadPackage(["numpy", "scipy"], { messageCallback: () => {} });
    status("loading", "Loading the GPRo filters…");
    for (const [path, text] of Object.entries(pythonSources)) {
      const full = `/home/pyodide/${path}`;
      pyodide.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
      pyodide.FS.writeFile(full, text);
    }
    pyodide.runPython("import sys; sys.path.insert(0, '/home/pyodide')");
    bridgeCall = pyodide.pyimport("gpro_bridge").call;
    loadPackages = (names) => pyodide.loadPackage(names, { messageCallback: () => {} });
    status("ready", "Python ready");
  } catch (error) {
    status("error", `Python failed to start: ${error}`);
    throw error;
  }
})();

self.onmessage = async (event: MessageEvent) => {
  const { id, fn, args, blobs, packages } = event.data;
  try {
    await ready;
    if (packages?.length) await loadPackages!(packages);
    const result = bridgeCall!(fn, JSON.stringify(args ?? {}), blobs ?? []);
    const meta = JSON.parse(result.get(0) as string);
    const list = result.get(1) as PyProxy;
    const arrays: ArrayBufferView[] = [];
    for (let i = 0; i < list.length; i++) {
      const item = list.get(i) as PyProxy;
      const buffer = item.getBuffer();
      arrays.push(buffer.data.slice()); // copy out of Python's memory
      buffer.release();
      item.destroy();
    }
    list.destroy();
    result.destroy();
    if (meta && typeof meta === "object" && "error" in meta) {
      self.postMessage({ id, error: meta });
    } else {
      self.postMessage({ id, meta, arrays }, arrays.map((a) => a.buffer as ArrayBuffer));
    }
  } catch (error) {
    self.postMessage({ id, error: { error: String(error) } });
  }
};
