"""Write radargrams to files that other GPR software can read."""

import numpy as np

from .readers import DT1_TRACE_HEADER_BYTES


def dt1_bytes(data, dt_ns, dx_m):
    """A Sensors & Software .DT1 file (16-bit samples) as bytes.

    ``data`` must already be scaled to the 16-bit integer range.
    """
    n_samples, n_traces = data.shape
    samples = np.ascontiguousarray(np.clip(np.rint(data), -32768, 32767).astype("<i2").T)  # row per trace
    headers = np.zeros((n_traces, DT1_TRACE_HEADER_BYTES // 4), dtype="<f4")
    headers[:, 0] = np.arange(1, n_traces + 1)      # trace number
    headers[:, 1] = np.arange(n_traces) * dx_m      # position along the line
    headers[:, 2] = n_samples                       # samples per trace
    headers[:, 5] = 2                               # bytes per sample
    headers[:, 6] = n_samples * dt_ns               # time window (ns)
    headers[:, 7] = 1                               # number of stacks
    records = np.concatenate([headers.view(np.uint8), samples.view(np.uint8)], axis=1)
    return records.tobytes()


def hd_text(n_traces, n_samples, dt_ns, dx_m, antenna_mhz, time_zero_ns=0.0,
            antenna_separation_m=0.0, title="GPRo"):
    """The matching .HD header file as text."""
    lines = [
        "1234",
        f"Data Collected with {title}",
        "",
        f"NUMBER OF TRACES   = {n_traces}",
        f"NUMBER OF PTS/TRC  = {n_samples}",
        f"TIMEZERO AT POINT  = {time_zero_ns / dt_ns:.2f}",
        f"TOTAL TIME WINDOW  = {n_samples * dt_ns:.3f}",
        "STARTING POSITION  = 0.0000",
        f"FINAL POSITION     = {(n_traces - 1) * dx_m:.4f}",
        f"STEP SIZE USED     = {dx_m:.4f}",
        "POSITION UNITS     = m",
        f"NOMINAL FREQUENCY  = {antenna_mhz:.2f}",
        f"ANTENNA SEPARATION = {antenna_separation_m:.4f}",
        "NUMBER OF STACKS   = 1",
        "SURVEY MODE        = Reflection",
    ]
    return "\r\n".join(lines) + "\r\n"
