import { test } from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const diff = require("../gui/diff.js")
const graph = require("../gui/graph.js")
const theme = require("../gui/graph-theme.js")
const parse = require("../gui/git-parse.js")
const helpers = require("../gui/ui-helpers.js")
const { validateUrl } = require("../gui/url.js")
const { load } = require("../gui/load.js")
const { parseChecks } = require("../gui/git.js")
const { safePath, safeRef } = require("../gui/git-exec.js")

test("classify and splitPath map porcelain statuses to file groups", () => {
  assert.deepEqual(diff.classify("??"), { kind: "untracked", tone: "untracked", letter: "U" })
  assert.equal(diff.classify("UU").kind, "conflict")
  assert.equal(diff.classify("AA").letter, "!")
  assert.equal(diff.classify(" D").kind, "deleted")
  assert.equal(diff.classify("R  ").tone, "renamed")
  assert.equal(diff.classify(" A").kind, "added")
  assert.equal(diff.classify(" M").kind, "modified")
  assert.deepEqual(diff.splitPath("src/app.ts"), { name: "app.ts", dir: "src/" })
  assert.deepEqual(diff.splitPath("docs/"), { name: "docs/", dir: "" })
})

test("parseDiff counts lines, emphasizes changed fragments and handles binary", () => {
  const text = [
    "diff --git a/a.txt b/a.txt",
    "--- a/a.txt",
    "+++ b/a.txt",
    "@@ -1,2 +1,2 @@",
    "-hello world",
    "+hello there",
    " same",
  ].join("\n")
  const result = diff.parseDiff(text)
  assert.equal(result.additions, 1)
  assert.equal(result.deletions, 1)
  assert.equal(result.binary, false)
  assert.equal(result.rows[0].kind, "hunk")
  const del = result.rows.find((row: { kind: string }) => row.kind === "del")
  const add = result.rows.find((row: { kind: string }) => row.kind === "add")
  assert.equal(del.before, 1)
  assert.equal(add.after, 1)
  assert.ok(add.parts.some((part: { emph: boolean }) => part.emph))
  const binary = diff.parseDiff("diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ")
  assert.equal(binary.binary, true)
  assert.deepEqual(diff.statBlocks(0, 0), ["none", "none", "none", "none", "none"])
  assert.deepEqual(diff.statBlocks(4, 1), ["add", "add", "add", "add", "del"])
})

test("git parsers handle porcelain records, tracks, commits and names", () => {
  assert.deepEqual(parse.parseStatus(" M a.txt\0R  new.txt\0old.txt\0"), [
    { status: "M", path: "a.txt" },
    { status: "R", path: "new.txt", from: "old.txt" },
  ])
  const stats = parse.parseNumstat("2\t1\tsrc/app.ts\0")
  assert.deepEqual(stats.get("src/app.ts"), { additions: 2, deletions: 1, binary: false })
  const binary = parse.parseNumstat("-\t-\tlogo.png\0")
  assert.equal(binary.get("logo.png").binary, true)
  assert.deepEqual(parse.parseTrack("[ahead 2, behind 1]"), { ahead: 2, behind: 1 })
  const commits = parse.parseCommitLog("abc\x1fabc123\x1fSubject\x1fAna\x1f2026-01-01\x1fparent\x1fHEAD -> main, tag: v1")
  assert.equal(commits[0].hash, "abc")
  assert.deepEqual(commits[0].refs, ["HEAD -> main", "tag: v1"])
  const names = parse.parseDiffTreeNames("abc\x00\nfile1.txt\x00file2.txt\x00\x00")
  assert.deepEqual(names.get("abc"), ["file1.txt", "file2.txt"])
})

test("graph layout follows parents and lane colours are semantic tokens", () => {
  const commits = [
    { hash: "a", parents: ["b"] },
    { hash: "b", parents: ["c"] },
    { hash: "c", parents: [] },
  ]
  const layout = graph.buildGraph(commits)
  assert.equal(layout.lanes, 1)
  assert.equal(layout.rows.length, 3)
  assert.equal(layout.rows[0].lane, 0)
  assert.equal(theme.laneWidth(2), 20)
  assert.ok(theme.laneColor(0).startsWith("text-") || theme.laneColor(0).startsWith("status-"))
  const edges = graph.buildEdges(layout.rows, commits, [10, 30, 50], 70)
  assert.ok(edges.length >= 2)

  const info = graph.rowLanes(layout.rows[1], layout.lanes)
  assert.deepEqual(info.connectors, [])
  assert.deepEqual(info.rails, [
    { lane: 0, from: "top", to: "center" },
    { lane: 0, from: "center", to: "bottom" },
  ])
})

