import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const pythonRoot = resolve(import.meta.dirname, "../python");
const bridgeFile = resolve(import.meta.dirname, "src/python/bridge.py");

/**
 * Bundles the Python sources (the gpro package and the bridge module) into
 * the app as `virtual:python-sources`: { "gpro/filters.py": "...", ... }.
 * The web worker writes them into Pyodide's file system at start-up.
 */
function pythonSources(): Plugin {
  const id = "virtual:python-sources";
  const resolved = "\0" + id;
  const collect = (dir: string, files: string[] = []) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "__pycache__") collect(path, files);
      } else if (name.endsWith(".py") || name.endsWith(".md")) {
        files.push(path);
      }
    }
    return files;
  };
  return {
    name: "python-sources",
    resolveId: (source) => (source === id ? resolved : undefined),
    load(source) {
      if (source !== resolved) return;
      const sources: Record<string, string> = {};
      for (const file of collect(join(pythonRoot, "gpro"))) {
        this.addWatchFile(file);
        sources[relative(pythonRoot, file).replaceAll("\\", "/")] = readFileSync(file, "utf8");
      }
      this.addWatchFile(bridgeFile);
      sources["gpro_bridge.py"] = readFileSync(bridgeFile, "utf8");
      return `export default ${JSON.stringify(sources)};`;
    },
  };
}

/**
 * Exposes the short theory pages in python/gpro/theory/basics (velocity, TWTT)
 * as `virtual:theory-basics`: { velocity: "...markdown...", twtt: "..." }.
 * The Setup page shows them without waiting for Python to start.
 */
function theoryBasics(): Plugin {
  const id = "virtual:theory-basics";
  const resolved = "\0" + id;
  const dir = join(pythonRoot, "gpro/theory/basics");
  return {
    name: "theory-basics",
    resolveId: (source) => (source === id ? resolved : undefined),
    load(source) {
      if (source !== resolved) return;
      const pages: Record<string, string> = {};
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".md")) continue;
        const file = join(dir, name);
        this.addWatchFile(file);
        pages[name.slice(0, -3)] = readFileSync(file, "utf8");
      }
      return `export default ${JSON.stringify(pages)};`;
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), pythonSources(), theoryBasics()],
  worker: { format: "es", plugins: () => [pythonSources()] },
  build: { chunkSizeWarningLimit: 1200 }, // KaTeX and highlight.js make one large but cacheable bundle
});
