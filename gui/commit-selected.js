// Port of the old commit-selected logic without Node fs or process APIs: git
// operations run through the injected runner.
const { parseStatus } = require("./git-parse.js")
const { errorMessage, safePath } = require("./git-exec.js")

// Filters selected paths with `safePath`, preserves order and adds the `from`
// of a rename right after its new path. `from` only enters when the status
// contains `R` (rename), never for `C` (copy). Duplicates are removed.
function commitPathsForSelection(selected, changes) {
  const result = []
  const seen = new Set()
  const add = (path) => {
    if (!safePath(path)) return
    if (!seen.has(path)) {
      seen.add(path)
      result.push(path)
    }
  }
  for (const path of selected || []) {
    add(path)
    const change = (changes || []).find((c) => c.path === path && c.status.includes("R"))
    if (change && change.from) add(change.from)
  }
  return result
}

function createCommitSelected(runner, translate) {
  const t = translate || ((key) => ({ "git.error.noFiles": "Nenhum arquivo válido selecionado", "git.result.commit": "commit criado" })[key] || key)
  async function planCommitSelected(directory, selected) {
    const root = await runner.repoRoot(directory)
    const raw = await runner.runRaw("git", ["status", "--porcelain", "-z"], directory)
    const changes = parseStatus(raw)

    const initialPaths = commitPathsForSelection(selected, changes)
    const untrackedPaths = new Set(changes.filter((c) => c.status === "??").map((c) => c.path))

    const commitPaths = []
    const seenCommit = new Set()
    const keepAsIs = new Set()
    const addCommit = (path) => {
      if (!seenCommit.has(path)) {
        seenCommit.add(path)
        commitPaths.push(path)
      }
    }
    for (const path of initialPaths) addCommit(path)

    // Expand untracked directories into the concrete files git lists.
    for (const path of initialPaths) {
      if (!untrackedPaths.has(path)) continue
      const listed = await runner.runRaw(
        "git",
        ["ls-files", "--others", "--exclude-standard", "-z", "--", `:(literal)${path}`],
        root,
      )
      const files = listed.split("\0").filter(Boolean)
      if (files.length === 0) {
        // Empty untracked directory: keep the original path and no intent-to-add.
        keepAsIs.add(path)
        continue
      }
      const isDirectory = files.some((file) => file !== path)
      if (isDirectory) {
        const idx = commitPaths.indexOf(path)
        if (idx !== -1) {
          commitPaths.splice(idx, 1)
          for (const file of files) addCommit(file)
        }
      }
    }

    let indexedRaw = ""
    let othersRaw = ""
    if (commitPaths.length) {
      const literals = commitPaths.map((p) => `:(literal)${p}`)
      indexedRaw = await runner.runRaw("git", ["ls-files", "-z", "--", ...literals], root)
      othersRaw = await runner.runRaw(
        "git",
        ["ls-files", "--others", "--exclude-standard", "-z", "--", ...literals],
        root,
      )
    }
    const indexed = new Set(indexedRaw.split("\0").filter(Boolean))
    const others = new Set(othersRaw.split("\0").filter(Boolean))
    const intentPaths = commitPaths.filter(
      (p) => !indexed.has(p) && others.has(p) && !keepAsIs.has(p),
    )
    const finalCommitPaths = commitPaths.filter((p) => !keepAsIs.has(p))

    return {
      root,
      commitPaths: finalCommitPaths.filter(safePath),
      intentPaths: intentPaths.filter(safePath),
    }
  }

  async function commitSelectedPaths(directory, message, files) {
    const { root, commitPaths, intentPaths } = await planCommitSelected(directory, files)
    if (!commitPaths.length) {
      return { ok: false, text: t("git.error.noFiles") }
    }

    const intentArgs = intentPaths.map((p) => `:(literal)${p}`)
    const commitArgs = commitPaths.map((p) => `:(literal)${p}`)

    try {
      if (intentPaths.length) {
        await runner.run("git", ["add", "-N", "--", ...intentArgs], root)
      }
      const text = await runner.run("git", ["commit", "--only", "-m", message, "--", ...commitArgs], root)
      return { ok: true, text: text || t("git.result.commit") }
    } catch (error) {
      if (intentPaths.length) {
        await runner.run("git", ["reset", "-q", "--", ...intentArgs], root).catch(() => {})
      }
      return { ok: false, text: errorMessage(error) }
    }
  }

  return { planCommitSelected, commitSelectedPaths }
}

module.exports = { commitPathsForSelection, createCommitSelected }
