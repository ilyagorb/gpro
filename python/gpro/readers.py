"""Read GPR files into a NumPy array.

Two formats are supported:

* **DT1 + HD** - Sensors & Software (pulseEKKO, Noggin). The ``.DT1`` file holds
  the traces, the ``.HD`` text file next to it holds the survey settings.
* **SEG-Y** (``.sgy`` / ``.segy``) - the seismic exchange format that many GPR
  programs (ReflexW, RadarMap, ...) can export.

Other formats (GSSI, MALA, ImpulseRadar, ...) are in :mod:`gpro.formats`. This
module has no other gpro imports, because the exported workflow scripts
include its code (see :mod:`gpro.script`).

Every reader returns the same two things::

    data, info = read_gpr("LINE01.DT1")

``data`` is a 2-D float32 array with one column per trace, indexed
``data[sample, trace]``: time runs down a column, distance along a row.
``info`` is a dict with the numbers you need to put axes on it::

    dt_ns            time between two samples (nanoseconds)
    trace_spacing_m  distance between two traces (metres), or None if unknown
    antenna_mhz      nominal antenna frequency (MHz), or None if unknown
    n_samples, n_traces
"""

from __future__ import annotations

import re
import struct
from pathlib import Path

import numpy as np


def read_gpr(path, hd=None):
    """Read a DT1 or SEG-Y file, choosing the reader from the file extension."""
    suffix = Path(path).suffix.lower()
    if suffix == ".dt1":
        return read_dt1(path, hd)
    if suffix in (".sgy", ".segy"):
        return read_segy(path)
    raise ValueError(f"Unsupported file type '{suffix}'. Use .DT1 (+ .HD) or .sgy/.segy.")


# --------------------------------------------------------------------------
# Sensors & Software DT1 + HD
# --------------------------------------------------------------------------

DT1_TRACE_HEADER_BYTES = 128


def read_dt1(dt1, hd=None):
    """Read a Sensors & Software .DT1 file (and its .HD header).

    Parameters
    ----------
    dt1 : path or bytes
        The .DT1 file.
    hd : path or bytes, optional
        The .HD file. When ``dt1`` is a path and ``hd`` is not given, the
        .HD file with the same name is used if it exists.

    The .DT1 file is a sequence of traces. Every trace is a 128-byte header
    (32 little-endian float32 numbers) followed by the samples as
    little-endian 16-bit integers. Header number 2 (bytes 8-11) is the
    number of samples per trace and number 5 (bytes 20-23) the number of
    bytes per sample.
    """
    raw = _read_bytes(dt1)
    if hd is None and isinstance(dt1, (str, Path)):
        hd = _find_companion(Path(dt1), ".hd")
    header = parse_hd(_read_bytes(hd).decode("latin-1")) if hd is not None else {}

    n_samples = round(struct.unpack_from("<f", raw, 8)[0])
    bytes_per_sample = round(struct.unpack_from("<f", raw, 20)[0])
    if bytes_per_sample not in (2, 4):
        bytes_per_sample = 2
    if not 8 <= n_samples <= 65535:
        n_samples = int(_hd_number(header, "NUMBER OF PTS/TRC") or 0)
    if n_samples <= 0:
        raise ValueError("Could not find the number of samples per trace in the DT1 file.")

    trace_bytes = DT1_TRACE_HEADER_BYTES + n_samples * bytes_per_sample
    n_traces = len(raw) // trace_bytes
    if n_traces == 0:
        raise ValueError("The DT1 file is too small to hold a single trace.")

    # View the file as a table: one row per trace, header bytes first.
    table = np.frombuffer(raw, dtype=np.uint8, count=n_traces * trace_bytes)
    table = table.reshape(n_traces, trace_bytes)
    sample_type = "<i2" if bytes_per_sample == 2 else "<i4"
    samples = table[:, DT1_TRACE_HEADER_BYTES:].copy().view(sample_type)
    data = samples.T.astype(np.float32)          # -> data[sample, trace]

    # The HD file is the authoritative record of the time window.
    window_ns = _hd_number(header, "TOTAL TIME WINDOW")
    if not window_ns:
        window_ns = struct.unpack_from("<f", raw, 24)[0]
    dt_ns = window_ns / n_samples

    time_zero_point = _hd_number(header, "TIMEZERO AT POINT")
    info = {
        "format": "dt1",
        "n_samples": n_samples,
        "n_traces": n_traces,
        "dt_ns": float(dt_ns),
        "trace_spacing_m": _hd_number(header, "STEP SIZE USED"),
        "antenna_mhz": _hd_number(header, "NOMINAL FREQUENCY"),
        "antenna_separation_m": _hd_number(header, "ANTENNA SEPARATION"),
        "time_zero_ns": time_zero_point * dt_ns if time_zero_point else None,
        "header": header,
    }
    return data, info


