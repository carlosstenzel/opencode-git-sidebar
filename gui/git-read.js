// Git read operations ported from the old Node server half; all I/O now runs
// through the injected runner (Process service) instead of Node fs.
const {
  parseCommitLog,
  parseDiffTreeNames,
  parseNumstat,
  parseStatus,
  parseTrack,
} = require("./git-parse.js")

const DIFF_ARGS = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff"]
const UNTRACKED_STAT_FILES = 400

function emptyStatus() {
  return { repo: "", branch: "", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" }
}

function posixBasename(path) {
  const clean = String(path || "").replace(/[\\/]+$/, "")
  const cut = clean.lastIndexOf("/")
  return cut >= 0 ? clean.slice(cut + 1) : clean
}

function createGitRead(runner) {
  async function counts(upstream, ref, directory) {
    const raw = await runner.runOptional(
      "git",
      ["rev-list", "--left-right", "--count", `${upstream}...${ref}`],
      directory,
    )
    const [behind, ahead] = raw.split(/\s+/).map((value) => Number(value) || 0)
    return { ahead, behind }
  }

  // Lines an untracked file would add. Undefined when git cannot diff it as a
  // file or reports it as binary (binary is handled explicitly below).
  async function untrackedStat(root, file) {
    const raw = await runner.runRaw(
      "git",
      [...DIFF_ARGS, "--no-index", "--numstat", "--", "/dev/null", file],
      root,
    )
    const line = raw.split("\n").find((entry) => entry.includes("\t"))
    if (!line) {
      // An empty untracked file produces no numstat line but is still a valid file.
      return { additions: 0, deletions: 0, binary: false }
    }
    const fields = line.split("\t")
    const binary = fields[0] === "-" || fields[1] === "-"
    return {
      additions: binary ? 0 : Number(fields[0]) || 0,
      deletions: binary ? 0 : Number(fields[1]) || 0,
      binary,
    }
  }

  // Stats of the untracked entries of `git status`: a file, or a directory git
  // lists as one entry (`dir/`).
  async function untrackedStats(entries, root) {
    const stats = new Map()
    if (!entries.length) return stats
    const raw = await runner.runRaw(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z"],
      root,
    )
    const files = raw.split("\0").filter(Boolean)
    if (files.length > UNTRACKED_STAT_FILES) return stats
    const counted = new Map()
    for (let start = 0; start < files.length; start += 16) {
      const batch = files.slice(start, start + 16)
      const results = await Promise.all(batch.map((file) => untrackedStat(root, file).catch(() => undefined)))
      batch.forEach((file, index) => counted.set(file, results[index]))
    }
    for (const entry of entries) {
      const inside = entry.path.endsWith("/")
        ? files.filter((file) => file.startsWith(entry.path))
        : [entry.path]
      const parts = inside.map((file) => counted.get(file))
      if (!parts.length || parts.some((part) => !part)) continue
      stats.set(entry.path, {
        additions: parts.reduce((sum, part) => sum + part.additions, 0),
        deletions: 0,
        binary: parts.every((part) => part.binary),
      })
    }
    return stats
  }

  async function readStatus(directory) {
    const inside = await runner.runOptional("git", ["rev-parse", "--is-inside-work-tree"], directory)
    if (inside !== "true") return emptyStatus()

    const root = await runner.runOptional("git", ["rev-parse", "--show-toplevel"], directory)
    const branch =
      (await runner.runOptional("git", ["symbolic-ref", "--short", "-q", "HEAD"], directory)) ||
      "(desanexado)"
    const porcelain = await runner.runOptional("git", ["status", "--porcelain"], directory)
    const changes = porcelain ? porcelain.split("\n").filter(Boolean).length : 0
    const upstream = await runner.runOptional(
      "git",
      ["rev-parse", "--abbrev-ref", "@{upstream}"],
      directory,
    )
    const { ahead, behind } = upstream
      ? await counts(upstream, "HEAD", directory)
      : { ahead: 0, behind: 0 }
    return {
      repo: root ? posixBasename(root) : posixBasename(directory),
      branch,
      dirty: changes > 0,
      changes,
      ahead,
      behind,
      upstream,
    }
  }

  async function readChanges(directory) {
    const raw = await runner.runRaw("git", ["status", "--porcelain", "-z"], directory)
    const changes = parseStatus(raw)
    if (!changes.length) return changes
    const root = await runner.repoRoot(directory)
    const base = await runner.diffBase(root)
    const [tracked, untracked] = await Promise.all([
      runner.runRaw("git", [...DIFF_ARGS, "--numstat", "-z", "-M", base, "--"], root).then(parseNumstat),
      untrackedStats(changes.filter((change) => change.status === "??"), root),
    ])
    return changes.map((change) => ({
      ...change,
      ...(change.status === "??" ? untracked.get(change.path) : tracked.get(change.path)),
    }))
  }

  async function readBranches(directory, limit, signal) {
    const current = await runner.runOptional("git", ["rev-parse", "--abbrev-ref", "HEAD"], directory)
    const format =
      "%(refname:short)\t%(objectname:short)\t%(upstream:short)\t%(contents:subject)\t%(committerdate:iso-strict)\t%(upstream:track)"
    const local = await runner.runRaw(
      "git",
      ["for-each-ref", `--format=${format}`, "refs/heads"],
      directory,
      { env: { LC_ALL: "C" } },
    )
    const remote = await runner.runRaw(
      "git",
      ["for-each-ref", `--format=${format}`, "refs/remotes"],
      directory,
      { env: { LC_ALL: "C" } },
    )
    const lines = [local, remote].filter(Boolean).join("\n").split("\n").filter(Boolean)
    const result = []
    for (const line of lines) {
      const [name, hash, upstream, subject, date, track] = line.split("\t")
      if (!name || name.endsWith("/HEAD")) continue
      const { ahead, behind } = parseTrack(track || "")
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

  async function readCommits(directory, limit, signal, all) {
    const maxCount = `--max-count=${limit || 20}`
    const allArgs = all ? ["--branches", "--remotes", "--tags"] : []
    const raw = await runner.runOptional(
      "git",
      [
        "log",
        ...allArgs,
        maxCount,
        "--topo-order",
        "--date=iso-strict",
        "--decorate=short",
        "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad%x1f%P%x1f%D",
      ],
      directory,
    )
    const commits = parseCommitLog(raw)
    if (!commits.length) return []
    const filesRaw = await runner.runOptional(
      "git",
      ["log", ...allArgs, maxCount, "--topo-order", "--name-only", "-z", "--pretty=format:%H%x00"],
      directory,
    )
    const filesByCommit = parseDiffTreeNames(filesRaw)
    return commits.map((commit) => ({
      ...commit,
      files: filesByCommit.get(commit.hash) || [],
    }))
  }

  return { counts, readStatus, readChanges, readBranches, readCommits }
}

module.exports = { createGitRead }
