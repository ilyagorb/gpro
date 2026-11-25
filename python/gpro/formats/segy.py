"""SEG-Y (.sgy / .segy): the seismic exchange format many GPR programs export.

Reading is done by ``readers.read_segy``. Writing produces SEG-Y rev 1:

    bytes 0-3199      text header, 40 lines of 80 characters (ASCII or EBCDIC)
    bytes 3200-3599   binary header (400 bytes)
    then, per trace   240-byte trace header + n_samples values

Everything is big-endian unless the "byte_order" option says otherwise.
"""

import numpy as np

from ..readers import (SEGY_BINARY_HEADER_BYTES, SEGY_TEXT_HEADER_BYTES,
                       SEGY_TRACE_HEADER_BYTES, read_segy)
from . import Format, Option, data_file, register, to_integers

# SEG-Y sample format codes we write
FORMAT_CODE_FLOAT32 = 5
FORMAT_CODE_INT16 = 3

MAX_INTERVAL_PS = 65535       # the sample interval field is an unsigned 16-bit integer


def read(files):
    _, raw = data_file(files, FORMAT)
    return read_segy(raw)


# ------------------------------------------------------------------- writing

def text_header(info, n_samples, n_traces, dt_ns, dx_m, coordinate_scalar, sample_type):
    """The 3200-byte text header: 40 cards of 80 characters, as one string."""
    lines = [
        "GPR line written by GPRo (SEG-Y rev 1)",
        f"TRACES {n_traces}   SAMPLES PER TRACE {n_samples}   SAMPLE TYPE {sample_type}",
        f"SAMPLE INTERVAL {dt_ns:.4f} NS = {round(dt_ns * 1000)} PS",
        "BINARY HEADER BYTES 3217-3218 (SAMPLE INTERVAL) HOLD PICOSECONDS, NOT",
        "MICROSECONDS AS IN SEISMIC SEG-Y: GPR SAMPLE INTERVALS ARE BELOW 1 NS",
        f"TRACE SPACING {dx_m:.4f} M" if dx_m else "TRACE SPACING UNKNOWN",
        "TRACE HEADER BYTES 73-88 HOLD SOURCE AND RECEIVER X, Y: METRES, OR SECONDS",
        "OF ARC WHEN BYTES 89-90 = 2, TIMES THE COORDINATE SCALAR",
        f"({coordinate_scalar}: NEGATIVE MEANS DIVIDE). BYTES 41-44 HOLD ELEVATION IN M",
    ]
    if info.get("antenna_mhz"):
        lines.append(f"ANTENNA {float(info['antenna_mhz']):g} MHZ")
    lines += [""] * (40 - len(lines))
    cards = [f"C{i:2d} {line}"[:80].ljust(80) for i, line in enumerate(lines[:40], start=1)]
    return "".join(cards)


def coordinate_scale(max_abs_m):
    """Pick the SEG-Y coordinate scalar (bytes 71-72) so that metres * scale
    fit a 32-bit integer: 0.1 mm (or 0.0001 arc second) if possible, else 1 mm, ..."""
    for divisor in (10000, 1000, 100, 10, 1):
        if max_abs_m * divisor < 2_000_000_000:
            return -divisor if divisor > 1 else 1
    raise ValueError("Coordinates are too large for SEG-Y.")


def trace_positions(info, n_traces, dx_m):
    """(positions, units): (n_traces, 3) x, y, z and the SEG-Y coordinate units
    code. Real positions when the radargram has usable ones: metres (code 1),
    or longitude/latitude converted to seconds of arc (code 2) with elevation in
    metres. Otherwise distance along the line from the trace spacing."""
    positions = info.get("positions")
    if positions is not None:
        positions = np.asarray(positions, dtype=np.float64)
        if positions.shape == (n_traces, 3) and np.all(np.isfinite(positions)):
            xy = positions[:, :2]
            if np.ptp(xy, axis=0).max() > 0:        # all-equal coordinates are no positions
                if info.get("positions_unit") == "deg":
                    arcsec = positions.copy()
                    arcsec[:, :2] *= 3600.0
                    return arcsec, 2
                return positions, 1
    along = np.zeros((n_traces, 3))
    along[:, 0] = np.arange(n_traces) * dx_m
    return along, 1


