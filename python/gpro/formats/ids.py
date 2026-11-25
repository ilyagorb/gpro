"""IDS GeoRadar (.dt, optional .gec positions).

Translated from RGPR's readIDS.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.
Checked against real files (Zenodo 14637589).

File layout (little-endian)::

    0       "V", then 3 bytes of file version
    4-5     L, record length in bytes (1028 or 2052 so far)
    L...    header records, each L bytes: a tag (text, NUL-terminated, in the
            first 4 bytes) and its content from byte 4 on. Tags used here:
              H   acquisition settings: 11 int32 (scratch, sweeps acquired,
                  samples acquired, n sweeps, n samples per sweep, x-compress
                  on/off, x-compress, y-compress, wheel on/off, wheel compress,
                  AD offset), then 10 numbers written as 16-character text:
                  radar frequency (Hz), propagation velocity (m/s), sweep time
                  (s), total sweep time (s), scan frequency, scan acquisition
                  time, sweep dx, wheel dx, x cell (m between traces),
                  y cell (s between samples)
              FX  x offset (16-character text)
              FC  conversion from integer to volts (16-character text)
              I / C / AA / FO / FZ / S   free text
            (the tag may be followed by stray bytes, so only its first letters
            count). The records end at the one whose tag starts with "R".
    data    one block per sweep (trace), starting inside that "R" record:
            int16 marker 1, int16 marker 2, then n_samples int16 samples.
            Marker 1 low byte is always "R" (0x52); its high byte says what the
            sweep is: 0x08 marker 1, 0x09 marker 2, 0x07 GPS marker, and
            (0x01, marker 2 == 6) a sweep that is not valid.

.gec (optional): text tags in angle brackets, then one row per marker:
``ID, position along line (m), ?, x, y, z, crs, crs_add``.
"""

import struct

import numpy as np

from . import Format, companion, data_file, register

MARKER_CODES = {2130: "marker 1", 2386: "marker 2", 1874: "GPS"}
INVALID_SWEEP = (338, 6)         # marker 1, marker 2


def sniff(files):
    _, raw = data_file(files, FORMAT)
    return len(raw) > 8 and raw[:1] == b"V" and _record_length(raw) is not None


def _record_length(raw):
    """The record length L (read as little-endian, else big-endian), or None if it looks wrong."""
    for endian in ("<", ">"):
        length = struct.unpack_from(endian + "H", raw, 4)[0]
        if 64 <= length <= 65535 and length * 2 <= len(raw) and raw[length:length + 1].isalpha():
            return length, endian
    return None


def _text_number(raw, offset, width=16):
    """A number written as ASCII text (``"    2.6E+09"``) -> float, or None."""
    try:
        return float(raw[offset:offset + width].split(b"\x00")[0].decode("latin-1"))
    except ValueError:
        return None


def read_header(raw):
    """Walk the header records -> (settings dict, offset of the first sweep, byte order)."""
    found = _record_length(raw)
    if found is None:
        raise ValueError("Not an IDS .dt file: the header record length is wrong.")
    length, endian = found
    header = {"file_version": list(raw[1:4]), "record_length": length}
    pos = length
    while pos + 4 <= len(raw):  # the last record (the data) may be shorter than L
        tag = raw[pos:pos + 4].split(b"\x00")[0].decode("latin-1")
        body = pos + 4
        if tag.startswith("R"):
            return header, pos, endian
        if tag.startswith("H"):
            ints = struct.unpack_from(endian + "11i", raw, body)
            names = ("scratch", "n_acq_sweep", "n_acq_sample", "n_sampler_x", "n_sampler_y",
                     "enable_x_compress", "n_x_compress", "n_y_compress", "enable_wheel",
                     "wheel_compress", "ad_offset")
            header.update(zip(names, ints))
            names = ("radar_freq_hz", "prop_vel_m_s", "sweep_time_s", "sweep_time_total_s",
                     "scan_freq", "scan_time_acq", "sweep_dx", "wheel_dx", "x_cell_m", "y_cell_s")
            for k, name in enumerate(names):
                header[name] = _text_number(raw, body + 44 + 16 * k)
        elif tag.startswith("FX"):
            header["offset_x"] = _text_number(raw, body)
        elif tag.startswith("FC"):
            header["conv_int_volts"] = _text_number(raw, body)
        elif tag[:2] in ("AA", "FO", "FZ") or tag[:1] in ("I", "C", "S"):
            text = raw[body:pos + length].split(b"\x00")[0].decode("latin-1").strip()
            if text:
                name = {"I": "survey_info", "C": "date_time", "AA": "info",
                        "FO": "info_operation", "FZ": "zone", "S": "s"}
                header[name.get(tag[:2]) or name[tag[:1]]] = text
        pos += length
    raise ValueError("The IDS header has no data record ('R').")


