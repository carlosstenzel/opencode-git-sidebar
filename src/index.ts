import { execFile } from "node:child_process"
import { lstat, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { Git } from "./rpc.js"

const exec = promisify(execFile)

type DirectoryInput = { directory: string }
type LimitInput = { directory: string; limit?: number }
type PrInput = { directory: string; title?: string }
type BranchActionInput = { directory: string; action: "checkout" | "create" | "delete" | "merge"; name: string }
type CommitInput = { directory: string; message: string }
type CommitSelectedInput = { directory: string; message: string; files: string[] }
type DiffInput = { directory: string; path: string; from?: string }

type Status = {
  repo: string
  branch: string
  dirty: boolean
  changes: number
  ahead: number
  behind: number
  upstream: string
}
type Branch = {
  name: string
  current: boolean
  upstream: string
  ahead: number
  behind: number
  hash: string
  subject: string
  date: string
}
type Commit = {
  hash: string
  short: string
  subject: string
  author: string
  date: string
  files: string[]
}
type Stat = { additions: number; deletions: number; binary: boolean }
type Change = { status: string; path: string; from?: string } & Partial<Stat>
type Pull = {
  number: number
  title: string
  url: string
  branch: string
  checks: "success" | "failure" | "none"
}
type Issue = {
  number: number
  title: string
  url: string
  author: string
  labels: string[]
  comments: number
  date: string
}
type Result = { ok: boolean; text: string }

async function run(command: string, args: string[], directory: string, signal?: AbortSignal) {
  const { stdout } = await exec(command, args, {
    cwd: directory,
    maxBuffer: 10 * 1024 * 1024,
    signal,
  })
  return stdout.trim()
}

async function runOptional(command: string, args: string[], directory: string, signal?: AbortSignal) {
  try {
    return await run(command, args, directory, signal)
  } catch {
    return ""
  }
}

// Like `run`, but keeps stdout as git wrote it (no trim) and returns what was printed even when the command exits
// non-zero, as `git diff --no-index` does when the files differ.
async function runRaw(command: string, args: string[], directory: string, signal?: AbortSignal) {
  try {
    const { stdout } = await exec(command, args, {
      cwd: directory,
      maxBuffer: 10 * 1024 * 1024,
      signal,
    })
    return stdout
  } catch (error: any) {
    return String(error?.stdout ?? "")
  }
}

const DIFF_ARGS = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff"]
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
const UNTRACKED_STAT_FILES = 400
const UNTRACKED_STAT_BYTES = 512 * 1024
const UNTRACKED_DIFF_FILES = 100

// `git status --porcelain` paths are relative to the repository root, so path commands run from there.
async function repoRoot(directory: string, signal?: AbortSignal) {
  return (await runOptional("git", ["rev-parse", "--show-toplevel"], directory, signal)) || directory
}

// What the working tree is compared against: HEAD, or the empty tree in a repository without commits.
async function diffBase(directory: string, signal?: AbortSignal) {
  if (await runOptional("git", ["rev-parse", "--verify", "--quiet", "HEAD"], directory, signal)) return "HEAD"
  return (await runOptional("git", ["hash-object", "-t", "tree", "/dev/null"], directory, signal)) || EMPTY_TREE
}

// Parses `git status --porcelain -z`: `XY path\0`, with the original path as an extra field after a rename or copy.
function parseStatus(raw: string) {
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
function parseNumstat(raw: string) {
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
  const raw = await runRaw("git", ["ls-files", "--others", "--exclude-standard", "-z"], root, signal)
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

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function parseChecks(rollup: unknown): Pull["checks"] {
  const checks = Array.isArray(rollup) ? rollup : []
  if (!checks.length) return "none"
  const failed = checks.some((check: any) => {
    const state = String(check?.conclusion ?? check?.state ?? "").toUpperCase()
    return state.includes("FAIL") || state.includes("ERROR") || state.includes("TIMED_OUT")
  })
  if (failed) return "failure"
  const success = checks.every((check: any) => {
    const state = String(check?.conclusion ?? check?.state ?? "").toUpperCase()
    return state.includes("SUCCESS") || state.includes("NEUTRAL") || state.includes("SKIPPED")
  })
  return success ? "success" : "none"
}

function safeRef(name: string) {
  return /^[A-Za-z0-9._/-]+$/.test(name) && !name.startsWith("-") && !name.includes("..")
}

function safePath(path: string) {
  return (
    !!path &&
    !path.startsWith("/") &&
    !path.startsWith("-") &&
    !path.includes("\n") &&
    !path.includes("\r") &&
    !path.split("/").includes("..")
  )
}

async function counts(upstream: string, ref: string, directory: string, signal?: AbortSignal) {
  const raw = await runOptional(
    "git",
    ["rev-list", "--left-right", "--count", `${upstream}...${ref}`],
    directory,
    signal,
  )
  const [behind, ahead] = raw.split(/\s+/).map((value) => Number(value) || 0)
  return { ahead, behind }
}

function splitRecord(line: string) {
  const parts = line.split("\x1f")
  return {
    hash: parts[0] ?? "",
    short: parts[1] ?? "",
    subject: parts[2] ?? "",
    author: parts[3] ?? "",
    date: parts[4] ?? "",
  }
}

export default Plugin.define({
  id: "git-sidebar",
  async setup(ctx) {
    await ctx.rpc.register(Git, {
      status: async (input, context) => {
        const { directory } = input as DirectoryInput
        const branch =
          (await runOptional("git", ["rev-parse", "--abbrev-ref", "HEAD"], directory, context.signal)) ||
          "(desanexado)"
        const root = await runOptional("git", ["rev-parse", "--show-toplevel"], directory, context.signal)
        const porcelain = await runOptional("git", ["status", "--porcelain"], directory, context.signal)
        const changes = porcelain ? porcelain.split("\n").filter(Boolean).length : 0
        const upstream = await runOptional(
          "git",
          ["rev-parse", "--abbrev-ref", "@{upstream}"],
          directory,
          context.signal,
        )
        const { ahead, behind } = upstream ? await counts(upstream, "HEAD", directory, context.signal) : { ahead: 0, behind: 0 }
        return {
          repo: root ? basename(root) : basename(directory),
          branch,
          dirty: changes > 0,
          changes,
          ahead,
          behind,
          upstream,
        } satisfies Status
      },

      pulls: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const raw = await run(
            "gh",
            [
              "pr",
              "list",
              "--state",
              "open",
              "--json",
              "number,title,url,headRefName,statusCheckRollup",
            ],
            directory,
            context.signal,
          )
          const pulls = JSON.parse(raw || "[]")
          return (Array.isArray(pulls) ? pulls : []).map((pull: any): Pull => ({
            number: Number(pull.number) || 0,
            title: String(pull.title ?? ""),
            url: String(pull.url ?? ""),
            branch: String(pull.headRefName ?? ""),
            checks: parseChecks(pull.statusCheckRollup),
          }))
        } catch {
          return [] as Pull[]
        }
      },

      issues: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const raw = await run(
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
            context.signal,
          )
          const issues = JSON.parse(raw || "[]")
          return (Array.isArray(issues) ? issues : []).map((issue: any): Issue => ({
            number: Number(issue.number) || 0,
            title: String(issue.title ?? ""),
            url: String(issue.url ?? ""),
            author: String(issue.author?.login ?? ""),
            labels: (Array.isArray(issue.labels) ? issue.labels : []).map((label: any) =>
              String(label?.name ?? ""),
            ).filter(Boolean),
            comments: Number(issue.comments) || 0,
            date: String(issue.createdAt ?? ""),
          }))
        } catch {
          return [] as Issue[]
        }
      },

      branches: async (input, context) => {
        const { directory, limit } = input as LimitInput
        const current = await runOptional("git", ["rev-parse", "--abbrev-ref", "HEAD"], directory, context.signal)
        const format = "%(refname:short)\t%(objectname:short)\t%(upstream:short)\t%(contents:subject)\t%(committerdate:iso-strict)"
        const local = await runOptional(
          "git",
          ["for-each-ref", `--format=${format}`, "refs/heads"],
          directory,
          context.signal,
        )
        const remote = await runOptional(
          "git",
          ["for-each-ref", `--format=${format}`, "refs/remotes"],
          directory,
          context.signal,
        )
        const lines = [local, remote].filter(Boolean).join("\n").split("\n").filter(Boolean)
        const result: Branch[] = []
        for (const line of lines) {
          const [name, hash, upstream, subject, date] = line.split("\t")
          if (!name || name.endsWith("/HEAD")) continue
          const position = await counts(upstream, name, directory, context.signal)
          result.push({
            name,
            current: name === current,
            upstream: upstream || "",
            ahead: upstream ? position.ahead : 0,
            behind: upstream ? position.behind : 0,
            hash: hash || "",
            subject: subject || "",
            date: date || "",
          })
          if (result.length >= (limit || 60)) break
        }
        return result
      },

      commits: async (input, context) => {
        const { directory, limit } = input as LimitInput
        const raw = await runOptional(
          "git",
          [
            "log",
            `--max-count=${limit || 20}`,
            "--date=iso-strict",
            "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad",
          ],
          directory,
          context.signal,
        )
        const commits: Commit[] = []
        for (const line of raw.split("\n").filter(Boolean)) {
          const record = splitRecord(line)
          if (!record.hash) continue
          const filesRaw = await runOptional(
            "git",
            ["diff-tree", "--no-commit-id", "--name-only", "-r", record.hash],
            directory,
            context.signal,
          )
          commits.push({
            ...record,
            files: filesRaw.split("\n").filter(Boolean),
          })
        }
        return commits
      },

      changes: async (input, context) => {
        const { directory } = input as DirectoryInput
        // `-z` keeps paths as they are (no quoting) and `runRaw` keeps the leading space of an unstaged ` M` entry.
        const raw = await runRaw("git", ["status", "--porcelain", "-z"], directory, context.signal)
        const changes = parseStatus(raw)
        if (!changes.length) return changes
        const root = await repoRoot(directory, context.signal)
        const base = await diffBase(root, context.signal)
        const [tracked, untracked] = await Promise.all([
          runRaw("git", [...DIFF_ARGS, "--numstat", "-z", "-M", base, "--"], root, context.signal).then(parseNumstat),
          untrackedStats(
            changes.filter((change) => change.status === "??"),
            root,
            context.signal,
          ),
        ])
        return changes.map((change): Change => ({
          ...change,
          ...(change.status === "??" ? untracked.get(change.path) : tracked.get(change.path)),
        }))
      },

      branchAction: async (input, context) => {
        const { directory, action, name } = input as BranchActionInput
        if (!safeRef(name)) return { ok: false, text: "Nome de branch inválido" } satisfies Result
        const commands: Record<BranchActionInput["action"], string[]> = {
          checkout: ["checkout", name],
          create: ["checkout", "-b", name],
          delete: ["branch", "-d", name],
          merge: ["merge", name, "--no-edit"],
        }
        try {
          const text = await run("git", commands[action], directory, context.signal)
          return { ok: true, text: text || `branch ${action} concluído` } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      pull: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const text = await run("git", ["pull", "--ff-only"], directory, context.signal)
          return { ok: true, text: text || "pull concluído" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      push: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const text = await run("git", ["push", "-u", "origin", "HEAD"], directory, context.signal)
          return { ok: true, text: text || "push concluído" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      commit: async (input, context) => {
        const { directory, message } = input as CommitInput
        if (!message.trim()) return { ok: false, text: "Mensagem vazia" } satisfies Result
        try {
          await run("git", ["add", "-A"], directory, context.signal)
          const text = await run("git", ["commit", "-m", message], directory, context.signal)
          return { ok: true, text: text || "commit criado" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      commitSelected: async (input, context) => {
        const { directory, message, files } = input as CommitSelectedInput
        if (!message.trim()) return { ok: false, text: "Mensagem vazia" } satisfies Result
        const clean = files.filter(safePath)
        if (!clean.length) return { ok: false, text: "Nenhum arquivo válido selecionado" } satisfies Result
        try {
          // The paths come from `git status --porcelain`, which is relative to the repository root.
          const root = await repoRoot(directory, context.signal)
          const stagedDeleted = new Set(
            (
              await runOptional(
                "git",
                ["diff", "--cached", "--name-only", "--diff-filter=D", "-z", "--"],
                root,
                context.signal,
              )
            )
              .split("\0")
              .filter(Boolean),
          )
          const stageable = clean.filter((path) => !stagedDeleted.has(path))
          if (stageable.length) {
            await run("git", ["add", "-A", "--", ...stageable], root, context.signal)
          }
          const text = await run("git", ["commit", "-m", message], directory, context.signal)
          return { ok: true, text: text || "commit criado" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      fileDiff: async (input, context) => {
        const { directory, path, from } = input as DiffInput
        if (!safePath(path) || (from !== undefined && !safePath(from))) return { text: "Caminho inválido" }
        const root = await repoRoot(directory, context.signal)
        // Untracked: a file, or every file of a directory git lists as one entry.
        const others = (
          await runRaw("git", ["ls-files", "--others", "--exclude-standard", "-z", "--", path], root, context.signal)
        )
          .split("\0")
          .filter(Boolean)
        if (others.length) {
          const shown = others.slice(0, UNTRACKED_DIFF_FILES)
          const parts: string[] = []
          for (const file of shown) {
            parts.push(
              await runRaw("git", [...DIFF_ARGS, "--no-index", "--", "/dev/null", file], root, context.signal),
            )
          }
          const text = parts
            .map((part) => part.replace(/\n+$/, ""))
            .filter(Boolean)
            .join("\n")
          return others.length > shown.length ? { text, truncated: true } : { text }
        }
        const base = await diffBase(root, context.signal)
        const paths = from && from !== path ? [from, path] : [path]
        const text = await runRaw("git", [...DIFF_ARGS, "-M", base, "--", ...paths], root, context.signal)
        return { text: text.replace(/\n+$/, "") }
      },

      pr: async (input, context) => {
        const { directory, title } = input as PrInput
        try {
          const args = ["pr", "create", "--fill"]
          if (title) args.push("--title", title)
          const text = await run("gh", args, directory, context.signal)
          return { ok: true, text: text || "PR criado" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },
    })
  },
})
