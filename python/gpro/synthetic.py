"""A synthetic GPR survey, used by the tests and handy for trying the filters.

An 8 x 6 m site surveyed in two perpendicular directions (a cross grid), with
a few buried pipes and cables, a soil layer and some radio interference.

Each radargram is the sum of:

* the **direct wave** and **antenna ringing**, the same on every trace;
* one **reflection per pipe**, arriving at the two-way time to the pipe
  surface, which traces out a hyperbola along the line;
* a dipping **soil layer**;
* a slow **wow** drift, random **noise** and a narrow-band **interference**
  signal from a TV transmitter.

Echo strength falls with distance (spreading), with attenuation in the soil
and with the angle away from straight down (the antenna's beam).
"""

from dataclasses import dataclass

import numpy as np

from .geometry import trace_positions
from .writers import dt1_bytes, hd_text

DT_NS = 0.2              # sample interval
N_SAMPLES = 300          # 60 ns time window
TIME_ZERO_NS = 6.0       # where the direct wave sits in the raw record
ANTENNA_MHZ = 500        # nominal antenna frequency
WAVELET_MHZ = 280        # centre frequency of the pulse once it is in the ground
COUNTS_PER_UNIT = 2000   # scale to 16-bit integers when writing files

PERMITTIVITY = 8.0
ATTENUATION_DB_PER_M = 4.0
NOISE = 0.01
INTERFERENCE_MHZ = 618.0
INTERFERENCE_AMPLITUDE = 0.02


@dataclass
class Pipe:
    start: tuple             # (x, y) of one end, in metres
    end: tuple
    depth_m: float           # depth of the top of the pipe
    diameter_m: float
    reflectivity: float      # echo strength and sign: metal about -1, air-filled plastic > 0


PIPES = [
    Pipe((-0.5, 1.6), (8.5, 2.2), 0.90, 0.110, -1.0),   # steel water main, roughly east-west
    Pipe((5.0, -0.5), (5.6, 6.5), 0.65, 0.063, 0.35),   # plastic gas pipe, roughly north-south
    Pipe((-0.5, 0.8), (8.5, 4.8), 0.55, 0.040, -0.6),   # power cable, diagonal
    Pipe((1.8, -0.5), (2.4, 6.5), 1.30, 0.200, 0.40),   # concrete drain, north-south
]
LAYER_DEPTH_M = (1.7, 2.0)                               # at x = 0 and x = 8 m
LAYER_REFLECTIVITY = 0.15

GEOMETRY = {
    "group_1": {"origin_x": 0.0, "origin_y": 0.0, "azimuth_deg": 0.0,
                "trace_spacing_m": 0.05, "line_spacing_m": 0.5, "snake": False},
    "group_2": {"origin_x": 0.0, "origin_y": 6.0, "azimuth_deg": 90.0,
                "trace_spacing_m": 0.05, "line_spacing_m": 1.0, "snake": False},
}
LINES = {"group_1": (17, 121), "group_2": (7, 161)}     # (number of lines, traces per line)


def ricker(t_ns, frequency_mhz):
    """The Ricker ("Mexican hat") wavelet, a common model of a radar pulse."""
    a = (np.pi * frequency_mhz / 1000 * t_ns) ** 2
    return (1 - 2 * a) * np.exp(-a)


def distance_to_segment(px, py, start, end):
    """Horizontal distance from points (px, py) to the segment start-end."""
    (x1, y1), (x2, y2) = start, end
    dx, dy = x2 - x1, y2 - y1
    s = np.clip(((px - x1) * dx + (py - y1) * dy) / (dx**2 + dy**2), 0, 1)
    return np.hypot(px - (x1 + s * dx), py - (y1 + s * dy))


def simulate_line(x, y, rng):
    """The radargram recorded along trace positions (x, y)."""
    t = np.arange(N_SAMPLES)[:, np.newaxis] * DT_NS      # column of sample times
    v = 0.2998 / np.sqrt(PERMITTIVITY)
    since_zero = t - TIME_ZERO_NS

    def loss(path_m):
        """Spreading and attenuation over a (two-way) path."""
        return 10 ** (-ATTENUATION_DB_PER_M * path_m / 20) / (0.2 + path_m)

    # direct wave + ringing: identical on every trace, slowly varying coupling
    along = np.hypot(x - x[0], y - y[0])
    coupling = 1 + 0.15 * np.sin(2 * np.pi * along / 7.0)
    ringing = 0.5 * np.sin(2 * np.pi * 0.21 * since_zero) * np.exp(-np.clip(since_zero, 0, None) / 5.0)
    ringing[since_zero[:, 0] < 1.0] = 0
    data = 8.0 * ricker(since_zero, WAVELET_MHZ) + ringing * coupling

    for pipe in PIPES:
        radius = pipe.diameter_m / 2
        across = distance_to_segment(x, y, pipe.start, pipe.end)
        to_centre = np.sqrt(across**2 + (pipe.depth_m + radius) ** 2)
        distance = to_centre - radius
        arrival = TIME_ZERO_NS + 2 * distance / v
        size = np.sqrt(np.clip(pipe.diameter_m / 0.1, 0.3, 2.0))
        beam = ((pipe.depth_m + radius) / to_centre) ** 4   # the antenna radiates mostly downwards
        strength = 6 * pipe.reflectivity * size * beam * loss(2 * distance)
        data = data + strength * ricker(t - arrival, WAVELET_MHZ)

    depth = np.interp(x, [0, 8], LAYER_DEPTH_M) + 0.01 * rng.standard_normal(len(x)).cumsum() / np.sqrt(len(x))
    arrival = TIME_ZERO_NS + 2 * depth / v
    data = data + 6 * LAYER_REFLECTIVITY * loss(2 * depth) * ricker(t - arrival, WAVELET_MHZ)

    wow = 1.5 * np.exp(-np.clip(since_zero, 0, None) / 15.0) * (since_zero > 0)
    data = data + wow * (1 + 0.2 * rng.standard_normal(len(x)))
    data = data + NOISE * rng.standard_normal(data.shape)
    phase = rng.uniform(0, 2 * np.pi, len(x))
    data = data + INTERFERENCE_AMPLITUDE * np.sin(2 * np.pi * INTERFERENCE_MHZ / 1000 * t + phase)
    return data


def example_survey(seed=1):
    """All lines of the example as DT1 + HD files, with the survey geometry.

    Returns ``{"geometry": {...}, "lines": [{"name", "group", "files": {name: bytes}}]}``.
    """
    rng = np.random.default_rng(seed)
    lines = []
    for group, (n_lines, n_traces) in LINES.items():
        geometry = GEOMETRY[group]
        for i in range(n_lines):
            x, y = trace_positions(geometry, i, n_traces)
            data = simulate_line(x, y, rng) * COUNTS_PER_UNIT
            name = f"{'NS' if group == 'group_1' else 'EW'}{i:02d}"
            dx = geometry["trace_spacing_m"]
            lines.append({
                "name": name,
                "group": group,
                "files": {
                    f"{name}.DT1": dt1_bytes(data, DT_NS, dx),
                    f"{name}.HD": hd_text(n_traces, N_SAMPLES, DT_NS, dx, ANTENNA_MHZ,
                                          time_zero_ns=TIME_ZERO_NS, antenna_separation_m=0.23,
                                          title="the GPRo synthetic example").encode("ascii"),
                },
            })
    return {"geometry": GEOMETRY, "lines": lines}
