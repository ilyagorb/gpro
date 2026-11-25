## Frequencies in a radargram

A GPR antenna sends a short pulse containing a band of frequencies around its
centre frequency. Anything recorded outside that band is noise: low-frequency
drift, high-frequency electronic noise, radio signals. A **bandpass filter**
keeps the band and removes the rest.

## Look at the spectrum first

The frequency on the antenna label (e.g. "500 MHz") is a nominal value. In the
ground the pulse loses its high frequencies, so the spectrum you record is
usually centred **below** the nominal value, sometimes at only half of it.
Choose the band from the **measured spectrum**, not from the label on the
antenna.

When the file gives the antenna frequency, a new bandpass starts with the low
cut at half and the high cut at 1.5 times that frequency (otherwise at 100
and 800 MHz). Then move the cuts to fit the measured spectrum.

## The Butterworth filter

GPRo's bandpass is a Butterworth filter. It is as flat as possible inside
the band, so it does not distort the frequencies you keep. Outside the band it
rolls off smoothly. A low-pass filter keeps frequencies below a cut-off $f_c$.
For a low-pass of order $n$ (the order sets how steep the edge is):

$$
|H(f)|^2 = \frac{1}{1 + (f/f_c)^{2n}}
$$

The bandpass uses the same curve on both sides: the response falls off below
the low cut the way a low-pass falls off above its cut-off. One pass of the
filter leaves an amplitude of $1/\sqrt{2}$ (−3 dB) at each cut-off frequency.
With **zero phase** on, the filter runs twice, so the amplitude at the
cut-offs is $1/2$ (−6 dB) and the edges are twice as steep.

- **Higher order:** steeper edges, but more ringing (wiggles around strong
  reflections).
- **Lower order:** gentler edges, less ringing.

## Zero phase

A filter delays different frequencies by different amounts, which shifts and
distorts reflections. Running the filter forwards and then backwards over the
trace cancels the delay exactly (*zero phase*), so reflections stay at their
true time. Keep it on unless you have a reason not to.

## Limits

- The high cut must stay below the **Nyquist frequency**,
  $f_N = \frac{1}{2\,\Delta t}$: the highest frequency the sampling can
  represent.
- A very narrow band turns every reflection into a long ringing wiggle.
  Keep the band at least as wide as the centre frequency.
