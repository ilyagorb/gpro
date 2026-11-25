"""Tests for the less common GPR formats: Utsi, IDS, Transient, US Radar, OKO, Zond, SEG-2
and the Sensors & Software .gps companion.

Only IDS (.dt) and SEG-2 have real sample files (testdata/*/sources.json). The other
formats are tested with small files built here from the layout described in each module.
"""

import json
import struct
from pathlib import Path

import numpy as np
import pytest

from gpro import formats
from gpro.formats import ids, oko, seg2, transient, usradar, utsi, zond
from gpro.formats import sensors_software as sns
from gpro.writers import dt1_bytes, hd_text

ROOT = Path(__file__).resolve().parents[2]
TESTDATA = ROOT / "testdata"
REAL_SEGY = sorted((TESTDATA / "4tu").glob("*/*.sgy"))  # fetched by testdata/fetch.py


def traces(n_samples, n_traces, seed=0):
    return np.random.default_rng(seed).integers(-2000, 2000, (n_samples, n_traces))


# ------------------------------------------------------------------ synthetic builders

def utsi_hdr(n_samples=64, bits=16, sweep=100):
    strings = ["01\\01\\15", "", "10:00:00\x05SITE", "", "", "", "", "",
               f"\x02{sweep}\x05", "1", "1", "0.5", "0", str(n_samples), "", str(bits)]
    return b"\x0f\x20V1.2, Jan 2015\n" + b"\x00".join(s.encode("latin-1") for s in strings) + b"\x00"


def utsi_dat(data, markers=None):
    out = b""
    for i in range(data.shape[1]):
        mark = markers.get(i, b"\x00") if markers else b"\x00"
        out += data[:, i].astype("<i2").tobytes() + mark
    return out


def seg2_file(data, code=1, endian="<", strings=("SAMPLE_INTERVAL 0.0005",), trace_strings=()):
    """A SEG-2 file: data[sample, trace]."""
    n_samples, n_traces = data.shape
    dtype = {1: "i2", 2: "i4", 4: "f4"}[code]

    def block(texts):
        out = b""
        for t in texts:
            body = t.encode("latin-1") + b"\x00"
            out += struct.pack(endian + "H", len(body) + 2) + body
        return out

    file_strings = block(strings)
    pointer_bytes = 4 * n_traces
    first = 32 + pointer_bytes + len(file_strings)
    trace_text = block(trace_strings)
    block_size = 32 + len(trace_text)
    data_bytes = n_samples * np.dtype(dtype).itemsize
    pointers = [first + i * (block_size + data_bytes) for i in range(n_traces)]
    sig = b"\x55\x3a" if endian == "<" else b"\x3a\x55"
    head = sig + struct.pack(endian + "HHH", 1, pointer_bytes, n_traces) + bytes([1, 0, 0, 1, 10, 0]) + bytes(18)
    head += struct.pack(f"{endian}{n_traces}I", *pointers) + file_strings
    body = b""
    for i in range(n_traces):
        desc = struct.pack(endian + "HHIIB", 0x4422, block_size, data_bytes, n_samples, code) + bytes(19)
        body += desc + trace_text + data[:, i].astype(endian + dtype).tobytes()
    return head + body


def ids_file(data, x_cell=0.02, y_cell_s=1e-10, mhz=500, ad_offset=0, markers=None):
    n_samples, n_traces = data.shape
    length = 1028

    def record(tag, content):
        return (tag.encode() + b"\x00" * (4 - len(tag)) + content).ljust(length, b"\x00")

    def text(x):
        return f"{x:16.6E}".encode()

    h_ints = struct.pack("<11i", length, n_traces, n_samples, n_traces, n_samples, 1, 1, 1, 1, 1, ad_offset)
    h_text = b"".join(text(v) for v in (mhz * 1e6, 1e8, n_samples * y_cell_s, n_samples * y_cell_s,
                                         0.0, 0.0, x_cell, 0.002, x_cell, y_cell_s))
    out = b"V\x04\x00\x00" + struct.pack("<H", length)
    out = out.ljust(length, b"\x00")
    out += record("I", b"LINE1") + record("FX", text(0.0)) + record("H\x15", h_ints + h_text)
    out += record("R", b"")[:0]
    marker_codes = markers or {}
    for i in range(n_traces):
        out += struct.pack("<HH", marker_codes.get(i, 0x52), 0) + data[:, i].astype("<i2").tobytes()
    return out


