import { lstat, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { diffBase, repoRoot, runOptional, runRaw } from "./git-exec.js"
import {
  parseCommitLog,
  parseDiffTreeNames,
  parseNumstat,
  parseStatus,
  parseTrack,
  type Change,
  type CommitRecord,
  type Stat,
} from "./git-parse.js"

export type Status = {
  repo: string
  branch: string
  dirty: boolean
  changes: number
  ahead: number
  behind: number
  upstream: string
}
export type Branch = {
  name: string
  current: boolean
  upstream: string
  ahead: number
  behind: number
  hash: string
  subject: string
  date: string
}
export type Commit = CommitRecord & { files: string[] }

const DIFF_ARGS = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff"]
const UNTRACKED_STAT_FILES = 400
const UNTRACKED_STAT_BYTES = 512 * 1024

function emptyStatus(): Status {
  return { repo: "", branch: "", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" }
}

export async function counts(upstream: string, ref: string, directory: string, signal?: AbortSignal) {
  const raw = await runOptional(
    "git",
    ["rev-list", "--left-right", "--count", `${upstream}...${ref}`],
    directory,
    { signal },
  )
  const [behind, ahead] = raw.split(/\s+/).map((value) => Number(value) || 0)
  return { ahead, behind }
}

// Lines an untracked file would add. Undefined when it is not a regular file or is too large to count cheaply.
async function untrackedStat(file: string): Promise<Stat | undefined> {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > UNTRACKED_STAT_BYTES) return undefined
    const bytes = await readFile(file)
    if (bytes.subarray(0, 8000).includes(0)) return { additions: 0, deletions: 0, binary: true }
    let lines = 0
    for (const byte of bytes) if (byte === 10) lines++
    if (bytes.length > 0 && bytes[bytes.length - 1] !== 10) lines++
    return { additions: lines, deletions: 0, binary: false }
  } catch {
    return undefined
  }
}

// Stats of the untracked entries of `git status`: a file, or a directory git lists as one entry (`dir/`).
async function untrackedStats(entries: Change[], root: string, signal?: AbortSignal) {
  const stats = new Map<string, Stat>()
  if (!entries.length) return stats
  const raw = await runRaw("git", ["ls-files", "--others", "--exclude-standard", "-z"], root, { signal })
  const files = raw.split("\0").filter(Boolean)
  if (files.length > UNTRACKED_STAT_FILES) return stats
  const counted = new Map<string, Stat | undefined>()
  for (let start = 0; start < files.length; start += 16) {
    const batch = files.slice(start, start + 16)
    const results = await Promise.all(batch.map((file) => untrackedStat(join(root, file))))
    batch.forEach((file, index) => counted.set(file, results[index]))
  }
  for (const entry of entries) {
    const inside = entry.path.endsWith("/") ? files.filter((file) => file.startsWith(entry.path)) : [entry.path]
    const parts = inside.map((file) => counted.get(file))
    if (!parts.length || parts.some((part) => !part)) continue
    const known = parts as Stat[]
    stats.set(entry.path, {
      additions: known.reduce((sum, part) => sum + part.additions, 0),
      deletions: 0,
      binary: known.every((part) => part.binary),
    })
  }
  return stats
}

export async function readStatus(directory: string, signal?: AbortSignal): Promise<Status> {
  const inside = await runOptional("git", ["rev-parse", "--is-inside-work-tree"], directory, { signal })
  if (inside !== "true") return emptyStatus()

  const root = await runOptional("git", ["rev-parse", "--show-toplevel"], directory, { signal })
  const branch =
    (await runOptional("git", ["symbolic-ref", "--short", "-q", "HEAD"], directory, { signal })) ||
    "(desanexado)"
  const porcelain = await runOptional("git", ["status", "--porcelain"], directory, { signal })
  const changes = porcelain ? porcelain.split("\n").filter(Boolean).length : 0
  const upstream = await runOptional(
    "git",
    ["rev-parse", "--abbrev-ref", "@{upstream}"],
    directory,
    { signal },
  )
  const { ahead, behind } = upstream
    ? await counts(upstream, "HEAD", directory, signal)
    : { ahead: 0, behind: 0 }
  return {
    repo: root ? basename(root) : basename(directory),
    branch,
    dirty: changes > 0,
    changes,
    ahead,
    behind,
    upstream,
  }
}

