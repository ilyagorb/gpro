"""Run a processing workflow: a list of steps applied one after the other.

A step is a dict::

    {"filter": "bandpass", "params": {"low_mhz": 100, "high_mhz": 700}, "enabled": True}

or a *custom step* with your own Python code::

    {"filter": "custom", "code": "def process(data, dt_ns):\\n    return data * 2"}

The custom code must define a function ``process`` that takes ``data`` and
returns the new data. It may also ask for ``dt_ns`` and/or ``dx_m``.
"""

import inspect

import numpy as np

from .catalog import FILTERS

CONTEXT_ARGS = ("dt_ns", "dx_m")


def run_workflow(data, steps, dt_ns, dx_m):
    """Apply every enabled step in order and return the result."""
    for step in steps:
        if step.get("enabled", True):
            data = apply_step(data, step, dt_ns, dx_m)
    return data


def apply_step(data, step, dt_ns, dx_m):
    if step["filter"] == "custom":
        function = custom_function(step.get("code", ""))
        settings = {}
    else:
        function = FILTERS[step["filter"]].function
        settings = dict(step.get("params", {}))
    accepted = inspect.signature(function).parameters
    context = {"dt_ns": dt_ns, "dx_m": dx_m}
    arguments = {k: v for k, v in {**settings, **context}.items() if k in accepted}
    result = np.asarray(function(data, **arguments), dtype=np.float32)
    if result.ndim != 2:
        name = "custom step" if step["filter"] == "custom" else f"'{step['filter']}' step"
        raise ValueError(f"The {name} returned a {result.ndim}-D array. "
                         "It must return a 2-D array (samples × traces).")
    return result


def custom_function(code):
    """Turn the code of a custom step into the ``process`` function it defines."""
    namespace = {"np": np, "numpy": np}
    exec(compile(code, "<custom step>", "exec"), namespace)
    process = namespace.get("process")
    if not callable(process):
        raise ValueError("A custom step must define a function: def process(data, dt_ns, dx_m): ...")
    return process