def read(files):
    _, raw = data_file(files, FORMAT)
    header, start, endian = read_header(raw)
    n_traces, n_samples = header.get("n_sampler_x") or 0, header.get("n_sampler_y") or 0
    if n_traces <= 0 or n_samples <= 0:
        raise ValueError(f"The IDS header gives an impossible size: {n_traces} traces of {n_samples} samples.")
    notes = []

    sweep_bytes = 4 + 2 * n_samples
    available = (len(raw) - start) // sweep_bytes
    if available < n_traces:
        notes.append(f"The file holds {available} of the {n_traces} traces the header announces.")
        n_traces = available
    table = np.frombuffer(raw, dtype=np.uint8, offset=start, count=n_traces * sweep_bytes)
    table = table.reshape(n_traces, sweep_bytes)
    markers_raw = table[:, :4].copy().view(endian + "u2")       # (n_traces, 2)
    samples = table[:, 4:].copy().view(endian + "i2").astype(np.float32)
    data = samples.T - np.float32(header.get("ad_offset") or 0)  # data[sample, trace]

    markers = [i for i in range(n_traces) if int(markers_raw[i, 0]) in MARKER_CODES]
    invalid = int(np.sum((markers_raw[:, 0] == INVALID_SWEEP[0]) & (markers_raw[:, 1] == INVALID_SWEEP[1])))
    if invalid:
        notes.append(f"{invalid} traces are flagged as not valid by the instrument. They are kept.")

    dt_ns = None
    y_cell, total = header.get("y_cell_s"), header.get("sweep_time_total_s")
    if y_cell:
        dt_ns = y_cell * 1e9
    elif total:
        dt_ns = total * 1e9 / n_samples
    freq = header.get("radar_freq_hz")
    info = {
        "dt_ns": dt_ns,
        "trace_spacing_m": header.get("x_cell_m") or None,
        "antenna_mhz": freq / 1e6 if freq and freq > 1e5 else freq,
        "header": header,
        "markers": markers,
        "notes": notes,
    }
    gec = companion(files, ".gec")
    if gec:
        positions = _gec_positions(gec, n_traces, info["trace_spacing_m"], header.get("offset_x") or 0.0)
        if positions is not None:
            info["positions"] = positions
            notes.append("Positions come from the .gec file (x, y, z as stored), interpolated "
                         "along the line between its markers.")
    return data, info


def read_gec(text):
    """The .gec rows -> array (n, 8): ID, position, ?, x, y, z, crs, crs_add."""
    rows = []
    for line in text.replace("\x00", "").splitlines():
        cells = line.split(",")
        if line.lstrip().startswith("<") or len(cells) != 8:
            continue
        try:
            rows.append([float(c) for c in cells])
        except ValueError:
            continue
    return np.array(rows)


def _gec_positions(raw, n_traces, dx_m, offset_x):
    rows = read_gec(raw.decode("latin-1"))
    if len(rows) == 0:
        return None
    if len(rows) == n_traces:
        return rows[:, 3:6]
    if len(rows) < 2 or not dx_m:
        return None
    along = rows[:, 1]
    order = np.argsort(along)
    trace_position = offset_x + np.arange(n_traces) * dx_m
    return np.column_stack([np.interp(trace_position, along[order], rows[order, k]) for k in (3, 4, 5)])


FORMAT = register(Format(
    key="ids", label="IDS GeoRadar", extensions=(".dt",), companions=(".gec",),
    read=read, sniff=sniff,
    ported_from="RGPR",
))
