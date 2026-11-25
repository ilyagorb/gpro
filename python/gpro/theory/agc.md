## Automatic gain control

AGC divides every sample by the strength of the signal around it, measured as
the RMS amplitude (square the samples, average them, take the square root) in
a window of $W$ samples:

$$
\text{RMS}[n] = \sqrt{\frac{1}{W}\sum_{k=-(W-1)/2}^{(W-1)/2} x[n+k]^2}, \qquad
y[n] = \frac{x[n]}{\text{RMS}[n]}
$$

$W$ is the **Window** setting (in ns) divided by the sample interval
$\Delta t$, and at least 3. The formula is for odd $W$. For even $W$ the
window has one more sample before $n$ than after it.

Afterwards every part of the radargram is about equally bright, whether the
signal there was strong or weak.

## Good for

- **Seeing** weak, deep reflections without having to choose a gain rate, as exponential gain needs.
- Following a reflector along a line or across lines.

## Bad for

- **Comparing amplitudes.** A strong metal pipe and a weak plastic pipe end up
  equally bright, and noise in an empty region is boosted to the same level as
  real reflections. Do not use AGC data to judge material or reflection
  strength.
- Depth slices that compare amplitude between places.

## Choosing the window

- **Short window** (about two periods of the antenna frequency): very even image, but noise is
  boosted strongly and the image looks "flat".
- **Long window**: gentler, keeps more of the relative amplitude.

The Window setting is in ns. About four periods of the antenna frequency is a
reasonable start: $4 / 0.5\ \text{GHz} = 8$ ns for 500 MHz. If the measured
spectrum peaks lower than the antenna label, use that peak.
