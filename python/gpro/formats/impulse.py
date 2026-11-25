"""ImpulseRadar (Raptor, Cross Over): .iprb traces + .iprh text header.

.iprb   Little-endian signed integers, trace after trace, SAMPLES values per trace.
        DATA VERSION in the header says how wide they are: 16 (int16) or 32 (int32).
        Multi-channel systems write one file per channel (name_A01.iprb, name_A02.iprb ...);
        each file is read on its own.
.iprh   Text lines "KEY:VALUE". Used here:
          SAMPLES             samples per trace
          DATA VERSION        bits per sample
          FREQUENCY           sampling frequency in MHz (dt_ns = 1000 / FREQUENCY)
          TIMEWINDOW          time window in ns
          DISTANCE INTERVAL   trace spacing in m
          USER DISTANCE INTERVAL  wanted spacing in m (fallback)
          ANTENNA             e.g. "450 MHz"
          ANTENNA SEPARATION  m
          SIGNAL POSITION     sample index of time zero
          LAST TRACE          number of traces
.cor    GPS fixes, same text layout as MALA (see mala.py). Optional.
.mrk    Marker trace numbers, as for MALA. Optional.
.time   Per-trace time stamps. Accepted next to the data but not used.
"""

from __future__ import annotations

import numpy as np

from . import Format, companion, data_file, register
from .mala import (antenna_mhz_from_name, number, parse_key_values, read_cor,
                   read_marker_traces, read_text)


def read(files):
    name, raw = data_file(files, FORMAT)
    iprh = companion(files, ".iprh")
    if iprh is None:
        raise ValueError("The .iprh header file is needed next to the " + name + " file.")
    settings = parse_key_values(read_text(iprh))

    n_samples = number(settings, "SAMPLES")
    if not n_samples:
        raise ValueError("The .iprh file has no SAMPLES line.")
    n_samples = int(n_samples)
    bits = int(number(settings, "DATA VERSION") or 16)
    if bits not in (16, 32):
        raise ValueError(f"Unsupported DATA VERSION {bits} in the .iprh file (16 or 32 expected).")

    n_traces = len(raw) // (n_samples * bits // 8)
    if n_traces < 1:
        raise ValueError(f"{name} is shorter than one trace.")
    block = np.frombuffer(raw, dtype="<i2" if bits == 16 else "<i4", count=n_traces * n_samples)
    data = block.reshape(n_traces, n_samples).T.astype(np.float32)

    notes = []
    last_trace = number(settings, "LAST TRACE")
    if last_trace and int(last_trace) != n_traces:
        notes.append(f"The .iprh file says {int(last_trace)} traces but the data file holds {n_traces}; "
                     "using the data file.")

    sampling_mhz = number(settings, "FREQUENCY")
    window_ns = number(settings, "TIMEWINDOW")
    dt_ns = 1000.0 / sampling_mhz if sampling_mhz else (window_ns / n_samples if window_ns else None)
    if dt_ns is None:
        notes.append("The .iprh file has neither FREQUENCY nor TIMEWINDOW, so dt is unknown.")

    spacing_m = number(settings, "DISTANCE INTERVAL") or number(settings, "USER DISTANCE INTERVAL") or None
    zero_sample = number(settings, "SIGNAL POSITION")
    n_channels = int(number(settings, "CHANNELS") or 1)
    if n_channels > 1:
        notes.append(f"The survey had {n_channels} channels; this file is one of them "
                     "(each channel is its own .iprb file).")

    info = {
        "dt_ns": dt_ns,
        "trace_spacing_m": spacing_m,
        "antenna_mhz": antenna_mhz_from_name(settings.get("ANTENNA", "")),
        "antenna_separation_m": number(settings, "ANTENNA SEPARATION"),
        "time_zero_ns": zero_sample * dt_ns if zero_sample is not None and dt_ns else None,
        "header": settings,
        "notes": notes,
    }
    cor = companion(files, ".cor")
    if cor:
        positions = read_cor(cor, n_traces)
        if positions is not None:
            info["positions"] = positions
            notes.append("Positions are metres east / north / up of the first GPS fix (flat-earth approximation).")
    mrk = companion(files, ".mrk")
    if mrk:
        info["markers"] = read_marker_traces(mrk, n_traces)
    return data, info


FORMAT = register(Format(
    key="impulse", label="ImpulseRadar", extensions=(".iprb",),
    companions=(".iprh", ".cor", ".time", ".mrk"),
    read=read,
    note="Needs the .iprh header; multi-channel surveys: one file per channel.",
))
