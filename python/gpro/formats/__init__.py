"""GPR file formats: reading and writing, for the converter and for projects.

Each format lives in its own module in this package and registers itself::

    register(Format(key="segy", label="SEG-Y", extensions=(".sgy", ".segy"),
                    read=read_segy, write=write_segy))

Readers and writers work on bytes, not paths, so the same code runs in the
browser (Pyodide) and in a script::

    read(files) -> (data, info)
        files = {"LINE01.DZT": b"...", "LINE01.DZX": b"..."}: the data file and
        whichever companion files were given (all optional except the data file).

    write(data, info, stem, **options) -> {"LINE01.rd3": b"...", "LINE01.rad": b"..."}
        or ({...}, ["Amplitudes scaled by 3.2 to fit int16 samples."])

``data`` is a float32 array indexed ``data[sample, trace]``. ``info`` has at
least the keys in INFO_KEYS (None where the file doesn't say), plus:

    header          the file's own settings as {name: value}, shown to the user
    positions       optional (n_traces, 3) float array: x, y, z in metres, or
                    longitude, latitude (degrees), elevation (m) when
                    positions_unit is "deg"
    positions_unit  "m" (the default) or "deg"
    markers         optional list of trace indices that carry a marker / fiducial
    notes           optional list of short strings: anything the user should know
                    (a guessed unit, a dropped sample, a lossy conversion)

Convenience functions for scripts::

    data, info = read_path("LINE01.DZT")           # finds the companions itself
    write_path(data, info, "out/LINE01", "segy")   # writes out/LINE01.sgy
"""

from __future__ import annotations

import importlib
import pkgutil
from dataclasses import dataclass
from pathlib import Path, PurePath
from typing import Callable

import numpy as np

INFO_KEYS = (
    "format", "n_samples", "n_traces", "dt_ns", "trace_spacing_m",
    "antenna_mhz", "antenna_separation_m", "time_zero_ns",
)


@dataclass(frozen=True)
class Option:
    """A writer setting the user can choose, e.g. the sample type."""
    name: str
    label: str
    choices: tuple[str, ...]
    default: str
    #: what the app shows for each choice; empty to show the choices as they are
    choice_labels: tuple[str, ...] = ()


@dataclass(frozen=True)
class Format:
    key: str
    #: vendor or format name shown in the app, e.g. "MALA (16-bit)"
    label: str
    #: extensions of the data file, lower case with the dot
    extensions: tuple[str, ...]
    #: optional side files that share the data file's name
    companions: tuple[str, ...] = ()
    read: Callable | None = None
    write: Callable | None = None
    #: tells formats that share an extension apart; gets the same files dict as read
    sniff: Callable[[dict], bool] | None = None
    #: writer settings
    options: tuple[Option, ...] = ()
    #: extra Pyodide packages the reader or writer imports, e.g. ("h5py",)
    packages: tuple[str, ...] = ()
    #: one short line shown in the app (limits, experimental status)
    note: str = ""
    #: "RGPR" when the code is a translation of RGPR's R reader (GPL-2.0-or-later,
    #: Emanuel Huber); empty when GPRo's own
    ported_from: str = ""


FORMATS: dict[str, Format] = {}
#: modules that failed to import: {module name: error}. One broken format
#: must not take the others down with it.
BROKEN: dict[str, str] = {}


def register(fmt: Format) -> Format:
    FORMATS[fmt.key] = fmt
    return fmt


_loaded = False


def _load_all():
    """Import every module of this package once, so each registers its formats."""
    global _loaded
    if _loaded:
        return
    _loaded = True
    for mod in pkgutil.iter_modules(__path__):
        try:
            importlib.import_module(f"{__name__}.{mod.name}")
        except Exception as e:  # noqa: BLE001 - reported through BROKEN
            BROKEN[mod.name] = f"{type(e).__name__}: {e}"


def all_formats() -> list[Format]:
    _load_all()
    return list(FORMATS.values())


def get(key: str) -> Format:
    _load_all()
    if key not in FORMATS:
        raise ValueError(f"Unknown format '{key}'.")
    return FORMATS[key]


def suffix(name: str) -> str:
    return PurePath(name).suffix.lower()


def stem(name: str) -> str:
    return PurePath(name).stem


# ------------------------------------------------------------------ grouping

def group_files(names: list[str]) -> tuple[list[dict], list[str]]:
    """Sort uploaded file names into radargrams.

    Returns ``(groups, leftovers)``. Each group is ``{"stem", "data", "files",
    "candidates"}``: the data file, every file sharing its stem (case-insensitive),
    and the keys of the formats that could read it. ``leftovers`` are files that
    belong to no data file (a lone .HD, an unknown extension).
    """
    _load_all()
    data_exts = {ext for f in FORMATS.values() for ext in f.extensions if f.read}
    by_stem: dict[str, list[str]] = {}
    for n in names:
        by_stem.setdefault(stem(n).lower(), []).append(n)

    groups, leftovers = [], []
    for members in by_stem.values():
        used: set[str] = set()
        for n in sorted(members, key=lambda m: m.lower()):
            if suffix(n) not in data_exts:
                continue
            cands = _candidates(n, members)
            if not cands:
                continue  # really a companion of a sibling (MALA .rad next to a .rd3)
            companions = {c for k in cands for c in FORMATS[k].companions}
            files = [n] + [m for m in members if m != n and suffix(m) in companions]
            used.update(files)
            groups.append({"stem": stem(n), "data": n, "files": files, "candidates": cands})
        leftovers += [m for m in members if m not in used]
    groups.sort(key=lambda g: g["stem"].lower())
    return groups, leftovers


