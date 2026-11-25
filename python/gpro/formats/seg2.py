"""SEG-2 (.sg2, .seg2): the seismic field format some GPR systems (US Radar) write.

Translated from RGPR's readSEG2.R (https://github.com/emanuelhuber/RGPR), copyright Emanuel Huber, GPL-2.0-or-later.
The layout follows the SEG-2 standard (1991).

File descriptor block (start of the file)::

    0-1    0x3A55 as a 16-bit number: the bytes are 55 3A (little-endian file)
           or 3A 55 (big-endian file) - this also tells the byte order
    2-3    revision number
    4-5    M, size of the trace pointer sub-block in bytes
    6-7    N, number of traces
    8-10   string terminator: size, 1st char, 2nd char
    11-13  line terminator: size, 1st char, 2nd char
    14-31  reserved
    32     N trace pointers, uint32 each (M bytes in total): file offset of
           every trace descriptor block
    32+M   free-format strings, each = uint16 length (counting these two bytes)
           + text such as "SAMPLE_INTERVAL 0.0005"; length 0 ends the list

Trace descriptor block (at each trace pointer)::

    0-1    0x4422
    2-3    block size in bytes (the samples start at pointer + block size)
    4-7    size of the sample data in bytes
    8-11   number of samples
    12     sample format: 1 = int16, 2 = int32, 3 = 20-bit float (SEG convention, see read_float20), 4 = float32, 5 = float64
    13-31  reserved
    32     free-format strings of this trace (same layout as above)
"""

import re
import struct

import numpy as np

from . import Format, data_file, register

FILE_ID = 0x3A55
TRACE_ID = 0x4422
SAMPLE_TYPES = {1: "i2", 2: "i4", 4: "f4", 5: "f8"}


def is_seg2(raw):
    """True when the bytes start with the SEG-2 signature (55 3A or 3A 55)."""
    return raw[:2] in (b"\x55\x3a", b"\x3a\x55")


def sniff(files):
    return is_seg2(data_file(files, FORMAT)[1])


def parse_strings(raw, start, end, endian):
    """The length-prefixed strings in raw[start:end] -> list of text lines."""
    strings, pos = [], start
    while pos + 2 <= end:
        length = struct.unpack_from(endian + "H", raw, pos)[0]
        if length < 2 or pos + length > end:
            break
        text = raw[pos + 2:pos + length].decode("latin-1").strip("\x00\r\n ")
        if text:
            strings.append(text)
        pos += length
    return strings


def strings_to_dict(strings):
    """["SAMPLE_INTERVAL 0.5", ...] -> {"SAMPLE_INTERVAL": "0.5", ...}."""
    result = {}
    for line in strings:
        key, _, value = line.partition(" ")
        result.setdefault(key, value.strip())
    return result


