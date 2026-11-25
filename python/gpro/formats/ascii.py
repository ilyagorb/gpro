"""ASCII text radargrams (.txt / .csv), as exported by RGPR and many spreadsheets.

Two layouts are understood:

matrix   one row per sample, one column per trace. With axes, the first line
         holds the trace positions (m) and every following line starts with the
         time (ns). That first line has one number fewer than the others, as in
         RGPR::

             0.00   0.05   0.10          <- positions (m), n_traces numbers
             0.0    12.1   -3.4   8.0    <- time_ns, then n_traces amplitudes
             0.1    ...

xyz      one line per sample: ``position_m  time_ns  amplitude``.

Numbers may be separated by tabs, commas, semicolons or spaces.
"""

import re

import numpy as np

from . import Format, Option, data_file, register

DELIMITERS = {"tab": "\t", "comma": ",", "space": " "}
NUMBER = re.compile(r"^([-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?|nan)$", re.IGNORECASE)


# ------------------------------------------------------------------- reading

def split_line(line):
    """The fields of one text line, whatever the separator."""
    return [field for field in re.split(r"[\t,; ]+", line.strip()) if field]


def is_numeric_line(line):
    fields = split_line(line)
    return len(fields) >= 2 and all(NUMBER.match(f) for f in fields)


def sniff(files):
    """Plain numbers in at least two columns on the first lines."""
    _, raw = data_file(files, FORMAT)
    lines = raw[:4096].decode("latin-1").splitlines()
    lines = [ln for ln in lines if ln.strip()][:6]
    return len(lines) >= 2 and sum(is_numeric_line(ln) for ln in lines[:3]) >= 2


def next_numeric_line(text):
    """(first line of numbers, the text after it, number of lines skipped before it).
    Column names, comments and blank lines in front are skipped."""
    skipped = 0
    while text:
        line, _, rest = text.partition("\n")
        if is_numeric_line(line):
            return line, rest, skipped
        if line.strip():
            skipped += 1
        text = rest
    raise ValueError("No numbers found in the text file.")


def parse_numbers(text, chunk_chars=1_000_000):
    """All numbers in a text, as a flat array. Parsed in chunks ending at line
    breaks: numpy slows down on very long strings."""
    parts, start = [], 0
    while start < len(text):
        end = text.find("\n", start + chunk_chars)
        end = len(text) if end < 0 else end
        parts.append(np.fromstring(text[start:end], sep=" "))
        start = end + 1
    return np.concatenate(parts) if parts else np.zeros(0)


def read(files):
    _, raw = data_file(files, FORMAT)
    text = raw.decode("latin-1")
    first_line, text, skipped = next_numeric_line(text)
    second_line, _, _ = next_numeric_line(text)
    first_width, width = len(split_line(first_line)), len(split_line(second_line))
    # fromstring parses the whole body at once: much faster than line by line
    values = parse_numbers(text.replace(",", " ").replace(";", " "))
    if values.size % width:
        raise ValueError("The lines of the text file do not all have the same number of values.")
    table = values.reshape(-1, width)
    first_row = np.array([float(f) for f in split_line(first_line)])

    if first_width == width - 1:                         # matrix with axes
        layout = "matrix with time column and position row"
        positions_m, time_ns, data = first_row, table[:, 0], table[:, 1:]
    elif first_width == width:
        table = np.vstack([first_row, table])
        if width == 3 and looks_like_xyz(table):
            layout = "x, time, amplitude columns"
            positions_m, time_ns, data = grid_from_columns(table)
        else:
            layout = "matrix without axes"
            positions_m = time_ns = None
            data = table
    else:
        raise ValueError("The first line has a different number of values than the others.")

    info = {"dt_ns": None, "trace_spacing_m": None, "header": {"LAYOUT": layout}}
    if skipped:
        info["header"]["SKIPPED LINES"] = skipped
    notes = []
    if time_ns is not None and len(time_ns) > 1:
        info["dt_ns"] = float(np.median(np.diff(time_ns)))
        notes.append("Time column assumed to be in nanoseconds.")
    else:
        notes.append("No time column, so the sample interval is not in the file. "
                     "Set the time window in Setup after importing.")
    if positions_m is not None and len(positions_m) > 1:
        info["trace_spacing_m"] = float(np.median(np.diff(positions_m)))
        notes.append("Positions assumed to be in metres.")
    else:
        notes.append("No position row, so the trace spacing is not in the file. "
                     "Set it in Setup after importing.")
    info["notes"] = notes
    return data.astype(np.float32), info


