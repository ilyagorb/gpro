"""Look at a radargram's content: its frequency spectrum and amplitude decay."""

import numpy as np
from scipy.signal.windows import tukey


def amplitude_spectrum(data, dt_ns, n_fft=1024):
    """Average amplitude spectrum of all traces.

    Returns ``(frequency_mhz, amplitude)``. The traces are zero-padded to
    ``n_fft`` samples, which draws the spectrum more smoothly (it does not
    add detail: the true frequency resolution stays 1 / record length).

    Both ends of every trace are tapered smoothly to zero first. A record that
    starts or stops abruptly (e.g. right after time-zero correction) would
    otherwise spread false energy over all frequencies ("spectral leakage").
    """
    n_fft = max(n_fft, data.shape[0])
    centred = data - data.mean(axis=0)                     # remove each trace's DC offset
    tapered = centred * tukey(data.shape[0], alpha=0.2)[:, np.newaxis]
    amplitude = np.abs(np.fft.rfft(tapered, n=n_fft, axis=0)).mean(axis=1)
    frequency_mhz = np.fft.rfftfreq(n_fft, d=dt_ns) * 1000  # d in ns -> GHz -> MHz
    return frequency_mhz, amplitude


def mean_amplitude(data):
    """Mean absolute amplitude at every time sample, over all traces.

    Plotted against time this shows how fast the signal decays with depth,
    which is what a gain function has to make up for.
    """
    return np.abs(data).mean(axis=1)
