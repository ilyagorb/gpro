"""Transient Technologies (.sgpr).

Translated from RGPR's readSGPR.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.
No real file was available: this is only tested on a synthetic file that
follows the RGPR code, so treat it as experimental.

Layout (little-endian)::

    0-3     "wgpr" tag
    4-7     int32 size: bytes of the file
    8-11    int32 size of the header (the traces start here)
    12      format
    13      GPR type
    14      c = number of comment characters
    15      comments: 2 * c bytes (UTF-16)         [s = 2c + 1]
    14+s    int32 wave speed (m/us)
    19+s    float64 time window (us)               [one unused byte before it]
    27+s    int32 samples per trace
    32+s    int8 stacking, 33+s int8 "was flipped"
    35+s    int8 trigger mode (1 button, 2 internal clock, 3 wheel)
    36+s    float64 wheel step (mm between traces)
    44+s    int16 step of measure
    46+s    int8 topography type
    47+s    int32 null depth shift (samples)
    header  traces: int32 samples, one trace after the other
"""

import struct

import numpy as np

from . import Format, data_file, register

RUN_MODES = {1: "step (button)", 2: "continuous (internal clock)", 3: "wheel"}


def read(files):
    _, raw = data_file(files, FORMAT)
    if len(raw) < 60:
        raise ValueError("The file is too small to be an .sgpr file.")
    size, size_header = struct.unpack_from("<ii", raw, 4)
    format_, gpr_type, n_comment_chars = raw[12], raw[13], raw[14]
    s = 2 * n_comment_chars + 1
    comments = raw[15:15 + 2 * n_comment_chars].decode("utf-16-le", errors="replace").strip("\x00 ")
    (wave_speed,) = struct.unpack_from("<i", raw, 14 + s)
    (window_us,) = struct.unpack_from("<d", raw, 14 + s + 5)
    (n_samples,) = struct.unpack_from("<i", raw, 14 + s + 13)
    stacking, flipped, _, run_mode = raw[14 + s + 18], raw[14 + s + 19], raw[14 + s + 20], raw[14 + s + 21]
    (wheel_step_mm,) = struct.unpack_from("<d", raw, 14 + s + 22)
    (step_of_measure,) = struct.unpack_from("<h", raw, 14 + s + 30)
    topo_type = raw[14 + s + 32]
    (null_depth_shift,) = struct.unpack_from("<i", raw, 14 + s + 33)

    if n_samples <= 0 or not 0 < size_header < len(raw):
        raise ValueError("The .sgpr header gives no usable trace length or data offset.")
    end = min(size, len(raw)) if size > size_header else len(raw)
    n_traces = (end - size_header) // (4 * n_samples)
    if n_traces == 0:
        raise ValueError("The .sgpr file holds no complete trace.")
    samples = np.frombuffer(raw, dtype="<i4", offset=size_header, count=n_traces * n_samples)
    data = samples.reshape(n_traces, n_samples).T.astype(np.float32)

    header = {"format": format_, "gpr_type": gpr_type, "comments": comments,
              "wave_speed_m_per_us": wave_speed, "time_window_us": window_us,
              "stacking": stacking, "was_flipped": flipped,
              "run_mode": RUN_MODES.get(run_mode, run_mode), "wheel_step_mm": wheel_step_mm,
              "step_of_measure": step_of_measure, "topography_type": topo_type,
              "null_depth_shift_samples": null_depth_shift}
    info = {
        "dt_ns": window_us * 1000 / n_samples if window_us > 0 else None,
        "trace_spacing_m": wheel_step_mm / 1000 if wheel_step_mm > 0 else None,
        "header": header,
        "notes": ["Sample interval = time window / samples per trace (time window read as "
                  "microseconds; check it)."],
    }
    return data, info


FORMAT = register(Format(
    key="transient", label="Transient Technologies", extensions=(".sgpr",), read=read,
    note="Experimental: not tested on real files yet.",
    ported_from="RGPR",
))