test("graph rows expose extra lanes, rails and merge connectors", () => {
  const commits = [
    { hash: "m", parents: ["a", "b"] },
    { hash: "a", parents: ["c"] },
    { hash: "b", parents: ["c"] },
    { hash: "c", parents: [] },
  ]
  const layout = graph.buildGraph(commits)
  assert.equal(layout.lanes, 2)

  const merge = graph.rowLanes(layout.rows[0], layout.lanes)
  assert.equal(merge.lane, 0)
  assert.equal(merge.limit, 2)
  assert.deepEqual(merge.connectors, [{ from: 0, to: 1 }])
  assert.ok(merge.rails.some((rail: { lane: number; from: string; to: string }) => rail.lane === 0 && rail.to === "bottom"))
  assert.ok(merge.rails.some((rail: { lane: number; from: string; to: string }) => rail.lane === 1 && rail.to === "bottom"))

  const join = graph.rowLanes(layout.rows[2], layout.lanes)
  assert.equal(join.lane, 1)
  assert.deepEqual(join.connectors, [{ from: 1, to: 0 }])
  assert.ok(join.rails.some((rail: { lane: number; from: string; to: string }) => rail.lane === 0 && rail.from === "top" && rail.to === "bottom"))
})

test("ui helpers, url validation, guards and checks parsing", () => {
  assert.equal(helpers.relative("2026-01-01T00:00:00Z", "now", Date.parse("2026-01-01T00:00:10Z")), "now")
  assert.equal(helpers.relative("2026-01-01T00:00:00Z", "now", Date.parse("2026-01-01T00:05:00Z")), "5m")
  const guard = helpers.createLatestGuard()
  const first = guard.next()
  const second = guard.next()
  assert.equal(guard.isCurrent(first), false)
  assert.equal(guard.isCurrent(second), true)
  guard.invalidate()
  assert.equal(guard.isCurrent(second), false)

  assert.equal(validateUrl("https://github.com/a/b").ok, true)
  assert.equal(validateUrl("javascript:alert(1)").ok, false)
  assert.equal(validateUrl("file:///etc/passwd").ok, false)
  assert.equal(validateUrl("").ok, false)

  assert.equal(safeRef("feature/ok"), true)
  assert.equal(safeRef("--upload-pack=x"), false)
  assert.equal(safeRef("../bad"), false)
  assert.equal(safePath("src/app.ts"), true)
  assert.equal(safePath("/etc/passwd"), false)
  assert.equal(safePath("a/../b"), false)

  assert.equal(parseChecks([]), "none")
  assert.equal(parseChecks([{ conclusion: "SUCCESS" }]), "success")
  assert.equal(parseChecks([{ conclusion: "FAILURE" }]), "failure")
  assert.equal(parseChecks([{ status: "TIMED_OUT" }]), "failure")
})

test("load resets on directory changes, prunes selection and keeps latest replies", async () => {
  let selected = new Set(["old.txt"])
  const status = { repo: "demo", branch: "main" }
  const events: string[] = []
  const deps = {
    directory: () => "/repo",
    guard: helpers.createLatestGuard(),
    rpc: {
      status: async () => status,
      pulls: async () => [],
      issues: async () => [],
      branches: async () => [],
      commits: async () => [],
      changes: async () => [{ status: "M", path: "keep.txt" }],
    },
    selected: () => selected,
    setStatus: (value: unknown) => events.push(`status:${value ? "set" : "clear"}`),
    setPulls: () => {},
    setIssues: () => {},
    setBranches: () => {},
    setCommits: () => {},
    setChanges: () => {},
    setSelected: (value: Set<string>) => {
      selected = value
    },
    setBusy: (value: boolean) => events.push(`busy:${value}`),
    setLoaded: (value: boolean) => events.push(`loaded:${value}`),
    setError: (value: unknown) => events.push(`error:${value ? "set" : "clear"}`),
    lastDirRef: { current: "" },
  }
  await load("/repo", deps)
  assert.deepEqual([...selected], [])
  assert.ok(events.includes("loaded:true"))
  assert.equal(events[events.length - 1], "busy:false")
})
