"""MALA (ProEx, Ramac, X3M): .rd3 (16-bit) or .rd7 (32-bit) traces + .rad text header.

.rd3 / .rd7   Little-endian signed integers (int16 / int32), trace after trace,
              SAMPLES values per trace. Number of traces = file size / trace size.
.rad          Text lines "KEY:VALUE". Used here:
                SAMPLES            samples per trace
                FREQUENCY          sampling frequency in MHz  (dt_ns = 1000 / FREQUENCY)
                TIMEWINDOW         time window in ns (used when FREQUENCY is missing)
                DISTANCE INTERVAL  trace spacing in m (0 when triggered by time)
                STOP POSITION      profile length in m (spacing fallback)
                LAST TRACE         number of traces
                ANTENNAS           antenna name, e.g. "800 MHz Shielded"
                ANTENNA SEPARATION transmitter-receiver offset in m
.cor          One line per GPS fix: trace number, date, time, latitude, N/S,
              longitude, E/W, altitude, "M", [HDOP]. Latitude/longitude are decimal
              degrees or ddmm.mmmm. Not every trace has a fix; positions are
              interpolated to all traces and returned in metres from the first fix.
.mrk          Marker trace numbers in the first column (after a "HEADER VERSION" line).
"""

from __future__ import annotations

import re

import numpy as np

from . import Format, companion, data_file, register

METRES_PER_DEGREE_LAT = 111_132.0


def read_text(blob: bytes) -> str:
    """Header text; a UTF-8 byte-order mark is dropped, other encodings read as latin-1."""
    try:
        return blob.decode("utf-8-sig")
    except UnicodeDecodeError:
        return blob.decode("latin-1")


def parse_key_values(text: str) -> dict[str, str]:
    """Lines "KEY:VALUE" as a dict (keys upper case, values stripped)."""
    result = {}
    for line in text.splitlines():
        key, sep, value = line.partition(":")
        if sep and key.strip():
            result[key.strip().upper()] = value.strip()
    return result


def number(settings: dict, key: str) -> float | None:
    """A numeric setting, or None when missing or not a number."""
    match = re.match(r"\s*[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", settings.get(key, ""))
    return float(match.group()) if match else None


def antenna_mhz_from_name(name: str) -> float | None:
    """'800 MHz Shielded' -> 800, '1.0 GHz' -> 1000, '[User] 800MHz_snow' -> 800."""
    match = re.search(r"(\d+(?:\.\d+)?)\s*(MHz|GHz)", name, re.I)
    if not match:
        return None
    value = float(match.group(1))
    return value * 1000 if match.group(2).lower() == "ghz" else value


