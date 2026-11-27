# gpro

Process ground-penetrating radar (GPR) data with NumPy and SciPy. This is the Python package behind
the GPRo web app, where it runs in the browser through Pyodide. It also works on its own, in scripts
and notebooks. See the [main README](../README.md) for the app.

## Install

From a clone of the repository:

```
cd python
pip install -e .
```

Optional extras: `plot` (Matplotlib, for exported workflow scripts), `gprmax` (h5py, to read gprMax
output) and `test`.

## Example

```python
from gpro import read_gpr, run_workflow

data, info = read_gpr("LINE01.DT1")          # or a .sgy file; data[sample, trace]
steps = [
    {"filter": "dewow"},
    {"filter": "time_zero", "params": {"method": "peak"}},
    {"filter": "background_removal"},
    {"filter": "bandpass", "params": {"low_mhz": 100, "high_mhz": 700}},
    {"filter": "exponential_gain", "params": {"db_per_ns": 0.4}},
]
processed = run_workflow(data, steps, info["dt_ns"], info["trace_spacing_m"] or 0.05)
```

Every filter is also a plain function:

```python
from gpro.filters import dewow, bandpass

data = dewow(data, info["dt_ns"], window_ns=6)
data = bandpass(data, info["dt_ns"], low_mhz=100, high_mhz=700)
```

Other file formats go through `gpro.formats`:

```python
from gpro import formats

data, info = formats.read_path("LINE01.DZT")             # picks up LINE01.DZX if it is there
formats.write_path(data, info, "out/LINE01", "segy")     # writes out/LINE01.sgy
```

## Modules

| module | what it does |
|---|---|
| `readers` | read Sensors & Software DT1 + HD and SEG-Y files |
| `writers` | write DT1 + HD files |
| `formats` | read GSSI, MALA, ImpulseRadar, IDS, SEG-2, ASCII, and other supported formats; write formats that have a writer (DT1, SEG-Y, and ASCII) |
| `filters` | the processing filters, one function each |
| `catalog` | how the app shows each filter: label, setting ranges, theory page |
| `pipeline` | run a list of steps, including custom Python steps |
| `analysis` | amplitude spectrum and amplitude decay |
| `geometry` | positions of traces and picks on the site |
| `script` | export a workflow as a standalone Python script |
| `synthetic` | a synthetic survey with buried pipes, used by the tests |
| `theory/` | the theory page of every filter (Markdown, shown in the app) |

## Tests

```
pip install -e ".[test]"
pytest
```

Some tests read real GPR files from other projects. They are not in the repository; download them
with `python testdata/fetch.py` from the repository root (the list is in `testdata/*/sources.json`).
Tests whose files are missing are skipped.

## RGPR ports

Several readers in `gpro/formats/` (IDS, SEG-2, US Radar, Utsi / Geomatrix, Transient Technologies,
Geotech OKO, Radar Systems Zond and 3d-radar VOL) are translated from the R package
[RGPR](https://github.com/emanuelhuber/RGPR) by Emanuel Huber (GPL-2.0-or-later). Each of those
files says so at the top, and its format entry has `ported_from="RGPR"`.

## License

GPL-3.0-or-later. See [LICENSE](../LICENSE).
