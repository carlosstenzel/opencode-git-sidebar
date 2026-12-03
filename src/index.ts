import { Plugin } from "@opencode/plugin"
import {
  diffBase,
  errorMessage,
  repoRoot,
  run,
  runOptional,
  runRaw,
  safePath,
  safeRef,
} from "./git-exec.js"

import { commitSelectedPaths } from "./commit-selected.js"

import { readBranches, readChanges, readCommits, readStatus, type Branch, type Commit } from "./git-read.js"
import { Git } from "./rpc.js"

type DirectoryInput = { directory: string }
type LimitInput = { directory: string; limit?: number }
type CommitsInput = LimitInput & { all?: boolean }
type PrInput = { directory: string; title?: string }
type BranchActionInput = { directory: string; action: "checkout" | "create" | "delete" | "merge"; name: string }
type CommitInput = { directory: string; message: string }
type CommitSelectedInput = { directory: string; message: string; files: string[] }
type DiffInput = { directory: string; path: string; from?: string }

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

const DIFF_ARGS = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff"]
const UNTRACKED_DIFF_FILES = 100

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

export default Plugin.define({
  id: "git-sidebar",
  async setup(ctx) {
    await ctx.rpc.register(Git, {
      status: async (input, context) => {
        const { directory } = input as DirectoryInput
        return readStatus(directory, context.signal)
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
            { signal: context.signal },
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
            { signal: context.signal },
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
        return readBranches(directory, limit, context.signal)
      },

      commits: async (input, context) => {
        const { directory, limit, all } = input as CommitsInput
        return readCommits(directory, limit, context.signal, all)
      },

      changes: async (input, context) => {
        const { directory } = input as DirectoryInput
        return readChanges(directory, context.signal)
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
          const text = await run("git", commands[action], directory, { signal: context.signal })
          return { ok: true, text: text || `branch ${action} concluído` } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      pull: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const text = await run("git", ["pull", "--ff-only"], directory, { signal: context.signal })
          return { ok: true, text: text || "pull concluído" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      push: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const text = await run("git", ["push", "-u", "origin", "HEAD"], directory, { signal: context.signal })
          return { ok: true, text: text || "push concluído" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },

      commit: async (input, context) => {
        const { directory, message } = input as CommitInput
        if (!message.trim()) return { ok: false, text: "Mensagem vazia" } satisfies Result
        try {
          await run("git", ["add", "-A"], directory, { signal: context.signal })
          const text = await run("git", ["commit", "-m", message], directory, { signal: context.signal })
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
        return await commitSelectedPaths(directory, message, clean, context.signal)
      },

      fileDiff: async (input, context) => {
        const { directory, path, from } = input as DiffInput
        if (!safePath(path) || (from !== undefined && !safePath(from))) return { text: "Caminho inválido" }
        const root = await repoRoot(directory, context.signal)
        // Untracked: a file, or every file of a directory git lists as one entry.
        const others = (
          await runRaw("git", ["ls-files", "--others", "--exclude-standard", "-z", "--", path], root, {
            signal: context.signal,
          })
        )
          .split("\0")
          .filter(Boolean)
        if (others.length) {
          const shown = others.slice(0, UNTRACKED_DIFF_FILES)
          const parts: string[] = []
          for (const file of shown) {
            parts.push(
              await runRaw("git", [...DIFF_ARGS, "--no-index", "--", "/dev/null", file], root, {
                signal: context.signal,
              }),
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
        const text = await runRaw("git", [...DIFF_ARGS, "-M", base, "--", ...paths], root, {
          signal: context.signal,
        })
        return { text: text.replace(/\n+$/, "") }
      },

      pr: async (input, context) => {
        const { directory, title } = input as PrInput
        try {
          const args = ["pr", "create", "--fill"]
          if (title) args.push("--title", title)
          const text = await run("gh", args, directory, { signal: context.signal })
          return { ok: true, text: text || "PR criado" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
      },
    })
  },
})