def sgpr_file(data, window_us=50.0, wheel_mm=20.0, comment="hi"):
    n_samples, n_traces = data.shape
    s = 2 * len(comment) + 1
    header = bytearray(14 + s + 37)
    header[0:4] = b"wgpr"
    header[12:15] = bytes([1, 2, len(comment)])
    header[15:15 + 2 * len(comment)] = comment.encode("utf-16-le")
    struct.pack_into("<i", header, 14 + s, 10)
    struct.pack_into("<d", header, 14 + s + 5, window_us)
    struct.pack_into("<i", header, 14 + s + 13, n_samples)
    header[14 + s + 18] = 4                              # stacking
    header[14 + s + 21] = 3                              # wheel
    struct.pack_into("<d", header, 14 + s + 22, wheel_mm)
    body = b"".join(data[:, i].astype("<i4").tobytes() for i in range(n_traces))
    struct.pack_into("<ii", header, 4, len(header) + len(body), len(header))
    return bytes(header) + body


def oko_file(data, tall_ns=80, step_mm=25, antenna="Antenna 250 MHz"):
    n_samples, n_traces = data.shape
    values = {name: (b"" if code.endswith("s") else 0) for name, code in oko.HEADER_FIELDS}
    values.update(label=oko.LABEL, NTraces=n_traces, NSamples=n_samples, Tall=tall_ns, Ddxmm=step_mm,
                  La=400, AntenName=antenna.encode("cp1251"))
    packed = oko.HEADER_STRUCT.pack(*[values[name] for name, _ in oko.HEADER_FIELDS])
    out = packed.ljust(512, b"\x00") + bytes(1024) + bytes(4 * n_samples)
    for i in range(n_traces):
        out += oko.TRACE_HEADER.pack(0, i, 0, 0, 0, 0, 0, 0) + data[:, i].astype("<f4").tobytes()
    return out


def segy_text(extra=""):
    return ("C01 " + extra).ljust(3200).encode("ascii")


def zond_file(data, lonlat=None, marked=(), text="Radar Systems, Inc. Zond", units=2):
    n_samples, n_traces = data.shape
    binary = bytearray(400)
    struct.pack_into("<H", binary, 16, 1000)
    struct.pack_into("<H", binary, 20, n_samples)
    struct.pack_into("<h", binary, 24, 3)
    out = segy_text(text) + bytes(binary)
    for i in range(n_traces):
        header = bytearray(240)
        struct.pack_into("<H", header, 114, n_samples)
        struct.pack_into("<h", header, 88, units)
        if lonlat is not None:
            struct.pack_into("<d", header, 182, lonlat[i][0])
            struct.pack_into("<d", header, 190, lonlat[i][1])
            struct.pack_into("<f", header, 40, 123.5)
        if i in marked:
            struct.pack_into("<H", header, 236, 0x5555)
        out += bytes(header) + data[:, i].astype("<i2").tobytes()
    return out


# ------------------------------------------------------------------ Utsi

def test_utsi_read():
    data = traces(64, 12)
    files = {"RUN.dat": utsi_dat(data, {3: b"M"}), "RUN.hdr": utsi_hdr()}
    out, info = utsi.read(files)
    assert np.array_equal(out, data)
    assert info["markers"] == [3]
    assert info["dt_ns"] == pytest.approx(100 / 64)
    assert info["antenna_separation_m"] == 0.5
    assert info["header"]["site_text"] == "SITE"


def test_utsi_guesses_samples_when_header_is_useless():
    data = traces(256, 5)
    out, info = utsi.read({"a.dat": utsi_dat(data), "a.hdr": b"\x0f\x20junk\n\x00\x00"})
    assert out.shape == (256, 5)
    assert any("fits the file size" in n for n in info["notes"])


def test_utsi_gps():
    data = traces(64, 11)
    gpt = b"1\n6\n11\n"
    gps = (b"$GPGGA,140454.00,5518.98000,N,00203.66000,W,1,09,1.19,100.0,M,48.6,M,,*48\n"
           b"$GPGGA,140455.00,5519.98000,N,00203.66000,W,1,09,1.19,110.0,M,48.6,M,,*48\n"
           b"$GPGGA,140456.00,5520.98000,N,00203.66000,W,1,09,1.19,120.0,M,48.6,M,,*48\n")
    _, info = utsi.read({"a.dat": utsi_dat(data), "a.hdr": utsi_hdr(), "a.gpt": gpt, "a.gps": gps})
    pos = info["positions"]
    assert pos.shape == (11, 3)
    assert pos[0] == pytest.approx([-(2 + 3.66 / 60), 55 + 18.98 / 60, 100.0])
    assert pos[5, 2] == pytest.approx(110.0)
    assert pos[2, 2] == pytest.approx(104.0)


