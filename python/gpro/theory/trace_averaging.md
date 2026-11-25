## Why average neighbouring traces?

Random noise, such as electronic noise, is different on every trace, while a
reflection looks almost the same on neighbouring traces. Averaging $N$
neighbouring traces keeps the reflection and partly cancels the noise:

$$
y_i(t) = \frac{1}{N}\sum_{k=-(N-1)/2}^{(N-1)/2} x_{i+k}(t)
$$

The formula is for odd $N$. For even $N$ the window has one more trace
before trace $i$ than after it. $N = 1$ leaves the data unchanged.

For random noise the signal-to-noise ratio improves by about $\sqrt{N}$:
averaging 4 traces halves the noise.

## The price: lateral blur

The result is blurred along the line over $N$ times the trace spacing. With
5 cm trace spacing and $N = 5$, details narrower than 25 cm smear out. The steep tails of
a hyperbola suffer most.

## Tips

- Use the smallest $N$ that makes the image readable; 3 is often enough.
- The number of traces does not change: it is a *running* average.
- Many radars already stack (average) several recordings at each spot while
  measuring. This step averages neighbouring traces along the line instead.
