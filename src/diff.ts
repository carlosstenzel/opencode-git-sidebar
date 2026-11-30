// Pure helpers of the Files tab and the diff viewer: status classification, path splitting and unified-diff parsing.

export type ChangeKind = "conflict" | "modified" | "added" | "deleted" | "untracked"
export type ChangeTone = ChangeKind | "renamed"

/** The groups of the Files tab, in display order. */
export const CHANGE_KINDS: readonly ChangeKind[] = ["conflict", "modified", "added", "deleted", "untracked"]

/** Maps a `git status --porcelain` code (`M`, `MM`, `A`, `D`, `R`, `??`, `UU`…) to its group, color and badge letter. */
export function classify(status: string): { kind: ChangeKind; tone: ChangeTone; letter: string } {
  if (status === "??") return { kind: "untracked", tone: "untracked", letter: "U" }
  if (status.includes("U") || status === "AA" || status === "DD")
    return { kind: "conflict", tone: "conflict", letter: "!" }
  if (status.includes("D")) return { kind: "deleted", tone: "deleted", letter: "D" }
  if (status.includes("R")) return { kind: "modified", tone: "renamed", letter: "R" }
  if (status.includes("A") || status.includes("C")) return { kind: "added", tone: "added", letter: "A" }
  return { kind: "modified", tone: "modified", letter: "M" }
}

/** Splits a repository path into its file name and its directory (with the trailing slash, empty at the root). */
export function splitPath(path: string) {
  const folder = path.endsWith("/")
  const clean = folder ? path.slice(0, -1) : path
  const cut = clean.lastIndexOf("/")
  return {
    name: clean.slice(cut + 1) + (folder ? "/" : ""),
    dir: cut < 0 ? "" : clean.slice(0, cut + 1),
  }
}

export type DiffSegment = { text: string; emph: boolean }
export type DiffLine = {
  kind: "add" | "del" | "ctx"
  text: string
  /** Line number in the old file. */
  before?: number
  /** Line number in the new file. */
  after?: number
  /** The text split around the part that changed within the line, when a removed line pairs with an added one. */
  parts?: DiffSegment[]
}
export type DiffRow =
  | { kind: "file"; text: string }
  | { kind: "meta"; text: string }
  | { kind: "hunk"; range: string; text: string }
  | DiffLine

