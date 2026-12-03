export type Stat = { additions: number; deletions: number; binary: boolean }
export type Change = { status: string; path: string; from?: string } & Partial<Stat>
export type CommitRecord = {
  hash: string
  short: string
  subject: string
  author: string
  date: string
  parents: string[]
  refs: string[]
}

// Parses `git status --porcelain -z`: `XY path\0`, with the original path as an extra field after a rename or copy.
export function parseStatus(raw: string): Change[] {
  const fields = raw.split("\0")
  const changes: Change[] = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]
    if (field.length < 4) continue
    const code = field.slice(0, 2)
    const change: Change = { status: code.trim(), path: field.slice(3) }
    if (code.includes("R") || code.includes("C")) {
      const from = fields[++index]
      if (from) change.from = from
    }
    changes.push(change)
  }
  return changes
}

// Parses `git diff --numstat -z`: `added\tdeleted\tpath\0`, or `added\tdeleted\t\0old\0new\0` for a rename.
export function parseNumstat(raw: string): Map<string, Stat> {
  const stats = new Map<string, Stat>()
  const fields = raw.split("\0")
  for (let index = 0; index < fields.length; index++) {
    const match = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(fields[index])
    if (!match) continue
    let path = match[3]
    if (!path) {
      index += 2
      path = fields[index] ?? ""
    }
    if (!path) continue
    const binary = match[1] === "-" || match[2] === "-"
    stats.set(path, {
      additions: binary ? 0 : Number(match[1]) || 0,
      deletions: binary ? 0 : Number(match[2]) || 0,
      binary,
    })
  }
  return stats
}

// Parses the `%(upstream:track)` marker of `git for-each-ref` under `LC_ALL=C`, i.e. the
// `[ahead N, behind M]` decoration: missing/`gone` counts as zero.
export function parseTrack(raw: string): { ahead: number; behind: number } {
  const ahead = /ahead (\d+)/.exec(raw)
  const behind = /behind (\d+)/.exec(raw)
  return {
    ahead: ahead ? Number(ahead[1]) : 0,
    behind: behind ? Number(behind[1]) : 0,
  }
}

export function splitRecord(line: string): CommitRecord {
  const parts = line.split("\x1f")
  return {
    hash: parts[0] ?? "",
    short: parts[1] ?? "",
    subject: parts[2] ?? "",
    author: parts[3] ?? "",
    date: parts[4] ?? "",
    // `%P`: parent hashes separated by a space; `%D`: decorations separated by ", ".
    parents: (parts[5] ?? "").split(" ").filter(Boolean),
    refs: (parts[6] ?? "").split(", ").filter(Boolean),
  }
}

export function parseCommitLog(raw: string): CommitRecord[] {
  const commits: CommitRecord[] = []
  for (const line of raw.split("\n")) {
    if (!line) continue
    const record = splitRecord(line)
    if (!record.hash) continue
    commits.push(record)
  }
  return commits
}

// Parses `git diff-tree --stdin -r -z --name-only --pretty=format:%H%x00`:
// `<hash>\0\n<path>\0<path>\0\0<hash>\0\n<path>\0...`
// Only the framing newline before the first path of a commit is dropped; newlines that belong to
// filenames are kept, empty path lists are omitted, and path fields are never read as hashes.
export function parseDiffTreeNames(raw: string): Map<string, string[]> {
  const commits = new Map<string, string[]>()
  if (!raw) return commits
  const fields = raw.split("\0")
  let index = 0
  while (index < fields.length) {
    const hash = fields[index]
    if (!hash) {
      index++
      continue
    }
    index++
    const paths: string[] = []
    let first = true
    while (index < fields.length && fields[index] !== "") {
      let path = fields[index]
      if (first) {
        if (path.startsWith("\n")) path = path.slice(1)
        first = false
      }
      paths.push(path)
      index++
    }
    if (paths.length) commits.set(hash, paths)
    while (index < fields.length && fields[index] === "") index++
  }
  return commits
}