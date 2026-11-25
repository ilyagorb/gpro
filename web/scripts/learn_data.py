"""Make the real radargrams of the crash course (web/public/learn/*.png).

The radargrams come from a public dataset of utility surveys in the Netherlands
(500 MHz air-launched antenna, 512 samples, 50 ns, 2 cm trace spacing):

    R. ter Huurne (2023). Ground Penetrating Radar dataset with ground-truth data
    of utility surveying activities. 4TU.ResearchData, CC0.
    https://doi.org/10.4121/96303227-5886-41c9-8607-70fdd2cfe7c1

Only the few SEG-Y files used here are downloaded (ranges out of the zips, with
testdata/fetch.py) and kept in testdata/4tu/, the same files that
testdata/4tu/sources.json lists for the tests. Each line is processed lightly
(time zero, dewow, background removal, gain), cut, and saved as an 8-bit grey
PNG: one column per trace, one row per sample, 128 = zero. Hyperbolas listed
below are fitted here, and the fits go to web/src/components/learn/realData.json.

Needs NumPy only:

    python web/scripts/learn_data.py
    python web/scripts/learn_data.py --debug some/folder   # also saves the fits drawn in
"""

import importlib.util
import json
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "testdata" / "4tu"
OUT_PNG = ROOT / "web" / "public" / "learn"
OUT_JSON = ROOT / "web" / "src" / "components" / "learn" / "realData.json"
DATASET = "https://data.4tu.nl/file/96303227-5886-41c9-8607-70fdd2cfe7c1/"
ZIPS = {
    "01": DATASET + "1b546de8-ed28-4e80-a69b-270787115e44",
    "08": DATASET + "9f6e8702-4ec6-41e0-b4d9-12512c3f14fa",
}
WINDOW_NS = 45  # every crop is cut here, after time zero


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# the reader without the rest of the package, which needs SciPy
readers = load("gpro_readers", ROOT / "python" / "gpro" / "readers.py")
fetch = load("gpro_fetch", ROOT / "testdata" / "fetch.py")

# One entry per image. x in metres along the line; apexes are rough guesses
# (x m, t ns after time zero) that the fit refines, with what a trial trench
# at the site found at that depth, if anything. eps is the relative
# permittivity of the site, from the dataset's metadata.
# "wide" lists flat-topped echoes of wide objects, which a point hyperbola does not fit.
CROPS = [
    {
        "name": "fit-1", "site": "01.6", "line": "Path5", "eps": 9.0,
        "x": [0.4, 7.4], "step": 1, "apexes": [[1.7, 16.6], [5.1, 13.1], [1.3, 26.0, "A hole dug at this site found a 200 mm steel pipe at 1.20 m."]],
        "wide": [[3.26, 20.0]],
    },
    {
        "name": "fit-2", "site": "01.3", "line": "Path3", "eps": 9.0,
        "x": [1.2, 8.2], "step": 1, "apexes": [[3.56, 15.6, "A hole dug at this site found two 150 mm steel pipes side by side at 0.80 m, so close together that they give one echo."], [4.2, 8.2]],
    },
    {
        "name": "fit-3", "site": "08.5", "line": "Path2", "eps": 12.17,
        "x": [0.0, 6.0], "step": 1, "apexes": [[0.8, 20.5]],
    },
]


def source(site, line):
    project = site.split(".")[0]
    target = CACHE / site / f"{line}.sgy"
    if not target.exists():
        print(f"download {site}/{line}")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(fetch.download({"url": ZIPS[project], "member": f"{project}/{site}/Radargrams/{line}.sgy"}))
    return target


