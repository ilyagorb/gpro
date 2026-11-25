## Where does horizontal banding come from?

Some signals are the same on every trace, wherever the antenna is:

- the **direct wave** from transmitter to receiver;
- **antenna ringing**: the pulse bouncing inside the antenna, seen as a stack
  of horizontal stripes below the direct wave.

They form a *background* of horizontal bands that can hide weak reflections.

## How it works

Signals that are the same on every trace survive averaging over traces; local
reflections (pipes, stones) average out. So the average trace estimates the
background, and subtracting it removes it:

$$
y_i(t) = x_i(t) - \frac{1}{N}\sum_{j=1}^{N} x_j(t)
$$

for trace $i$ out of $N$ traces.

## Settings

- **Window = 0** subtracts one background for the whole line. Simple and strong.
- **Window = W traces** subtracts a running average over $W$ neighbouring
  traces. Use it when the background slowly changes along the line: when the
  surface changes, for example from grass to pavement, and the direct wave
  changes with it.
- **Median** instead of mean: one very strong local reflection does not leak
  into the background estimate.

## Watch out

Background removal cannot tell a background from a **flat reflector**:

- a horizontal soil layer or a water table;
- a pipe that runs **along** your survey line rather than across it - it
  produces a long flat reflection, not a hyperbola.

Both are (partly) removed. Compare the result with the raw radargram, and use a
window that is clearly longer than the flat features you want to keep. This is
one reason to survey in two directions.