def _degrees(value: float, hemisphere: str) -> float:
    """Decimal degrees from either decimal degrees or ddmm.mmmm (recognised by size)."""
    if abs(value) > 180:
        degrees = int(abs(value) // 100)
        value = np.sign(value) * (degrees + (abs(value) - 100 * degrees) / 60)
    return -value if hemisphere.upper() in ("S", "W") else value


def read_cor(blob: bytes, n_traces: int):
    """Positions (n_traces, 3) in metres from the first fix: east, north, altitude.

    Returns None if the file has no usable lines.
    """
    rows = []
    for line in read_text(blob).splitlines():
        part = line.replace(",", " ").split()
        if len(part) < 8:
            continue
        try:
            rows.append((int(part[0]), _degrees(float(part[3]), part[4]),
                         _degrees(float(part[5]), part[6]), float(part[7])))
        except ValueError:
            continue
    if not rows:
        return None
    rows.sort()
    trace, lat, lon, alt = np.array(rows).T
    index = np.arange(1, n_traces + 1)                 # trace numbers start at 1
    lat_i, lon_i, alt_i = (np.interp(index, trace, v) for v in (lat, lon, alt))
    north = (lat_i - lat_i[0]) * METRES_PER_DEGREE_LAT
    east = (lon_i - lon_i[0]) * METRES_PER_DEGREE_LAT * np.cos(np.radians(lat_i[0]))
    return np.column_stack([east, north, alt_i - alt_i[0]])


def read_marker_traces(blob: bytes, n_traces: int) -> list[int]:
    """0-based trace indices from the first column of a .mrk file."""
    marks = []
    for line in read_text(blob).splitlines():
        first = line.split()[:1]
        if first and first[0].isdigit() and 1 <= int(first[0]) <= n_traces and ":" not in line:
            marks.append(int(first[0]) - 1)
    return sorted(set(marks))


def read_rad_and_traces(files, fmt, bytes_per_sample):
    """Shared by .rd3 and .rd7."""
    name, raw = data_file(files, fmt)
    rad = companion(files, ".rad")
    if rad is None:
        raise ValueError("The .rad header file is needed next to the " + name + " file.")
    settings = parse_key_values(read_text(rad))
    n_samples = number(settings, "SAMPLES")
    if not n_samples:
        raise ValueError("The .rad file has no SAMPLES line.")
    n_samples = int(n_samples)

    trace_bytes = n_samples * bytes_per_sample
    n_traces = len(raw) // trace_bytes
    if n_traces < 1:
        raise ValueError(f"{name} is shorter than one trace.")
    dtype = "<i2" if bytes_per_sample == 2 else "<i4"
    data = np.frombuffer(raw, dtype=dtype, count=n_traces * n_samples).reshape(n_traces, n_samples)
    data = data.T.astype(np.float32)

    notes = []
    last_trace = number(settings, "LAST TRACE")
    if last_trace and int(last_trace) != n_traces:
        notes.append(f"The .rad file says {int(last_trace)} traces but the data file holds {n_traces}; "
                     "using the data file.")

    sampling_mhz = number(settings, "FREQUENCY")
    window_ns = number(settings, "TIMEWINDOW")
    if sampling_mhz:
        dt_ns = 1000.0 / sampling_mhz
    elif window_ns:
        dt_ns = window_ns / n_samples
    else:
        dt_ns = None
        notes.append("The .rad file has neither FREQUENCY nor TIMEWINDOW, so dt is unknown.")

    spacing_m = number(settings, "DISTANCE INTERVAL")
    if not spacing_m:
        length_m = number(settings, "STOP POSITION")
        spacing_m = length_m / (n_traces - 1) if length_m and n_traces > 1 else None
        if spacing_m:
            notes.append("Recorded by time, not distance: trace spacing is the profile length "
                         "(STOP POSITION) divided by the number of intervals.")

    antenna = settings.get("ANTENNAS", "")
    info = {
        "dt_ns": dt_ns,
        "trace_spacing_m": spacing_m,
        "antenna_mhz": antenna_mhz_from_name(antenna),
        "antenna_separation_m": number(settings, "ANTENNA SEPARATION"),
        "header": settings,
        "notes": notes,
    }

    cor = companion(files, ".cor")
    if cor:
        positions = read_cor(cor, n_traces)
        if positions is None:
            notes.append("The .cor file has no readable GPS lines.")
        else:
            info["positions"] = positions
            notes.append("Positions are metres east / north / up of the first GPS fix (flat-earth approximation).")
    mrk = companion(files, ".mrk")
    if mrk:
        info["markers"] = read_marker_traces(mrk, n_traces)
    return data, info


def read16(files):
    return read_rad_and_traces(files, MALA16, 2)


def read32(files):
    return read_rad_and_traces(files, MALA32, 4)


MALA16 = register(Format(
    key="mala16", label="MALA (16-bit .rd3)", extensions=(".rd3",), companions=(".rad", ".cor", ".mrk"),
    read=read16,
))
MALA32 = register(Format(
    key="mala32", label="MALA (32-bit .rd7)", extensions=(".rd7",), companions=(".rad", ".cor", ".mrk"),
    read=read32,
))
