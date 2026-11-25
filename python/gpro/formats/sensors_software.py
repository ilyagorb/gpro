"""Sensors & Software (pulseEKKO, Noggin): .DT1 traces + .HD text header."""

import re

import numpy as np

from ..readers import DT1_TRACE_HEADER_BYTES, read_dt1
from ..writers import dt1_bytes, hd_text
from . import Format, Option, companion, data_file, register, to_integers


def read(files):
    _, raw = data_file(files, FORMAT)
    data, info = read_dt1(raw, companion(files, ".hd"))
    gps = companion(files, ".gps")
    if gps:
        try:
            trace_numbers, fixes = read_gps(gps.decode("latin-1"))
            info["positions"] = interpolate_fixes(trace_numbers, fixes, data.shape[1])
            info["positions_unit"] = "deg"
            info.setdefault("notes", []).append(GPS_NOTE)
        except ValueError as problem:
            info.setdefault("notes", []).append(f"The GPS file was not used: {problem}")
    return data, info


# ---------------------------------------------------------------- GPS helpers
# The optional .GPS file is text. For every GPS fix it has a line announcing the
# trace and, below it, the NMEA sentence recorded at that moment:
#
#     Trace #1 at position 0.00
#     $GPGGA,140454.00,5518.98033,N,00203.66162,W,1,09,1.19,123.0,M,48.6,M,,*48
#     Trace #11 at position 0.50
#     $GPGGA,...
#
# These helpers are also used by the Utsi and US Radar readers.

GPS_NOTE = ("Positions come from the GPS file: longitude and latitude in degrees, "
            "elevation in metres, interpolated between the GPS fixes (held constant "
            "outside the first and last fix).")


def nmea_to_degrees(value, hemisphere):
    """NMEA ``(d)ddmm.mmmm`` plus "N"/"S"/"E"/"W" -> signed decimal degrees."""
    number = float(value)
    degrees = int(number // 100)
    minutes = number - 100 * degrees
    result = degrees + minutes / 60
    return -result if hemisphere in ("S", "W") else result


def parse_gga(line):
    """One NMEA ``$..GGA`` sentence -> (longitude_deg, latitude_deg, elevation_m).

    Fields after the id: 0 UTC time, 1 latitude, 2 N/S, 3 longitude, 4 E/W,
    5 fix quality, 6 satellites, 7 HDOP, 8 antenna altitude. Returns None for
    anything that is not a GGA sentence.
    """
    match = re.search(r"\$[A-Z]{2}GGA,([^*\r\n]*)", line)
    if not match:
        return None
    f = match.group(1).split(",")
    try:
        lat = nmea_to_degrees(f[1], f[2])
        lon = nmea_to_degrees(f[3], f[4])
    except (IndexError, ValueError):
        return None
    try:
        elevation = float(f[8])
    except (IndexError, ValueError):
        elevation = 0.0
    return lon, lat, elevation


def read_gps(text):
    """Parse a Sensors & Software .GPS file -> (trace numbers (1-based), fixes).

    ``fixes`` is an (n, 3) array of longitude, latitude, elevation.
    """
    trace_numbers, fixes = [], []
    current = None
    for line in text.replace("\x00", "").splitlines():
        header = re.search(r"Trace\s*#\s*(\d+)", line, re.IGNORECASE)
        if header:
            current = int(header.group(1))
            continue
        fix = parse_gga(line)
        if fix and current is not None:
            trace_numbers.append(current)
            fixes.append(fix)
            current = None          # one fix per trace
    if not fixes:
        raise ValueError("no $GPGGA / $GNGGA lines found")
    return trace_numbers, np.array(fixes, dtype=float)


def interpolate_fixes(trace_numbers, fixes, n_traces):
    """Spread GPS fixes over all traces: (n_traces, 3) positions.

    ``trace_numbers`` are 1-based trace numbers, one per fix; the position of the
    traces in between is linearly interpolated.
    """
    numbers = np.asarray(trace_numbers, dtype=float)
    order = np.argsort(numbers, kind="stable")
    numbers, fixes = numbers[order], np.asarray(fixes, dtype=float)[order]
    keep = np.concatenate([[True], np.diff(numbers) > 0])   # drop repeated trace numbers
    numbers, fixes = numbers[keep], fixes[keep]
    wanted = np.arange(1, n_traces + 1, dtype=float)
    return np.column_stack([np.interp(wanted, numbers, fixes[:, k]) for k in range(3)])


def dt1_bytes_32(ints, dt_ns, dx_m):
    """Like ``writers.dt1_bytes`` but with 32-bit integer samples: the same
    128-byte header (float32 numbers) with "bytes per sample" set to 4."""
    n_samples, n_traces = ints.shape
    headers = np.zeros((n_traces, DT1_TRACE_HEADER_BYTES // 4), dtype="<f4")
    headers[:, 0] = np.arange(1, n_traces + 1)      # trace number
    headers[:, 1] = np.arange(n_traces) * dx_m      # position along the line
    headers[:, 2] = n_samples                       # samples per trace
    headers[:, 5] = 4                               # bytes per sample
    headers[:, 6] = n_samples * dt_ns               # time window (ns)
    headers[:, 7] = 1                               # number of stacks
    samples = np.ascontiguousarray(ints.astype("<i4").T)
    return np.concatenate([headers.view(np.uint8), samples.view(np.uint8)], axis=1).tobytes()


def write(data, info, stem, bits="16"):
    ints, scale, note = to_integers(data, "<i2" if bits == "16" else "<i4")
    notes = [note]
    if not info.get("dt_ns"):
        notes.append("The sample interval is unknown: 0.1 ns written.")
    if not info.get("trace_spacing_m"):
        notes.append("The trace spacing is unknown: 0.05 m written.")
    dt = float(info.get("dt_ns") or 0.1)
    dx = float(info.get("trace_spacing_m") or 0.05)
    hd = hd_text(
        n_traces=ints.shape[1], n_samples=ints.shape[0], dt_ns=dt, dx_m=dx,
        antenna_mhz=float(info.get("antenna_mhz") or 0.0),
        time_zero_ns=float(info.get("time_zero_ns") or 0.0),
        antenna_separation_m=float(info.get("antenna_separation_m") or 0.0),
    )
    return {f"{stem}.DT1": (dt1_bytes if bits == "16" else dt1_bytes_32)(ints, dt, dx), f"{stem}.HD": hd.encode("latin-1")}, notes


FORMAT = register(Format(
    key="dt1", label="Sensors & Software", extensions=(".dt1",), companions=(".hd", ".gps"),
    read=read, write=write,
    options=(Option("bits", "Sample size (bits)", ("16", "32"), "16"),),
))
