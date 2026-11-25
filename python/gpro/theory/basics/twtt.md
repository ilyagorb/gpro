## What is TWTT?

**TWTT** is the *two-way travel time*: the time the pulse needs to go down
from the antenna to a reflector **and back up** to the receiver. It is what a
GPR actually measures, in nanoseconds (ns). The one-way time is half of it:

$$
t_{one\text{-}way} = \frac{t_{TWTT}}{2}
$$

The vertical axis of a radargram is TWTT. Depth is derived from it with the
velocity: $d = v\,t/2$.

## The time window

Each trace records a fixed number of samples $N$, one every $\Delta t$. The
total recorded time is the **time window** (or TWTT window):

$$
T = N\,\Delta t
$$

For example, 512 samples at $\Delta t = 0.1$ ns give $T = 51.2$ ns.

## Sampling

The **sampling interval** $\Delta t$ is the time between two samples. Its
inverse is the sampling frequency:

$$
f_s = \frac{1}{\Delta t}
$$

The highest frequency the data can represent is the **Nyquist frequency**,
$f_s/2$. Anything above it folds back into lower frequencies (aliasing) and
cannot be removed afterwards.

GPR pulses are short and contain a wide range of frequencies, so a common guideline is to sample at
least **about 6 times the antenna centre frequency**. For a 500 MHz antenna
that is $f_s \ge 3$ GHz, so $\Delta t \le 0.33$ ns. Many systems sample
faster than this.

## Depth of view

The time window limits how deep you can see:

$$
d_{max} = \frac{v\,T}{2}
$$

With $v = 0.1$ m/ns and $T = 50$ ns, $d_{max} = 2.5$ m. Whether you see that
deep also depends on signal loss, but a window that is too short cuts off
deep reflections for certain.

## Choosing the window

Pick the window from the deepest target you care about. Estimate its two-way
time, $t = 2d/v$, then add a margin of about **30 %**:

$$
T \approx 1.3\,\frac{2\,d_{target}}{v}
$$

For a target at 2 m with $v = 0.1$ m/ns, $t = 40$ ns and $T \approx 52$ ns.
A longer window than needed records more noise and makes files bigger. If
the number of samples is fixed, it also makes $\Delta t$ larger. The window is
set at acquisition, so this is a field decision.

## Time zero

The first samples of a trace are recorded before the pulse enters the ground.
The first clear event is the **direct wave** (the pulse travelling straight
from transmitter to receiver). Time zero is the moment the pulse enters the
ground, and all times are counted from it.

If time zero is off by $\delta t$, every depth is off by $v\,\delta t/2$,
by the same amount for all targets. The time-zero correction step finds time
zero and cuts the samples before it. The info icon on the **Time-zero
correction** step in Process explains the methods.

## "TWTT, all lines" in GPRo

Each line has its window $T$ read from the file header, and GPRo computes
$\Delta t = T / N$ from it. The **TWTT, all lines** field sets the window for
every line at once and recomputes $\Delta t = T / N$, keeping the number of
samples.

Only change it when a header is wrong. A typical case is a SEG-Y file that
stores the sampling interval in picoseconds, so the time axis comes out 1000
times too long or too short.

Changing it changes the **time axis**, the **depth axis** (through
$d = vt/2$) and the **frequency axis** ($f_s$ and Nyquist change with
$\Delta t$). Filters set in MHz, such as a bandpass, then act on different
parts of the spectrum. Set it before you build the workflow, and check the
result against something you know: the window you chose in the field, or the
depth of a known feature.
