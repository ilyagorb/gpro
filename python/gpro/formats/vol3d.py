"""3d-radar VOL (.vol), 2-D radargrams only. EXPERIMENTAL.

Translated from RGPR's readVOL.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.

Layout as read by RGPR (readVOL.R); all header words are 32-bit big-endian::

    word 0   magic token 192837465
    word 1   header size in bytes (data starts there)
    word 2   z dimension (samples per trace)
    word 3   y dimension
    word 4   x dimension
    word 5   bits per sample
    words 10-12  file format version
    word 15, 16  offset and size of an XML block with metadata (header size >= 68)
    data     float32, big-endian

A volume has x, y and z all larger than 1; a radargram has one of x or y equal
to 1. RGPR only reads such 2-D files as float32, and so does this reader. 3-D
volumes (complex samples) are refused. No real .vol sample was available to
test against, only a synthetic file built from this description, so the
sample interval (from the XML field DeltaValueZ, in the unit 3d-radar uses,
assumed ns) should be checked.
"""

import re
import struct

import numpy as np

from . import Format, data_file, register

MAGIC_TOKEN = 192837465
FIXED_HEADER_BYTES = 68
MAX_XML_BYTES = 1_000_000


def sniff(files):
    _, raw = data_file(files, FORMAT)
    return len(raw) >= 8 and struct.unpack_from(">i", raw, 0)[0] == MAGIC_TOKEN


def read(files):
    _, raw = data_file(files, FORMAT)
    if len(raw) < FIXED_HEADER_BYTES or struct.unpack_from(">i", raw, 0)[0] != MAGIC_TOKEN:
        raise ValueError("Not a 3d-radar VOL file.")
    header_size, z_dim, y_dim, x_dim, bits = struct.unpack_from(">5i", raw, 4)
    if x_dim > 1 and y_dim > 1 and z_dim > 1:
        raise ValueError("This VOL file is a 3-D volume; only 2-D radargrams can be read.")
    if bits != 32:
        raise ValueError(f"{bits}-bit VOL samples are not supported (a 2-D radargram has 32).")
    dims = [d for d in (x_dim, y_dim, z_dim) if d != 1]       # RGPR drops the dimension of size 1
    if len(dims) != 2:
        raise ValueError("This VOL file is not a 2-D radargram.")
    n_traces, n_samples = dims
    count = n_traces * n_samples
    if header_size + 4 * count > len(raw):
        raise ValueError("The VOL file is shorter than its header says.")
    values = np.frombuffer(raw, dtype=">f4", count=count, offset=header_size)
    data = values.reshape(n_traces, n_samples).T              # file order: trace by trace

    header = {"BITS": bits, "X": x_dim, "Y": y_dim, "Z": z_dim}
    dt_ns = None
    xml_offset, xml_size = struct.unpack_from(">2i", raw, 60)
    if header_size >= FIXED_HEADER_BYTES and 0 < xml_size <= MAX_XML_BYTES:
        xml = raw[xml_offset:xml_offset + xml_size].decode("latin-1", errors="replace")
        found = re.search(r'DeltaValueZ="([-+0-9.eE]+)"', xml)       # a regex: no XML parser needed
        if found:
            dt_ns = abs(float(found.group(1)))
            header["DeltaValueZ"] = found.group(1)
    notes = ["Amplitudes are raw values, not volts.",
             "The trace spacing is not in the file. Set it in Setup after importing."]
    if dt_ns is None:
        notes.append("The sample interval is not in the file. Set the time window in Setup after importing.")
    return data.astype(np.float32), {"dt_ns": dt_ns, "header": header, "notes": notes}


FORMAT = register(Format(
    key="vol3d", label="3d-radar VOL (2-D)", extensions=(".vol",),
    read=read, sniff=sniff,
    note="Experimental: not tested on real files yet.",
    ported_from="RGPR",
))
