"""Where on the site was each trace recorded?

A group of parallel survey lines is described by a *geometry*:

    origin_x, origin_y   start of the first line (m)
    azimuth_deg          direction of travel, clockwise from +y (0 = +y, 90 = +x)
    trace_spacing_m      distance between traces along a line
    line_spacing_m       distance between neighbouring lines
    snake                True if every second line was recorded in reverse

Line ``i`` of the group lies ``i * line_spacing_m`` to the right of the first
line (seen in the direction of travel).
"""

import numpy as np


def line_directions(geometry):
    """Unit vectors (x, y) along the lines and across them, to the right."""
    azimuth = np.radians(geometry["azimuth_deg"])
    along = (np.sin(azimuth), np.cos(azimuth))
    across = (np.cos(azimuth), -np.sin(azimuth))
    return along, across


def trace_positions(geometry, line_index, n_traces):
    """x and y (m) of every trace of line number ``line_index`` in the group."""
    (ax, ay), (cx, cy) = line_directions(geometry)
    distance = np.arange(n_traces) * geometry["trace_spacing_m"]
    if geometry.get("snake") and line_index % 2 == 1:
        distance = distance[::-1]                       # recorded in the opposite direction
    offset = line_index * geometry["line_spacing_m"]
    x = geometry["origin_x"] + distance * ax + offset * cx
    y = geometry["origin_y"] + distance * ay + offset * cy
    return x, y


def pick_position(geometry, line_index, n_traces, trace, time_ns, velocity_m_ns):
    """Site position (x, y) and depth z (negative, m) of a pick on a radargram."""
    (ax, ay), (cx, cy) = line_directions(geometry)
    distance = trace * geometry["trace_spacing_m"]
    if geometry.get("snake") and line_index % 2 == 1:
        distance = (n_traces - 1) * geometry["trace_spacing_m"] - distance
    offset = line_index * geometry["line_spacing_m"]
    x = geometry["origin_x"] + distance * ax + offset * cx
    y = geometry["origin_y"] + distance * ay + offset * cy
    z = -velocity_m_ns * time_ns / 2                    # two-way time -> depth
    return float(x), float(y), float(z)