def parse_hd(text):
    """Turn the lines of an .HD file (``KEY = value``) into a dict."""
    header = {}
    for line in text.splitlines():
        separator = "=" if "=" in line else ":"
        key, found, value = line.partition(separator)
        if found and key.strip():
            header[key.strip().upper()] = value.strip()
    return header


def _hd_number(header, key):
    """The leading number of an HD value (``"500.00 MHz"`` -> 500.0), or None."""
    try:
        return float(header[key].split()[0])
    except (KeyError, IndexError, ValueError):
        return None


# --------------------------------------------------------------------------
# SEG-Y
# --------------------------------------------------------------------------

SEGY_TEXT_HEADER_BYTES = 3200
SEGY_BINARY_HEADER_BYTES = 400
SEGY_TRACE_HEADER_BYTES = 240

# SEG-Y "data sample format code" -> (NumPy type, bytes per sample)
SEGY_SAMPLE_FORMATS = {
    1: ("ibm", 4),   # IBM floating point
    2: ("i4", 4),    # 32-bit integer
    3: ("i2", 2),    # 16-bit integer
    5: ("f4", 4),    # IEEE floating point
    6: ("f8", 8),    # IEEE double
    8: ("i1", 1),    # 8-bit integer
}


def read_segy(segy):
    """Read a SEG-Y file.

    A SEG-Y file starts with a 3200-byte text header and a 400-byte binary
    header, followed by the traces. Each trace is a 240-byte trace header and
    the samples.

    The SEG-Y standard was written for seismic data, so GPR programs bend it:

    * the byte order is not always big-endian - we try both and keep the one
      that gives a valid sample format;
    * the sample interval should be in microseconds, but GPR sample intervals
      are fractions of a nanosecond, so programs store nanoseconds or
      picoseconds instead. We pick the unit that gives a realistic GPR time
      window. Check ``info["dt_note"]`` and correct ``dt_ns`` if needed.
    """
    raw = _read_bytes(segy)
    if len(raw) < SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES:
        raise ValueError("The file is too small to be a SEG-Y file.")

    text_header = _decode_text_header(raw[:SEGY_TEXT_HEADER_BYTES])
    endian = _segy_byte_order(raw)

    def binary_field(offset, kind="h"):
        return struct.unpack_from(endian + kind, raw, SEGY_TEXT_HEADER_BYTES + offset)[0]

    interval_raw = binary_field(16, "H")         # bytes 3217-3218
    n_samples = binary_field(20, "H")            # bytes 3221-3222
    format_code = binary_field(24)               # bytes 3225-3226
    n_extra_headers = max(0, binary_field(304))  # bytes 3505-3506

    first_trace = SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES + 3200 * n_extra_headers
    if first_trace + SEGY_TRACE_HEADER_BYTES > len(raw):
        first_trace = SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES

    def trace_field(offset, kind="h"):
        return struct.unpack_from(endian + kind, raw, first_trace + offset)[0]

    if n_samples == 0:
        n_samples = trace_field(114, "H")        # trace header bytes 115-116
    if interval_raw == 0:
        interval_raw = trace_field(116, "H")     # trace header bytes 117-118
    if n_samples == 0:
        raise ValueError("The SEG-Y headers do not say how many samples a trace has.")

    sample_type, sample_bytes = SEGY_SAMPLE_FORMATS[format_code]
    trace_bytes = SEGY_TRACE_HEADER_BYTES + n_samples * sample_bytes
    n_traces = (len(raw) - first_trace) // trace_bytes
    if n_traces == 0:
        raise ValueError("The SEG-Y file contains no complete traces.")

    table = np.frombuffer(raw, dtype=np.uint8, offset=first_trace, count=n_traces * trace_bytes)
    table = table.reshape(n_traces, trace_bytes)
    sample_bytes_table = table[:, SEGY_TRACE_HEADER_BYTES:].copy()
    if sample_type == "ibm":
        words = sample_bytes_table.view(endian + "u4")
        samples = ibm_to_ieee(words.astype(np.uint32))
    else:
        samples = sample_bytes_table.view(endian + sample_type)
    data = samples.T.astype(np.float32)          # -> data[sample, trace]

    dt_ns, unit = _guess_sample_interval(interval_raw, n_samples)
    info = {
        "format": "segy",
        "n_samples": int(n_samples),
        "n_traces": int(n_traces),
        "dt_ns": dt_ns,
        "dt_note": f"Sample interval field = {interval_raw}, read as {unit} "
                   f"(time window {dt_ns * n_samples:.1f} ns).",
        "trace_spacing_m": _segy_trace_spacing(table[:, :SEGY_TRACE_HEADER_BYTES], endian),
        "antenna_mhz": None,
        "antenna_separation_m": None,
        "time_zero_ns": None,
        "byte_order": "big-endian" if endian == ">" else "little-endian",
        "sample_format": format_code,
        "header": {"TEXT HEADER": text_header},
    }
    return data, info


