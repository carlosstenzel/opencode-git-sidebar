// Runs git/gh through the desktop Process service (no shell or Node process APIs).

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
const DIFF_ARGS = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff"]
const DEFAULT_TIMEOUT_SECONDS = 30

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function outputText(out) {
  if (!out) return ""
  const stderr = String(out.stderr || "").trim()
  if (stderr) return stderr
  const stdout = String(out.stdout || "").trim()
  if (stdout) return stdout
  if (out.error) return String(out.error)
  return out.ok ? "" : `command failed${out.code === undefined ? "" : ` (code ${out.code})`}`
}

function createRunner(Process) {
  async function execute(program, args, directory, options = {}) {
    const spec = {
      program,
      args: Array.isArray(args) ? args : [],
      cwd: directory,
      timeout: options.timeout ?? DEFAULT_TIMEOUT_SECONDS,
    }
    if (options.env) spec.env = options.env
    if (options.stdin !== undefined) spec.stdin = options.stdin
    try {
      return await Process.RunAsync(spec)
    } catch (cause) {
      return { ok: false, stdout: "", stderr: errorMessage(cause), error: errorMessage(cause) }
    }
  }

  async function run(program, args, directory, options) {
    const out = await execute(program, args, directory, options)
    if (!out || !out.ok) throw new Error(outputText(out))
    return String(out.stdout || "").trim()
  }

  async function runOptional(program, args, directory, options) {
    try {
      return await run(program, args, directory, options)
    } catch {
      return ""
    }
  }

  // Like `run`, but keeps stdout as git wrote it and returns it even when the
  // command exits non-zero (as `git diff --no-index` does when files differ).
  async function runRaw(program, args, directory, options) {
    const out = await execute(program, args, directory, options)
    return out && out.stdout !== undefined ? String(out.stdout) : ""
  }

  async function runInput(program, args, directory, input, options) {
    const out = await execute(program, args, directory, { ...options, stdin: input })
    if (!out || !out.ok) throw new Error(outputText(out))
    return String(out.stdout || "")
  }

  async function repoRoot(directory) {
    return (
      (await runOptional("git", ["rev-parse", "--show-toplevel"], directory)) || directory
    )
  }

  async function diffBase(root) {
    if (await runOptional("git", ["rev-parse", "--verify", "--quiet", "HEAD"], root)) return "HEAD"
    return (
      (await runOptional("git", ["hash-object", "-t", "tree", "/dev/null"], root)) || EMPTY_TREE
    )
  }

  return { run, runOptional, runRaw, runInput, repoRoot, diffBase }
}

function safeRef(name) {
  return (
    typeof name === "string" &&
    /^[A-Za-z0-9._/-]+$/.test(name) &&
    !name.startsWith("-") &&
    !name.includes("..")
  )
}

function safePath(path) {
  return (
    typeof path === "string" &&
    !!path &&
    !path.startsWith("/") &&
    !path.startsWith("-") &&
    !path.includes("\n") &&
    !path.includes("\r") &&
    !path.split("/").includes("..")
  )
}

module.exports = {
  DIFF_ARGS,
  EMPTY_TREE,
  createRunner,
  errorMessage,
  safePath,
  safeRef,
}
