// Git/gh backend methods exposed to the window half, replacing the old RPC server.
const { errorMessage, safePath, safeRef, DIFF_ARGS } = require("./git-exec.js")
const { createGitRead } = require("./git-read.js")
const { createCommitSelected } = require("./commit-selected.js")

const UNTRACKED_DIFF_FILES = 100

function parseChecks(rollup) {
  const checks = Array.isArray(rollup) ? rollup : []
  if (!checks.length) return "none"
  const states = checks.map((check) =>
    String((check && (check.conclusion || check.status || check.state)) || "").toUpperCase(),
  )
  if (states.some((state) => state.includes("FAIL") || state.includes("ERROR") || state.includes("TIMED_OUT")))
    return "failure"
  if (states.every((state) => state.includes("SUCCESS") || state.includes("NEUTRAL") || state.includes("SKIPPED")))
    return "success"
  return "none"
}

const DEFAULT_MESSAGES = {
  "git.error.branchName": "Nome de branch inválido",
  "git.error.branchAction": "Ação de branch inválida",
  "git.error.emptyMessage": "Mensagem vazia",
  "git.error.noFiles": "Nenhum arquivo válido selecionado",
  "git.error.invalidPath": "Caminho inválido",
  "git.result.branch": ({ action }) => `branch ${action} concluído`,
  "git.result.pull": "pull concluído",
  "git.result.push": "push concluído",
  "git.result.commit": "commit criado",
  "git.result.pr": "PR criado",
}

function createGitBackend(runner, translate) {
  const t = translate || ((key, args) => {
    const message = DEFAULT_MESSAGES[key]
    return typeof message === "function" ? message(args || {}) : message || key
  })
  const read = createGitRead(runner)
  const selected = createCommitSelected(runner, t)

  function runResult(fallback, action) {
    return action().then(
      (text) => ({ ok: true, text: text || fallback }),
      (cause) => ({ ok: false, text: errorMessage(cause) }),
    )
  }

  async function status(directory) {
    return read.readStatus(directory)
  }

  async function pulls(directory) {
    try {
      const raw = await runner.run(
        "gh",
        ["pr", "list", "--state", "open", "--json", "number,title,url,headRefName,statusCheckRollup"],
        directory,
      )
      const list = JSON.parse(raw || "[]")
      return (Array.isArray(list) ? list : []).map((pull) => ({
        number: pull.number,
        title: pull.title,
        url: pull.url,
        branch: pull.headRefName,
        checks: parseChecks(pull.statusCheckRollup),
      }))
    } catch {
      return []
    }
  }

  async function issues(directory) {
    try {
      const raw = await runner.run(
        "gh",
        [
          "issue",
          "list",
          "--state",
          "open",
          "--limit",
          "30",
          "--json",
          "number,title,url,author,labels,comments,createdAt",
        ],
        directory,
      )
      const list = JSON.parse(raw || "[]")
      return (Array.isArray(list) ? list : []).map((issue) => ({
        number: issue.number,
        title: issue.title,
        url: issue.url,
        author: (issue.author && issue.author.login) || "",
        labels: (issue.labels || []).map((label) => (label && label.name) || "").filter(Boolean),
        comments: typeof issue.comments === "number" ? issue.comments : 0,
        date: issue.createdAt || "",
      }))
    } catch {
      return []
    }
  }

  async function branches(directory, limit = 60) {
    return read.readBranches(directory, limit)
  }

  async function commits(directory, limit = 20, all = false) {
    return read.readCommits(directory, limit, undefined, !!all)
  }

  async function changes(directory) {
    return read.readChanges(directory)
  }

  async function branchAction(directory, action, name) {
    if (!safeRef(name)) return { ok: false, text: t("git.error.branchName") }
    const args =
      action === "checkout"
        ? ["checkout", name]
        : action === "create"
          ? ["checkout", "-b", name]
          : action === "delete"
            ? ["branch", "-d", name]
            : action === "merge"
              ? ["merge", name, "--no-edit"]
              : null
    if (!args) return { ok: false, text: t("git.error.branchAction") }
    return runResult(t("git.result.branch", { action: t(`git.action.${action}`) }), () => runner.run("git", args, directory))
  }

  async function pull(directory) {
    return runResult(t("git.result.pull"), () => runner.run("git", ["pull", "--ff-only"], directory))
  }

  async function push(directory) {
    return runResult(t("git.result.push"), () => runner.run("git", ["push", "-u", "origin", "HEAD"], directory))
  }

  async function commit(directory, message) {
    const text = String(message || "")
    if (!text.trim()) return { ok: false, text: t("git.error.emptyMessage") }
    return runResult(t("git.result.commit"), async () => {
      await runner.run("git", ["add", "-A"], directory)
      return runner.run("git", ["commit", "-m", text], directory)
    })
  }

  async function commitSelected(directory, message, files) {
    const text = String(message || "")
    if (!text.trim()) return { ok: false, text: t("git.error.emptyMessage") }
    const safeFiles = (Array.isArray(files) ? files : []).filter(safePath)
    if (!safeFiles.length) return { ok: false, text: t("git.error.noFiles") }
    try {
      return await selected.commitSelectedPaths(directory, text, safeFiles)
    } catch (cause) {
      return { ok: false, text: errorMessage(cause) }
    }
  }

  async function fileDiff(directory, path, from) {
    if (!safePath(path) || (from !== undefined && !safePath(from))) return { text: t("git.error.invalidPath") }
    const root = await runner.repoRoot(directory)
    const othersRaw = await runner.runRaw(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z", "--", path],
      root,
    )
    const others = othersRaw.split("\0").filter(Boolean)
    if (others.length) {
      const shown = others.slice(0, UNTRACKED_DIFF_FILES)
      const texts = []
      for (const file of shown) {
        const raw = await runner.runRaw(
          "git",
          [...DIFF_ARGS, "--no-index", "--", "/dev/null", file],
          root,
        )
        const text = raw.replace(/\n+$/, "")
        if (text) texts.push(text)
      }
      return { text: texts.join("\n"), ...(others.length > shown.length ? { truncated: true } : {}) }
    }
    const base = await runner.diffBase(root)
    const paths = from && from !== path ? [from, path] : [path]
    const raw = await runner.runRaw("git", [...DIFF_ARGS, "-M", base, "--", ...paths], root)
    return { text: raw.replace(/\n+$/, "") }
  }

  async function pr(directory, title) {
    const args = ["pr", "create", "--fill"]
    if (title) args.push("--title", title)
    return runResult(t("git.result.pr"), () => runner.run("gh", args, directory))
  }

  return {
    status,
    pulls,
    issues,
    branches,
    commits,
    changes,
    branchAction,
    pull,
    push,
    commit,
    commitSelected,
    fileDiff,
    pr,
  }
}

module.exports = { createGitBackend, parseChecks }
