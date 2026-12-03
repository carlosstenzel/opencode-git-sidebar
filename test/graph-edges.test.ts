import { describe, expect, it } from "vitest"
import { buildEdges } from "../src/graph.js"

describe("buildEdges", () => {
  it("draws a straight line when the parent stays on the same lane", () => {
    const edges = buildEdges(
      [
        { hash: "b", lane: 0, parents: [0] },
        { hash: "a", lane: 0, parents: [] },
      ],
      [
        { hash: "b", parents: ["a"] },
        { hash: "a", parents: [] },
      ],
      [21, 63],
      84,
    )

    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({
      hash: "b",
      lane: 0,
      parentLane: 0,
      from: { x: 5, y: 21 },
      to: { x: 5, y: 63 },
      d: "M 5 21 L 5 63",
    })
  })

  it("bends from one lane to the next with a cubic curve", () => {
    const edges = buildEdges(
      [
        { hash: "b", lane: 0, parents: [1] },
        { hash: "a", lane: 1, parents: [] },
      ],
      [
        { hash: "b", parents: ["a"] },
        { hash: "a", parents: [] },
      ],
      [21, 63],
      84,
    )

    expect(edges).toHaveLength(1)
    const edge = edges[0]
    expect(edge.lane).toBe(0)
    expect(edge.parentLane).toBe(1)
    expect(edge.from).toEqual({ x: 5, y: 21 })
    expect(edge.to).toEqual({ x: 15, y: 63 })
    // Vertical tangents at both ends: same x as each endpoint, arms sized 45% of dy.
    expect(edge.d).toMatch(/^M 5 21 C 5 [\d.]+ 15 [\d.]+ 15 63$/)
  })

  it("drops an edge to the bottom when the parent is outside the loaded slice", () => {
    const edges = buildEdges(
      [{ hash: "b", lane: 0, parents: [2] }],
      [{ hash: "b", parents: ["missing"] }],
      [21],
      100,
    )

    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({
      hash: "b",
      lane: 0,
      parentLane: 2,
      from: { x: 5, y: 21 },
      to: { x: 25, y: 100 },
    })
    expect(edges[0].d).toContain("C")
  })

  it("draws one edge per parent for a merge", () => {
    const edges = buildEdges(
      [
        { hash: "m", lane: 0, parents: [0, 1] },
        { hash: "a", lane: 0, parents: [] },
        { hash: "b", lane: 1, parents: [] },
      ],
      [
        { hash: "m", parents: ["a", "b"] },
        { hash: "a", parents: [] },
        { hash: "b", parents: [] },
      ],
      [21, 63, 105],
      126,
    )

    expect(edges).toHaveLength(2)
    expect(edges.map((edge) => edge.parentLane)).toEqual([0, 1])
    expect(edges[0].d).toBe("M 5 21 L 5 63")
    expect(edges[1].to).toEqual({ x: 15, y: 105 })
  })

  it("returns no edges without measured centres instead of NaN", () => {
    expect(() =>
      buildEdges(
        [{ hash: "b", lane: 0, parents: [0] }],
        [{ hash: "b", parents: ["a"] }],
        [],
        0,
      ),
    ).not.toThrow()
    expect(buildEdges([{ hash: "b", lane: 0, parents: [0] }], [{ hash: "b", parents: [] }], [], 0)).toEqual(
      [],
    )
  })
})
