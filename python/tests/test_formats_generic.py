"""Round trips for the writers (SEG-Y, ASCII, DT1), the ENVI, gprMax and VOL readers,
and conversion of the real SEG-Y examples to every writer."""

import io
import struct
import time
from pathlib import Path

import numpy as np
import pytest

from gpro import formats
from gpro.formats import read_files, write_files

# real SEG-Y lines from the 4TU utility dataset, fetched by testdata/fetch.py
EXAMPLE_FILES = sorted((Path(__file__).resolve().parents[2] / "testdata" / "4tu").glob("*/*.sgy"))


def synthetic(n_samples=200, n_traces=60, dt_ns=0.1, dx_m=0.05, seed=1):
    rng = np.random.default_rng(seed)
    data = (rng.normal(size=(n_samples, n_traces)) * 1000).astype(np.float32)
    info = {"dt_ns": dt_ns, "trace_spacing_m": dx_m, "antenna_mhz": 500.0,
            "antenna_separation_m": 0.18, "time_zero_ns": 1.5, "header": {"NOTE": "synthetic"}}
    return data, info


# (format key, options, file name read back, relative amplitude tolerance, metadata kept)
WRITER_CASES = [
    ("segy", {}, "t.sgy", 1e-6, "dt dx"),
    ("segy", {"sample_format": "int16"}, "t.sgy", 2e-4, "dt dx"),
    ("segy", {"byte_order": "little-endian"}, "t.sgy", 1e-6, "dt dx"),
    ("segy", {"text_encoding": "ebcdic"}, "t.sgy", 1e-6, "dt dx"),
    ("ascii", {}, "t.txt", 1e-6, "dt dx"),
    ("ascii", {"delimiter": "comma"}, "t.csv", 1e-6, "dt dx"),
    ("ascii", {"delimiter": "space"}, "t.txt", 1e-6, "dt dx"),
    ("ascii", {"axes_in_file": "no"}, "t.txt", 1e-6, ""),
    ("ascii_xyz", {}, "t.txt", 1e-6, "dt dx"),
    ("ascii_xyz", {"extension": "csv", "delimiter": "comma"}, "t.csv", 1e-6, "dt dx"),
    ("dt1", {}, "t.dt1", 2e-4, "dt dx"),
    ("dt1", {"bits": "32"}, "t.dt1", 1e-6, "dt dx"),
]


def read_back(files, key):
    """Read written files with the format found by detect(), as the app does."""
    fmt = formats.detect(files)
    assert fmt.key == key or key == "ascii_xyz" and fmt.key == "ascii"
    return read_files(files, fmt.key)


def assert_close(original, back, tolerance):
    """Samples agree to ``tolerance`` of the peak amplitude (the data may have been rescaled)."""
    assert back.shape == original.shape
    if tolerance == 0:
        assert np.array_equal(original, back)
        return
    peak = np.abs(original).max()
    # integer formats rescale; compare after fitting one gain
    gain = np.vdot(back, original) / np.vdot(back, back)
    assert np.abs(back * gain - original).max() <= tolerance * peak * 2 + 1e-9 * peak


@pytest.mark.parametrize("key,options,name,tolerance,kept", WRITER_CASES)
def test_round_trip(key, options, name, tolerance, kept):
    data, info = synthetic()
    files, _ = write_files(data, info, "t", key, **options)
    # keep the extension the case expects and read back through detect()
    assert any(n.lower() == name for n in files), list(files)
    back, back_info = read_back(files, "ascii" if key == "ascii_xyz" else key)
    assert_close(data, back, tolerance)
    if "dt" in kept:
        assert back_info["dt_ns"] == pytest.approx(info["dt_ns"], rel=1e-3)
        assert back_info["trace_spacing_m"] == pytest.approx(info["trace_spacing_m"], rel=2e-2)


def test_segy_header_details():
    data, info = synthetic(n_samples=128, n_traces=10, dt_ns=0.0625)
    files, _ = write_files(data, info, "t", "segy")
    raw = files["t.sgy"]
    assert len(raw) == 3600 + 10 * (240 + 128 * 4)
    assert struct.unpack_from(">H", raw, 3216)[0] == 62 or struct.unpack_from(">H", raw, 3216)[0] == 63
    assert struct.unpack_from(">h", raw, 3224)[0] == 5
    assert struct.unpack_from(">h", raw, 3500)[0] == 0x0100
    assert b"PICOSECONDS" in raw[:3200]
    ebcdic, _ = write_files(data, info, "t", "segy", text_encoding="ebcdic")
    assert ebcdic["t.sgy"][:3200].decode("cp500").startswith("C 1 GPR line")
    little, _ = write_files(data, info, "t", "segy", byte_order="little-endian")
    assert struct.unpack_from("<h", little["t.sgy"], 3224)[0] == 5


def test_segy_positions_are_written_and_read():
    data, info = synthetic(n_traces=20, dx_m=0.1)
    x = 500000.123 + np.arange(20) * 0.1               # projected coordinates, large numbers
    info["positions"] = np.column_stack([x, 4000000.0 + np.zeros(20), np.full(20, 12.5)])
    files, _ = write_files(data, info, "t", "segy")
    _, back = read_files(files, "segy")
    assert back["trace_spacing_m"] == pytest.approx(0.1, rel=1e-2)


