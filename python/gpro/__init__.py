"""gpro - process ground-penetrating radar data with NumPy and SciPy.

    from gpro import read_gpr, run_workflow
    from gpro.filters import dewow, bandpass

    data, info = read_gpr("LINE01.DT1")          # data[sample, trace]
    data = dewow(data, info["dt_ns"], window_ns=6)

Modules:

    readers    read DT1 + HD and SEG-Y files
    formats    read and write the other GPR file formats (GSSI, MALA, ...)
    writers    write DT1 + HD files
    filters    the processing filters (plain functions)
    catalog    how the app shows each filter: labels, setting ranges, theory
    pipeline   run a list of steps (a workflow)
    analysis   spectrum and amplitude decay
    geometry   trace and pick positions on the site
    synthetic  a synthetic survey with buried pipes, used by the tests
    script     export a workflow as a standalone Python script
"""

from .pipeline import run_workflow
from .readers import read_dt1, read_gpr, read_segy

__version__ = "0.1.0"
__all__ = ["read_gpr", "read_dt1", "read_segy", "run_workflow"]
