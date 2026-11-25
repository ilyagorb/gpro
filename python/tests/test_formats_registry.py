"""The format registry: every module imports, grouping, detection, round trips."""

import numpy as np
import pytest

from gpro import formats as F


def test_every_format_module_imports():
    F.all_formats()
    assert F.BROKEN == {}, f"format modules failed to import: {F.BROKEN}"


def test_keys_are_unique_and_described():
    described = F.describe()
    keys = [f["key"] for f in described]
    assert len(keys) == len(set(keys))
    for f in described:
        assert f["extensions"] and all(e.startswith(".") and e == e.lower() for e in f["extensions"])
        assert f["can_read"] or f["can_write"]


def test_grouping_keeps_companions_with_their_data_file():
    names = ["LINE01.DT1", "LINE01.HD", "a.rd3", "a.rad", "a.cor", "b.iprb", "b.iprh",
             "c.DZT", "c.DZX", "lonely.HD", "notes.docx"]
    groups, leftovers = F.group_files(names)
    by_data = {g["data"]: set(g["files"]) for g in groups}
    assert by_data["LINE01.DT1"] == {"LINE01.DT1", "LINE01.HD"}
    assert by_data["a.rd3"] == {"a.rd3", "a.rad", "a.cor"}      # .rad is MALA's header here
    assert by_data["b.iprb"] == {"b.iprb", "b.iprh"}
    assert by_data["c.DZT"] == {"c.DZT", "c.DZX"}
    assert "a.rad" not in by_data                                # not a US Radar file
    assert set(leftovers) == {"lonely.HD", "notes.docx"}


@pytest.mark.parametrize("key", [f.key for f in F.all_formats() if f.write and f.read])
def test_every_writer_reads_back(key):
    rng = np.random.default_rng(1)
    data = np.rint(rng.normal(0, 2000, (128, 30))).astype(np.float32)
    info = {"dt_ns": 0.1, "trace_spacing_m": 0.02, "antenna_mhz": 500.0}
    files, _ = F.write_files(data, info, "line", key)
    groups, _ = F.group_files(list(files))
    assert len(groups) == 1
    group = groups[0]
    sub = {n: files[n] for n in group["files"]}
    back, binfo = F.read_files(sub, F.detect(sub, group["candidates"]).key)
    assert back.shape[1] == data.shape[1]
    assert binfo["dt_ns"] == pytest.approx(0.1, rel=1e-3)
