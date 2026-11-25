"""ENVI band-sequential raster: a flat .dat file of numbers plus a text .hdr.

The radargram is stored as an image with one image row per time sample and
one image column per trace::

    samples = n_traces      (ENVI calls the image width "samples")
    lines   = n_samples     (the image height)
    bands   = 1

The .hdr is text and starts with the line ``ENVI``. Fields are ``name = value``;
values in braces may span several lines. GPRo also reads optional fields at the end
(``dt_ns``, ``trace_spacing_m`` ...).

Utsi / Geomatrix GPR also uses .dat + .hdr, but its header does not start with
ENVI, which is how the two are told apart.
"""

import numpy as np

from . import Format, companion, data_file, register

# ENVI "data type" code -> numpy type (the byte order is added when reading)
DATA_TYPES = {1: "u1", 2: "i2", 3: "i4", 4: "f4", 5: "f8", 12: "u2", 13: "u4", 14: "i8", 15: "u8"}

# header fields GPRo adds, as (info key, header name)
EXTRA_FIELDS = (("dt_ns", "dt_ns"), ("trace_spacing_m", "trace_spacing_m"),
                ("antenna_mhz", "antenna_mhz"), ("antenna_separation_m", "antenna_separation_m"),
                ("time_zero_ns", "time_zero_ns"))


def parse_hdr(text):
    """Header text -> {lower-case name: value string}. Braced values spanning
    several lines are joined into one."""
    fields = {}
    lines = iter(text.replace("\r", "").split("\n")[1:])      # skip the "ENVI" line
    for line in lines:
        name, found, value = line.partition("=")
        if not found:
            continue
        value = value.strip()
        while value.startswith("{") and "}" not in value:     # multi-line block
            value += " " + next(lines, "}").strip()
        fields[name.strip().lower()] = value.strip("{} ").strip()
    return fields


def sniff(files):
    hdr = companion(files, ".hdr")
    return hdr is not None and hdr.lstrip()[:4].upper() == b"ENVI"


def read(files):
    _, raw = data_file(files, FORMAT)
    hdr = companion(files, ".hdr")
    if hdr is None:
        raise ValueError("ENVI files need the .hdr file next to the .dat file.")
    fields = parse_hdr(hdr.decode("latin-1"))
    try:
        n_traces, n_samples = int(fields["samples"]), int(fields["lines"])
        bands = int(fields.get("bands", 1))
        code = int(fields["data type"])
    except KeyError as missing:
        raise ValueError(f"The ENVI header has no '{missing.args[0]}' field.") from None
    if code not in DATA_TYPES:
        raise ValueError(f"ENVI data type {code} (complex or unknown) is not supported.")
    offset = int(fields.get("header offset", 0))
    order = ">" if fields.get("byte order", "0").strip() == "1" else "<"
    interleave = fields.get("interleave", "bsq").lower()

    dtype = np.dtype(order + DATA_TYPES[code])
    count = n_traces * n_samples * bands
    values = np.frombuffer(raw, dtype=dtype, count=count, offset=offset)
    notes = []
    if bands == 1 or interleave == "bsq":
        data = values.reshape(bands, n_samples, n_traces)[0]
    elif interleave == "bil":                                  # line, band, sample
        data = values.reshape(n_samples, bands, n_traces)[:, 0, :]
    else:                                                      # bip: line, sample, band
        data = values.reshape(n_samples, n_traces, bands)[:, :, 0]
    if bands > 1:
        notes.append(f"The file has {bands} bands; only the first one was read.")

    def number(name):
        try:
            return float(fields[name])
        except (KeyError, ValueError):
            return None

    info = {key: number(name) for key, name in EXTRA_FIELDS}
    if info["dt_ns"] is None:
        notes.append("The sample interval is not in the file. Set the time window in Setup after importing.")
    if info["trace_spacing_m"] is None:
        notes.append("The trace spacing is not in the file. Set it in Setup after importing.")
    info["notes"] = notes
    info["header"] = {k.upper(): v for k, v in fields.items()}
    return data.astype(np.float32), info


FORMAT = register(Format(
    key="envi", label="ENVI (band sequential)", extensions=(".dat", ".bsq"), companions=(".hdr",),
    read=read, sniff=sniff,
    note="Header must start with ENVI. Sample interval and spacing come from optional GPRo header fields.",
))
