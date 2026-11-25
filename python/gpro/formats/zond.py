"""Radar Systems, Inc. Zond (.sgy that is not quite SEG-Y).

Translated from RGPR's readSGY.R ("radsys" branch) (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.

The file is SEG-Y with an ASCII text header that names the maker, but the
trace headers hold GPS and marker fields in places the SEG-Y standard uses for
something else. The samples are read like SEG-Y
(``gpro.readers.read_segy``); this module adds positions and markers.

``sniff`` looks for "Radar Systems, Inc.", "radsys" or "prism" in the 3200-byte text
header. Real SEG-Y files (RadarMap, GSSI, ...) don't say that, so the plain SEG-Y
reader keeps them.

Trace header bytes used (offsets from the start of the 240-byte trace header)::

    40   float32  receiver elevation (m)
    70   int16    coordinate scalar (+ multiplier, - divisor)
    72   float32  longitude   |  in the Zond layout; 32-bit floats
    76   float32  latitude    |
    88   int16    coordinate units: 1 = length, 2 = DDMM.MMMM
    182  float64  longitude, 64-bit precision
    190  float64  latitude, 64-bit precision
    236  uint16   0x5555 when the trace carries a marker
    238  uint16   marker number
"""

import re
import struct

import numpy as np

from ..readers import (SEGY_BINARY_HEADER_BYTES, SEGY_TEXT_HEADER_BYTES,
                       SEGY_TRACE_HEADER_BYTES, read_segy)
from . import Format, data_file, register

MAKER = re.compile(rb"radar\s+systems,?\s+inc|radsys|prism", re.IGNORECASE)


def sniff(files):
    _, raw = data_file(files, FORMAT)
    if len(raw) <= SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES:
        return False
    return MAKER.search(raw[:SEGY_TEXT_HEADER_BYTES]) is not None


def ddmm_to_degrees(value):
    """DDMM.MMMM (degrees, minutes, decimal minutes in one number) -> decimal degrees."""
    value = np.asarray(value, dtype=float)
    sign = np.sign(value)
    value = np.abs(value)
    degrees = np.floor(value / 100)
    return sign * (degrees + (value - 100 * degrees) / 60)


def read(files):
    _, raw = data_file(files, FORMAT)
    data, info = read_segy(raw)
    n_traces = data.shape[1]
    endian = ">" if info.get("byte_order") == "big-endian" else "<"

    # Locate the trace headers: first trace after the optional extended text headers.
    n_extended = max(0, struct.unpack_from(endian + "h", raw, SEGY_TEXT_HEADER_BYTES + 304)[0])
    first = SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES + 3200 * n_extended
    if first + n_traces * SEGY_TRACE_HEADER_BYTES > len(raw):
        first = SEGY_TEXT_HEADER_BYTES + SEGY_BINARY_HEADER_BYTES
    trace_bytes = (len(raw) - first) // n_traces
    table = np.frombuffer(raw, dtype=np.uint8, offset=first, count=n_traces * trace_bytes)
    headers = np.ascontiguousarray(table.reshape(n_traces, trace_bytes)[:, :SEGY_TRACE_HEADER_BYTES])

    def field(offset, kind):
        size = struct.calcsize(kind)
        return headers[:, offset:offset + size].copy().view(endian + kind)[:, 0].astype(float)

    notes = info.setdefault("notes", [])
    units = int(field(88, "h")[0])
    lon64, lat64 = field(182, "d"), field(190, "d")
    if np.abs(lon64).sum() > 0 or np.abs(lat64).sum() == 0:
        lon, lat = lon64, lat64
    else:
        lon, lat = field(72, "f"), field(76, "f")
        scalar = field(70, "h")[0]
        if units != 2 and scalar:
            lon, lat = (lon * scalar, lat * scalar) if scalar > 0 else (lon / -scalar, lat / -scalar)
    if units == 2:
        lon, lat = ddmm_to_degrees(lon), ddmm_to_degrees(lat)
    z = field(40, "f")
    positions = np.column_stack([lon, lat, z])
    positions[~np.isfinite(positions)] = 0
    if np.abs(positions).sum() > 1e-7:
        info["positions"] = positions
        geographic = units == 2 or np.abs(lon).max() <= 180
        info["positions_unit"] = "deg" if geographic else "m"
        notes.append("Positions: longitude and latitude in degrees, elevation in metres."
                     if geographic else
                     "Positions are in the file's own coordinate units (see coordinate units in the header).")

    flagged = field(236, "H") == 0x5555
    info["markers"] = [int(i) for i in np.flatnonzero(flagged)]
    info["header"]["COORDINATE UNITS"] = {1: "length", 2: "DDMM.MMMM"}.get(units, units)
    return data, info


FORMAT = register(Format(
    key="zond", label="Radar Systems Zond (.sgy)", extensions=(".sgy",), read=read, sniff=sniff,
    note="Experimental: not tested on real files yet.",
    ported_from="RGPR",
))
