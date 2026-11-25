"""GPR processing filters.

Every filter is an ordinary function::

    new_data = some_filter(data, ...settings...)

``data`` is a 2-D array indexed ``data[sample, trace]``: time runs down each
column, distance along each row. A filter never changes its input; it returns
a new array.

Settings are given in physical units (nanoseconds, MHz, metres). Filters that
need to convert them to samples or traces take the sample interval ``dt_ns``
and/or the trace spacing ``dx_m`` as arguments.

Use them in your own scripts or notebooks like this::

    from gpro import read_gpr
    from gpro.filters import dewow, bandpass

    data, info = read_gpr("LINE01.DT1")
    data = dewow(data, info["dt_ns"], window_ns=6)
    data = bandpass(data, info["dt_ns"], low_mhz=100, high_mhz=700)
"""

import numpy as np
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.signal import butter, filtfilt, hilbert, iirnotch, sosfilt, sosfiltfilt


# --------------------------------------------------------------------------
# Signal conditioning
# --------------------------------------------------------------------------

def dewow(data, dt_ns, window_ns=5.0):
    """Remove the slow drift ("wow") from every trace.

    A running mean along each trace follows the slow drift but averages out
    the fast radar wavelet. Subtracting it leaves only the wavelet.
    """
    window = max(3, round(window_ns / dt_ns))          # window length in samples
    drift = uniform_filter1d(data, size=window, axis=0, mode="nearest")
    return data - drift


