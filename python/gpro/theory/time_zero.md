## What is time zero?

The radar starts recording a little before the pulse leaves the antenna, and
cables and electronics add their own delay. So the first samples of every trace
are "before the start". *Time zero* is the moment the pulse actually enters the
ground. Every depth is measured from it:

$$
d = \frac{v\,t}{2}
$$

where $t$ is the two-way travel time **after time zero**.

## Why it matters

An error $\delta t$ in time zero shifts every depth by

$$
\delta d = \frac{v\,\delta t}{2}
$$

With $v = 0.1$ m/ns, a 1 ns error is a 5 cm depth error, for every target.

## Where is time zero?

The **direct wave** (the pulse travelling straight from transmitter to
receiver along the surface) is the first strong, flat event at the top of the
radargram. Time zero is tied to it, but there is more than one convention:

| method | time zero at | |
|---|---|---|
| **peak** | the strongest point of the direct wave | consistent if you pick reflections at their strongest point |
| **onset** | where the direct wave first rises (the *first break*) | consistent if you pick the first arrival of reflections |
| **manual** | a time you type in | e.g. a value from the file header |

The most important rule: **pick time zero the same way you pick reflections.**
If you click on the brightest part of a hyperbola, set time zero at the
brightest part of the direct wave.

> The direct wave travels the antenna separation $a$ through air, so strictly
> it arrives $a/c$ after the pulse left (0.23 m → 0.8 ns). With time zero at
> the direct wave, all depths come out slightly too shallow, by about
> $v\,a/(2c)$. With $v = 0.1$ m/ns and $a = 0.23$ m that is about 4 cm. This
> is usually ignored.

## Set it before you pick

A pick stores its time on the processed radargram, counted from time zero.
If you change the time-zero step afterwards, the depths of the picks you
already made change with it. Without a time-zero step, depths are measured
from the top of the record and come out too deep.

## What this step does

GPRo finds one time zero for the whole line, from the average of all its
traces, and cuts the same number of samples from every trace. The samples
before time zero are **cut off**, so the processed radargram is shorter than
the raw one. Filters later in the workflow never see the empty
"pre-trigger" part.
