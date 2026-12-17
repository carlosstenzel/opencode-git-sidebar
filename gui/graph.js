// Pure lane layout of the commit graph.
const { laneX } = require("./graph-theme.js")

function buildGraph(commits) {
  const active = []
  const rows = []
  let lanes = 0

  for (const commit of commits) {
    const top = []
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

    active[lane] = null

    const parentLanes = []
    for (let index = 0; index < commit.parents.length; index += 1) {
      const parent = commit.parents[index]
      const existing = active.indexOf(parent)
      let parentLane

      if (existing >= 0) {
        parentLane = existing
      } else if (index === 0 && active[lane] === null) {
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

      if (!parentLanes.includes(parentLane)) parentLanes.push(parentLane)
    }

    rows.push({ hash: commit.hash, lane, top, bottom: active.map((_, i) => i).filter((i) => active[i] !== null), parents: parentLanes })
    lanes = Math.max(lanes, lane + 1)
    for (const index of rows[rows.length - 1].bottom) lanes = Math.max(lanes, index + 1)
  }

  return { rows, lanes }
}

const FALLBACK_ROW_HEIGHT = 42

function fmt(value) {
  return String(Number(value.toFixed(3)))
}

function edgePath(from, to) {
  const start = `${fmt(from.x)} ${fmt(from.y)}`
  const end = `${fmt(to.x)} ${fmt(to.y)}`
  if (from.x === to.x) return `M ${start} L ${end}`
  const dy = to.y - from.y
  const bend = dy <= 0 ? 8 : dy * 0.45
  return `M ${start} C ${fmt(from.x)} ${fmt(from.y + bend)} ${fmt(to.x)} ${fmt(to.y - bend)} ${end}`
}

function buildEdges(rows, commits, centers, totalHeight) {
  if (centers.length === 0) return []
  const indexByHash = new Map()
  rows.forEach((row, index) => indexByHash.set(row.hash, index))
  const edges = []
  rows.forEach((row, index) => {
    const commit = commits[index]
    if (!commit) return
    const from = { x: laneX(row.lane), y: centers[index] ?? centers[centers.length - 1] }
    commit.parents.forEach((parentHash, parentIndex) => {
      const rowIndex = indexByHash.get(parentHash) ?? -1
      const parentLane = rowIndex >= 0 ? rows[rowIndex].lane : (row.parents[parentIndex] ?? row.lane)
      const to =
        rowIndex >= 0
          ? { x: laneX(rows[rowIndex].lane), y: centers[rowIndex] ?? totalHeight }
          : { x: laneX(parentLane), y: totalHeight }
      edges.push({ hash: row.hash, lane: row.lane, parentLane, from, to, d: edgePath(from, to) })
    })
  })
  return edges
}

module.exports = { buildGraph, buildEdges, FALLBACK_ROW_HEIGHT }
