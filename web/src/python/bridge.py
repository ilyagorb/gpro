"""Glue between the GPRo web app and the gpro package.

The app runs this module in Pyodide (Python compiled to WebAssembly) inside a
web worker. All the science lives in gpro; this module only keeps the loaded
radargrams in memory, caches processed results, and converts between the
app's JSON messages and NumPy arrays.

Every public function takes ``(args, blobs)`` - a dict decoded from JSON and a
list of binary inputs - and returns ``(meta, arrays)``: a JSON-able dict and a
list of NumPy arrays that are copied to JavaScript as typed arrays.
"""

import inspect
import json
import traceback
from collections import OrderedDict

import numpy as np
from scipy.signal import hilbert

import gpro
from gpro import analysis, catalog, formats, readers, script
from gpro.pipeline import apply_step, custom_function

RAW = {}                       # line id -> raw radargram (float32)
CACHE = OrderedDict()          # (line, dt, dx, steps) -> processed radargram
CACHE_LIMIT_BYTES = 400e6


class StepError(Exception):
    """A workflow step failed. Keeps the step so the app can mark it."""

    def __init__(self, step, error):
        super().__init__(str(error))
        self.step = step
        self.error = error


def call(name, args_json, blobs):
    """Entry point for the web worker. Errors come back as {"error": ...}."""
    try:
        args = json.loads(args_json)
        blobs = [blob.to_bytes() for blob in blobs] if blobs else []
        meta, arrays = PUBLIC[name](args, blobs)
        arrays = [np.ascontiguousarray(a) for a in arrays]
        return json.dumps(meta, default=_plain), arrays
    except StepError as e:
        return json.dumps({
            "error": _error_text(e.error),
            "step_id": e.step.get("id"),
            "traceback": "".join(traceback.format_exception(e.error)),
        }), []
    except Exception as e:
        return json.dumps({"error": _error_text(e), "traceback": traceback.format_exc()}), []


def _error_text(error):
    """The message shown to the user. A plain ValueError is a message we wrote
    for them, so its class name is left off; other errors keep theirs."""
    if type(error) is ValueError:
        return str(error)
    return f"{type(error).__name__}: {error}"


def get_catalog(args, blobs):
    return {"version": gpro.__version__,
            "filters": [catalog.describe(spec) for spec in catalog.FILTERS.values()]}, []


def load_line(args, blobs):
    """Parse a line's files and keep the raw radargram in memory.

    DT1 and SEG-Y are read with gpro.readers, which also return the file's
    header; any other format is read through the registry in gpro.formats
    (``names`` are the file names, in the same order as ``blobs``).
    """
    key = args.get("format")
    if key == "dt1":
        data, info = readers.read_dt1(blobs[0], blobs[1] if len(blobs) > 1 else None)
    elif key == "segy":
        data, info = readers.read_segy(blobs[0])
    else:
        files = dict(zip(args["names"], blobs))
        data, info = formats.read_files(files, None if key == "auto" else key)
        # the app needs only these; positions arrays would bloat the JSON
        info = {k: info.get(k) for k in (*formats.INFO_KEYS, "notes")}
    RAW[args["line_id"]] = data
    _forget(args["line_id"])
    return info, []


def group_names(args, blobs):
    """Sort file names into radargrams (data file plus companions)."""
    groups, leftovers = formats.group_files(args["names"])
    return {"groups": groups, "leftovers": leftovers}, []


# --------------------------------------------------------------------------
# converter: nothing is kept between calls
# --------------------------------------------------------------------------

PREVIEW_SIZE = (160, 400)      # rows (samples) x columns (traces)


def convert_formats(args, blobs):
    return {"formats": formats.describe()}, []


