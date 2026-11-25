import inspect
import runpy

import numpy as np
import pytest

from gpro import filters, geometry, run_workflow, script, synthetic
from gpro.catalog import FILTERS, describe
from gpro.readers import read_dt1

DT = synthetic.DT_NS
DX = 0.05


@pytest.fixture(scope="module")
def survey():
    return synthetic.example_survey()


@pytest.fixture(scope="module")
def line(survey):
    files = survey["lines"][4]["files"]
    data, _ = read_dt1(*files.values())
    return data


def test_every_filter_runs_with_defaults(line):
    for name in FILTERS:
        out = run_workflow(line, [{"filter": name}], DT, DX)
        assert out.ndim == 2 and out.shape[1] == line.shape[1], name
        assert np.isfinite(out).all(), name


def test_catalog_matches_signatures():
    for name, spec in FILTERS.items():
        parameters = inspect.signature(spec.function).parameters
        for setting in spec.settings:
            assert setting.name in parameters, f"{name}.{setting.name}"
            assert parameters[setting.name].default is not inspect.Parameter.empty
        info = describe(spec)
        assert info["theory"], f"{name} has no theory page"
        assert f"def {name}(" in info["code"]


def test_filters_do_not_modify_input(line):
    before = line.copy()
    run_workflow(line, [{"filter": name} for name in FILTERS], DT, DX)
    assert np.array_equal(line, before)


def test_time_zero_finds_direct_wave(line):
    removed = line.shape[0] - filters.time_zero(filters.dewow(line, DT), DT).shape[0]
    assert abs(removed * DT - synthetic.TIME_ZERO_NS) <= 2 * DT


def test_background_removal_removes_identical_traces():
    trace = np.sin(np.linspace(0, 20, 100))
    data = np.tile(trace[:, None], (1, 30))
    assert np.allclose(filters.background_removal(data), 0)


def test_bandpass_keeps_band_and_removes_rest():
    t = np.arange(1000) * DT
    inside = np.sin(2 * np.pi * 0.3 * t)          # 300 MHz
    outside = np.sin(2 * np.pi * 1.5 * t)         # 1500 MHz
    data = np.tile((inside + outside)[:, None], (1, 3))
    out = filters.bandpass(data, DT, low_mhz=150, high_mhz=600)
    middle = slice(200, 800)
    assert np.allclose(out[middle, 0], inside[middle], atol=0.05)


def test_bandpass_rejects_impossible_band():
    with pytest.raises(ValueError):
        filters.bandpass(np.zeros((100, 2)), DT, low_mhz=500, high_mhz=400)


def test_notch_removes_its_frequency():
    t = np.arange(2000) * DT
    tone = np.sin(2 * np.pi * 0.618 * t)
    out = filters.notch(np.tile(tone[:, None], (1, 2)), DT, frequency_mhz=618, quality=30)
    assert np.abs(out[500:1500]).max() < 0.05


def test_custom_step(line):
    step = {"filter": "custom", "code": "def process(data, dt_ns):\n    return data * 2"}
    assert np.allclose(run_workflow(line, [step], DT, DX), line * 2)


def test_disabled_steps_are_skipped(line):
    out = run_workflow(line, [{"filter": "agc", "enabled": False}], DT, DX)
    assert np.array_equal(out, line)


def test_example_survey_layout(survey):
    groups = [l["group"] for l in survey["lines"]]
    assert groups.count("group_1") == 17 and groups.count("group_2") == 7
    for item in survey["lines"]:
        data, info = read_dt1(*item["files"].values())
        assert info["dt_ns"] == pytest.approx(DT)
        assert info["trace_spacing_m"] == pytest.approx(0.05)


def test_pick_position_follows_geometry():
    geom = {"origin_x": 1.0, "origin_y": 2.0, "azimuth_deg": 90.0,
            "trace_spacing_m": 0.1, "line_spacing_m": 0.5, "snake": True}
    # line 0 runs along +x from the origin
    assert geometry.pick_position(geom, 0, 11, 10, 20.0, 0.1) == pytest.approx((2.0, 2.0, -1.0))
    # line 1 lies 0.5 m to the right (towards -y) and is recorded in reverse
    assert geometry.pick_position(geom, 1, 11, 0, 0.0, 0.1) == pytest.approx((2.0, 1.5, 0.0))
    x, y = geometry.trace_positions(geom, 1, 11)
    assert x[0] == pytest.approx(2.0) and x[-1] == pytest.approx(1.0)


def test_exported_script_reproduces_the_library(tmp_path, survey):
    item = survey["lines"][20]
    for name, content in item["files"].items():
        (tmp_path / name).write_bytes(content)
    steps = [
        {"filter": "dewow"}, {"filter": "time_zero"}, {"filter": "background_removal"},
        {"filter": "notch", "params": {"frequency_mhz": 618}},
        {"filter": "bandpass", "params": {"low_mhz": 60, "high_mhz": 600}},
        {"filter": "agc", "enabled": False},
        {"filter": "custom", "code": "def process(data, dx_m):\n    return data + dx_m"},
    ]
    dt1 = next(n for n in item["files"] if n.endswith(".DT1"))
    source = script.workflow_script(steps, name="Example", example_file=dt1)
    path = tmp_path / "workflow.py"
    path.write_text(source, encoding="utf-8")
    namespace = runpy.run_path(str(path), run_name="exported")
    data, info = namespace["read_gpr"](str(tmp_path / dt1))
    ours = run_workflow(data, steps, info["dt_ns"], DX)
    theirs = namespace["process"](data, info["dt_ns"], DX)
    assert np.allclose(ours, theirs, rtol=1e-4, atol=1e-3)
    assert "def agc(" not in source             # disabled steps are left out