def test_utsi_sniff_rejects_envi():
    envi = b"ENVI\nsamples = 64\nlines = 10\nbands = 1\ndata type = 2\ninterleave = bsq\nbyte order = 0\n"
    assert not utsi.sniff({"a.dat": b"\x00" * 100, "a.hdr": envi})
    assert not utsi.sniff({"a.dat": b"\x00" * 100, "a.hdr": b"\xef\xbb\xbf" + envi})
    assert utsi.sniff({"a.dat": b"\x00" * 100, "a.hdr": utsi_hdr()})
    assert not utsi.sniff({"a.dat": b"\x00" * 100})


# ------------------------------------------------------------------ SEG-2 and US Radar

@pytest.mark.parametrize("endian,code", [("<", 1), (">", 1), ("<", 2), ("<", 4)])
def test_seg2_read(endian, code):
    data = traces(30, 4)
    raw = seg2_file(data, code=code, endian=endian, strings=("SAMPLE_INTERVAL 0.0000005", "TRIGGER_MODE DISTANCE",
                                                             "DISTANCE_INTERVAL 0.05"))
    out, info = seg2.read({"x.sg2": raw})
    assert np.array_equal(out, data)
    assert info["dt_ns"] == pytest.approx(500.0)
    assert info["trace_spacing_m"] == pytest.approx(0.05)


def test_seg2_float20():
    """Four samples in 10 bytes: exponents word + four one's-complement mantissas."""
    exponents = 0x3210                      # samples are mantissa * 2**0, 2**1, 2**2, 2**3
    words = struct.pack("<h4h", exponents, 5, 5, -6, 7)   # -6 in one's complement = -5
    out = seg2.read_float20(words, 0, 4, "<")
    assert list(out) == [5, 10, -5 * 4, 7 * 8]


def test_usradar_picoseconds_and_gps():
    data = traces(40, 6)
    raw = seg2_file(data, strings=("SAMPLING_INTERVAL 400",))
    gps = b"nb,id,lat,lon,z\n1,1,46.0,7.0,500\n2,6,47.0,8.0,510\n"
    out, info = usradar.read({"L.RA1": raw, "L.gps": gps})
    assert np.array_equal(out, data)
    assert info["dt_ns"] == pytest.approx(0.4)
    assert info["positions"][0] == pytest.approx([7.0, 46.0, 500.0])
    assert info["positions"][5] == pytest.approx([8.0, 47.0, 510.0])


def test_usradar_sniff_rad_data_vs_mala_header():
    raw = seg2_file(traces(10, 2))
    mala = b"SAMPLES:1024\r\nFREQUENCY:  1000.00\r\nTIMEWINDOW:   100.00\r\nLAST TRACE:   200\r\n"
    assert usradar.sniff({"a.RAD": raw})
    assert not usradar.sniff({"a.rad": mala})


def test_mala_rad_next_to_rd3_is_not_a_us_radar_group():
    groups, _ = formats.group_files(["a.rd3", "a.rad"])
    assert groups and "usradar" not in groups[0]["candidates"]


# ------------------------------------------------------------------ IDS

def test_ids_read():
    data = traces(32, 9)
    raw = ids_file(data, x_cell=0.02, y_cell_s=1e-10, mhz=500, markers={2: 0x0852})
    assert ids.sniff({"a.dt": raw})
    out, info = ids.read({"a.dt": raw})
    assert np.array_equal(out, data)
    assert info["dt_ns"] == pytest.approx(0.1)
    assert info["trace_spacing_m"] == pytest.approx(0.02)
    assert info["antenna_mhz"] == pytest.approx(500)
    assert info["markers"] == [2]


def test_ids_truncated_file_keeps_whole_sweeps():
    raw = ids_file(traces(32, 9))
    out, info = ids.read({"a.dt": raw[:-100]})
    assert out.shape == (32, 7)
    assert info["notes"]


def test_ids_gec_positions():
    data = traces(32, 5)
    gec = b"<VALID_MARKERS_SWEEP> 2\n<UTM_ZONE> 32,N\n0,0.0,0,100.0,200.0,5.0,0,0\n1,0.08,0,104.0,208.0,9.0,0,0\n"
    _, info = ids.read({"a.dt": ids_file(data, x_cell=0.02), "a.gec": gec})
    assert info["positions"][2] == pytest.approx([102.0, 204.0, 7.0])


def test_ids_sniff_rejects_other_files():
    assert not ids.sniff({"a.dt": b"hello world, this is not an IDS file" * 10})


# ------------------------------------------------------------------ Transient, OKO

def test_transient_read():
    data = traces(20, 7)
    out, info = transient.read({"p.sgpr": sgpr_file(data)})
    assert np.array_equal(out, data)
    assert info["dt_ns"] == pytest.approx(50.0 * 1000 / 20)
    assert info["trace_spacing_m"] == pytest.approx(0.02)
    assert info["header"]["comments"] == "hi"
    assert info["header"]["stacking"] == 4


