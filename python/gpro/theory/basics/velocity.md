## What is the radar velocity?

A GPR measures **time**: how long a pulse takes to travel down to a reflector
and back. To turn that time into a depth you need the speed of the pulse in
the ground. This is the *radar wave velocity* $v$, in metres per nanosecond
(m/ns).

In air the pulse travels at the speed of light, $c \approx 0.2998$ m/ns. In
ground materials it is always slower, typically between 0.05 and 0.15 m/ns.

## Velocity and permittivity

For a low-loss, non-magnetic material (most dry or moderately wet soils,
rock, concrete) the velocity depends on one property, the **relative
permittivity** $\varepsilon_r$ (also called the dielectric constant):

$$
v = \frac{c}{\sqrt{\varepsilon_r}}
$$

Water has a very high permittivity (about 80), so **moisture is the main
reason velocity changes** from place to place. Wet ground is slow, dry ground
is fast.

In very conductive ground (wet clay, salt water) the loss is large and this
formula is only approximate.

## Typical values

These are typical ranges, not values to rely on. Real soil can sit outside
them.

| material | $\varepsilon_r$ | $v$ (m/ns) |
|---|---|---|
| air | 1 | 0.30 |
| fresh water | 80 | 0.034 |
| dry sand | 3 to 5 | 0.13 to 0.17 |
| wet sand | 20 to 30 | 0.055 to 0.067 |
| silt | 5 to 30 | 0.055 to 0.13 |
| clay | 5 to 40 | 0.047 to 0.13 |
| shale | 5 to 15 | 0.077 to 0.13 |
| granite | 4 to 6 | 0.12 to 0.15 |
| limestone | 4 to 8 | 0.11 to 0.15 |
| ice | 3 to 4 | 0.15 to 0.17 |
| asphalt | 5 to 7 | 0.11 to 0.13 |
| concrete | 8 to 20 | 0.067 to 0.11 |

The $\varepsilon_r$ ranges for soil, rock, water and ice are from Davis and
Annan (1989), Table 1
([doi:10.1111/j.1365-2478.1989.tb02221.x](https://doi.org/10.1111/j.1365-2478.1989.tb02221.x)).
Asphalt and concrete are from the TxDOT Pavement Manual, Table 4-1
([section 4.5](https://www.txdot.gov/manuals/mnt/pdm/pavement_evaluation/non_destruct_eval_p_struct_prop-i1004628/_aircoupled_ground_penetrating_radar_gpr-i1004926.html)).
New concrete is wet and sits at the slow end. The velocities are computed
from $\varepsilon_r$ with the formula above.

For mixed, moderately damp soil, $\varepsilon_r \approx 9$ and
$v \approx 0.1$ m/ns is a common starting value. Fit hyperbolas to get the
value for your site.

## From time to depth

A reflector at depth $d$ is reached after a two-way travel time $t$ (down and
back), so

$$
d = \frac{v\,t}{2}
$$

In most antennas the transmitter and receiver sit a small distance $a$ apart. The
pulse then travels a slanted path each way, and the exact depth is

$$
d = \frac{1}{2}\sqrt{v^2 t^2 - a^2}
$$

For shallow targets and wide antenna spacing this matters. For deep targets
the difference is small, and the first formula is enough.

## How to find the velocity

**Hyperbola fitting.** A point target (pipe, boulder) shows up as a
hyperbola, because the pulse reaches it along a longer path when the antenna
is to the side. With the antenna at position $x$ and the target at horizontal
position $x_0$ and depth $d$:

$$
t(x) = \frac{2}{v}\sqrt{d^2 + (x - x_0)^2}
$$

The shape of the hyperbola depends on $v$: a fast velocity gives a wide, flat
hyperbola, a slow velocity gives a narrow, steep one. Adjust $v$ until the
curve follows the reflection. This works best on isolated, small targets, and
the velocity you get is an average from the surface down to the target.

In GPRo, the **Fit** button next to the velocity opens your radargrams with
the workflow from Process applied. Click the top of a hyperbola to place a
curve, then drag one of its tails until the curve follows the reflection.
Fit as many as you can find, on several lines, and use their mean. For a
correct fit:

- Apply **time-zero correction** first. The formula counts time from the
  ground surface. Without it the apex time is too late and the velocity is
  wrong.
- Set the **trace spacing** in the survey geometry correctly. The width of
  the hyperbola is read in metres, so a wrong spacing gives a wrong velocity.
- Skip echoes with a flat top. They come from wide objects, and the curve of
  a small target does not fit them.

**A target at known depth.** If you know the depth $d$ of a pipe, a wall or
the bottom of a trench, read its time $t$ and compute $v = 2d/t$. Digging a
test pit is the most reliable check.

**CMP or WARR survey.** You need a transmitter and receiver that can be
moved apart. Move them apart step by step around a fixed centre point (CMP,
common midpoint), or keep one fixed and move the other (WARR, wide-angle
reflection and refraction). At each step, record the reflection time and the
distance between the antennas (the offset). The reflection time follows a
hyperbola against offset, and its fit gives the velocity directly. This needs
more fieldwork, but does not depend on a point target.

## Velocity error means depth error

Depth is proportional to velocity, so a velocity error gives the **same
relative depth error**. If $v$ is 10 % too high, every depth is 10 % too
deep. A pipe at 1.5 m can be reported at 1.65 m. State the velocity next to
every depth you report.

## One value per project

Velocity changes with moisture, and moisture changes with depth and across
the site. GPRo uses **one velocity per project**. It is an average, so
shallow depths in dry topsoil and depths below the water table will both be
a little off. If your site differs a lot from one end to the other, process
the parts as separate projects.
