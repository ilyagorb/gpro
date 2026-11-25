/** Colormap lookup tables: 256 × [r,g,b]. */

export type ColormapName = "gray" | "seismic" | "viridis" | "bone";

function lerpStops(stops: [number, [number, number, number]][]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let a = stops[0], b = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (t >= stops[s][0] && t <= stops[s + 1][0]) { a = stops[s]; b = stops[s + 1]; break; }
    }
    const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(a[1][c] + f * (b[1][c] - a[1][c]));
  }
  return lut;
}

export const COLORMAPS: Record<ColormapName, Uint8Array> = {
  gray: lerpStops([[0, [0, 0, 0]], [1, [255, 255, 255]]]),
  bone: lerpStops([[0, [0, 0, 0]], [0.4, [80, 86, 120]], [0.75, [160, 188, 196]], [1, [255, 255, 255]]]),
  seismic: lerpStops([
    [0, [5, 10, 80]], [0.25, [40, 90, 220]], [0.5, [245, 245, 245]],
    [0.75, [220, 70, 40]], [1, [90, 5, 10]],
  ]),
  viridis: lerpStops([
    [0, [68, 1, 84]], [0.25, [59, 82, 139]], [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]], [1, [253, 231, 37]],
  ]),
};