def ibm_to_ieee(words):
    """Convert IBM System/360 floats (stored as uint32) to ordinary floats.

    IBM float = sign bit, 7-bit exponent (base 16, offset 64), 24-bit fraction:
    value = (-1)^sign * fraction / 2^24 * 16^(exponent - 64)
    """
    sign = np.where(words >> 31, -1.0, 1.0)
    exponent = ((words >> 24) & 0x7F).astype(np.int32) - 64
    fraction = (words & 0x00FFFFFF) / float(2**24)
    return sign * fraction * np.power(16.0, exponent)


def _segy_byte_order(raw):
    """'>' (big-endian, the standard) or '<' - whichever gives a known sample format."""
    for endian in (">", "<"):
        code = struct.unpack_from(endian + "h", raw, SEGY_TEXT_HEADER_BYTES + 24)[0]
        if code in SEGY_SAMPLE_FORMATS:
            return endian
    raise ValueError("Unknown SEG-Y sample format. Is this a SEG-Y file?")


def _guess_sample_interval(value, n_samples):
    """Interpret the raw sample-interval field as us, ns or ps (whichever is realistic).

    A GPR sample interval is at most a few nanoseconds, and a GPR time window
    (n_samples x dt) lies between about 5 ns and 20 000 ns.
    """
    for unit, to_ns in (("microseconds", 1000.0), ("nanoseconds", 1.0), ("picoseconds", 0.001)):
        dt_ns = value * to_ns
        if dt_ns <= 10 and 5 <= dt_ns * n_samples <= 20000:
            return float(dt_ns), unit
    return float(value * 0.001), "picoseconds (guess - please check)"


def _segy_trace_spacing(trace_headers, endian):
    """Median distance between neighbouring traces, from the receiver coordinates.

    Trace header bytes 81-88 hold the receiver x and y; bytes 71-72 a scale
    factor (negative = divide). Returns None when the coordinates are not usable.
    """
    def column(offset):
        return trace_headers[:, offset:offset + 4].copy().view(endian + "i4")[:, 0]

    scale = int(trace_headers[0, 70:72].copy().view(endian + "i2")[0])
    factor = 1.0 if scale == 0 else (scale if scale > 0 else 1.0 / -scale)
    x = column(80) * factor
    y = column(84) * factor
    # bytes 89-90: coordinate units. 2 = seconds of arc (longitude, latitude):
    # turn them into metres on a local flat earth before measuring steps. Some
    # programs (RadarMap) set 2 but store the distance along the line in mm, so
    # only trust it when the numbers look like a longitude and a latitude.
    units = int(trace_headers[0, 88:90].copy().view(endian + "i2")[0])
    lon_deg, lat_deg = np.abs(x) / 3600.0, np.abs(y) / 3600.0
    geographic = (units == 2 and lon_deg.max() <= 180 and lat_deg.max() <= 90
                  and np.median(lat_deg) >= 1.0)
    if geographic:
        lat = np.radians(y / 3600.0)
        metres_per_arcsec = 6371000.0 * np.pi / (180 * 3600)
        x = x * metres_per_arcsec * np.cos(lat)
        y = y * metres_per_arcsec
    elif units in (3, 4):
        return None  # decimal degrees or DMS: not handled here
    steps = np.hypot(np.diff(x), np.diff(y))
    if len(steps) == 0:
        return None
    spacing = float(np.median(steps))
    return spacing if 0.001 <= spacing <= 1.0 else None


def _decode_text_header(block):
    """The 3200-byte text header is EBCDIC in old files and ASCII in newer ones.

    Standard headers start with the letter C (0xC3 in EBCDIC), and a space is
    0x40 in EBCDIC but 0x20 in ASCII.
    """
    ebcdic = block[0] == 0xC3 or block.count(0x40) > block.count(0x20)
    encoding = "cp500" if ebcdic else "latin-1"
    text = block.decode(encoding, errors="replace")
    text = re.split(r"[^\x20-\x7e\r\n\t]{2,}", text)[0]     # stop where binary junk starts
    if "\n" not in text:                       # classic layout: 40 lines of 80 characters
        text = "\n".join(text[i:i + 80] for i in range(0, len(text), 80))
    lines = [line.rstrip() for line in text.replace("\r", "").split("\n")]
    return "\n".join(lines).strip("\n")


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------

def _read_bytes(source):
    if isinstance(source, (bytes, bytearray, memoryview)):
        return bytes(source)
    return Path(source).read_bytes()


def _find_companion(path, suffix):
    for candidate in (path.with_suffix(suffix), path.with_suffix(suffix.upper())):
        if candidate.exists():
            return candidate
    return None
