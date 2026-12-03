import { describe, expect, it } from "vitest"
import { buildGraph, type GraphCommit } from "../src/graph.js"

const linear: GraphCommit[] = [
  { hash: "c", parents: ["b"] },
  { hash: "b", parents: ["a"] },
  { hash: "a", parents: [] },
]

const fork: GraphCommit[] = [
  { hash: "c", parents: ["a", "b"] },
  { hash: "a", parents: [] },
  { hash: "b", parents: [] },
]

const mergeConvergence: GraphCommit[] = [
  { hash: "m1", parents: ["base"] },
  { hash: "m2", parents: ["base"] },
  { hash: "base", parents: [] },
]

const crissCross: GraphCommit[] = [
  { hash: "x", parents: ["a", "b"] },
  { hash: "y", parents: ["b", "a"] },
  { hash: "a", parents: [] },
  { hash: "b", parents: [] },
]

const octopus: GraphCommit[] = [
  { hash: "o", parents: ["a", "b", "c"] },
  { hash: "a", parents: [] },
  { hash: "b", parents: [] },
  { hash: "c", parents: [] },
]

const orphanTip: GraphCommit[] = [
  { hash: "main", parents: ["base"] },
  { hash: "base", parents: ["root"] },
  { hash: "old", parents: [] },
  { hash: "root", parents: [] },
]

describe("buildGraph", () => {
  it("linear", () => {
    const graph = buildGraph(linear)

    expect(graph.rows.map((row) => row.lane)).toEqual([0, 0, 0])

    // The plan says `top [0]` for every row, but no line enters the first row
    // from above: `top` only lists lanes that were already active, so the first
    // commit starts with `top []` (I1 from the review).
    expect(graph.rows.map((row) => row.top)).toEqual([[], [0], [0]])
    expect(graph.rows.map((row) => row.bottom)).toEqual([[0], [0], []])
    expect(graph.rows.map((row) => row.parents)).toEqual([[0], [0], []])
    expect(graph.lanes).toBe(1)
  })

  it("fork", () => {
    const graph = buildGraph(fork)

    expect(graph.rows[0]).toEqual({
      hash: "c",
      lane: 0,
      top: [],
      parents: [0, 1],
      bottom: [0, 1],
    })

    // The plan writes `{lane:0, parents:[0], bottom:[0]}` for "a" and
    // `{lane:1, top:[1], parents:[1], bottom:[]}` for "b". A leaf has no parent
    // lanes, and while "a" is consumed "b" still occupies lane 1, so the
    // design-correct values are parents [] and bottom [1] for "a".
    expect(graph.rows[1]).toEqual({
      hash: "a",
      lane: 0,
      top: [0, 1],
      parents: [],
      bottom: [1],
    })
    expect(graph.rows[2]).toEqual({
      hash: "b",
      lane: 1,
      top: [1],
      parents: [],
      bottom: [],
    })
    expect(graph.lanes).toBe(2)
  })

  it("merge convergence", () => {
    const graph = buildGraph(mergeConvergence)

    expect(graph.rows[0]).toEqual({
      hash: "m1",
      lane: 0,
      top: [],
      parents: [0],
      bottom: [0],
    })

    // "m2" is a new tip in lane 1, so only lane 0 (the pending "base" line)
    // enters from the top; lane 1 is not in `top` (I1).
    expect(graph.rows[1]).toEqual({
      hash: "m2",
      lane: 1,
      top: [0],
      parents: [0],
      bottom: [0],
    })

    // The plan writes `{lane:0, top:[0,1], parents:[0], bottom:[]}` for "base".
    // The second tip reuses the existing lane of its first parent (dedupe), so
    // only lane 0 reaches base; a leaf has no parent lanes either.
    expect(graph.rows[2]).toEqual({
      hash: "base",
      lane: 0,
      top: [0],
      parents: [],
      bottom: [],
    })
    expect(graph.lanes).toBe(2)
  })

  it("criss-cross", () => {
    const graph = buildGraph(crissCross)

    expect(graph.rows[0]).toEqual({
      hash: "x",
      lane: 0,
      top: [],
      parents: [0, 1],
      bottom: [0, 1],
    })

    // "y" is a new tip in lane 2 and both parents are already active, so it
    // must reuse lanes 1 and 0 (extra-parent dedupe): parents stay unique and
    // lane 2 is released instead of remaining pinned to "b" (I2).
    expect(graph.rows[1]).toEqual({
      hash: "y",
      lane: 2,
      top: [0, 1],
      parents: [1, 0],
      bottom: [0, 1],
    })
    expect(graph.rows[2]).toEqual({
      hash: "a",
      lane: 0,
      top: [0, 1],
      parents: [],
      bottom: [1],
    })
    expect(graph.rows[3]).toEqual({
      hash: "b",
      lane: 1,
      top: [1],
      parents: [],
      bottom: [],
    })

    const a = graph.rows[2]
    const b = graph.rows[3]
    expect(a.lane).not.toBe(b.lane)

    // The plan writes `lanes === 2`. The second tip ("y") is not on any active
    // lane, so it needs its own column (lane 2) and the used width is 3. The
    // merge convergence case already counts that transient tip lane as width
    // (m2 at lane 1 makes `lanes === 2`), so the same rule applies here.
    expect(graph.lanes).toBe(3)
  })

  it("octopus", () => {
    const graph = buildGraph(octopus)

    expect(graph.rows.map((row) => row.top)).toEqual([
      [],
      [0, 1, 2],
      [1, 2],
      [2],
    ])
    expect(graph.rows[0].parents).toEqual([0, 1, 2])
    expect(graph.lanes).toBe(3)
  })

  it("orphan tip", () => {
    expect(() => buildGraph(orphanTip)).not.toThrow()
    const graph = buildGraph(orphanTip)

    expect(graph.rows).toHaveLength(4)
    expect(graph.rows.map((row) => row.top)).toEqual([[], [0], [0], [0]])

    const old = graph.rows.find((row) => row.hash === "old")
    expect(old).toBeDefined()
    expect(old!.lane).toBe(1)
    expect(old!.top).toEqual([0])

    // The plan writes "parents length 1", but the input is `{old, parents: []}`
    // and `parents` holds parent lanes, so a leaf must be empty.
    expect(old!.parents).toHaveLength(0)
    expect(graph.lanes).toBe(2)
  })

  it("invariants", () => {
    const graph = buildGraph(crissCross)

    for (const row of graph.rows) {
      expect(row.bottom.length, `bottom ${row.hash}`).toBe(
        new Set(row.bottom).size,
      )
      for (const parentLane of row.parents) {
        expect(row.bottom, `parent lane ${parentLane} of ${row.hash}`).toContain(
          parentLane,
        )
      }
    }
  })

  it("free slot", () => {
    const graph = buildGraph([
      { hash: "a", parents: ["b"] },
      { hash: "b", parents: [] },
      { hash: "c", parents: [] },
    ])

    // "c" reuses the lane 0 slot left free by "b". The lane was not active
    // before this row, so nothing enters from the top and `top` stays empty
    // (I1; this also catches the old `active[lane] = commit.hash` shortcut).
    expect(graph.rows[2]).toEqual({
      hash: "c",
      lane: 0,
      top: [],
      parents: [],
      bottom: [],
    })
  })
})
