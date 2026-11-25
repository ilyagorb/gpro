"""gprMax output (.out): the HDF5 file written by the gprMax FDTD simulator.

Layout (gprMax user guide, "Output file"):

    root attributes   Title, Iterations, dt (s), dx_dy_dz (m), nrx, nsrc,
                      srcsteps (m), rxsteps (m), gprMax (version)
    /rxs/rx1          attributes Name, Position (x, y, z in m)
        Ex Ey Ez Hx Hy Hz Ix Iy Iz     the recorded fields

For a single model each dataset is a 1-D trace of length Iterations. A B-scan
made with ``python -m tools.outputfiles_merge`` stores them as
(Iterations, n_traces) arrays, which is the data[sample, trace] layout.

Simulated time starts at 0, but the source waveform is delayed, so the file
does not give a time zero.
The first receiver and the Ez component are read; other receivers and
components are listed in the notes.
"""

import io

import numpy as np

from . import Format, data_file, register

SECONDS_TO_NS = 1e9
COMPONENT_ORDER = ("Ez", "Ex", "Ey", "Hz", "Hx", "Hy", "Iz", "Ix", "Iy")


def receiver_number(name):
    digits = "".join(c for c in name if c.isdigit())
    return int(digits) if digits else 0


def read(files):
    import h5py                       # loaded on demand (Pyodide package)

    _, raw = data_file(files, FORMAT)
    with h5py.File(io.BytesIO(raw), "r") as out:
        if "rxs" not in out:
            raise ValueError("No receivers (/rxs) in this HDF5 file: is it a gprMax output file?")
        receivers = sorted(out["rxs"], key=receiver_number)
        receiver = out["rxs"][receivers[0]]
        components = [c for c in COMPONENT_ORDER if c in receiver]
        if not components:
            raise ValueError("The first receiver has no field components.")
        component = components[0]
        values = np.asarray(receiver[component], dtype=np.float32)
        data = values.reshape(-1, 1) if values.ndim == 1 else values

        attrs = dict(out.attrs)
        dt_s = float(attrs["dt"])
        steps = np.asarray(attrs.get("srcsteps", [0, 0, 0]), dtype=float)
        rx_steps = np.asarray(attrs.get("rxsteps", [0, 0, 0]), dtype=float)
        step = steps if np.any(steps) else rx_steps
        spacing = float(np.linalg.norm(step)) or None
        position = np.asarray(receiver.attrs.get("Position", [0, 0, 0]), dtype=float)
        header = {"Title": attrs.get("Title"), "Iterations": attrs.get("Iterations"),
                  "dx_dy_dz": attrs.get("dx_dy_dz"), "srcsteps": steps.tolist(),
                  "rxsteps": rx_steps.tolist(), "Component": component, "Receiver": receivers[0]}
        header = {k: _plain(v) for k, v in header.items() if v is not None}

    notes = [f"Read receiver {receivers[0]}, component {component}."]
    if len(receivers) > 1:
        notes.append(f"Other receivers not read: {', '.join(receivers[1:])}.")
    if len(components) > 1:
        notes.append(f"Other components not read: {', '.join(components[1:])}.")
    if spacing is None:
        notes.append("The model has no source or receiver steps: the trace spacing is unknown.")
    info = {"dt_ns": dt_s * SECONDS_TO_NS, "trace_spacing_m": spacing, "time_zero_ns": None,
            "header": header, "notes": notes}
    if spacing is not None:
        info["positions"] = position + np.arange(data.shape[1])[:, None] * step
    return data, info


def _plain(value):
    """Attribute values as plain text / numbers for the header display."""
    if isinstance(value, bytes):
        return value.decode("latin-1")
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, np.generic):
        return value.item()
    return value


FORMAT = register(Format(
    key="gprmax", label="gprMax output", extensions=(".out",),
    read=read, packages=("h5py",),
    note="Simulation output (HDF5). Reads the first receiver, Ez component.",
))
