import { createLatestGuard, errorMessage } from "./ui-helpers.js"

type Status = {
  repo: string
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

type Issue = {
  number: number
  title: string
  url: string
  author: string
  labels: string[]
  comments: number
  date: string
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
  parents: string[]
  refs: string[]
  files: string[]
}

type Change = {
  status: string
  path: string
  from?: string
  additions?: number
  deletions?: number
  binary?: boolean
}

export type LoadDeps = {
  directory: () => string | undefined
  guard: ReturnType<typeof createLatestGuard>
  rpc: {
    status: (directory: string) => Promise<Status>
    pulls: (directory: string) => Promise<Pull[]>
    issues: (directory: string) => Promise<Issue[]>
    branches: (directory: string, limit?: number) => Promise<Branch[]>
    commits: (directory: string, limit?: number) => Promise<Commit[]>
    changes: (directory: string) => Promise<Change[]>
  }
  setStatus: (s: Status | undefined) => void
  setPulls: (p: Pull[]) => void
  setIssues: (i: Issue[]) => void
  setBranches: (b: Branch[]) => void
  setCommits: (c: Commit[]) => void
  setChanges: (c: Change[]) => void
  setSelected: (s: Set<string>) => void
  selected: () => Set<string>
  setBusy: (b: boolean) => void
  setLoaded: (l: boolean) => void
  setError: (e: string | undefined) => void
  lastDirRef: { current: string }
}

export async function load(
  dir: string | undefined,
  deps: LoadDeps,
): Promise<void> {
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
    deps.setSelected(new Set<string>())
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
    deps.setSelected(new Set<string>())
    deps.setError(undefined)
    deps.setLoaded(false)
    deps.lastDirRef.current = targetDir
  }

  deps.setBusy(true)
  try {
    const [nextStatus, nextPulls, nextIssues, nextBranches, nextCommits, nextChanges] = (await Promise.all([
      deps.rpc.status(targetDir),
      deps.rpc.pulls(targetDir),
      deps.rpc.issues(targetDir),
      deps.rpc.branches(targetDir, 60),
      deps.rpc.commits(targetDir, 20),
      deps.rpc.changes(targetDir),
    ])) as [Status, Pull[], Issue[], Branch[], Commit[], Change[]]
    if (!deps.guard.isCurrent(token)) return
    deps.setStatus(nextStatus)
    deps.setPulls(nextPulls)
    deps.setIssues(nextIssues)
    deps.setBranches(nextBranches)
    deps.setCommits(nextCommits)
    deps.setChanges(nextChanges)
    const valid = new Set(nextChanges.map((change) => change.path))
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