export type ParsedDiff = {
  rows: DiffRow[]
  additions: number
  deletions: number
  files: number
  binary: boolean
  /** Width of the widest line number, in characters. */
  digits: number
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/
// Header lines that only repeat what the viewer already shows.
const NOISE = /^(index [0-9a-f]+\.\.[0-9a-f]+|--- |\+\+\+ )/

function headerPath(line: string) {
  // `diff --git a/path b/path`: both halves are the same path unless it is a rename.
  const rest = line.slice("diff --git ".length)
  const half = (rest.length - 1) / 2
  if (Number.isInteger(half)) {
    const left = rest.slice(0, half)
    const right = rest.slice(half + 1)
    if (left.slice(left.indexOf("/") + 1) === right.slice(right.indexOf("/") + 1))
      return right.slice(right.indexOf("/") + 1)
  }
  const match = / b\/(.*)$/.exec(rest)
  return match ? match[1] : rest
}

function segments(text: string, start: number, end: number): DiffSegment[] {
  return [
    { text: text.slice(0, start), emph: false },
    { text: text.slice(start, end), emph: true },
    { text: text.slice(end), emph: false },
  ].filter((part) => part.text.length > 0)
}

// Marks what changed inside a removed/added pair by their common prefix and suffix. Lines with too little in common
// stay unmarked: highlighting nearly the whole line says nothing.
function emphasize(removed: DiffLine, added: DiffLine) {
  const a = removed.text
  const b = added.text
  if (a.length > 2000 || b.length > 2000) return
  const max = Math.min(a.length, b.length)
  let prefix = 0
  while (prefix < max && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < max - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  const shared = a.slice(0, prefix).trim().length + a.slice(a.length - suffix).trim().length
  if (shared < 3 || prefix + suffix < Math.max(a.length, b.length) * 0.4) return
  removed.parts = segments(a, prefix, a.length - suffix)
  added.parts = segments(b, prefix, b.length - suffix)
}

function pairLines(rows: DiffRow[]) {
  let index = 0
  while (index < rows.length) {
    if (rows[index].kind !== "del") {
      index++
      continue
    }
    const start = index
    while (index < rows.length && rows[index].kind === "del") index++
    const middle = index
    while (index < rows.length && rows[index].kind === "add") index++
    const removed = middle - start
    if (removed !== index - middle) continue
    for (let offset = 0; offset < removed; offset++)
      emphasize(rows[start + offset] as DiffLine, rows[middle + offset] as DiffLine)
  }
}

/** Parses `git diff` output (one or more files) into rows with line numbers. Text that is not a diff becomes notes. */
export function parseDiff(text: string): ParsedDiff {
  const lines = text ? text.split("\n") : []
  const files = lines.reduce((count, line) => count + (line.startsWith("diff --git ") ? 1 : 0), 0)
  const rows: DiffRow[] = []
  let additions = 0
  let deletions = 0
  let binary = false
  let highest = 0
  // Lines the current hunk still owes, from its header. Counting them tells a removed `-- text` line from a `---`
  // file header.
  let oldLeft = 0
  let newLeft = 0
  let before = 0
  let after = 0

  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (oldLeft > 0 || newLeft > 0) {
      const sign = line[0]
      if (sign === "+" && newLeft > 0) {
        rows.push({ kind: "add", text: line.slice(1), after })
        highest = Math.max(highest, after)
        after++
        newLeft--
        additions++
        continue
      }
      if (sign === "-" && oldLeft > 0) {
        rows.push({ kind: "del", text: line.slice(1), before })
        highest = Math.max(highest, before)
        before++
        oldLeft--
        deletions++
        continue
      }
      if ((sign === " " || line === "") && oldLeft > 0 && newLeft > 0) {
        rows.push({ kind: "ctx", text: line.slice(1), before, after })
        highest = Math.max(highest, before, after)
        before++
        after++
        oldLeft--
        newLeft--
        continue
      }
      if (sign !== "\\") {
        oldLeft = 0
        newLeft = 0
      }
    }
    if (line.startsWith("\\")) {
      rows.push({ kind: "meta", text: line.slice(1).trim() })
      continue
    }
    const hunk = HUNK.exec(line)
    if (hunk) {
      before = Number(hunk[1])
      oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2])
      after = Number(hunk[3])
      newLeft = hunk[4] === undefined ? 1 : Number(hunk[4])
      rows.push({
        kind: "hunk",
        range: `@@ -${hunk[1]}${hunk[2] === undefined ? "" : `,${hunk[2]}`} +${hunk[3]}${hunk[4] === undefined ? "" : `,${hunk[4]}`} @@`,
        text: hunk[5],
      })
      continue
    }
    if (line.startsWith("diff --git ")) {
      if (files > 1) rows.push({ kind: "file", text: headerPath(line) })
      continue
    }
    if (!line || NOISE.test(line)) continue
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) binary = true
    rows.push({ kind: "meta", text: line })
  }

  pairLines(rows)
  return { rows, additions, deletions, files, binary, digits: Math.max(2, String(highest).length) }
}

/** Five blocks that show the share of added and removed lines, as code hosts draw next to a file's stats. */
export function statBlocks(additions: number, deletions: number): ("add" | "del" | "none")[] {
  const total = additions + deletions
  if (!total) return ["none", "none", "none", "none", "none"]
  let add = Math.round((additions / total) * 5)
  if (additions > 0) add = Math.max(1, add)
  if (deletions > 0) add = Math.min(4, add)
  return [0, 1, 2, 3, 4].map((slot) => (slot < add ? "add" : "del"))
}
