"""GSSI (.dzt), MALA (.rd3/.rd7) and ImpulseRadar (.iprb) readers."""

import json
import struct
from pathlib import Path

import numpy as np
import pytest

from gpro import formats
from gpro.formats import gssi, mala

TESTDATA = Path(__file__).resolve().parents[2] / "testdata"


# --------------------------------------------------------------- GSSI by hand

def make_dzt(counts, n_samples=8, bits=16, n_channels=1, spm=20.0, range_ns=4.0, rh_zero=3,
             antennas=("400MHz",)):
    """counts[trace, channel, sample] as raw (unsigned for 8/16 bit) values."""
    header = bytearray(1024 * n_channels)
    struct.pack_into("<5h", header, 0, 0xFF, 1024, n_samples, bits, rh_zero)
    struct.pack_into("<5f", header, 10, 100.0, spm, 0.0, 0.0, range_ns)
    struct.pack_into("<hf", header, 52, n_channels, 8.0)
    for c, name in enumerate(antennas):
        header[98 + 1024 * c:98 + 1024 * c + len(name)] = name.encode()
    dtype = {8: "u1", 16: "<u2", 32: "<i4"}[bits]
    return bytes(header) + np.asarray(counts).astype(dtype).tobytes()


def test_gssi_synthetic_16bit():
    raw = np.arange(5 * 8).reshape(5, 1, 8) + 32768
    data, info = formats.get("gssi").read({"A.DZT": make_dzt(raw)})
    assert data.shape == (6, 5)                       # 8 samples minus the 2 dropped
    np.testing.assert_array_equal(data[:, 0], np.arange(2, 8))
    assert info["dt_ns"] == pytest.approx(0.5)
    assert info["trace_spacing_m"] == pytest.approx(0.05)
    assert info["antenna_mhz"] == 400
    assert info["time_zero_ns"] is None               # rh_zero is a sample zero level, not a time
    assert info["header"]["permittivity"] == pytest.approx(8.0)


def test_gssi_8bit_and_32bit():
    data, _ = formats.get("gssi").read({"A.DZT": make_dzt(np.full((3, 1, 8), 130), bits=8)})
    assert np.all(data == 2)
    data, _ = formats.get("gssi").read({"A.DZT": make_dzt(np.full((3, 1, 8), -7), bits=32)})
    assert np.all(data == -7)


def test_gssi_multichannel_reads_channel_one():
    raw = np.zeros((4, 2, 8), dtype=int) + 32768
    raw[:, 0, :] += 5
    raw[:, 1, :] += 99
    data, info = formats.get("gssi").read({"A.DZT": make_dzt(raw, n_channels=2, antennas=("400MHz", "900MHz"))})
    assert data.shape == (6, 4) and np.all(data == 5)
    assert any("channel" in n for n in info["notes"])


def test_gssi_dzx_markers():
    dzx = (b'<DZX xmlns="www.geophysical.com/DZX/1.02"><File><Profile>'
           b"<WayPt><scan>2</scan><mark>User</mark><name>Mark1</name></WayPt>"
           b"<WayPt><scan>4</scan><mark>Auto</mark></WayPt>"
           b"</Profile></File></DZX>")
    raw = np.zeros((5, 1, 8), dtype=int) + 32768
    _, info = formats.get("gssi").read({"A.DZT": make_dzt(raw), "A.DZX": dzx})
    assert info["markers"] == [1]


def test_gssi_antenna_names():
    assert gssi.antenna_frequency_mhz("400MHz") == 400
    assert gssi.antenna_frequency_mhz("50300") == 300
    assert gssi.antenna_frequency_mhz("2.6GHz") == 2600
    assert gssi.antenna_frequency_mhz("3200") is None


def test_gssi_rejects_garbage():
    with pytest.raises(ValueError):
        formats.get("gssi").read({"A.DZT": bytes(2000)})


# --------------------------------------------------------------- MALA by hand

RAD = "SAMPLES:6\nFREQUENCY:4000.0\nTIMEWINDOW:1.5\nDISTANCE INTERVAL:0.1\nANTENNAS:500 MHz Shielded\nLAST TRACE:4\nANTENNA SEPARATION:0.18\n"


