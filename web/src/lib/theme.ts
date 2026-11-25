/** Colours for canvas and SVG drawing — the same palette as the CSS tokens. */
export const T = {
  bg: "#0d0c0a",
  well: "#090807",
  panel: "#14120f",
  raised: "#1a1713",
  line: "#2e2921",
  lineSoft: "#2e292155",
  faint: "#6c6457",
  muted: "#a1978a",
  soft: "#cdc4b5",
  ink: "#ece6da",
  accent: "#e8a33d",
  accentHi: "#f4ba58",
  ember: "#dd6d32",
  /** curves: raw / before vs processed / after */
  raw: "#a08f76",
  processed: "#e8a33d",
  /** a filter's response curve */
  response: "#f1e3c2",
  /** picks that belong to no utility: magenta appears in none of the colormaps */
  pick: "#ff2fd0",
  /** dark outline drawn under picks and utility lines on radargrams */
  markerHalo: "rgba(0, 0, 0, 0.85)",
  crosshair: "#f1e3c255",
};

export const GROUP_COLORS: Record<string, string> = { group_1: "#e8a33d", group_2: "#dd6d32" };

/** Colours given to new utilities, in turn. */
export const UTILITY_COLORS = [
  // no magenta (that is an unassigned pick) and no near-white
  "#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231",
  "#911eb4", "#46f0f0", "#bcf60c", "#fabebe", "#008080",
  "#e6beff", "#9a6324", "#800000", "#aaffc3", "#808000",
];
