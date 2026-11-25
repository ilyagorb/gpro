import os
import struct
from pathlib import Path

import numpy as np
import pytest

from gpro.readers import ibm_to_ieee, parse_hd, read_dt1, read_gpr, read_segy
from gpro.writers import dt1_bytes, hd_text


def make_segy(data, dt_raw, format_code=5, endian=">", ascii_header=True):
    """A minimal SEG-Y file in memory."""
    n_samples, n_traces = data.shape
    text = "C01 test file".ljust(3200)
    text_bytes = text.encode("ascii" if ascii_header else "cp500")
    binary = bytearray(400)
    struct.pack_into(endian + "H", binary, 16, dt_raw)
    struct.pack_into(endian + "H", binary, 20, n_samples)
    struct.pack_into(endian + "h", binary, 24, format_code)
    types = {5: "f4", 3: "i2", 2: "i4"}
    traces = b""
    for i in range(n_traces):
        header = bytearray(240)
        struct.pack_into(endian + "h", header, 70, -1000)          # coordinate scale 1/1000
        struct.pack_into(endian + "i", header, 80, i * 20)          # receiver x in mm
        struct.pack_into(endian + "H", header, 114, n_samples)
        traces += bytes(header) + data[:, i].astype(endian + types[format_code]).tobytes()
    return text_bytes + bytes(binary) + traces


def test_dt1_round_trip():
    data = np.random.default_rng(0).integers(-3000, 3000, (120, 40)).astype(np.float32)
    raw = dt1_bytes(data, 0.2, 0.05)
    hd = hd_text(40, 120, 0.2, 0.05, 500, time_zero_ns=4.0).encode()
    read, info = read_dt1(raw, hd)
    assert np.array_equal(read, data)
    assert info["dt_ns"] == pytest.approx(0.2)
    assert info["trace_spacing_m"] == pytest.approx(0.05)
    assert info["antenna_mhz"] == 500
    assert info["time_zero_ns"] == pytest.approx(4.0)


def test_parse_hd_handles_both_separators():
    header = parse_hd("1234\nNUMBER OF TRACES   = 863\nNOMINAL FREQUENCY: 250\nno separator here")
    assert header["NUMBER OF TRACES"] == "863"
    assert header["NOMINAL FREQUENCY"] == "250"


@pytest.mark.parametrize("endian", [">", "<"])
@pytest.mark.parametrize("format_code", [2, 3, 5])
def test_segy_formats_and_byte_order(endian, format_code):
    data = np.random.default_rng(1).integers(-1000, 1000, (64, 10)).astype(np.float32)
    read, info = read_segy(make_segy(data, 195, format_code, endian))
    assert np.array_equal(read, data)
    assert info["dt_ns"] == pytest.approx(0.195)          # 195 read as picoseconds
    assert info["trace_spacing_m"] == pytest.approx(0.02)


def test_segy_ebcdic_header():
    data = np.zeros((32, 3), dtype=np.float32)
    _, info = read_segy(make_segy(data, 100, ascii_header=False))
    assert info["header"]["TEXT HEADER"].startswith("C01 test file")


def test_ibm_floats():
    # 0x41100000 = +1.0, 0xC2640000 = -100.0, 0x00000000 = 0
    words = np.array([0x41100000, 0xC2640000, 0], dtype=np.uint32)
    assert np.allclose(ibm_to_ieee(words), [1.0, -100.0, 0.0])


def test_sample_interval_units():
    data = np.zeros((500, 2), dtype=np.float32)
    assert read_segy(make_segy(data, 100))[1]["dt_ns"] == pytest.approx(0.1)    # ps
    assert read_segy(make_segy(data, 1))[1]["dt_ns"] == pytest.approx(1.0)      # ns


REAL_DATA = os.environ.get("GPRO_TEST_DATA")


@pytest.mark.skipif(not REAL_DATA, reason="set GPRO_TEST_DATA to a folder with .DT1/.sgy files")
def test_real_files_read():
    files = [p for p in Path(REAL_DATA).rglob("*") if p.suffix.lower() in (".dt1", ".sgy", ".segy")]
    assert files
    for path in files:
        data, info = read_gpr(path)
        assert data.shape == (info["n_samples"], info["n_traces"])
        assert 5 <= info["dt_ns"] * info["n_samples"] <= 20000