def convert_inspect(args, blobs):
    """Read every radargram in the given files and describe it.

    ``args["names"]`` are the file names, ``blobs`` their bytes in the same
    order, ``args["formats"]`` optionally maps a data file name to a format
    key chosen by the user. Returns the groups, the files that belong to none,
    and one small uint8 preview image per readable group.
    """
    files = dict(zip(args["names"], blobs))
    groups, leftovers = formats.group_files(list(files))
    chosen = args.get("formats") or {}
    arrays, out = [], []
    for group in groups:
        entry = {"stem": group["stem"], "data": group["data"], "files": group["files"],
                 "candidates": group["candidates"], "preview": None}
        sub = {n: files[n] for n in group["files"]}
        try:
            key = chosen.get(group["data"])
            if key not in group["candidates"]:
                key = formats.detect(sub, group["candidates"]).key
            entry["format"] = key
            data, info = formats.read_files(sub, key)
            entry["info"] = _summary(info)
            image = _preview(data)
            entry["preview"] = {"index": len(arrays), "rows": image.shape[0], "cols": image.shape[1]}
            arrays.append(image)
        except Exception as e:
            entry.setdefault("format", group["candidates"][0] if group["candidates"] else None)
            entry["error"] = _error_text(e)
        out.append(entry)
    return {"groups": out, "leftovers": leftovers}, arrays


def convert_write(args, blobs):
    """Read one group and write it in another format.

    args: names, format (of the input, optional), target, options, stem.
    Returns {"names": [...], "notes": [...]} and one uint8 array per file.
    """
    files = dict(zip(args["names"], blobs))
    groups, _ = formats.group_files(list(files))
    if not groups:
        raise ValueError("No GPR data file found among: " + ", ".join(files))
    sub = {n: files[n] for n in groups[0]["files"]}
    key = args.get("format")
    if key not in groups[0]["candidates"]:
        key = formats.detect(sub, groups[0]["candidates"]).key
    data, info = formats.read_files(sub, key)
    stem = args.get("stem") or groups[0]["stem"]
    out, notes = formats.write_files(data, info, stem, args["target"], **(args.get("options") or {}))
    # the reader's notes were shown when the files were inspected; only add the writer's
    names = list(out)
    return {"names": names, "notes": notes}, [np.frombuffer(bytes(out[n]), dtype=np.uint8) for n in names]


def _summary(info):
    n_samples, n_traces, dt = info.get("n_samples"), info.get("n_traces"), info.get("dt_ns")
    return {
        "n_samples": n_samples, "n_traces": n_traces, "dt_ns": dt,
        "window_ns": n_samples * dt if n_samples and dt else None,
        "trace_spacing_m": info.get("trace_spacing_m"),
        "antenna_mhz": info.get("antenna_mhz"),
        "antenna_separation_m": info.get("antenna_separation_m"),
        "time_zero_ns": info.get("time_zero_ns"),
        "header": {str(k): v for k, v in (info.get("header") or {}).items()},
        "notes": list(info.get("notes") or []),
    }


def _preview(data):
    """Average blocks of samples and traces down to at most 160 x 400, scaled to bytes."""
    rows, cols = PREVIEW_SIZE
    data = np.asarray(data, dtype=np.float32)
    for axis, limit in ((0, rows), (1, cols)):
        n = data.shape[axis]
        if n > limit:
            edges = np.linspace(0, n, limit + 1).astype(int)[:-1]
            sizes = np.diff(np.append(edges, n)).astype(np.float32)
            data = np.add.reduceat(data, edges, axis=axis) / (sizes[:, None] if axis == 0 else sizes[None, :])
    # display only: remove each trace's offset (unsigned samples sit around a
    # large positive value) so the picture isn't one flat colour
    data = data - np.median(data, axis=0, keepdims=True)
    return _to_bytes(data, 99.0, False)


def unload_line(args, blobs):
    RAW.pop(args["line_id"], None)
    _forget(args["line_id"])
    return {}, []


def render(args, blobs):
    """A radargram scaled to bytes 0-255 for display.

    ``steps`` is the part of the workflow to apply. With ``diff_steps`` the
    image is the difference between that result and the result of
    ``diff_steps`` (time-zero correction shortens the record, so only the
    overlap is compared). With ``envelope`` the Hilbert envelope is shown.
    """
    data = _processed(args, args["steps"])
    if args.get("diff_steps") is not None:
        base = _processed(args, args["diff_steps"])
        n = min(data.shape[0], base.shape[0])
        data = data[:n] - base[:n]
    envelope = bool(args.get("envelope"))
    if envelope:
        data = np.abs(hilbert(data, axis=0))
    image = _to_bytes(data, args.get("clip_pct", 99.0), envelope)
    return {"n_samples": data.shape[0], "n_traces": data.shape[1]}, [image]