def test_segy_int16_scales_and_says_so():
    data, info = synthetic()
    _, notes = write_files(data, info, "t", "segy", sample_format="int16")
    assert any("scaled" in n for n in notes)


def test_segy_rejects_too_slow_sampling():
    data, info = synthetic(dt_ns=100.0)
    with pytest.raises(ValueError):
        write_files(data, info, "t", "segy")


def test_ascii_without_axes_reports_unknown_dt():
    data, info = synthetic()
    files, _ = write_files(data, info, "t", "ascii", axes_in_file="no")
    _, back = read_files(files, "ascii")
    assert back["dt_ns"] is None and back["trace_spacing_m"] is None
    assert any("not in the file" in n for n in back["notes"])


def test_ascii_xyz_in_any_order():
    data, info = synthetic(n_samples=30, n_traces=5)
    files, _ = write_files(data, info, "t", "ascii_xyz")
    lines = files["t.txt"].decode().splitlines()
    np.random.default_rng(0).shuffle(lines)
    back, back_info = read_files({"t.txt": "\n".join(lines).encode()}, "ascii")
    assert np.allclose(back, data, rtol=1e-5, atol=1e-3)
    assert back_info["dt_ns"] == pytest.approx(0.1)


def test_ascii_column_names_are_skipped():
    text = b"x;y\n1;2\n3;4\n5;6\n"
    back, info = read_files({"a.csv": text}, "ascii")
    assert back.shape == (3, 2) and info["header"]["SKIPPED LINES"] == 1


def make_envi(n_samples=16, n_traces=4, extra=""):
    """A small ENVI file built by hand: float32, little-endian, band sequential."""
    values = np.arange(n_samples * n_traces, dtype="<f4").reshape(n_samples, n_traces)
    hdr = ("ENVI\ndescription = {synthetic}\n"
           f"samples = {n_traces}\nlines = {n_samples}\nbands = 1\nheader offset = 0\n"
           "file type = ENVI Standard\ndata type = 4\ninterleave = bsq\nbyte order = 0\n" + extra)
    return {"t.dat": values.tobytes(), "t.hdr": hdr.encode("ascii")}, values


def test_envi_and_utsi_dat_are_told_apart():
    files, _ = make_envi()
    assert formats.get("envi").sniff(files)
    utsi = {"t.dat": files["t.dat"], "t.hdr": b"Some Utsi header\n1 2 3\n"}
    assert not formats.get("envi").sniff(utsi)


def test_envi_reader():
    files, values = make_envi(extra="dt_ns = 0.1\ntrace_spacing_m = 0.05\nantenna_mhz = 500\n")
    data, info = read_files(files, "envi")
    np.testing.assert_array_equal(data, values)
    assert info["dt_ns"] == pytest.approx(0.1)
    assert info["trace_spacing_m"] == pytest.approx(0.05)
    assert info["antenna_mhz"] == 500
    assert info["header"]["INTERLEAVE"] == "bsq"


def test_envi_without_gpro_fields_notes_unknown_dt():
    files, _ = make_envi()
    _, info = read_files(files, "envi")
    assert info["dt_ns"] is None and any("sample interval" in n for n in info["notes"])


def test_envi_big_endian_int16():
    values = np.arange(12, dtype=">i2").reshape(3, 4)
    hdr = b"ENVI\nsamples = 4\nlines = 3\nbands = 1\ndata type = 2\ninterleave = bsq\nbyte order = 1\n"
    data, _ = read_files({"t.dat": values.tobytes(), "t.hdr": hdr}, "envi")
    np.testing.assert_array_equal(data, values)


# ------------------------------------------------------------------- gprMax

def make_gprmax(path_or_buffer, n_iterations=300, n_traces=25, merged=True):
    h5py = pytest.importorskip("h5py")
    with h5py.File(path_or_buffer, "w") as out:
        out.attrs["Title"] = "synthetic B-scan"
        out.attrs["Iterations"] = n_iterations
        out.attrs["dt"] = 1.926e-12 * 1  # seconds
        out.attrs["dx_dy_dz"] = (0.002, 0.002, 0.002)
        out.attrs["nrx"] = 2
        out.attrs["nsrc"] = 1
        out.attrs["srcsteps"] = (0.01, 0.0, 0.0)
        out.attrs["rxsteps"] = (0.01, 0.0, 0.0)
        out.attrs["gprMax"] = "3.1.5"
        rng = np.random.default_rng(3)
        for number in (1, 2):
            rx = out.create_group(f"rxs/rx{number}")
            rx.attrs["Name"] = f"rx{number}"
            rx.attrs["Position"] = (0.05, 0.05, 0.02)
            shape = (n_iterations, n_traces) if merged else (n_iterations,)
            for component in ("Ex", "Ey", "Ez", "Hx", "Hy", "Hz"):
                rx.create_dataset(component, data=rng.normal(size=shape))
    return rng