def read_float20(raw, offset, n_samples, endian):
    """SEG-2 "20-bit floating point" (format 3).

    Every 4 samples take 10 bytes: one 16-bit word holding four 4-bit exponents
    (lowest nibble = first sample), then four 16-bit one's-complement mantissas.
    Sample = mantissa * 2^exponent.
    """
    n_groups = -(-n_samples // 4)
    words = np.frombuffer(raw, dtype=endian + "i2", count=n_groups * 5, offset=offset).reshape(n_groups, 5)
    exponents = words[:, 0].view(endian + "u2").astype(np.int64)
    mantissas = words[:, 1:].astype(np.int64)
    mantissas = mantissas + (mantissas < 0)          # one's complement -> two's complement
    shifts = np.stack([(exponents >> (4 * k)) & 0xF for k in range(4)], axis=1)
    return (mantissas * 2.0 ** shifts).reshape(-1)[:n_samples]


def read_seg2_bytes(raw):
    """Parse a SEG-2 file -> (data[sample, trace], file strings dict, trace strings dict, notes)."""
    if raw[:2] == b"\x55\x3a":
        endian = "<"
    elif raw[:2] == b"\x3a\x55":
        endian = ">"
    else:
        raise ValueError("Not a SEG-2 file (it should start with the bytes 55 3A).")
    pointer_bytes, n_traces = struct.unpack_from(endian + "HH", raw, 4)
    if n_traces == 0:
        raise ValueError("The SEG-2 file has no traces.")
    pointers = struct.unpack_from(f"{endian}{n_traces}I", raw, 32)
    file_strings = parse_strings(raw, 32 + pointer_bytes, pointers[0], endian)

    notes, columns, trace_strings, first = [], [], [], None
    for number, pointer in enumerate(pointers):
        trace_id, block_size, _, n_samples, code = struct.unpack_from(endian + "HHIIB", raw, pointer)
        if trace_id != TRACE_ID:
            raise ValueError(f"Trace {number + 1} is damaged or not SEG-2.")
        if code != 3 and code not in SAMPLE_TYPES:
            raise ValueError(f"Unknown SEG-2 sample format code {code}.")
        if first is None:
            first = (n_samples, code)
            trace_strings = parse_strings(raw, pointer + 32, pointer + block_size, endian)
        if code == 3:
            samples = read_float20(raw, pointer + block_size, n_samples, endian)
        else:
            samples = np.frombuffer(raw, dtype=endian + SAMPLE_TYPES[code], count=n_samples,
                                    offset=pointer + block_size)
        columns.append(samples)

    n_samples = first[0]
    if any(len(c) != n_samples for c in columns):
        notes.append("Traces have different lengths: shorter ones were padded with zeros.")
    data = np.zeros((n_samples, n_traces), dtype=np.float32)
    for i, column in enumerate(columns):
        data[:len(column[:n_samples]), i] = column[:n_samples]
    header = {"byte_order": "little-endian" if endian == "<" else "big-endian",
              "revision": struct.unpack_from(endian + "H", raw, 2)[0],
              "sample_format_code": first[1]}
    return data, strings_to_dict(file_strings), strings_to_dict(trace_strings), header, notes


def sample_interval_ns(strings):
    """SAMPLE_INTERVAL in ns from the strings, plus a note when the unit was guessed.

    The standard says seconds (0.0005). US Radar files hold whole numbers, which
    RGPR reads as picoseconds (400 -> 0.4 ns). Returns (None, None) when missing.
    """
    for key, value in strings.items():
        if re.fullmatch(r"SAMPL\w*_INTERVAL", key):
            try:
                number = float(value.split()[0])
            except (IndexError, ValueError):
                return None, None
            if number >= 1:
                return number / 1000, f"{key} = {value} read as picoseconds."
            return number * 1e9, None
    return None, None


def trace_spacing_m(strings):
    """Distance between traces, from the interval named after the trigger mode.

    RGPR: ``TRIGGER_MODE DISTANCE`` is followed by a ``DISTANCE_INTERVAL <m>``
    string. Returns None when the file doesn't say.
    """
    mode = strings.get("TRIGGER_MODE")
    if mode:
        try:
            return float(strings.get(mode.split()[0].upper() + "_INTERVAL", "").split()[0])
        except (IndexError, ValueError):
            pass
    return None


def read_seg2(raw):
    """Bytes of a SEG-2 file -> (data, info); shared with the US Radar reader."""
    data, file_strings, trace_strings, header, notes = read_seg2_bytes(raw)
    strings = file_strings | trace_strings
    dt_ns, dt_note = sample_interval_ns(strings)
    if dt_note:
        notes.append(dt_note)
    info = {
        "dt_ns": dt_ns,
        "trace_spacing_m": trace_spacing_m(strings),
        "header": header | strings,
        "notes": notes,
    }
    return data, info


def read(files):
    return read_seg2(data_file(files, FORMAT)[1])


FORMAT = register(Format(
    key="seg2", label="SEG-2", extensions=(".sg2", ".seg2"), read=read, sniff=sniff,
    ported_from="RGPR",
))
