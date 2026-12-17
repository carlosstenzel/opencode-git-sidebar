// Lane geometry and semantic colours for the graph gutter in the new desktop UI.
const LANE_COLORS = [
  "text-interactive",
  "status-info",
  "accent",
  "status-warning",
  "status-success",
]

const MAX_LANES = 5
const PITCH = 10

function laneX(lane, pitch = PITCH) {
  return Math.min(lane, MAX_LANES - 1) * pitch + pitch / 2
}

function laneColor(lane) {
  return LANE_COLORS[lane % LANE_COLORS.length]
}

function laneWidth(lanes) {
  return Math.min(lanes, MAX_LANES) * PITCH
}

module.exports = { LANE_COLORS, MAX_LANES, PITCH, laneX, laneColor, laneWidth }