def spectrum(args, blobs):
    """Average amplitude spectrum of the raw data and, optionally, after ``steps``."""
    raw = RAW[args["line_id"]]
    n_fft = max(1024, raw.shape[0])
    frequency, raw_amplitude = analysis.amplitude_spectrum(raw, args["dt_ns"], n_fft)
    arrays = [frequency.astype(np.float32), raw_amplitude.astype(np.float32)]
    if args.get("steps") is not None:
        _, processed = analysis.amplitude_spectrum(_processed(args, args["steps"]), args["dt_ns"], n_fft)
        arrays.append(processed.astype(np.float32))
    return {"nyq_mhz": 500 / args["dt_ns"]}, arrays


def amplitude_decay(args, blobs):
    """Mean |amplitude| at every sample after ``steps`` - the curve a gain must flatten."""
    data = _processed(args, args["steps"])
    return {"dt_ns": args["dt_ns"]}, [analysis.mean_amplitude(data).astype(np.float32)]


def check_custom(args, blobs):
    """Compile a custom step and run it on a small test array."""
    function = custom_function(args["code"])
    parameters = list(inspect.signature(function).parameters)
    test = np.random.default_rng(0).standard_normal((64, 8)).astype(np.float32)
    context = {"dt_ns": 0.2, "dx_m": 0.05}
    result = np.asarray(function(test, **{k: v for k, v in context.items() if k in parameters}))
    if result.ndim != 2:
        raise ValueError(f"The custom step returned a {result.ndim}-D array. "
                         "It must return a 2-D array (samples × traces).")
    return {"parameters": parameters}, []


def export_script(args, blobs):
    name = args.get("name", "workflow")
    code = script.workflow_script(args["steps"], name=name,
                                  example_file=args.get("example_file", "LINE01.DT1"))
    return {"code": code, "file_name": script.script_file_name(name)}, []


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------

def _processed(args, steps):
    """Run the enabled steps on a line, reusing the longest cached partial result."""
    line_id, dt_ns, dx_m = args["line_id"], args["dt_ns"], args.get("dx_m", 0.05)
    if line_id not in RAW:
        raise KeyError(f"Line {line_id} is not loaded.")
    active = [step for step in steps if step.get("enabled", True)]
    keys = [_cache_key(line_id, dt_ns, dx_m, active[: n + 1]) for n in range(len(active))]
    data, start = RAW[line_id], 0
    for n in range(len(active), 0, -1):
        if keys[n - 1] in CACHE:
            CACHE.move_to_end(keys[n - 1])
            data, start = CACHE[keys[n - 1]], n
            break
    for n in range(start, len(active)):
        try:
            data = apply_step(data, active[n], dt_ns, dx_m)
        except Exception as error:
            raise StepError(active[n], error) from error
        _remember(keys[n], data)
    return data


def _cache_key(line_id, dt_ns, dx_m, steps):
    essentials = [{k: s.get(k) for k in ("filter", "params", "code")} for s in steps]
    return (line_id, dt_ns, dx_m, json.dumps(essentials, sort_keys=True))


def _remember(key, data):
    CACHE[key] = data
    total = sum(a.nbytes for a in CACHE.values())
    while total > CACHE_LIMIT_BYTES and len(CACHE) > 1:
        _, dropped = CACHE.popitem(last=False)
        total -= dropped.nbytes


def _forget(line_id):
    for key in [k for k in CACHE if k[0] == line_id]:
        del CACHE[key]


def _to_bytes(data, clip_pct, unipolar):
    """Scale to 0-255. Signed data: 128 = zero. Envelope: 0 = zero."""
    finite = data[np.isfinite(data)]
    if unipolar:
        top = float(np.percentile(finite, clip_pct)) if finite.size else 1.0
        image = np.clip(data / (top or 1.0), 0, 1) * 255
    else:
        top = float(np.percentile(np.abs(finite), clip_pct)) if finite.size else 1.0
        image = np.clip(data / (top or 1.0), -1, 1) * 127.5 + 127.5
    return np.nan_to_num(image, nan=127.5).astype(np.uint8)


def _plain(value):
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    return str(value)


PUBLIC = {
    "catalog": get_catalog,
    "load_line": load_line,
    "group_names": group_names,
    "convert_formats": convert_formats,
    "convert_inspect": convert_inspect,
    "convert_write": convert_write,
    "unload_line": unload_line,
    "render": render,
    "spectrum": spectrum,
    "amplitude_decay": amplitude_decay,
    "check_custom": check_custom,
    "export_script": export_script,
}