def write(data, info, stem, byte_order="big-endian", sample_format="float32", text_encoding="ascii"):
    """Write a rev 1 SEG-Y file. Returns ({name: bytes}, notes)."""
    n_samples, n_traces = data.shape
    endian = ">" if byte_order == "big-endian" else "<"
    notes = []

    if not info.get("dt_ns"):
        notes.append("The sample interval is unknown: 0.1 ns written.")
    dt_ns = float(info.get("dt_ns") or 0.1)
    dt_ps = round(dt_ns * 1000)
    if not 1 <= dt_ps <= MAX_INTERVAL_PS:
        raise ValueError(f"A sample interval of {dt_ns} ns does not fit the SEG-Y header "
                         f"(1 to {MAX_INTERVAL_PS} ps).")
    if n_samples > 65535:
        raise ValueError("SEG-Y rev 1 allows at most 65535 samples per trace.")
    dx_m = float(info.get("trace_spacing_m") or 0.0)
    if not info.get("trace_spacing_m") and info.get("positions") is None:
        notes.append("The trace spacing is unknown: SEG-Y trace positions start at 0 with 0 m spacing.")

    # --- samples
    if sample_format == "int16":
        samples, scale, note = to_integers(data, endian + "i2")
        notes.append(note)
        format_code, sample_type = FORMAT_CODE_INT16, "16-BIT INTEGER"
    else:
        samples = np.nan_to_num(data).astype(endian + "f4")
        format_code, sample_type = FORMAT_CODE_FLOAT32, "IEEE FLOAT32"
    samples = np.ascontiguousarray(samples.T)               # one row per trace

    # --- trace headers: a structured array with the fields at their byte offsets
    positions, units = trace_positions(info, n_traces, dx_m)
    scalar = coordinate_scale(float(np.abs(positions).max()))
    factor = 1.0 if scalar == 1 else -float(scalar)
    xyz = np.rint(positions * factor).astype(endian + "i4")
    i4, i2, u2 = endian + "i4", endian + "i2", endian + "u2"
    trace_header = np.dtype({
        "names": ["number", "file_number", "id_code", "z_scalar", "xy_scalar", "src_x", "src_y",
                  "z", "rec_x", "rec_y", "units", "n_samples", "interval_ps"],
        "formats": [i4, i4, i2, i2, i2, i4, i4, i4, i4, i4, i2, u2, u2],
        "offsets": [0, 4, 28, 68, 70, 72, 76, 40, 80, 84, 88, 114, 116],
        "itemsize": SEGY_TRACE_HEADER_BYTES,
    })
    headers = np.zeros(n_traces, dtype=trace_header)
    headers["number"] = headers["file_number"] = np.arange(1, n_traces + 1)
    headers["id_code"] = 1                                   # seismic data
    headers["xy_scalar"] = scalar
    headers["z_scalar"] = scalar
    headers["src_x"] = headers["rec_x"] = xyz[:, 0]
    headers["src_y"] = headers["rec_y"] = xyz[:, 1]
    headers["z"] = xyz[:, 2]
    headers["units"] = units                                 # 1 metres, 2 seconds of arc
    headers["n_samples"] = n_samples
    headers["interval_ps"] = dt_ps

    # --- binary header
    binary = np.zeros(SEGY_BINARY_HEADER_BYTES, dtype=np.uint8)
    for offset, value in ((12, 1), (16, dt_ps), (18, dt_ps), (20, n_samples), (22, n_samples),
                          (24, format_code), (28, 1), (54, 1),   # sorting, metres
                          (300, 0x0100), (302, 1), (304, 0)):    # rev 1.0, fixed length, no extended headers
        binary[offset:offset + 2] = np.frombuffer(np.array(value, dtype=endian + "u2").tobytes(), np.uint8)

    # --- text header
    text = text_header(info, n_samples, n_traces, dt_ns, dx_m, scalar, sample_type)
    text_bytes = text.encode("cp500" if text_encoding == "ebcdic" else "ascii", errors="replace")
    assert len(text_bytes) == SEGY_TEXT_HEADER_BYTES

    records = np.concatenate([headers.view(np.uint8).reshape(n_traces, -1),
                              samples.view(np.uint8).reshape(n_traces, -1)], axis=1)
    blob = text_bytes + binary.tobytes() + records.tobytes()
    return {f"{stem}.sgy": blob}, notes


FORMAT = register(Format(
    key="segy", label="SEG-Y", extensions=(".sgy", ".segy"),
    read=read, write=write,
    options=(
        Option("sample_format", "Sample type", ("float32", "int16"), "float32",
               ("32-bit float", "16-bit integer")),
        Option("byte_order", "Byte order", ("big-endian", "little-endian"), "big-endian"),
        Option("text_encoding", "Text header", ("ascii", "ebcdic"), "ascii"),
    ),
    note="Sample interval is stored in picoseconds (GPR convention).",
))
