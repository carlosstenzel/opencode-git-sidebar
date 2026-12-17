// Pure parsers for git output.
function parseStatus(raw) {
  const fields = raw.split("\0")
  const changes = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]
    if (field.length < 4) continue
    const code = field.slice(0, 2)
    const change = { status: code.trim(), path: field.slice(3) }
    if (code.includes("R") || code.includes("C")) {
      const from = fields[++index]
      if (from) change.from = from
    }
    changes.push(change)
  }
  return changes
}

function parseNumstat(raw) {
  const stats = new Map()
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

function parseTrack(raw) {
  const ahead = /ahead (\d+)/.exec(raw)
  const behind = /behind (\d+)/.exec(raw)
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0 }
}

function splitRecord(line) {
  const parts = line.split("\x1f")
  return {
    hash: parts[0] ?? "",
    short: parts[1] ?? "",
    subject: parts[2] ?? "",
    author: parts[3] ?? "",
    date: parts[4] ?? "",
    parents: (parts[5] ?? "").split(" ").filter(Boolean),
    refs: (parts[6] ?? "").split(", ").filter(Boolean),
  }
}

function parseCommitLog(raw) {
  const commits = []
  for (const line of raw.split("\n")) {
    if (!line) continue
    const record = splitRecord(line)
    if (!record.hash) continue
    commits.push(record)
  }
  return commits
}

function parseDiffTreeNames(raw) {
  const commits = new Map()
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
    const paths = []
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

module.exports = { parseStatus, parseNumstat, parseTrack, splitRecord, parseCommitLog, parseDiffTreeNames }