def test_mala_synthetic_with_cor_and_mrk():
    values = np.arange(24, dtype="<i2").reshape(4, 6)
    cor = ("1\t2020-01-01\t10:00:00\t4730.0000\tN\t00830.0000\tE\t400.0\tM\t1.0\n"
           "4\t2020-01-01\t10:00:03\t4730.0100\tN\t00830.0000\tE\t403.0\tM\t1.0\n")
    files = {"X.rd3": values.tobytes(), "X.rad": RAD.encode(), "X.cor": cor.encode(), "X.mrk": b"HEADER VERSION:100\n3\t0\t1\n"}
    data, info = formats.get("mala16").read(files)
    assert data.shape == (6, 4)
    np.testing.assert_array_equal(data[:, 2], values[2])
    assert info["dt_ns"] == pytest.approx(0.25)
    assert info["trace_spacing_m"] == pytest.approx(0.1)
    assert info["antenna_mhz"] == 500
    assert info["antenna_separation_m"] == pytest.approx(0.18)
    assert info["markers"] == [2]
    pos = info["positions"]
    assert pos.shape == (4, 3)
    assert pos[3, 1] == pytest.approx(0.0100 / 60 * 111132.0, rel=1e-3)   # ddmm.mmmm: 0.01 minute north
    assert pos[3, 2] == pytest.approx(3.0)


def test_mala_32bit_and_missing_rad():
    values = np.arange(24, dtype="<i4").reshape(4, 6) * 100000
    data, _ = formats.get("mala32").read({"X.rd7": values.tobytes(), "X.rad": RAD.encode()})
    np.testing.assert_array_equal(data.T, values)
    with pytest.raises(ValueError, match="rad"):
        formats.get("mala32").read({"X.rd7": values.tobytes()})


def test_mala_time_triggered_spacing_and_decimal_cor():
    rad = "SAMPLES:6\nFREQUENCY:4000\nDISTANCE INTERVAL:0.0\nSTOP POSITION:3.0\n"
    files = {"X.rd3": np.zeros((4, 6), "<i2").tobytes(), "X.rad": rad.encode(),
             "X.cor": b"1\t2020-01-01\t10:00:00\t78.0\tN\t15.0\tE\t10.0\tM\n4\t2020-01-01\t10:00:03\t78.0\tN\t15.0001\tE\t10.0\tM\n"}
    _, info = formats.get("mala16").read(files)
    assert info["trace_spacing_m"] == pytest.approx(1.0)
    assert info["positions"][3, 0] > 0                         # decimal degrees understood


def test_mala_degrees_and_antenna_helpers():
    assert mala._degrees(4730.0, "N") == pytest.approx(47.5)
    assert mala._degrees(8.5, "W") == -8.5
    assert mala.antenna_mhz_from_name("1.0 GHz") == 1000
    assert mala.antenna_mhz_from_name("[User] 800MHz_snow_SOS") == 800
    assert mala.antenna_mhz_from_name("unknown") is None


# ------------------------------------------------------- ImpulseRadar by hand

IPRH = ("﻿HEADER VERSION:10\nDATA VERSION:16\nANTENNA:450 MHz\nANTENNA SEPARATION:0.250\n"
        "SAMPLES:6\nSIGNAL POSITION:2\nFREQUENCY:5120.000\nTIMEWINDOW:1.171875\nLAST TRACE:4\n"
        "DISTANCE INTERVAL:0.04\nCHANNELS:8\n")


def test_impulse_synthetic():
    values = np.arange(24, dtype="<i2").reshape(4, 6) - 10
    data, info = formats.get("impulse").read({"X.iprb": values.tobytes(), "X.iprh": IPRH.encode("utf-8")})
    np.testing.assert_array_equal(data.T, values)
    assert info["dt_ns"] == pytest.approx(1000 / 5120)
    assert info["trace_spacing_m"] == pytest.approx(0.04)
    assert info["antenna_mhz"] == 450
    assert info["time_zero_ns"] == pytest.approx(2 * 1000 / 5120)
    assert any("channels" in n for n in info["notes"])


