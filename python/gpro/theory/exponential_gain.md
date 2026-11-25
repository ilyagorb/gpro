## Why deep signals are weak

Two effects weaken a reflection the deeper it comes from:

1. **Spreading**: the energy spreads over an ever larger wavefront.
2. **Attenuation**: the soil absorbs energy, much more so when it is wet,
   salty or clayey (electrically conductive).

Attenuation is exponential: every metre of travel costs the same number of
decibels, $\alpha$ dB/m. A reflection from depth $d$ travels $2d$, and
$t = 2d/v$, so in time

$$
\text{loss (dB)} = \alpha \cdot 2d = \alpha\, v\, t
$$

## The gain function

Exponential gain makes up for the attenuation with a gain that grows by $g$ dB per nanosecond:

$$
G(t) = 10^{\,\min(g\,t,\ G_{\max}) / 20}, \qquad y(t) = G(t)\,x(t)
$$

Decibels relate to amplitude as $\text{dB} = 20 \log_{10}(A_2/A_1)$: about 6 dB
doubles the amplitude, 20 dB multiplies it by 10.

## Settings

- **Gain rate $g$**: from the formula above, $g \approx \alpha v$. Dry sand
  ($\alpha \approx 1$ dB/m, $v = 0.15$ m/ns) needs very little, about
  0.15 dB/ns. Wet clay ($\alpha \approx 10$ dB/m, $v = 0.07$ m/ns) needs much
  more, about 0.7 dB/ns. Increase it until
  deep reflections are as visible as shallow ones.
- **Maximum gain $G_{\max}$**: beyond some depth there is only noise.
  Capping the gain stops that noise from being blown up.

## Why use it instead of AGC?

AGC (automatic gain control, a separate filter) sets the gain from the signal
itself, part by part. Exponential gain depends only on time, the same for every trace. Reflections at the
same depth keep their **relative strength**, so you can still compare them,
e.g. a metal pipe (strong) against a plastic one (weak).
