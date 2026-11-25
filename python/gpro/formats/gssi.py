"""GSSI (SIR-3000, SIR-4000, UtilityScan ...): .DZT radargram, optional .DZX markers.

DZT layout (little endian). The file starts with one 1024-byte header per channel,
followed by the traces. Trace k of channel c is stored at position k * nchan + c.

    offset  type    field
       0    int16   rh_tag      0x00ff (or 0xnff in very old files)
       2    int16   rh_data     offset to the data; < 1024 means "number of 1024-byte blocks"
       4    int16   rh_nsamp    samples per trace
       6    int16   rh_bits     bits per sample: 8, 16 or 32
       8    int16   rh_zero     zero level of the samples (0x80 / 0x8000), not a time
      10    float32 rhf_sps     traces per second
      14    float32 rhf_spm     traces per metre
      18    float32 rhf_mpm     metres per marker
      22    float32 rhf_position  time of the first sample, ns
      26    float32 rhf_range   time window, ns (all rh_nsamp samples)
      30    int16   rh_npass    passes (2-D files)
      32    uint32  creation date and time, DOS bit fields
      36    uint32  modification date and time
      52    int16   rh_nchan    channels
      54    float32 rhf_epsr    relative permittivity used for the depth scale
      98    14 char antenna name of channel 1 (channel c: at 98 + 1024 * c)

Samples are unsigned for 8 and 16 bit (zero level 128 / 32768) and signed for 32 bit.

What RGPR and this reader do: the first two samples of every trace are not signal
(a constant and the fiducial/marker word), so they are dropped. dt is the time window
divided by the number of samples. Only channel 1 is returned; the other channels are
listed in the notes.
"""

from __future__ import annotations

import re
import struct
import xml.etree.ElementTree as ET
from datetime import datetime

import numpy as np

from . import Format, companion, data_file, register

HEADER_BYTES = 1024
DROPPED_SAMPLES = 2

# Antenna names GSSI puts in the header, mapped to centre frequency in MHz.
# Names that contain "NNN MHz" are handled by a pattern instead.
ANTENNA_MHZ = {
    "3207": 100, "3207AP": 100, "5106": 200, "5106A": 200, "5103": 400, "5103A": 400,
    "50270": 270, "50270S": 270, "50300": 300, "D50300": 300, "50400": 400, "50400S": 400,
    "50800": 800, "51600": 1600, "52600": 2600, "3102": 500, "3101": 900,
    "200HS": 200, "D200HS": 200, "350HS": 350, "D400HS": 350,
}


def antenna_frequency_mhz(name: str) -> float | None:
    """Centre frequency from a GSSI antenna name such as '400MHz', '50300' or '2.6GHz'."""
    name = name.strip()
    match = re.match(r"(\d+(?:\.\d+)?)\s*(MHz|GHz)", name, re.I)
    if match:
        value = float(match.group(1))
        return value * 1000 if match.group(2).lower() == "ghz" else value
    key = name.split("x")[0].split(" ")[0]
    return ANTENNA_MHZ.get(key)


def decode_dos_datetime(raw: int) -> str | None:
    """Bit fields, low to high: seconds/2 (5), minute (6), hour (5), day (5), month (4), year-1980 (7)."""
    try:
        return datetime(1980 + (raw >> 25), (raw >> 21) & 15, (raw >> 16) & 31,
                        (raw >> 11) & 31, (raw >> 5) & 63, 2 * (raw & 31)).isoformat(sep=" ")
    except ValueError:
        return None


def read_dzx_markers(blob: bytes) -> list[int]:
    """Trace numbers of user marks in a .DZX (XML) file.

    Two layouts exist: <WayPt><scan>N</scan><mark>User</mark></WayPt> and
    <TargetWayPt><scanSampChanProp>scan,sample,channel,...</scanSampChanProp>.
    """
    root = ET.fromstring(blob)
    marks = []
    for element in root.iter():
        tag = element.tag.rsplit("}", 1)[-1]
        if tag == "WayPt":
            kids = {k.tag.rsplit("}", 1)[-1]: (k.text or "").strip() for k in element}
            if kids.get("mark") == "User" and kids.get("scan", "").lstrip("-").isdigit():
                marks.append(int(kids["scan"]))
        elif tag == "scanSampChanProp" and element.text:
            marks.append(int(float(element.text.split(",")[0])))
    return sorted(set(marks))