def test_impulse_32bit_and_cor():
    values = np.arange(24, dtype="<i4").reshape(4, 6) * 70000
    cor = b"1\t2020-01-01\t10:00:00\t47.0\tN\t8.0\tE\t400.0\tM\n4\t2020-01-01\t10:00:03\t47.0001\tN\t8.0\tE\t401.0\tM\n"
    files = {"X.iprb": values.tobytes(), "X.iprh": IPRH.replace("VERSION:16", "VERSION:32").encode(), "X.cor": cor}
    data, info = formats.get("impulse").read(files)
    np.testing.assert_array_equal(data.T, values)
    assert info["positions"][3, 1] == pytest.approx(0.0001 * 111132.0, rel=1e-3)


def test_impulse_needs_header():
    with pytest.raises(ValueError, match="iprh"):
        formats.get("impulse").read({"X.iprb": bytes(24)})


def test_registry_groups_companions():
    names = ["a.rd3", "a.rad", "a.cor", "b.iprb", "b.iprh", "b.cor", "c.DZT", "c.DZX"]
    groups, leftovers = formats.group_files(names)
    by_stem = {g["stem"]: g for g in groups}
    assert set(by_stem["a"]["files"]) == {"a.rd3", "a.rad", "a.cor"}
    assert set(by_stem["b"]["files"]) == {"b.iprb", "b.iprh", "b.cor"}
    assert set(by_stem["c"]["files"]) == {"c.DZT", "c.DZX"}


# ------------------------------------------------------------- real files

def listed_files():
    """Data files listed in testdata/*/sources.json (companions such as .rad or
    .iprh are listed too, so fetch.py downloads them, but aren't read alone)."""
    found = []
    for sources in sorted(TESTDATA.glob("*/sources.json")):
        entries = json.loads(sources.read_text(encoding="utf-8"))
        groups, _ = formats.group_files([e["file"] for e in entries])
        for name in sorted(g["data"] for g in groups):
            found.append(pytest.param(sources.parent / name, sources.parent.name, id=name))
    return found


@pytest.mark.parametrize("path,key", [p for p in listed_files() if p.values[1] in ("gssi", "mala16", "impulse")])
def test_real_file(path, key):
    if not path.exists():
        pytest.skip(f"{path} not downloaded")
    data, info = formats.read_path(path)
    assert info["format"] == key
    assert data.ndim == 2 and data.shape[0] > 50 and data.shape[1] > 50
    assert (info["n_samples"], info["n_traces"]) == data.shape
    assert info["dt_ns"] and 0.001 < info["dt_ns"] < 10
    assert info["trace_spacing_m"] and 0.001 < info["trace_spacing_m"] < 5
    assert np.any(data != 0)
    # Radar traces are smooth in time: neighbouring samples correlate far more
    # than a wrong sample order or a wrong bit width would allow.
    a, b = data[:-1].ravel(), data[1:].ravel()
    assert np.corrcoef(a, b)[0, 1] > 0.5


def test_real_files_expected_values():
    gssi_file = TESTDATA / "gssi" / "FILE____032.DZT"
    if gssi_file.exists():
        data, info = formats.read_path(gssi_file)
        assert data.shape == (510, 1040)
        assert info["dt_ns"] == pytest.approx(48 / 512)
        assert info["antenna_mhz"] == 400
    mala_file = TESTDATA / "mala16" / "LONGYR_0001_A1.rd3"
    if mala_file.exists():
        data, info = formats.read_path(mala_file)
        assert data.shape == (1024, 4328)
        assert info["antenna_mhz"] == 800
        assert info["positions"].shape == (4328, 3)
        assert info["markers"]
    ipr_file = TESTDATA / "impulse" / "ZSV_Martinice_001_A01.iprb"
    if ipr_file.exists():
        data, info = formats.read_path(ipr_file)
        assert data.shape == (410, 716)
        assert info["antenna_mhz"] == 450
        assert info["time_zero_ns"] == pytest.approx(33 * 1000 / 5120)
