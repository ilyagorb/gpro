# <img src="web/public/logo.svg" alt="GPRo" width="300">

Ground-penetrating radar processing and utility mapping, in the browser.

**Open the app:** https://ilyagorb.github.io/gpro/

GPRo is a static website. All processing runs in Python ([Pyodide](https://pyodide.org)) inside the
browser, so there is nothing to install and the data never leaves the computer.

- [What it does](#what-it-does)
- [Your data](#your-data)
- [Converter](#converter)
- [Crash course](#crash-course)
- [The Python package](#the-python-package)
- [Development](#development)
- [Publishing on GitHub Pages](#publishing-on-github-pages)
- [Repository layout](#repository-layout)
- [License](#license)

## What it does

A project goes through five steps:

1. **Setup**: load DT1 + HD (Sensors & Software) or SEG-Y lines and describe the survey layout:
   single direction or a cross grid, origin, azimuth, line and trace spacing, zig-zag.
2. **Process**: build a processing pipeline filter by filter (dewow, time-zero correction, trace
   averaging, background removal, spectral deconvolution, bandpass, notch, exponential gain, AGC, or
   your own Python), with raw / processed / stage / difference windows, a docked spectrum, a bandpass
   equaliser, a notch editor and a gain view.
3. **Pick**: click hyperbola apices on the processed radargrams.
4. **Map**: connect picks into utilities on a 2D plan or in 3D, with radargrams as movable planes,
   depth statistics and a depth profile.
5. **Export**: picks and utilities as CSV / GeoJSON, the pipeline as a standalone Python script, and
   the whole project as one file.

Every filter shows its theory, with the maths, and the exact Python function that runs it.

The home page has an example to try the workflow on: a 7 × 3.5 m grid in Enschede centrum
(pulseEKKO PRO, 500 MHz, 23 DT1 lines at 0.5 m spacing). Both line groups are already placed on the
site. Processing, picking and the velocity are left to you.

The first visit downloads Python, NumPy and SciPy (about 30 MB); after that they come from the
browser cache.

## Your data

- Projects are kept in this browser's storage (IndexedDB). GPRo asks the browser to keep them rather
  than clear them when disk space runs low.
- **Save** (or Ctrl/Cmd+S) in the project header writes everything, data included, to a `.gpro.zip`
  file. In Chrome and Edge the first save asks where, and later saves update the same file; other
  browsers download the file. The header shows whether the file is up to date.
- **Open file** on the home page (or dropping the file on it) loads a project file again, on any
  computer.

The browser copy is a convenient backup, but clearing site data deletes it. Keep a saved file of
anything you care about.

## Converter

The home page also has a file converter (`#/convert`). Drop GPR files in one format and download them
in another. Companion files such as `.HD` or `.RAD` are matched by name, and a row per radargram shows
the format, size, sampling and a small preview. It does not create projects.

The converter covers what [RGPR](https://github.com/emanuelhuber/RGPR) converts, plus GPRo's own SEG-Y
and DT1:

- **Reads:** Sensors & Software DT1 (+ HD, GPS), SEG-Y, MALA (rd3, rd7), ImpulseRadar, GSSI DZT,
  Utsi / Geomatrix, Radar Systems Zond, IDS, Transient Technologies, US Radar, Geotech OKO, SEG-2,
  gprMax, 3d-radar VOL, ENVI, ASCII (matrix and 3-column).
- **Writes:** DT1, SEG-Y, ASCII (matrix), ASCII x / time / amplitude.

The readers and writers are in [`python/gpro/formats`](python/gpro/formats), one module per format.
Those ported from RGPR are marked "RGPR" in the app (see [License](#license)).

## Crash course

The home page links to a short course on GPR (`#/learn`): the echo, velocity and depth, a survey,
field settings, fitting a hyperbola, and how material and size change an echo. Each part has a demo to
try, and a sandbox (`#/sandbox`) lets you bury your own pipes in a made-up ground.

Parts 4 to 6 use real radargrams from a public dataset of utility surveys in the Netherlands, with
trial-trench ground truth: R. ter Huurne (2023), *Ground Penetrating Radar dataset with ground-truth
data of utility surveying activities*, 4TU.ResearchData, CC0,
[doi:10.4121/96303227-5886-41c9-8607-70fdd2cfe7c1](https://doi.org/10.4121/96303227-5886-41c9-8607-70fdd2cfe7c1).
[`web/scripts/learn_data.py`](web/scripts/learn_data.py) downloads the few lines used, processes them,
fits the hyperbolas and writes `web/public/learn/` and `web/src/components/learn/realData.json`. The
other demos draw a made-up ground ([`synth.ts`](web/src/components/learn/synth.ts)) so the pipes are
where the demo says they are.

## The Python package

All processing lives in [`python/gpro`](python/gpro), a small package that depends only on NumPy and
SciPy. The app runs exactly this code, so anything done in the app can be reproduced in a script:

```bash
pip install "gpro @ git+https://github.com/ilyagorb/gpro.git#subdirectory=python"
```

```python
from gpro import read_gpr
from gpro.filters import dewow, time_zero, background_removal, bandpass

data, info = read_gpr("LINE01.DT1")              # data[sample, trace]
dt = info["dt_ns"]
data = dewow(data, dt, window_ns=6)
data = time_zero(data, dt, method="peak")
data = background_removal(data)
data = bandpass(data, dt, low_mhz=100, high_mhz=700)
```

**Export → Processing workflow** in the app writes a single script with the file reader and every
filter of the pipeline, with your settings, that needs nothing but NumPy, SciPy and Matplotlib.

Install and module overview: [`python/README.md`](python/README.md).

## Development

Needs [Node.js](https://nodejs.org) 20 or newer, and Python 3.10 or newer for the tests.

```bash
cd web
npm install
npm run dev          # http://localhost:5173, with hot reload
npm run build        # type check + production build into web/dist
```

On Windows, double-clicking [`GPRo.cmd`](GPRo.cmd) builds the app and serves it at
http://localhost:4173.

Pyodide is loaded from the jsDelivr CDN, so the app needs an internet connection the first time it
starts.

Python tests:

```bash
cd python
pip install -e ".[test]"
pytest
```

Some format tests read real files from other projects. They are not in the repository:
`python testdata/fetch.py` downloads them (the list is in `testdata/*/sources.json`), and tests whose
files are missing are skipped. `GPRO_TEST_DATA=/folder/with/dt1-and-sgy pytest` also reads your own
files.

How the pieces fit together, how to add a filter and the interface rules are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Publishing on GitHub Pages

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs the Python tests, builds the web app
and publishes it on every push to `main` (pull requests are tested but not published). In the
repository settings, under **Pages → Build and deployment → Source**, choose **GitHub Actions**. All
links in the app are relative, so any repository name works.

## Repository layout

```
python/
  gpro/              processing package: readers, filters, pipeline, geometry, script export
    formats/         one module per file format, used by the converter
    theory/          one page per filter: what it does, the maths, the settings
  tests/
testdata/            sources.json lists of third-party test files, and fetch.py to download them
web/
  public/            static files: the example survey, crash-course images, logo
  scripts/           learn_data.py: the real radargrams of the crash course
  src/
    python/          the web worker that runs Pyodide, and bridge.py (the glue to gpro)
    pages/           Setup, Process, Pick, Map, Export, the converter and the crash course
    components/      radargram canvas, floating windows, spectrum editors, 2D and 3D maps
      learn/         the crash course demos
    lib/             project storage and data layer (api.ts), theme, colormaps
GPRo.cmd             Windows launcher: build and serve locally
```

## License

GPRo is free software under the [GNU General Public License v3.0 or later](LICENSE).

Some file readers in `python/gpro/formats` are translated from the R package
[RGPR](https://github.com/emanuelhuber/RGPR) by Emanuel Huber (GPL-2.0-or-later); each of those files
says so at the top, and the converter marks them with "RGPR".