def test_gprmax_merged_bscan():
    pytest.importorskip("h5py")
    buffer = io.BytesIO()
    make_gprmax(buffer)
    import h5py
    with h5py.File(io.BytesIO(buffer.getvalue())) as check:
        expected = np.asarray(check["rxs/rx1/Ez"], dtype=np.float32)
    data, info = read_files({"b.out": buffer.getvalue()}, "gprmax")
    assert np.array_equal(data, expected)
    assert info["dt_ns"] == pytest.approx(1.926e-3)
    assert info["trace_spacing_m"] == pytest.approx(0.01)
    assert info["positions"].shape == (25, 3)
    assert any("rx2" in n for n in info["notes"]) and any("Ex" in n for n in info["notes"])


def test_gprmax_single_ascan():
    pytest.importorskip("h5py")
    buffer = io.BytesIO()
    make_gprmax(buffer, merged=False)
    data, info = read_files({"a.out": buffer.getvalue()}, "gprmax")
    assert data.shape == (300, 1)


def test_gprmax_rejects_other_hdf5():
    h5py = pytest.importorskip("h5py")
    buffer = io.BytesIO()
    with h5py.File(buffer, "w") as out:
        out.create_dataset("x", data=[1, 2, 3])
    with pytest.raises(ValueError):
        read_files({"x.out": buffer.getvalue()}, "gprmax")


# ---------------------------------------------------------------------- VOL

def make_vol(n_traces=12, n_samples=40, dt_ns=0.05):
    xml = f'<root><meta-data DataDomainType="x" DeltaValueZ="{dt_ns}"/></root>'.encode()
    header_size = 68
    samples = np.arange(n_traces * n_samples, dtype=">f4").reshape(n_traces, n_samples)
    raw = bytearray(header_size)
    struct.pack_into(">6i", raw, 0, 192837465, header_size, n_samples, 1, n_traces, 32)
    xml_offset = header_size + samples.nbytes
    struct.pack_into(">2i", raw, 60, xml_offset, len(xml))
    return bytes(raw) + samples.tobytes() + xml, samples.T


def test_vol_2d_synthetic():
    raw, expected = make_vol()
    assert formats.get("vol3d").sniff({"a.vol": raw})
    data, info = read_files({"a.vol": raw}, "vol3d")
    assert np.array_equal(data, expected)
    assert info["dt_ns"] == pytest.approx(0.05)


def test_vol_3d_refused():
    raw = bytearray(make_vol()[0])
    struct.pack_into(">3i", raw, 8, 10, 10, 10)
    with pytest.raises(ValueError):
        read_files({"a.vol": bytes(raw)}, "vol3d")


# ----------------------------------------------- real files: all conversions

ALL_WRITERS = [(k, o) for k, o, *_ in WRITER_CASES]


@pytest.mark.skipif(not EXAMPLE_FILES, reason="real SEG-Y files not fetched (testdata/fetch.py)")
@pytest.mark.parametrize("example", EXAMPLE_FILES, ids=lambda p: p.name)
@pytest.mark.parametrize("key,options", ALL_WRITERS, ids=lambda v: str(v))
def test_real_segy_converted_and_back(example, key, options):
    data, info = read_files({example.name: example.read_bytes()}, "segy")
    files, _ = write_files(data, info, "out", key, **options)
    tolerance = next(t for k, o, _, t, _ in WRITER_CASES if (k, o) == (key, options))
    back, back_info = read_back(files, "ascii" if key == "ascii_xyz" else key)
    assert back.shape == data.shape
    assert_close(data, back, max(tolerance, 1e-6) if tolerance else 0)
    if not (key == "ascii" and options.get("axes_in_file") == "no"):
        assert back_info["dt_ns"] == pytest.approx(info["dt_ns"], rel=2e-3)
        if info["trace_spacing_m"]:
            assert back_info["trace_spacing_m"] == pytest.approx(info["trace_spacing_m"], rel=2e-2)


# ------------------------------------------------------------------ timings

def test_timings_large_radargram(capsys):
    """2000 traces x 1024 samples: SEG-Y -> every writer (printed with -s)."""
    data, info = synthetic(n_samples=1024, n_traces=2000)
    segy, _ = write_files(data, info, "big", "segy")
    big, big_info = read_files(segy, "segy")
    lines = []
    for key, options in [("segy", {}), ("segy", {"sample_format": "int16"}), ("ascii", {}),
                         ("ascii_xyz", {}), ("dt1", {}), ("dt1", {"bits": "32"})]:
        start = time.perf_counter()
        files, _ = write_files(big, big_info, "big", key, **options)
        write_s = time.perf_counter() - start
        start = time.perf_counter()
        if key in ("ascii", "ascii_xyz"):
            read_files(files, "ascii")
        else:
            read_files(files, key)
        lines.append(f"{key} {options}: write {write_s:.2f} s, read {time.perf_counter() - start:.2f} s, "
                     f"{sum(len(b) for b in files.values()) / 1e6:.1f} MB")
    with capsys.disabled():
        print("\n" + "\n".join(lines))
