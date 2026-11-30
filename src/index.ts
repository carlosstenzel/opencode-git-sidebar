import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { Git } from "./rpc.js"

const exec = promisify(execFile)

type DirectoryInput = { directory: string }
type PrInput = { directory: string; title?: string }
type Status = {
  branch: string
  dirty: boolean
  changes: number
  ahead: number
  behind: number
  upstream: string
}
type Pull = {
  number: number
  title: string
  url: string
  branch: string
  checks: "success" | "failure" | "none"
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

export default Plugin.define({
  id: "git-sidebar",
  async setup(ctx) {
    await ctx.rpc.register(Git, {
      status: async (input, context) => {
        const { directory } = input as DirectoryInput
        const branch =
          (await runOptional("git", ["rev-parse", "--abbrev-ref", "HEAD"], directory, context.signal)) ||
          "(desanexado)"
        const porcelain = await runOptional("git", ["status", "--porcelain"], directory, context.signal)
        const changes = porcelain ? porcelain.split("\n").filter(Boolean).length : 0
        const upstream = await runOptional(
          "git",
          ["rev-parse", "--abbrev-ref", "@{upstream}"],
          directory,
          context.signal,
        )
        let ahead = 0
        let behind = 0
        if (upstream) {
          const counts = await runOptional(
            "git",
            ["rev-list", "--left-right", "--count", `${upstream}...HEAD`],
            directory,
            context.signal,
          )
          const [behindCount, aheadCount] = counts.split(/\s+/).map((value) => Number(value) || 0)
          behind = behindCount
          ahead = aheadCount
        }
        return {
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

      push: async (input, context) => {
        const { directory } = input as DirectoryInput
        try {
          const text = await run("git", ["push", "-u", "origin", "HEAD"], directory, context.signal)
          return { ok: true, text: text || "push concluído" } satisfies Result
        } catch (error) {
          return { ok: false, text: errorMessage(error) } satisfies Result
        }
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