def test_oko_read_and_sniff():
    data = np.random.default_rng(1).normal(size=(24, 6)).astype(np.float32)
    raw = oko_file(data)
    assert oko.sniff({"p.GPR": raw})
    assert not oko.sniff({"p.GPR": b"\x00" * 600})
    out, info = oko.read({"p.GPR": raw})
    assert np.array_equal(out, data)
    assert info["dt_ns"] == pytest.approx(80 / 24)
    assert info["trace_spacing_m"] == pytest.approx(0.025)
    assert info["antenna_mhz"] == 250
    assert info["antenna_separation_m"] == pytest.approx(0.4)


# ------------------------------------------------------------------ Zond vs SEG-Y

def test_zond_read_positions_and_markers():
    data = traces(30, 5)
    lonlat = [(1530.0 + i * 0.01, 4730.0 + i * 0.01) for i in range(5)]     # DDMM.MMMM
    raw = zond_file(data, lonlat=lonlat, marked=(1, 3))
    assert zond.sniff({"z.sgy": raw})
    out, info = zond.read({"z.sgy": raw})
    assert np.array_equal(out, data)
    assert info["markers"] == [1, 3]
    assert info["positions"][0] == pytest.approx([15 + 30 / 60, 47 + 30 / 60, 123.5])


@pytest.mark.skipif(not REAL_SEGY, reason="real SEG-Y files not fetched (testdata/fetch.py)")
def test_zond_sniff_only_takes_radar_systems_segy():
    # RadarMap by Radar Systems, Inc. (the maker of Zond) writes Zond SEG-Y; other software does not
    others = [p for p in REAL_SEGY if b"Radar Systems" not in p.read_bytes()[:3200]]
    ours = [p for p in REAL_SEGY if p not in others]
    assert others and ours
    for path in ours:
        assert zond.sniff({path.name: path.read_bytes()}), path.name
    for path in others:
        assert not zond.sniff({path.name: path.read_bytes()}), path.name


def test_zond_beats_segy_in_detection_only_for_zond_files():
    zond_raw = zond_file(traces(30, 3))
    assert formats.detect({"z.sgy": zond_raw}, ["segy", "zond"]).key == "zond"
    plain = zond_file(traces(30, 3), text="plain SEG-Y")
    assert formats.detect({"z.sgy": plain}, ["segy", "zond"]).key == "segy"


# ------------------------------------------------------------------ Sensors & Software .gps

def test_dt1_gps_positions():
    data = traces(50, 21).astype(np.float32)
    dt1 = dt1_bytes(data.astype("<i2"), 0.2, 0.05)
    hd = hd_text(21, 50, 0.2, 0.05, 500).encode()
    gps = ("Trace #1 at position 0.00\r\n"
           "$GPGGA,140454.00,5518.98000,N,00203.66000,W,1,09,1.19,100.0,M,48.6,M,,*48\r\n"
           "$GPZDA,140454.00,01,01,2015,00,00*00\r\n"
           "Trace #21 at position 1.00\r\n"
           "$GPGGA,140504.00,5518.98000,N,00204.66000,W,1,09,1.19,120.0,M,48.6,M,,*48\r\n").encode()
    out, info = sns.read({"L.DT1": dt1, "L.HD": hd, "L.GPS": gps})
    assert np.array_equal(out, data)
    pos = info["positions"]
    assert pos.shape == (21, 3)
    assert pos[0, 2] == pytest.approx(100.0)
    assert pos[10, 2] == pytest.approx(110.0)
    assert pos[20, 0] == pytest.approx(-(2 + 4.66 / 60))


def test_dt1_without_usable_gps_still_reads():
    dt1 = dt1_bytes(traces(50, 5).astype("<i2"), 0.2, 0.05)
    _, info = sns.read({"L.DT1": dt1, "L.GPS": b"nothing here"})
    assert "positions" not in info
    assert any("GPS" in n for n in info["notes"])


# ------------------------------------------------------------------ real files

def _real_files():
    found = []
    for key in ("utsi", "ids", "transient", "usradar", "oko", "zond", "seg2"):
        listing = TESTDATA / key / "sources.json"
        if listing.exists():
            for entry in json.loads(listing.read_text()):
                found.append((key, TESTDATA / key / entry["file"]))
    return found


@pytest.mark.parametrize("key,path", _real_files(), ids=lambda v: getattr(v, "name", v))
def test_real_files(key, path):
    if not path.exists():
        pytest.skip(f"{path} not downloaded")
    data, info = formats.read_path(path)
    assert info["format"] == key
    assert data.ndim == 2 and data.size > 0
    assert np.isfinite(data).all()
    assert info["n_samples"] == data.shape[0] and info["n_traces"] == data.shape[1]
    assert np.ptp(data) > 0
