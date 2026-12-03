import { laneX } from "./graph-theme.js"

export type GraphCommit = { hash: string; parents: string[] }

export type GraphRow = {
  hash: string
  lane: number
  top: number[]
  bottom: number[]
  parents: number[]
}

export type Graph = { rows: GraphRow[]; lanes: number }

/**
 * Assigns one lane per commit and the geometry hints used by the gutter.
 *
 * `commits` is in `git log` order (newest first). `active` holds, per lane, the
 * hash still waiting for its own row (`null` means the lane is free).
 *
 * A commit keeps the lane where its hash is already waiting, otherwise it takes
 * the first free lane, otherwise it opens a new one. The first parent continues
 * on the node's lane when it is not already waiting elsewhere; any parent that
 * is already active keeps its lane (converging instead of drawing a second line
 * to the same commit), while a new extra parent takes a free lane, else opens
 * one. A lane is released as soon as its hash is consumed and no parent was
 * placed back on it, so a stale hash never pins a lane.
 */
export function buildGraph(commits: GraphCommit[]): Graph {
  const active: (string | null)[] = []
  const rows: GraphRow[] = []
  let lanes = 0

  for (const commit of commits) {
    // Snapshot the lanes that already carry a pending hash before touching the
    // row. Only those lanes have a line entering from the top; a lane allocated
    // for a new tip has nothing above its dot, so it must stay out of `top`.
    const top: number[] = []
    for (let index = 0; index < active.length; index += 1) {
      if (active[index] !== null) top.push(index)
    }

    let lane = active.indexOf(commit.hash)
    if (lane < 0) {
      lane = active.indexOf(null)
      if (lane < 0) {
        lane = active.length
        active.push(null)
      }
    }

    // The node is consumed here: its lane is free unless a parent lands on it.
    active[lane] = null

    const parentLanes: number[] = []
    for (let index = 0; index < commit.parents.length; index += 1) {
      const parent = commit.parents[index]
      const existing = active.indexOf(parent)
      let parentLane: number

      if (existing >= 0) {
        // A lane already points at this parent: converge instead of opening a
        // second line for the same commit.
        parentLane = existing
      } else if (index === 0 && active[lane] === null) {
        // The first parent is a straight continuation of the node's lane.
        parentLane = lane
        active[lane] = parent
      } else {
        parentLane = active.indexOf(null)
        if (parentLane < 0) {
          parentLane = active.length
          active.push(parent)
        } else {
          active[parentLane] = parent
        }
      }

      // Repeated parents (never produced by git) must not duplicate a lane.
      if (!parentLanes.includes(parentLane)) parentLanes.push(parentLane)
    }

    const bottom: number[] = []
    for (let index = 0; index < active.length; index += 1) {
      if (active[index] !== null) bottom.push(index)
    }

    rows.push({
      hash: commit.hash,
      lane,
      top,
      bottom,
      parents: parentLanes,
    })

    // Width is the widest column used so far, transient tip lanes included, so
    // the gutter width stays stable while scrolling down the history.
    lanes = Math.max(lanes, lane + 1, ...bottom.map((index) => index + 1))
  }

  return { rows, lanes }
}

export type GraphPoint = { x: number; y: number }

export type GraphEdge = {
  hash: string
  /** Lane of the commit, used as the start of the stroke gradient. */
  lane: number
  parentLane: number
  from: GraphPoint
  to: GraphPoint
  /** SVG path data linking the commit dot to its parent dot. */
  d: string
}

const FALLBACK_ROW_HEIGHT = 42

function fmt(value: number): string {
  return String(Number(value.toFixed(3)))
}

function edgePath(from: GraphPoint, to: GraphPoint): string {
  const start = `${fmt(from.x)} ${fmt(from.y)}`
  const end = `${fmt(to.x)} ${fmt(to.y)}`
  if (from.x === to.x) return `M ${start} L ${end}`
  // Vertical tangents at both dots: the curve leaves the commit downwards and
  // meets the parent from above, so a chain of edges reads as one smooth lane
  // instead of a hook. `bend` shrinks with short spans to avoid overshooting.
  const dy = to.y - from.y
  const bend = dy <= 0 ? 8 : dy * 0.45
  return `M ${start} C ${fmt(from.x)} ${fmt(from.y + bend)} ${fmt(to.x)} ${fmt(to.y - bend)} ${end}`
}

/**
 * Builds the edges of the whole graph in one pass.
 *
 * Each edge runs from the centre of a commit's row to the centre of its parent's
 * row, so a single canvas can draw long, continuous curves without per-row
 * rails. A parent outside the loaded slice leaves through the bottom border on
 * the lane `GraphRow.parents` reserved for it. `centers` is indexed like `rows`;
 * with no measurements at all there is nothing to place, so it returns no edges
 * rather than emitting NaN coordinates.
 */
export function buildEdges(
  rows: { hash: string; lane: number; parents: number[] }[],
  commits: { hash: string; parents: string[] }[],
  centers: number[],
  totalHeight: number,
): GraphEdge[] {
  if (centers.length === 0) return []

  const indexByHash = new Map<string, number>()
  rows.forEach((row, index) => indexByHash.set(row.hash, index))

  const edges: GraphEdge[] = []
  rows.forEach((row, index) => {
    const commit = commits[index]
    if (!commit) return

    const from: GraphPoint = {
      x: laneX(row.lane),
      y: centers[index] ?? centers[centers.length - 1],
    }

    commit.parents.forEach((parentHash, parentIndex) => {
      const rowIndex = indexByHash.get(parentHash) ?? -1
      const parentLane = rowIndex >= 0 ? rows[rowIndex].lane : (row.parents[parentIndex] ?? row.lane)
      const to: GraphPoint =
        rowIndex >= 0
          ? {
              x: laneX(rows[rowIndex].lane),
              y: centers[rowIndex] ?? totalHeight,
            }
          : { x: laneX(parentLane), y: totalHeight }

      edges.push({
        hash: row.hash,
        lane: row.lane,
        parentLane,
        from,
        to,
        d: edgePath(from, to),
      })
    })
  })

  return edges
}

export { FALLBACK_ROW_HEIGHT }