export async function readChanges(directory: string, signal?: AbortSignal): Promise<Change[]> {
  // `-z` keeps paths as they are (no quoting) and `runRaw` keeps the leading space of an unstaged ` M` entry.
  const raw = await runRaw("git", ["status", "--porcelain", "-z"], directory, { signal })
  const changes = parseStatus(raw)
  if (!changes.length) return changes
  const root = await repoRoot(directory, signal)
  const base = await diffBase(root, signal)
  const [tracked, untracked] = await Promise.all([
    runRaw("git", [...DIFF_ARGS, "--numstat", "-z", "-M", base, "--"], root, { signal }).then(parseNumstat),
    untrackedStats(
      changes.filter((change) => change.status === "??"),
      root,
      signal,
    ),
  ])
  return changes.map((change): Change => ({
    ...change,
    ...(change.status === "??" ? untracked.get(change.path) : tracked.get(change.path)),
  }))
}

export async function readBranches(directory: string, limit?: number, signal?: AbortSignal): Promise<Branch[]> {
  const current = await runOptional("git", ["rev-parse", "--abbrev-ref", "HEAD"], directory, { signal })
  const format =
    "%(refname:short)\t%(objectname:short)\t%(upstream:short)\t%(contents:subject)\t%(committerdate:iso-strict)\t%(upstream:track)"
  const local = await runRaw(
    "git",
    ["for-each-ref", `--format=${format}`, "refs/heads"],
    directory,
    { signal, env: { LC_ALL: "C" } },
  )
  const remote = await runRaw(
    "git",
    ["for-each-ref", `--format=${format}`, "refs/remotes"],
    directory,
    { signal, env: { LC_ALL: "C" } },
  )
  const lines = [local, remote].filter(Boolean).join("\n").split("\n").filter(Boolean)
  const result: Branch[] = []
  for (const line of lines) {
    const [name, hash, upstream, subject, date, track] = line.split("\t")
    if (!name || name.endsWith("/HEAD")) continue
    const { ahead, behind } = parseTrack(track ?? "")
    result.push({
      name,
      current: name === current,
      upstream: upstream || "",
      ahead,
      behind,
      hash: hash || "",
      subject: subject || "",
      date: date || "",
    })
    if (result.length >= (limit || 60)) break
  }
  return result
}

export async function readCommits(
  directory: string,
  limit?: number,
  signal?: AbortSignal,
  all = false,
): Promise<Commit[]> {
  const maxCount = `--max-count=${limit || 20}`
  // Topologia de branches: `--all` também arrastaria `refs/stash` e `refs/notes`.
  const allArgs = all ? ["--branches", "--remotes", "--tags"] : []
  const raw = await runOptional(
    "git",
    [
      "log",
      ...allArgs,
      maxCount,
      // Parents must never be listed before their children, whatever the
      // committer dates say; the lane layout relies on that order.
      "--topo-order",
      "--date=iso-strict",
      // `--decorate=short` vence `log.decorate` do usuário (não neutraliza `log.excludeDecoration`).
      "--decorate=short",
      "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad%x1f%P%x1f%D",
    ],
    directory,
    { signal },
  )
  const commits = parseCommitLog(raw)
  if (!commits.length) return []
  const filesRaw = await runOptional(
    "git",
    ["log", ...allArgs, maxCount, "--topo-order", "--name-only", "-z", "--pretty=format:%H%x00"],
    directory,
    { signal },
  )
  const filesByCommit = parseDiffTreeNames(filesRaw)
  return commits.map((commit) => ({
    ...commit,
    files: filesByCommit.get(commit.hash) ?? [],
  }))
}