def running_mean(x, n):
    """Running mean down each column (time), n samples wide."""
    kernel = np.ones(n) / n
    pad = np.pad(x, ((n // 2, n - 1 - n // 2), (0, 0)), mode="edge")
    return np.apply_along_axis(lambda c: np.convolve(c, kernel, mode="valid"), 0, pad)


def process(data, dt):
    """Time zero at the first break, then dewow, background removal and a gain growing with time."""
    d = data.astype(np.float64)
    mean = d.mean(axis=1)
    first = int(np.argmax(np.abs(mean - mean[:8].mean()) > 0.05 * np.abs(mean).max()))
    d = d[first:]
    d -= running_mean(d, max(3, round(6 / dt)))
    d -= np.median(d, axis=1, keepdims=True)
    t = np.arange(d.shape[0]) * dt
    d *= 1 + 8 * (t[:, None] / 48) ** 1.6
    return d, first * dt


def fit(d, dt, dx, x_guess, t_guess):
    """The hyperbola t(x) = sqrt(ta^2 + (2 (x - x0) / v)^2) along which the traces agree best.

    The measure is semblance, as in velocity analysis: the energy of the sum of
    the samples on the curve over the sum of their energies, over a window of
    about one wavelet. A bright apex alone scores low; the flanks have to line up.
    """
    nt, nx = d.shape
    x = np.arange(nx) * dx
    lags = np.arange(-round(0.6 / dt), round(0.6 / dt) + 1)
    best = (-1.0, None)
    for v in np.arange(0.06, 0.1601, 0.0025):
        for ta in np.arange(t_guess - 1.5, t_guess + 1.51, 0.1):
            if ta <= 1:
                continue
            half = min(0.9, 0.8 * v * ta)  # out to about 40 degrees from the apex
            for x0 in np.arange(x_guess - 0.2, x_guess + 0.201, 0.02):
                cols = np.nonzero(np.abs(x - x0) < half)[0]
                t = np.sqrt(ta ** 2 + (2 * (x[cols] - x0) / v) ** 2)
                j = np.round(t / dt).astype(int)[None, :] + lags[:, None]
                ok = (j < nt).all(axis=0)
                if ok.sum() < 10:
                    continue
                s = d[j[:, ok], cols[ok][None, :]]
                score = (s.sum(axis=1) ** 2).sum() / (ok.sum() * (s ** 2).sum() + 1e-12)
                if score > best[0]:
                    best = (score, (x0, ta, v))
    x0, ta, v = best[1]
    return {"x": round(float(x0), 3), "t": round(float(ta), 2), "v": round(float(v), 4),
            "depth": round(float(v * ta / 2), 3), "score": round(float(best[0]), 3)}


def debug_image(path, d, dt, dx, hyperbolas):
    """The crop with the fitted curves drawn in, to check the fits by eye."""
    clip = np.percentile(np.abs(d), 99.3)
    g = np.clip(127.5 + 127.5 * d / clip, 0, 255).astype(np.uint8)
    img = np.stack([g, g, g], axis=-1)
    x = np.arange(d.shape[1]) * dx
    for h in (h for h in hyperbolas if not h.get("wide")):
        t = np.sqrt(h["t"] ** 2 + (2 * (x - h["x"]) / h["v"]) ** 2)
        j = np.round(t / dt).astype(int)
        ok = j < d.shape[0]
        img[j[ok], np.nonzero(ok)[0]] = (255, 40, 200)
    h, w, _ = img.shape
    raw = b"".join(b"\0" + img[y].tobytes() for y in range(h))
    Path(path).write_bytes(png_bytes(w, h, 2, zlib.compress(raw, 6)))


def write_png(path, img):
    """8-bit grey PNG. Each row gets the filter (none, sub or up) with the smallest sum, as encoders usually do."""
    h, w = img.shape
    rows = []
    prev = np.zeros(w, np.uint8)
    for y in range(h):
        row = img[y]
        options = [(0, row), (1, row - np.concatenate([[0], row[:-1]]).astype(np.uint8)), (2, row - prev)]
        kind, filtered = min(options, key=lambda o: np.abs(o[1].astype(np.int8).astype(int)).sum())
        rows.append(bytes([kind]) + filtered.astype(np.uint8).tobytes())
        prev = row
    path.write_bytes(png_bytes(w, h, 0, zlib.compress(b"".join(rows), 9)))


def png_bytes(width, height, colour_type, idat):
    """A PNG file with 8-bit samples (colour type 0 = grey, 2 = RGB) around compressed image data."""
    def chunk(tag, body):
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, colour_type, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def main():
    OUT_PNG.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for c in CROPS:
        data, info = readers.read_segy(str(source(c["site"], c["line"])))
        dt, dx = info["dt_ns"], 0.02
        d, t0 = process(data, dt)
        a, b = round(c["x"][0] / dx), round(c["x"][1] / dx)
        d = d[: int(WINDOW_NS / dt), a:b]
        hyperbolas = []
        for xg, tg, *truth in c["apexes"]:
            h = fit(d, dt, dx, xg - c["x"][0], tg)
            if truth:
                h["truth"] = truth[0]
            hyperbolas.append(h)
            print(f"{c['name']}: apex {h['x'] + c['x'][0]:.2f} m, {h['t']:.1f} ns, v {h['v']:.3f}, "
                  f"depth {h['depth']:.2f} m, semblance {h['score']:.2f}")
        for xw, tw in c.get("wide", []):
            hyperbolas.append({"x": round(xw - c["x"][0], 3), "t": tw, "wide": True})
        if len(sys.argv) > 2 and sys.argv[1] == "--debug":
            debug_image(Path(sys.argv[2]) / f"{c['name']}-fit.png", d, dt, dx, hyperbolas)
        # thin out: every step-th trace, and for step 2 every second sample after a 2-sample mean
        s = c["step"]
        if s > 1:
            d = 0.5 * (d[0:-1:2] + d[1::2])[:, ::s]
        clip = np.percentile(np.abs(d), 99.3)
        img = np.clip(np.round(127.5 + 127.5 * d / clip), 0, 255).astype(np.uint8)
        write_png(OUT_PNG / f"{c['name']}.png", img)
        entry = {
            "file": f"learn/{c['name']}.png",
            "site": c["site"], "line": c["line"],
            "nx": img.shape[1], "nt": img.shape[0],
            "dx": dx * s, "dt": round(dt * (2 if s > 1 else 1), 5),
            "eps": c["eps"], "time_zero_ns": round(t0, 2),
            "hyperbolas": hyperbolas,
        }
        manifest[c["name"]] = entry
        print(f"  {img.shape[1]} x {img.shape[0]}, {(OUT_PNG / (c['name'] + '.png')).stat().st_size // 1024} KB")
    OUT_JSON.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf8")


if __name__ == "__main__":
    sys.exit(main())
