import { execFile } from "node:child_process"
import { promisify } from "node:util"

const exec = promisify(execFile)

const MAX_BUFFER = 10 * 1024 * 1024
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

export type RunOptions = { signal?: AbortSignal; env?: NodeJS.ProcessEnv }

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function execOptions(directory: string, options?: RunOptions) {
  return {
    cwd: directory,
    maxBuffer: MAX_BUFFER,
    signal: options?.signal,
    env: { ...process.env, ...options?.env },
  }
}

export async function run(
  command: string,
  args: string[],
  directory: string,
  options?: RunOptions,
): Promise<string> {
  const { stdout } = await exec(command, args, execOptions(directory, options))
  return stdout.trim()
}

export async function runOptional(
  command: string,
  args: string[],
  directory: string,
  options?: RunOptions,
): Promise<string> {
  try {
    return await run(command, args, directory, options)
  } catch {
    return ""
  }
}

// Like `run`, but keeps stdout as git wrote it (no trim) and returns what was printed even when the command exits
// non-zero, as `git diff --no-index` does when the files differ.
export async function runRaw(
  command: string,
  args: string[],
  directory: string,
  options?: RunOptions,
): Promise<string> {
  try {
    const { stdout } = await exec(command, args, execOptions(directory, options))
    return stdout
  } catch (error: any) {
    return String(error?.stdout ?? "")
  }
}

// Writes `input` to stdin and returns stdout exactly as the command wrote it (no trim).
export async function runInput(
  command: string,
  args: string[],
  directory: string,
  input: string,
  options?: RunOptions,
): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = execFile(command, args, execOptions(directory, options), (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
    child.stdin?.on("error", () => {})
    child.stdin?.end(input)
  })
}

// `git status --porcelain` paths are relative to the repository root, so path commands run from there.
export async function repoRoot(directory: string, signal?: AbortSignal): Promise<string> {
  return (await runOptional("git", ["rev-parse", "--show-toplevel"], directory, { signal })) || directory
}

// What the working tree is compared against: HEAD, or the empty tree in a repository without commits.
export async function diffBase(root: string, signal?: AbortSignal): Promise<string> {
  if (await runOptional("git", ["rev-parse", "--verify", "--quiet", "HEAD"], root, { signal })) return "HEAD"
  return (await runOptional("git", ["hash-object", "-t", "tree", "/dev/null"], root, { signal })) || EMPTY_TREE
}

export function safeRef(name: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(name) && !name.startsWith("-") && !name.includes("..")
}

export function safePath(path: string): boolean {
  return (
    !!path &&
    !path.startsWith("/") &&
    !path.startsWith("-") &&
    !path.includes("\n") &&
    !path.includes("\r") &&
    !path.split("/").includes("..")
  )
}
