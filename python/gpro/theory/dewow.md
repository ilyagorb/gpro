## What is wow?

Right after the strong direct wave, the receiver electronics need a moment to
recover. Every trace therefore carries a slow, smooth drift of its baseline: a
low-frequency hump that the recorded pulse (the wavelet) rides on. This is called *wow*, after
the slow pitch wobble of old tape recorders.

## Why remove it?

- Gain amplifies the drift together with the signal, and at depth the drift
  swamps everything.
- The drift puts a lot of energy at very low frequencies, which distorts the
  spectrum you use to choose a bandpass filter.

## How it works

A running mean over a window of $W$ samples follows the slow drift but averages
the fast wavelet to (almost) zero. Subtracting it leaves the wavelet:

$$
\bar{x}[n] = \frac{1}{W}\sum_{k=-(W-1)/2}^{(W-1)/2} x[n+k], \qquad y[n] = x[n] - \bar{x}[n]
$$

$W$ is the **Window** setting (in ns) divided by the sample interval
$\Delta t$, and at least 3. The formula is for odd $W$. For even $W$ the
window has one more sample before $n$ than after it.

Subtracting a running mean is a simple **high-pass filter**: variations much
slower than the window are removed, variations much faster pass.

## Choosing the window

- **Too short:** the running mean starts following the wavelet itself and eats
  the signal.
- **Too long:** the drift is not removed.
- About **three periods** of the antenna frequency works well. The Window
  setting is in ns: window (ns) $\approx 3/f$ with $f$ in GHz. For a 500 MHz
  antenna: $3 / 0.5\ \text{GHz} = 6$ ns. If the measured spectrum peaks
  lower than the antenna label, use that peak.

## Dewow or background removal?

| | works along | removes |
|---|---|---|
| **Dewow** | time, each trace on its own | slow drift inside a trace |
| **Background removal** | distance, across traces | signal that all traces share |

They fix different problems and are usually both applied. Dewow comes first:
most other steps work better on a trace without drift.
