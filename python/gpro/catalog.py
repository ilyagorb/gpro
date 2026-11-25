"""The filters offered by the GPRo app, and how their settings look.

The filters themselves are plain functions in :mod:`gpro.filters`. This module
only *describes* them for the app: a label, their place in a standard
processing flow, the range of every setting and a theory page
(``theory/<function name>.md``). Default values are read from the function
signature, so they cannot disagree with the code.

To add a filter:

1. write the function in ``filters.py``;
2. add a ``FilterSpec`` for it to ``FILTERS`` below;
3. write ``theory/<function name>.md``.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from . import filters


@dataclass
class Setting:
    name: str                      # argument name in the filter function
    label: str
    kind: str = "number"           # "number", "choice" or "switch"
    minimum: float | None = None
    maximum: float | None = None
    step: float | None = None
    unit: str = ""
    choices: tuple = ()
    help: str = ""
    show_if: dict | None = None    # only show while another setting has this value
    maximum_from: str | None = None  # upper limit taken from the data, e.g. "nyquist_mhz"
    default_from: str | None = None  # per-line value that replaces the default, if known


@dataclass
class FilterSpec:
    function: Callable
    label: str
    order: int                     # position in a standard processing flow
    summary: str
    settings: list = field(default_factory=list)
    helpers: list = field(default_factory=list)   # functions it calls, shown with its code

    @property
    def name(self):
        return self.function.__name__

    def defaults(self):
        signature = inspect.signature(self.function)
        return {s.name: signature.parameters[s.name].default for s in self.settings}

    def theory(self):
        path = Path(__file__).parent / "theory" / f"{self.name}.md"
        return path.read_text(encoding="utf-8") if path.exists() else ""


FILTERS = {spec.name: spec for spec in [
    FilterSpec(
        filters.dewow, "Dewow", 10,
        "Removes slow baseline drift from each trace.",
        settings=[
            Setting("window_ns", "Window", minimum=0.5, maximum=50, step=0.5, unit="ns"),
        ],
    ),
    FilterSpec(
        filters.time_zero, "Time-zero correction", 20,
        "Sets time zero at the first strong arrival (the direct wave) and cuts the samples before it.",
        settings=[
            Setting("method", "Time zero at", kind="choice", choices=("peak", "onset", "manual")),
            Setting("threshold_pct", "Onset threshold", minimum=1, maximum=50, step=1, unit="%",
                    show_if={"method": "onset"}),
            Setting("time_zero_ns", "Time zero", minimum=0, maximum=200, step=0.1, unit="ns",
                    show_if={"method": "manual"}, default_from="time_zero_ns"),
        ],
        helpers=[filters.direct_wave_sample],
    ),
    FilterSpec(
        filters.trace_averaging, "Trace averaging", 30,
        "Averages neighbouring traces to reduce random noise.",
        settings=[
            Setting("n_traces", "Traces", minimum=1, maximum=21, step=1),
        ],
    ),
    FilterSpec(
        filters.background_removal, "Background removal", 40,
        "Subtracts what all traces share: horizontal banding and ringing.",
        settings=[
            Setting("window_traces", "Window", minimum=0, maximum=501, step=1, unit="traces",
                    help="0 uses the whole line"),
            Setting("statistic", "Average", kind="choice", choices=("mean", "median")),
        ],
    ),
    FilterSpec(
        filters.spectral_whitening, "Spectral deconvolution", 50,
        "Flattens the spectrum to sharpen reflections.",
        settings=[
            Setting("stabilisation", "Stabilisation", minimum=0.001, maximum=1, step=0.001,
                    help="Higher is gentler and boosts less noise."),
        ],
    ),
    FilterSpec(
        filters.bandpass, "Bandpass filter", 60,
        "Keeps the antenna's frequency band and removes noise outside it.",
        settings=[
            Setting("low_mhz", "Low cut", minimum=1, step=1, unit="MHz",
                    maximum_from="nyquist_mhz", default_from="bandpass_low_mhz"),
            Setting("high_mhz", "High cut", minimum=1, step=1, unit="MHz",
                    maximum_from="nyquist_mhz", default_from="bandpass_high_mhz"),
            Setting("order", "Order", minimum=1, maximum=10, step=1),
            Setting("zero_phase", "Zero phase", kind="switch"),
        ],
    ),
    FilterSpec(
        filters.notch, "Notch filter", 70,
        "Removes one narrow frequency band, such as radio interference.",
        settings=[
            Setting("frequency_mhz", "Frequency", minimum=1, step=0.5, unit="MHz",
                    maximum_from="nyquist_mhz"),
            Setting("quality", "Q", minimum=1, maximum=200, step=1,
                    help="Higher Q removes a narrower band of frequencies."),
        ],
    ),
    FilterSpec(
        filters.exponential_gain, "Exponential gain", 80,
        "Gain that grows with time to offset attenuation.",
        settings=[
            Setting("db_per_ns", "Gain rate", minimum=0, maximum=5, step=0.05, unit="dB/ns"),
            Setting("max_db", "Maximum gain", minimum=0, maximum=120, step=1, unit="dB"),
        ],
    ),
    FilterSpec(
        filters.agc, "AGC", 85,
        "Automatic gain control. Divides each sample by the local RMS amplitude.",
        settings=[
            Setting("window_ns", "Window", minimum=1, maximum=100, step=0.5, unit="ns"),
        ],
    ),
]}


def describe(spec):
    """Everything the app needs to show one filter, as plain data."""
    source = inspect.getsource(spec.function)
    helpers = [inspect.getsource(helper) for helper in spec.helpers]
    parameters = inspect.signature(spec.function).parameters
    return {
        "name": spec.name,
        "label": spec.label,
        "order": spec.order,
        "summary": spec.summary,
        "theory": spec.theory(),
        "code": "\n\n".join(helpers + [source]),
        "context_args": [a for a in ("dt_ns", "dx_m") if a in parameters],
        "settings": [
            {**setting.__dict__, "default": spec.defaults()[setting.name]}
            for setting in spec.settings
        ],
    }
