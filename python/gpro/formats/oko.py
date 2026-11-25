"""Geotech OKO (.gpr, .gpr2): GeoScan32 profiles.

Translated from RGPR's readGPR2.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.
No real file was available, so this is tested on a synthetic file only.

Layout (little-endian)::

    0-3      label 0xFEDCBA98 (bytes 98 BA DC FE)
    4-443    header fields (see HEADER_FIELDS): version, number of traces and
             samples, trace length in ns, trace step in mm, antenna name, ...
    512      colour table (256 x 4 bytes), then one float32 per sample
             (equalisation factors)
    after    every trace: a 36-byte trace header
             (int64 time, int32 position, x, y, z, antenna, uint32 label id,
             label position) and then n_samples float32 samples
"""

import re
import struct

import numpy as np

from . import Format, data_file, register

LABEL = bytes.fromhex("98badcfe")

# (name, struct code) in file order; "40s" = 40 bytes of Windows-1251 text
HEADER_FIELDS = [
    ("label", "4s"), ("IDVersion", "I"), ("MainNumber", "I"), ("SerNumber", "I"),
    ("ProfSerNumber", "I"), ("State", "I"), ("NTraces", "I"), ("NSamples", "I"),
    ("NTextLabels", "I"), ("Tall", "I"), ("Eps", "f"), ("Ddxmm", "i"),
    ("StartPosition", "q"), ("StartX", "q"), ("StartY", "q"), ("StartZ", "q"),
    ("CreateTime", "Q"), ("ManipulationTime", "Q"), ("La", "I"), ("Tstart", "i"),
    ("Tspp", "i"), ("SppThreshold", "f"), ("Kraz", "f"), ("WinSize", "I"),
    ("HorWinSize", "I"), ("WhiteProcent", "i"), ("BlackProcent", "i"),
    ("ScanMode", "I"), ("NSum", "I"), ("NTpz", "I"),
    ("AntenName", "40s"), ("Operator", "40s"), ("Object", "40s"),
    ("Tips1", "40s"), ("Tips2", "40s"), ("Tips3", "40s"),
    ("UserNumber", "q"), ("LastUserNumber", "q"), ("ZeroZone", "i"),
    ("ShiftProcent", "i"), ("FirstLabelNumber", "I"), ("AB2Shift", "i"),
    ("sCursAngl", "h"), ("nAntSerial", "I"), ("dwPVersionMS", "I"),
    ("dwPVersionLS", "I"), ("AntenID", "H"), ("DeviceID", "H"), ("State2", "I"),
    ("iHeightAboveRoad", "H"), ("fTall", "f"),
]
HEADER_STRUCT = struct.Struct("<" + "".join(code for _, code in HEADER_FIELDS))
TRACE_HEADER = struct.Struct("<qiiiiiII")        # 36 bytes
ARRAYS_OFFSET = 512
COLOR_TABLE_BYTES = 256 * 4


def sniff(files):
    _, raw = data_file(files, FORMAT)
    return raw[:4] == LABEL


def decode_text(raw):
    return raw.split(b"\x00")[0].decode("cp1251", errors="replace").strip()


def read_header(raw):
    values = HEADER_STRUCT.unpack_from(raw, 0)
    header = {}
    for (name, code), value in zip(HEADER_FIELDS, values):
        header[name] = decode_text(value) if code.endswith("s") and name != "label" else value
    header["label"] = values[0].hex()
    return header


def read(files):
    _, raw = data_file(files, FORMAT)
    if raw[:4] != LABEL or len(raw) < ARRAYS_OFFSET:
        raise ValueError("Not an OKO .gpr file (the label 98 BA DC FE is missing).")
    header = read_header(raw)
    n_traces, n_samples = header["NTraces"], header["NSamples"]
    if n_samples == 0 or n_traces == 0:
        raise ValueError("The OKO header says the file has no traces.")
    notes = []

    first = ARRAYS_OFFSET + COLOR_TABLE_BYTES + 4 * n_samples
    trace_bytes = TRACE_HEADER.size + 4 * n_samples
    available = (len(raw) - first) // trace_bytes
    if available < n_traces:
        notes.append(f"The file holds {available} of the {n_traces} traces the header announces.")
        n_traces = available
    table = np.frombuffer(raw, dtype=np.uint8, offset=first, count=n_traces * trace_bytes)
    table = table.reshape(n_traces, trace_bytes)
    data = table[:, TRACE_HEADER.size:].copy().view("<f4").T.astype(np.float32)

    antenna = header["AntenName"]
    match = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:MHz|МГц)?", antenna, re.IGNORECASE)
    info = {
        "dt_ns": header["Tall"] / header["NSamples"] if header["Tall"] else None,
        "trace_spacing_m": header["Ddxmm"] / 1000 if header["Ddxmm"] > 0 else None,
        "antenna_mhz": float(match.group(1).replace(",", ".")) if match else None,
        "antenna_separation_m": header["La"] / 1000 if header["La"] else None,
        "header": header,
        "notes": notes,
    }
    if match:
        notes.append(f"Antenna frequency read from the antenna name '{antenna}'.")
    return data, info


FORMAT = register(Format(
    key="oko", label="Geotech OKO", extensions=(".gpr", ".gpr2"), read=read, sniff=sniff,
    note="Experimental: not tested on real files yet.",
    ported_from="RGPR",
))
