## Narrowband interference

GPR antennas also pick up radio transmitters. Because a transmitter sends one
fixed frequency all the time, it shows up as:

- a **sharp spike** in the spectrum;
- **fine diagonal or wavy stripes** across the radargram, often most visible
  at depth after gain.

Typical sources in the GPR band: FM radio (88–108 MHz), digital TV
(470–790 MHz), mobile networks (700–960 MHz, 1.8 GHz) and Wi-Fi (2.4 GHz).

## The notch filter

A notch filter removes a narrow band around one frequency $f_0$ and leaves
the rest alone. Its width is set by the quality factor $Q$:

$$
\text{bandwidth} \approx \frac{f_0}{Q}
$$

This is the width of the band in which the amplitude is cut to less than
half (−6 dB). The filter runs forwards and backwards, so it does not shift
reflections in time.

| Q | removed band around 600 MHz |
|---|---|
| 5 | about 120 MHz: a wide bite out of the signal |
| 30 | about 20 MHz |
| 100 | about 6 MHz: surgical |

A high $Q$ removes the interference and very little signal. Lower $Q$ only if
the interference is spread over a wider band.

## Finding the frequency

Look for it in the spectrum. A real GPR signal is broad and smooth; a narrow
spike standing well above its surroundings is interference.

If the interference lies inside the radar band, a notch is the only clean way
to remove it: a bandpass would have to throw away part of the band.
