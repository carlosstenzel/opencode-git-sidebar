import { test } from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { createRunner } = require("../gui/git-exec.js")
const { createGitBackend } = require("../gui/git.js")

const execFileAsync = promisify(execFile)

function makeProcess() {
  return {
    RunAsync: async (spec: any) => {
      try {
        const result = await execFileAsync(spec.program, spec.args || [], {
          cwd: spec.cwd,
          env: { ...process.env, ...(spec.env || {}) },
          timeout: (spec.timeout || 30) * 1000,
          maxBuffer: 10 * 1024 * 1024,
        })
        return { ok: true, code: 0, stdout: result.stdout, stderr: result.stderr }
      } catch (cause: any) {
        return {
          ok: false,
          code: cause.code ?? null,
          stdout: cause.stdout || "",
          stderr: cause.stderr || cause.message || "",
          error: cause.message || "",
        }
      }
    },
  }
}

async function git(directory: string, args: string[]) {
  await execFileAsync("git", args, { cwd: directory })
}

test("git backend reads repositories and commits only selected paths", async () => {
  const directory = mkdtempSync(join(tmpdir(), "git-sidebar-"))
  try {
    await git(directory, ["init", "-q"])
    await git(directory, ["config", "user.email", "test@example.com"])
    await git(directory, ["config", "user.name", "Test User"])
    writeFileSync(join(directory, "a.txt"), "one\ntwo\n")
    await git(directory, ["add", "a.txt"])
    await git(directory, ["commit", "-q", "-m", "init"])
    writeFileSync(join(directory, "a.txt"), "one\ntwo\nthree\n")
    writeFileSync(join(directory, "u.txt"), "hello\nworld\n")

    const backend = createGitBackend(createRunner(makeProcess()))

    const status = await backend.status(directory)
    assert.equal(status.dirty, true)
    assert.ok(status.changes >= 2)
    assert.ok(status.branch.length > 0)

    const changes = await backend.changes(directory)
    const modified = changes.find((change: any) => change.path === "a.txt")
    const untracked = changes.find((change: any) => change.path === "u.txt")
    assert.equal(modified.additions, 1)
    assert.equal(untracked.additions, 2)

    const branches = await backend.branches(directory, 60)
    const current = branches.find((branch: any) => branch.current)
    assert.ok(current)
    assert.ok(branches.length >= 1)

    const commits = await backend.commits(directory, 10, false)
    assert.equal(commits[0].subject, "init")
    assert.ok(commits[0].files.includes("a.txt"))

    const diff = await backend.fileDiff(directory, "a.txt")
    assert.match(diff.text, /\+three/)
    const untrackedDiff = await backend.fileDiff(directory, "u.txt")
    assert.match(untrackedDiff.text, /\+hello/)
    assert.deepEqual(await backend.fileDiff(directory, "../outside"), { text: "Caminho inválido" })

    const invalid = await backend.branchAction(directory, "create", "--bad")
    assert.equal(invalid.ok, false)

    const committed = await backend.commitSelected(directory, "only untracked", ["u.txt"])
    assert.equal(committed.ok, true)
    const after = await backend.changes(directory)
    assert.ok(after.some((change: any) => change.path === "a.txt"))
    assert.equal(after.some((change: any) => change.path === "u.txt"), false)
    const latest = await backend.commits(directory, 10, false)
    assert.equal(latest[0].subject, "only untracked")
    assert.ok(latest[0].files.includes("u.txt"))
    assert.equal(latest[0].files.includes("a.txt"), false)
    assert.match(readFileSync(join(directory, "a.txt"), "utf8"), /three/)

    const created = await backend.branchAction(directory, "create", "feature/demo")
    assert.equal(created.ok, true)
    const switched = await backend.branchAction(directory, "checkout", current.name)
    assert.equal(switched.ok, true)
    const afterBranch = await backend.branches(directory, 60)
    assert.ok(afterBranch.some((branch: any) => branch.name === "feature/demo"))
    assert.ok(afterBranch.some((branch: any) => branch.name === current.name && branch.current))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