def _candidates(name: str, members: list[str]) -> list[str]:
    """Formats that could read ``name`` as their data file. Empty when the file
    is the companion of a sibling's data file: a MALA ``.rad`` header next to a
    ``.rd3`` is not a US Radar ``.RAD`` data file."""
    ext = suffix(name)
    sibling_exts = {suffix(m) for m in members if m != name}
    for f in FORMATS.values():
        if f.read and ext in f.companions and sibling_exts & set(f.extensions):
            return []
    return [f.key for f in FORMATS.values() if f.read and ext in f.extensions]


def detect(files: dict[str, bytes], candidates: list[str] | None = None) -> Format:
    """Pick the format of one group of files. Formats with a sniff test that
    passes win; a format without a sniff test is the fallback."""
    _load_all()
    if candidates is None:
        groups, _ = group_files(list(files))
        if not groups:
            raise ValueError("No GPR data file found among: " + ", ".join(files))
        candidates = groups[0]["candidates"]
    fallback = None
    for key in candidates:
        fmt = FORMATS[key]
        if fmt.sniff is None:
            fallback = fallback or fmt
            continue
        try:
            if fmt.sniff(files):
                return fmt
        except Exception:  # noqa: BLE001 - a sniff test that crashes counts as "not this format"
            pass
    if fallback:
        return fallback
    raise ValueError("Could not tell which format this file is: " + ", ".join(files))


# ------------------------------------------------------------- read / write

def data_file(files: dict[str, bytes], fmt: Format) -> tuple[str, bytes]:
    """The (name, bytes) of the data file in a group."""
    for name, blob in files.items():
        if suffix(name) in fmt.extensions:
            return name, blob
    raise ValueError(f"No {'/'.join(fmt.extensions)} file given.")


def companion(files: dict[str, bytes], *exts: str) -> bytes | None:
    """The bytes of the first companion with one of these extensions, or None."""
    for name, blob in files.items():
        if suffix(name) in exts:
            return blob
    return None


def read_files(files: dict[str, bytes], key: str | None = None):
    """Read one radargram from its files. The format is detected unless given."""
    fmt = get(key) if key else detect(files)
    if fmt.read is None:
        raise ValueError(f"{fmt.label} files can't be read.")
    data, info = fmt.read(files)
    data = np.asarray(data, dtype=np.float32)
    info = {k: info.get(k) for k in INFO_KEYS} | info
    info["format"] = fmt.key
    info["n_samples"], info["n_traces"] = int(data.shape[0]), int(data.shape[1])
    info.setdefault("header", {})
    info.setdefault("notes", [])
    return data, info


def write_files(data, info: dict, stem_: str, key: str, **options) -> tuple[dict[str, bytes], list[str]]:
    """Write one radargram. Returns ``(files, notes)``: {file name: bytes} and
    short notes about anything lossy (scaled amplitudes, dropped metadata).

    A format's ``write`` may return either the files dict or ``(files, notes)``.
    """
    fmt = get(key)
    if fmt.write is None:
        raise ValueError(f"Can't write {fmt.label} files.")
    opts = {o.name: o.default for o in fmt.options} | {k: v for k, v in options.items() if v is not None}
    out = fmt.write(np.asarray(data, dtype=np.float32), info, stem_, **opts)
    files, notes = out if isinstance(out, tuple) else (out, [])
    return files, [n for n in notes if n]


def read_path(path):
    """Read a file from disk, picking up companion files with the same name."""
    path = Path(path)
    files = {p.name: p.read_bytes() for p in path.parent.iterdir()
             if p.is_file() and p.stem.lower() == path.stem.lower()}
    groups, _ = group_files(list(files))
    group = next((g for g in groups if g["data"] == path.name), None)
    if group is None:
        raise ValueError(f"{path.name} is not a GPR data file this package can read.")
    sub = {n: files[n] for n in group["files"]}
    return read_files(sub, detect(sub, group["candidates"]).key)


def write_path(data, info, path, key, **options):
    """Write to disk; ``path`` without extension, e.g. "out/LINE01". Returns the paths."""
    path = Path(path)
    out, _ = write_files(data, info, path.name, key, **options)
    written = []
    for name, blob in out.items():
        target = path.parent / name
        target.write_bytes(blob)
        written.append(target)
    return written


def describe() -> list[dict]:
    """Every format, for the app's lists."""
    return [{
        "key": f.key, "label": f.label, "extensions": list(f.extensions),
        "companions": list(f.companions), "can_read": f.read is not None,
        "can_write": f.write is not None, "packages": list(f.packages), "note": f.note,
        "ported_from": f.ported_from,
        "options": [{"name": o.name, "label": o.label, "choices": list(o.choices), "default": o.default,
                     "choice_labels": list(o.choice_labels or o.choices)}
                    for o in f.options],
    } for f in all_formats()]


# ------------------------------------------------------------------ helpers

def to_integers(data, dtype) -> tuple[np.ndarray, float, str | None]:
    """Fit float samples into an integer type for formats that store integers.

    Returns ``(array, scale, note)``. Data that already holds whole numbers in
    range is kept as is (scale 1). Anything else is scaled so the largest
    amplitude uses 90 % of the range, and ``note`` says so.
    """
    info = np.iinfo(dtype)
    finite = np.nan_to_num(np.asarray(data, dtype=np.float64))
    peak = float(np.max(np.abs(finite))) if finite.size else 0.0
    whole = finite.size and np.all(finite == np.rint(finite))
    if whole and peak <= info.max:
        return finite.astype(dtype), 1.0, None
    scale = (0.9 * info.max / peak) if peak > 0 else 1.0
    note = f"Amplitudes scaled by {scale:.4g} to fit {np.dtype(dtype).name} samples."
    return np.clip(np.rint(finite * scale), info.min, info.max).astype(dtype), scale, note