def read(files):
    name, raw = data_file(files, FORMAT)
    if len(raw) < HEADER_BYTES:
        raise ValueError(f"{name} is too short to be a DZT file.")

    rh_data, n_samples, bits, rh_zero = struct.unpack_from("<4h", raw, 2)
    sps, spm, mpm, position_ns, range_ns = struct.unpack_from("<5f", raw, 10)
    created, modified = struct.unpack_from("<2I", raw, 32)
    n_channels, epsr = struct.unpack_from("<hf", raw, 52)
    n_channels = max(n_channels, 1)
    if bits not in (8, 16, 32) or n_samples <= DROPPED_SAMPLES:
        raise ValueError(f"{name} does not look like a DZT file (bits={bits}, samples={n_samples}).")

    # A small rh_data counts 1024-byte blocks; otherwise the data follows one header per channel.
    data_offset = rh_data * HEADER_BYTES if rh_data < HEADER_BYTES else HEADER_BYTES * n_channels
    sample_type = {8: "u1", 16: "<u2", 32: "<i4"}[bits]
    bytes_per_scan = n_samples * n_channels * bits // 8
    n_scans = (len(raw) - data_offset) // bytes_per_scan
    if n_scans < 1:
        raise ValueError(f"{name} holds no complete trace.")
    block = np.frombuffer(raw, dtype=sample_type, count=n_scans * n_samples * n_channels, offset=data_offset)
    block = block.reshape(n_scans, n_channels, n_samples)

    antennas = []
    for channel in range(n_channels):
        start = 98 + HEADER_BYTES * channel
        antennas.append(raw[start:start + 14].split(b"\0")[0].decode("latin-1").strip()
                        if start + 14 <= len(raw) else "")
    data = block[:, 0, DROPPED_SAMPLES:].astype(np.float32)   # channel 1, signal samples only
    if bits < 32:
        data -= 2 ** (bits - 1)                               # unsigned -> centred on zero
    data = data.T                                             # [sample, trace]

    dt_ns = range_ns / n_samples if range_ns > 0 else None
    time_zero_ns = None            # the DZT header does not store a time-zero sample

    info = {
        "dt_ns": dt_ns,
        "trace_spacing_m": 1.0 / spm if spm > 0 else None,
        "antenna_mhz": antenna_frequency_mhz(antennas[0]),
        "time_zero_ns": time_zero_ns,
        "header": {
            "antenna": antennas[0], "samples per trace (file)": n_samples, "bits": bits,
            "channels": n_channels, "time window (ns)": range_ns, "traces per metre": spm,
            "traces per second": sps, "metres per marker": mpm, "time of first sample (ns)": position_ns,
            "zero level (rh_zero)": rh_zero, "permittivity": epsr,
            "created": decode_dos_datetime(created), "modified": decode_dos_datetime(modified),
        },
    }
    notes = [f"Dropped the first {DROPPED_SAMPLES} samples of every trace "
             "(a constant and the fiducial word), as RGPR does."]
    if n_channels > 1:
        notes.append(f"The file has {n_channels} channels (antennas: {', '.join(antennas)}); "
                     "only channel 1 was read.")
    if n_scans * bytes_per_scan != len(raw) - data_offset:
        notes.append("The file ends with an incomplete trace, which was ignored.")
    if info["antenna_mhz"] is None and antennas[0]:
        notes.append(f"Antenna '{antennas[0]}' is not in the frequency table, so the centre frequency is unknown.")
    if spm <= 0:
        notes.append("The file has no traces-per-metre value, so the trace spacing is unknown.")

    dzx = companion(files, ".dzx")
    if dzx:
        try:
            info["markers"] = [m - 1 for m in read_dzx_markers(dzx) if 1 <= m <= n_scans]
        except ET.ParseError:
            notes.append("The .dzx file could not be parsed; markers were skipped.")
    info["notes"] = notes
    return data, info


FORMAT = register(Format(
    key="gssi", label="GSSI", extensions=(".dzt",), companions=(".dzx",),
    read=read,
    note="Multi-channel files: channel 1 only.",
))