def direct_wave_sample(data, method="peak", threshold_pct=10.0):
    """Find the sample of the direct wave: its strongest point or its start.

    The direct wave is the strongest early arrival, so it is the peak of the
    average envelope in the first half of the record (``method="peak"``).
    For ``method="onset"`` we walk back up from that peak until the envelope
    drops below ``threshold_pct`` of the peak: that is where the wave starts
    (the "first break").
    """
    centred = data - data.mean(axis=0)
    strength = np.abs(hilbert(centred, axis=0)).mean(axis=1)    # average envelope
    peak = int(np.argmax(strength[: len(strength) // 2]))
    if method == "peak":
        return peak
    threshold = strength[peak] * threshold_pct / 100
    onset = peak
    while onset > 0 and strength[onset - 1] >= threshold:
        onset -= 1
    return onset


def time_zero(data, dt_ns, method="peak", threshold_pct=10.0, time_zero_ns=0.0):
    """Shift time so that t = 0 is the moment the pulse enters the ground.

    ``method`` is "peak" (strongest point of the direct wave), "onset"
    (where the direct wave starts) or "manual" (use ``time_zero_ns``).
    The samples recorded before time zero are cut off, so the result is
    shorter than the input.
    """
    if method == "manual":
        start = round(time_zero_ns / dt_ns)
    else:
        start = direct_wave_sample(data, method, threshold_pct)
    start = min(max(start, 0), data.shape[0] - 2)
    return data[start:]


# --------------------------------------------------------------------------
# Noise removal
# --------------------------------------------------------------------------

def background_removal(data, window_traces=0, statistic="mean"):
    """Subtract the part of the signal that is the same on every trace.

    ``window_traces = 0`` subtracts one average trace for the whole line.
    A window of N traces subtracts a running average instead, which follows a
    background that slowly changes along the line.
    """
    n_traces = data.shape[1]
    average = np.median if statistic == "median" else np.mean
    if window_traces < 2 or window_traces >= n_traces:
        background = average(data, axis=1, keepdims=True)
    elif statistic == "median":
        background = median_filter(data, size=(1, int(window_traces)), mode="nearest")
    else:
        background = uniform_filter1d(data, size=int(window_traces), axis=1, mode="nearest")
    return data - background


def trace_averaging(data, n_traces=3):
    """Average every trace with its neighbours to reduce random noise.

    A running average over N traces lowers random noise by about sqrt(N),
    but also blurs the image along the line by N trace spacings.
    """
    if n_traces < 2:
        return data
    return uniform_filter1d(data, size=int(n_traces), axis=1, mode="nearest")


def bandpass(data, dt_ns, low_mhz=100.0, high_mhz=800.0, order=4, zero_phase=True):
    """Keep only frequencies between ``low_mhz`` and ``high_mhz``.

    A Butterworth filter: flat inside the band, rolling off outside it.
    ``zero_phase`` runs the filter forwards and then backwards, so the
    reflections do not shift in time.
    """
    sampling_mhz = 1000.0 / dt_ns                       # 1 / dt, in MHz when dt is in ns
    nyquist_mhz = sampling_mhz / 2
    if not 0 < low_mhz < high_mhz < nyquist_mhz:
        raise ValueError(f"Low cut must be below high cut, and high cut below {nyquist_mhz:.0f} MHz "
                         "(the highest frequency these samples can record).")
    sos = butter(int(order), [low_mhz, high_mhz], btype="bandpass", fs=sampling_mhz, output="sos")
    if zero_phase:
        return sosfiltfilt(sos, data, axis=0)
    return sosfilt(sos, data, axis=0)


def notch(data, dt_ns, frequency_mhz=100.0, quality=30.0):
    """Remove one narrow band of frequencies around ``frequency_mhz``.

    ``quality`` (Q) sets how narrow: the band where the amplitude is more
    than halved is about ``frequency_mhz / quality`` wide. The filter runs
    forwards and then backwards, so reflections do not shift in time.
    """
    sampling_mhz = 1000.0 / dt_ns
    if not 0 < frequency_mhz < sampling_mhz / 2:
        raise ValueError(f"The notch frequency must be between 0 and {sampling_mhz / 2:.0f} MHz.")
    b, a = iirnotch(frequency_mhz, quality, fs=sampling_mhz)
    return filtfilt(b, a, data, axis=0)


# --------------------------------------------------------------------------
# Resolution
# --------------------------------------------------------------------------

def spectral_whitening(data, stabilisation=0.1):
    """Deconvolution by spectral whitening: flatten the amplitude spectrum.

    Every frequency is divided by its own amplitude, so all frequencies end
    up equally strong. That shortens the wavelet and sharpens reflections.
    ``stabilisation`` (a fraction of the strongest frequency) keeps us from
    dividing by almost zero where there is no signal.
    """
    spectrum = np.fft.rfft(data, axis=0)
    amplitude = np.abs(spectrum)
    floor = stabilisation * amplitude.max(axis=0, keepdims=True)
    whitened = np.fft.irfft(spectrum / (amplitude + floor), n=data.shape[0], axis=0)
    return whitened * (np.std(data) / max(np.std(whitened), 1e-12))   # keep the overall level


# --------------------------------------------------------------------------
# Amplitude
# --------------------------------------------------------------------------

def exponential_gain(data, dt_ns, db_per_ns=0.5, max_db=60.0):
    """Boost late (deep) samples to make up for attenuation in the ground.

    The gain grows by ``db_per_ns`` decibels per nanosecond, up to ``max_db``.
    Relative amplitudes at the same time are preserved.
    """
    t = np.arange(data.shape[0]) * dt_ns
    gain_db = np.minimum(db_per_ns * t, max_db)
    gain = 10 ** (gain_db / 20)                          # decibels -> amplitude factor
    return data * gain[:, np.newaxis]


def agc(data, dt_ns, window_ns=10.0):
    """Automatic gain control: divide every sample by the local signal strength.

    The local strength is the RMS amplitude in a window around the sample.
    Afterwards weak and strong reflections look equally bright, so do not
    compare amplitudes after AGC.
    """
    window = max(3, round(window_ns / dt_ns))
    local_rms = np.sqrt(uniform_filter1d(data**2, size=window, axis=0, mode="nearest"))
    floor = 1e-3 * np.sqrt(np.mean(data**2))             # avoid dividing by (almost) zero
    return data / np.maximum(local_rms, floor)