def looks_like_xyz(table):
    """Three columns where position and time form a complete grid: every
    (position, time) pair occurs once."""
    n_positions = len(np.unique(table[:, 0]))
    n_times = len(np.unique(table[:, 1]))
    return n_positions * n_times == len(table) and max(n_positions, n_times) < len(table)


def grid_from_columns(table):
    """Turn position, time, amplitude lines (in any order) into a matrix."""
    positions_m, column = np.unique(table[:, 0], return_inverse=True)
    time_ns, row = np.unique(table[:, 1], return_inverse=True)
    data = np.zeros((len(time_ns), len(positions_m)))
    data[row, column] = table[:, 2]
    return positions_m, time_ns, data


# ------------------------------------------------------------------- writing

def axes(info, n_samples, n_traces):
    """Time (ns) and position (m) axes; counting from 0 in steps of 1 when
    dt or the trace spacing is unknown."""
    dt_ns = float(info.get("dt_ns") or 1.0)
    dx_m = float(info.get("trace_spacing_m") or 1.0)
    return np.arange(n_samples) * dt_ns, np.arange(n_traces) * dx_m


def format_numbers(values, digits=7):
    return [f"{v:.{digits}g}" for v in values.tolist()]


def axes_note(info):
    if info.get("dt_ns") and info.get("trace_spacing_m"):
        return None
    return "dt or trace spacing unknown: the time and position axes count samples and traces."


def write_matrix(data, info, stem, axes_in_file="yes", delimiter="tab"):
    n_samples, n_traces = data.shape
    sep = DELIMITERS[delimiter]
    time_ns, positions_m = axes(info, n_samples, n_traces)
    if axes_in_file == "yes":
        times = format_numbers(time_ns)
        lines = [sep.join(format_numbers(positions_m))]
        lines += [times[i] + sep + sep.join(format_numbers(data[i])) for i in range(n_samples)]
        note = axes_note(info)
    else:
        lines = [sep.join(format_numbers(data[i])) for i in range(n_samples)]
        note = "Without axes the file does not say dt or the trace spacing."
    ext = ".csv" if delimiter == "comma" else ".txt"
    return {stem + ext: ("\n".join(lines) + "\n").encode("ascii")}, [note]


def write_xyz(data, info, stem, extension="txt", delimiter="tab"):
    n_samples, n_traces = data.shape
    sep = DELIMITERS[delimiter]
    time_ns, positions_m = axes(info, n_samples, n_traces)
    times = format_numbers(time_ns)
    lines = []
    for j, position in enumerate(format_numbers(positions_m)):
        amplitudes = format_numbers(data[:, j])
        prefix = position + sep
        lines += [prefix + t + sep + a for t, a in zip(times, amplitudes)]
    return {f"{stem}.{extension}": ("\n".join(lines) + "\n").encode("ascii")}, [axes_note(info)]


FORMAT = register(Format(
    key="ascii", label="ASCII matrix", extensions=(".txt", ".csv"),
    read=read, sniff=sniff, write=write_matrix,
    options=(
        Option("axes_in_file", "Time column and position row", ("yes", "no"), "yes"),
        Option("delimiter", "Separator", ("tab", "comma", "space"), "tab"),
    ),
    note="Rows are samples, columns are traces; time in ns, positions in m.",
))

XYZ_FORMAT = register(Format(
    key="ascii_xyz", label="ASCII position, time, amplitude", extensions=(".txt", ".csv"),
    write=write_xyz,
    options=(
        Option("extension", "File type", ("txt", "csv"), "txt"),
        Option("delimiter", "Separator", ("tab", "comma", "space"), "tab"),
    ),
    note="One line per sample: position (m), time (ns), amplitude. GPRo reads these files as ASCII matrix.",
))
