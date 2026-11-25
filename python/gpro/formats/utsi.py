"""Utsi Electronics / Geomatrix Earth Science (GroundVue, TriVue): .dat + .hdr (+ .gpt, .gps).

Translated from RGPR's readUTSI.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.

ENVI band-sequential files also use .dat + .hdr, so ``sniff`` rejects headers
that start with "ENVI".

.dat  Scans one after the other, no file header. Each scan is
      ``samples_per_scan`` signed little-endian integers (16 bit normally)
      followed by one marker byte (ASCII; NUL or space = no marker).
.hdr  Starts with the bytes 0x0F 0x20, then a text line "software version, date".
      The rest is a list of NUL-terminated strings (some with control characters
      glued on). By position: 0 date, 2 time + site text, 8 sweep time,
      9 depth scaling, 10 encoder divider, 11 antenna separation, 13 samples
      per scan, 15 bits per sample. RGPR reads them in this order.
.gpt  Text: the scan number of every GPS fix (one number per fix).
.gps  Text: one NMEA $GPGGA sentence per line, same count as the .gpt numbers.
"""

import re

import numpy as np

from . import Format, companion, data_file, register
from .sensors_software import GPS_NOTE, interpolate_fixes, parse_gga

MAGIC = b"\x0f\x20"


def sniff(files):
    """A .hdr with the Utsi magic bytes (or at least binary content), never ENVI."""
    hdr = companion(files, ".hdr")
    if not hdr:
        return False
    if hdr.lstrip(b"\xef\xbb\xbf \r\n\t")[:4].upper() == b"ENVI":
        return False
    return hdr[:2] == MAGIC or b"\x00" in hdr[:400]


def _clean(text):
    """Strip the control characters the instrument glues to header strings."""
    return re.sub(r"[\x00-\x1f]", "", text).strip()


def _number(text):
    match = re.search(r"-?\d+(\.\d+)?", _clean(text))
    return float(match.group()) if match else None


def read_hdr(raw):
    """Parse the .hdr -> dict (software, date, time, site, time_sweep, ...)."""
    first_line_end = raw.find(b"\n", 2)
    if first_line_end < 0:
        first_line_end = len(raw)
    first_line = _clean(raw[2:first_line_end].decode("latin-1"))
    strings = [s.decode("latin-1") for s in raw[first_line_end + 1:].split(b"\x00")]

    def string(i):
        return strings[i] if i < len(strings) else ""

    software = [part.strip() for part in first_line.split(",")]
    time_and_site = _clean(string(2).replace("\x05", " ")).split(" ", 1)
    return {
        "magic_number": raw[:2].hex(),
        "software_version": software[0],
        "software_date": software[1] if len(software) > 1 else "",
        "date": _clean(string(0)),
        "time": time_and_site[0],
        "site_text": time_and_site[1].strip() if len(time_and_site) > 1 else "",
        "time_sweep": _number(string(8)),
        "depth_scaling": _number(string(9)),
        "encoder_div_selection": _number(string(10)),
        "antenna_separation": _number(string(11)),
        "samples_per_scan": _number(string(13)),
        "bits": _number(string(15)),
    }


def _layout(file_size, header):
    """(samples per scan, bytes per sample, guessed): from the header, else from the file size."""
    spl = int(header["samples_per_scan"] or 0)
    bits = int(header["bits"] or 16)
    if bits in (8, 16, 32) and spl > 0 and file_size % (spl * bits // 8 + 1) == 0:
        return spl, bits // 8, False
    for guess in (512, 256, 1024, 2048, 128, 4096, 1536, 768):
        if file_size % (guess * 2 + 1) == 0:
            return guess, 2, True
    raise ValueError("The .dat size doesn't match the samples per trace in the .hdr.")


def read(files):
    _, dat = data_file(files, FORMAT)
    hdr = companion(files, ".hdr")
    if hdr is None:
        raise ValueError("The Utsi .hdr file is missing. It holds the samples per trace.")
    header = read_hdr(hdr)
    n_samples, n_bytes, guessed = _layout(len(dat), header)
    notes = []
    if guessed:
        notes.append(f"The .hdr didn't give a usable number of samples per trace. {n_samples} fits the file size.")

    scan_bytes = n_samples * n_bytes + 1
    n_traces = len(dat) // scan_bytes
    table = np.frombuffer(dat, dtype=np.uint8, count=n_traces * scan_bytes).reshape(n_traces, scan_bytes)
    dtype = {1: "u1", 2: "<i2", 4: "<i4"}[n_bytes]
    data = table[:, :-1].copy().view(dtype).T.astype(np.float32)   # data[sample, trace]
    if n_bytes == 1:
        data -= 128
    marker_bytes = table[:, -1]
    markers = [int(i) for i in np.flatnonzero((marker_bytes != 0) & (marker_bytes != 32))]

    dt_ns = None
    if header["time_sweep"]:
        dt_ns = header["time_sweep"] / n_samples
        notes.append(f"Sample interval assumed to be the time window ({header['time_sweep']:g}) / "
                     f"{n_samples} samples per trace, in ns.")
    info = {
        "dt_ns": dt_ns,
        "antenna_separation_m": header["antenna_separation"] or None,
        "header": header,
        "markers": markers,
        "notes": notes,
    }
    positions = _positions(companion(files, ".gpt"), companion(files, ".gps"), n_traces)
    if positions is not None:
        info["positions"] = positions
        info["positions_unit"] = "deg"
        notes.append(GPS_NOTE)
    return data, info


def _positions(gpt, gps, n_traces):
    """Positions from the .gpt (scan numbers) and .gps (NMEA) pair, or None."""
    if not gpt or not gps:
        return None
    numbers = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", gpt.replace(b"\x00", b"").decode("latin-1"))]
    fixes = [f for f in map(parse_gga, gps.replace(b"\x00", b"").decode("latin-1").splitlines()) if f]
    if len(numbers) != len(fixes) or not fixes:
        return None            # RGPR also ignores the pair when the counts differ
    return interpolate_fixes(numbers, np.array(fixes), n_traces)


FORMAT = register(Format(
    key="utsi", label="Utsi / Geomatrix (GroundVue)", extensions=(".dat",),
    companions=(".hdr", ".gpt", ".gps"), read=read, sniff=sniff,
    note="Sample interval is a guess from the header; check it.",
    ported_from="RGPR",
))
