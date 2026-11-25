"""Turn a processing workflow into a standalone Python script.

The script contains everything it needs - the file reader and the code of
every filter used - so it runs with just NumPy, SciPy and Matplotlib, and
you can read and change every step.
"""

import inspect
import textwrap

from . import readers
from .catalog import FILTERS

SCRIPT_IMPORTS = """\
import re
import struct
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.signal import butter, filtfilt, hilbert, iirnotch, sosfilt, sosfiltfilt
"""

READER_PARTS = [
    readers.read_gpr, readers.read_dt1, readers.parse_hd, readers._hd_number,
    "DT1_TRACE_HEADER_BYTES", "SEGY_TEXT_HEADER_BYTES", "SEGY_BINARY_HEADER_BYTES",
    "SEGY_TRACE_HEADER_BYTES", "SEGY_SAMPLE_FORMATS",
    readers.read_segy, readers.ibm_to_ieee, readers._segy_byte_order,
    readers._guess_sample_interval, readers._segy_trace_spacing, readers._decode_text_header,
    readers._read_bytes, readers._find_companion,
]


def workflow_script(steps, name="workflow", example_file="LINE01.DT1", generated_by="GPRo"):
    """Python source code that applies ``steps`` to a GPR file and plots the result."""
    enabled = [step for step in steps if step.get("enabled", True)]

    calls, definitions, seen = [], [], set()
    for number, step in enumerate(enabled, start=1):
        if step["filter"] == "custom":
            function_name = f"custom_step_{number}"
            code = step.get("code", "").replace("def process(", f"def {function_name}(", 1)
            definitions.append(f"# Custom step {number} (your own code)\n{code.strip()}")
            parameters = inspect.signature(_compile(code, function_name)).parameters
            arguments = [a for a in ("dt_ns", "dx_m") if a in parameters]
            label = "Custom step"
        else:
            spec = FILTERS[step["filter"]]
            function_name = spec.name
            for helper in spec.helpers + [spec.function]:
                if helper.__name__ not in seen:
                    seen.add(helper.__name__)
                    definitions.append(inspect.getsource(helper).strip())
            parameters = inspect.signature(spec.function).parameters
            arguments = [a for a in ("dt_ns", "dx_m") if a in parameters]
            settings = {**spec.defaults(), **step.get("params", {})}
            arguments += [f"{key}={value!r}" for key, value in settings.items() if key in parameters]
            label = spec.label
        calls.append(f"    # {number}. {label}\n    data = {function_name}(data, {', '.join(arguments)})")

    process_body = "\n".join(calls) if calls else "    pass  # no processing steps"
    filter_code = "\n\n\n".join(definitions) if definitions else "# (none)"
    reader_code = "\n\n\n".join(_source(part) for part in READER_PARTS)

    return f'''"""GPR processing workflow "{name}".

Exported from {generated_by}. The steps:
{_step_list(enabled)}
Run it on your own file:

    python {script_file_name(name)} {example_file}

Needs: numpy, scipy, matplotlib  (pip install numpy scipy matplotlib)
"""

{SCRIPT_IMPORTS}

def process(data, dt_ns, dx_m):
    """Apply the workflow to one radargram, data[sample, trace]."""
{process_body}
    return data


def main(path):
    data, info = read_gpr(path)
    dt_ns = info["dt_ns"]
    dx_m = info["trace_spacing_m"] or 0.05      # set your trace spacing if the file has none
    processed = process(data, dt_ns, dx_m)

    limit = np.percentile(np.abs(processed), 99)
    # sample s of trace k is drawn centred on (k * dx_m, s * dt_ns)
    extent = [-dx_m / 2, (processed.shape[1] - 0.5) * dx_m, (processed.shape[0] - 0.5) * dt_ns, -dt_ns / 2]
    plt.figure(figsize=(10, 4))
    plt.imshow(processed, cmap="gray", aspect="auto", extent=extent, vmin=-limit, vmax=limit)
    plt.xlabel("Distance (m)")
    plt.ylabel("Two-way time (ns)")
    plt.title(Path(path).name)
    plt.tight_layout()
    plt.show()


# ---------------------------------------------------------------------------
# Filters
# ---------------------------------------------------------------------------

{filter_code}


# ---------------------------------------------------------------------------
# File readers
# ---------------------------------------------------------------------------

{reader_code}


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "{example_file}")
'''


def _source(part):
    if isinstance(part, str):
        return f"{part} = {_constant(getattr(readers, part))}"
    return inspect.getsource(part).strip()


def _constant(value):
    if isinstance(value, dict):
        rows = "".join(f"    {key!r}: {item!r},\n" for key, item in value.items())
        return "{\n" + rows + "}"
    return repr(value)


def _compile(code, function_name):
    namespace = {}
    exec(compile(code, "<custom step>", "exec"), namespace)
    return namespace[function_name]


def _step_list(steps):
    if not steps:
        return "  (no steps)\n"
    lines = []
    for number, step in enumerate(steps, start=1):
        if step["filter"] == "custom":
            lines.append(f"  {number}. Custom step")
        else:
            spec = FILTERS[step["filter"]]
            settings = {**spec.defaults(), **step.get("params", {})}
            shown = ", ".join(f"{k}={v}" for k, v in settings.items())
            lines.append(textwrap.fill(f"{number}. {spec.label} ({shown})" if shown else f"{number}. {spec.label}",
                                       width=76, initial_indent="  ", subsequent_indent="     "))
    return "\n".join(lines) + "\n"


def script_file_name(name):
    """A safe file name for the exported script, e.g. "My workflow" -> "my_workflow.py"."""
    safe = "".join(c if c.isalnum() else "_" for c in name.lower()).strip("_")
    return f"{safe or 'workflow'}.py"
