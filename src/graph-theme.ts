// One hue per lane so crossing lines stay readable; each falls back to a colour
// that works on light and dark panels, and a theme can override the variables.
// Shared by the legacy per-row gutter and the single graph canvas so both draw
// the same palette.
export const LANE_COLORS = [
  "var(--gs-lane-0, #2563eb)",
  "var(--gs-lane-1, #0d9488)",
  "var(--gs-lane-2, #8b5cf6)",
  "var(--gs-lane-3, #c2410c)",
  "var(--gs-lane-4, #db2777)",
]

export const MAX_LANES = 5
export const PITCH = 10

export function laneX(lane: number, pitch: number = PITCH): number {
  return Math.min(lane, MAX_LANES - 1) * pitch + pitch / 2
}

export function laneColor(lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length]
}

/** Width reserved for the graph column, capped so a wild row cannot push the text away. */
export function laneWidth(lanes: number): number {
  return Math.min(lanes, MAX_LANES) * PITCH
}
