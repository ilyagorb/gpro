"""US Radar (.RA1, .RA2, .RAD): SEG-2 files with a GPS companion.

Translated from RGPR's readSEG2.R (readUSRadar) (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.

The data file layout is described in ``seg2.py``. Do not confuse the .RAD
data file with MALA's ``.rad`` text header: ``sniff`` needs the SEG-2 signature
(bytes 55 3A) at the start of the file, which a text header never has.

.GPS (optional): a comma-separated text table with one header line and then one
row per GPS fix: ``number, trace id, latitude, longitude, elevation, ...``
(RGPR names the columns nb, id, y, x, z). The trace id is taken as the 1-based
trace number of the fix.
"""

import numpy as np

from . import Format, companion, data_file, register
from .seg2 import is_seg2, read_seg2
from .sensors_software import GPS_NOTE, interpolate_fixes


def sniff(files):
    return is_seg2(data_file(files, FORMAT)[1])


def read_gps(text):
    """US Radar .GPS text -> (trace ids, (n, 3) array of longitude, latitude, elevation)."""
    ids, fixes = [], []
    for line in text.splitlines()[1:]:           # first line = column names
        cells = [c.strip() for c in line.split(",")]
        try:
            ids.append(float(cells[1]))
            fixes.append((float(cells[3]), float(cells[2]), float(cells[4])))
        except (IndexError, ValueError):
            continue
    if not fixes:
        raise ValueError("no usable rows")
    return ids, np.array(fixes)


def read(files):
    _, raw = data_file(files, FORMAT)
    data, info = read_seg2(raw)
    gps = companion(files, ".gps")
    if gps:
        try:
            ids, fixes = read_gps(gps.decode("latin-1"))
            info["positions"] = interpolate_fixes(ids, fixes, data.shape[1])
            info["positions_unit"] = "deg"
            info["notes"].append(GPS_NOTE)
        except ValueError as problem:
            info["notes"].append(f"The GPS file was not used: {problem}")
    return data, info


FORMAT = register(Format(
    key="usradar", label="US Radar", extensions=(".ra1", ".ra2", ".rad"), companions=(".gps",),
    read=read, sniff=sniff,
    ported_from="RGPR",
))
