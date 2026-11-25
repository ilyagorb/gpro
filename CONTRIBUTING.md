# Contributing to GPRo

Thanks for helping. The code of every filter is shown inside the app, so **readable code matters as much
as working code**.

## How the pieces fit

- **`python/gpro`** holds all the processing: plain functions on NumPy arrays, no web code. It runs in
  normal Python (scripts, tests, notebooks) and in the browser.
- **`web/`** is a React + TypeScript app built with Vite. At build time the `gpro` sources are bundled
  into the app; at run time a web worker starts Pyodide, writes them into its file system and imports
  `web/src/python/bridge.py`, the only Python that knows about the app.
- **`web/src/lib/api.ts`** is the data layer: projects are stored in IndexedDB as JSON next to the
  original GPR files, and every processing request goes to the worker.

## Adding a filter

1. Write the function in [`python/gpro/filters.py`](python/gpro/filters.py):
   - first argument `data`, indexed `data[sample, trace]`; return a new array, never change the input;
   - take `dt_ns` and/or `dx_m` if you need the sampling, and give settings in physical units;
   - every setting has a default in the signature (the app reads defaults from there);
   - a short docstring in plain words.
2. Describe it in [`python/gpro/catalog.py`](python/gpro/catalog.py): label, position in the standard
   flow, and the range of every setting.
3. Write `python/gpro/theory/<function name>.md`: what it does, the maths (`$...$`, `$$...$$`), how to
   choose the settings, what can go wrong.
4. Run the tests: `test_catalog_matches_signatures` checks that the three agree.

The new filter then appears in **Add filter** with its settings, theory and code; no frontend changes.

## Adding a file format

1. Add a module to [`python/gpro/formats`](python/gpro/formats) with a `read(files)` and/or
   `write(data, info, stem)` function and a `register(Format(...))` call. The package docstring in
   [`formats/__init__.py`](python/gpro/formats/__init__.py) describes what they take and return.
   Readers and writers work on bytes, not paths, so they run in the browser too.
2. Add a test in `python/tests/test_formats_*.py`. If there is a public sample file, list it in a
   `testdata/<format>/sources.json` so `testdata/fetch.py` can download it; never commit third-party
   files.

The converter picks the format up from the registry; no frontend changes.

## Code style

- Python: plain functions on NumPy arrays, type hints on public functions, a docstring that says what
  the function does in plain words.
- TypeScript: React function components and strict types (avoid `any`). Reusable components go in
  `components/`, one file per page in `pages/`, and non-UI code in `lib/`.
- Comments explain why something is done or what a module is for. Don't narrate what the next line
  does.

## Interface rules

- **No emoji or Unicode symbols as icons** (no 🗑, ✕, ▾, ⠿, ●, ⇅ …). Use an icon from
  [lucide-react](https://lucide.dev/icons) (`import { X } from "lucide-react"`, usually `size={16}`), or a
  small CSS shape for colour swatches and legend dots. Icon-only buttons get the `icon-btn` class and a
  `title`.
- Size things in rem (Tailwind classes), not px, so the whole app scales with the screen
  (see the `html { font-size }` rule in `index.css`).
- UI state that should survive leaving a page (open view, panel sizes, display settings) goes through
  `usePersistentState` in `web/src/lib/persist.ts`.
- Write labels and help text short and plain: say what a control does, in as few words as it takes.

## Development

```bash
cd web && npm install && npm run dev       # app with hot reload
cd python && pip install -e ".[test]" && pytest
cd web && npm run build                    # type check + production build
python testdata/fetch.py                   # optional: real third-party files for the format tests
```

CI ([`.github/workflows/pages.yml`](.github/workflows/pages.yml)) runs the same tests and build on
every pull request.

## File formats

GPR formats vary between instruments and software. If a file does not load or looks wrong, open an issue
with the instrument, the software that wrote the file and, if you can share it, the file.
