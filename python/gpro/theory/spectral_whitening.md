This filter does spectral whitening, a simple form of deconvolution. In
Process it is listed as **Spectral deconvolution**.

## The convolution model

A trace can be modelled as the radar pulse (the *wavelet* $w$) smeared over
the ground's *reflectivity* $r$, plus noise $n$:

$$
x(t) = w(t) * r(t) + n(t)
$$

Here $*$ means convolution: a copy of the wavelet is placed at every spike of
$r$, scaled by that spike, and the copies are added up.

The reflectivity is a series of sharp spikes, one per interface. Because the
wavelet has a length, every spike becomes a wavelet-shaped wiggle, and
interfaces closer together than about a quarter of a wavelength merge into
one reflection.

## Deconvolution

Deconvolution tries to undo the smearing by $w$, to get sharper reflections
and better vertical resolution. If you split the trace into its frequencies,
the smearing becomes a multiplication: $X(f) = W(f)\,R(f)$. Dividing by
$W(f)$ undoes it.

## Spectral whitening

We do not know $W(f)$. But the reflections are roughly equally strong at all
frequencies, so the shape of the trace's spectrum $|X(f)|$ comes mostly from
the wavelet. Spectral whitening divides every frequency by its own
amplitude, so that all frequencies end up equally strong ("white"):

$$
Y(f) = \frac{X(f)}{|X(f)| + \varepsilon}, \qquad \varepsilon = \text{stabilisation} \times \max_f |X(f)|
$$

Only the strength of each frequency changes. Reflections stay at the same time.

## The stabilisation $\varepsilon$

Where the spectrum is close to zero there is no signal, only noise. Dividing
by almost zero would boost that noise enormously. $\varepsilon$ limits the
boost:

- **small** $\varepsilon$ (0.01): strong whitening, sharp but noisy;
- **large** $\varepsilon$ (0.5): gentle, close to the original.

## Use with care

- Whitening also boosts frequencies outside the radar band, where there is only
  noise. **Put a bandpass filter after it** to remove that noise again.
- It changes relative amplitudes, so do not compare reflection strengths
  afterwards.
