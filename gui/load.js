// Loads all repository data for one directory, guarding against stale replies.
const { createLatestGuard, errorMessage } = require("./ui-helpers.js")

async function load(dir, deps) {
  const token = deps.guard.next()
  const targetDir = dir ?? deps.directory()

  if (!targetDir) {
    deps.guard.invalidate()
    deps.setStatus(undefined)
    deps.setPulls([])
    deps.setIssues([])
    deps.setBranches([])
    deps.setCommits([])
    deps.setChanges([])
    deps.setSelected(new Set())
    deps.setError(undefined)
    deps.setBusy(false)
    deps.setLoaded(true)
    deps.lastDirRef.current = ""
    return
  }

  if (targetDir !== deps.lastDirRef.current) {
    deps.setStatus(undefined)
    deps.setPulls([])
    deps.setIssues([])
    deps.setBranches([])
    deps.setCommits([])
    deps.setChanges([])
    deps.setSelected(new Set())
    deps.setError(undefined)
    deps.setLoaded(false)
    deps.lastDirRef.current = targetDir
  }

  deps.setBusy(true)
  try {
    const [nextStatus, nextPulls, nextIssues, nextBranches, nextCommits, nextChanges] =
      await Promise.all([
        deps.rpc.status(targetDir),
        deps.rpc.pulls(targetDir),
        deps.rpc.issues(targetDir),
        deps.rpc.branches(targetDir, 60),
        deps.rpc.commits(targetDir, 20),
        deps.rpc.changes(targetDir),
      ])
    if (!deps.guard.isCurrent(token)) return
    deps.setStatus(nextStatus)
    deps.setPulls(nextPulls)
    deps.setIssues(nextIssues)
    deps.setBranches(nextBranches)
    deps.setCommits(nextCommits)
    deps.setChanges(nextChanges)
    const valid = new Set((nextChanges || []).map((change) => change.path))
    deps.setSelected(new Set([...deps.selected()].filter((path) => valid.has(path))))
    deps.setLoaded(true)
    deps.setError(undefined)
  } catch (cause) {
    if (!deps.guard.isCurrent(token)) return
    deps.setError(errorMessage(cause))
    deps.setLoaded(true)
  } finally {
    if (deps.guard.isCurrent(token)) deps.setBusy(false)
  }
}

module.exports = { createLatestGuard, load }
