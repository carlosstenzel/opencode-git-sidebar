import { describe, expect, it, vi } from "vitest"
import { createLatestGuard } from "../src/ui-helpers.js"
import { load, type LoadDeps } from "../src/gui-load.js"

type Status = { repo: string; branch: string; dirty: boolean; changes: number; ahead: number; behind: number; upstream: string }
type Pull = { number: number; title: string; url: string; branch: string; checks: "success" | "failure" | "none" }
type Issue = { number: number; title: string; url: string; author: string; labels: string[]; comments: number; date: string }
type Branch = { name: string; current: boolean; upstream: string; ahead: number; behind: number; hash: string; subject: string; date: string }
type Commit = { hash: string; short: string; subject: string; author: string; date: string; parents: string[]; refs: string[]; files: string[] }
type Change = { status: string; path: string; from?: string; additions?: number; deletions?: number; binary?: boolean }

function makeDeps(): {
  guard: ReturnType<typeof createLatestGuard>
  rpc: {
    status: ReturnType<typeof vi.fn>
    pulls: ReturnType<typeof vi.fn>
    issues: ReturnType<typeof vi.fn>
    branches: ReturnType<typeof vi.fn>
    commits: ReturnType<typeof vi.fn>
    changes: ReturnType<typeof vi.fn>
  }
  captured: {
    status: Status | undefined
    pulls: Pull[]
    issues: Issue[]
    branches: Branch[]
    commits: Commit[]
    changes: Change[]
    selected: Set<string>
    busy: boolean | undefined
    loaded: boolean | undefined
    error: string | undefined
  }
  deps: LoadDeps
} {
  const guard = createLatestGuard()
  const captured = {
    status: undefined as Status | undefined,
    pulls: [] as Pull[],
    issues: [] as Issue[],
    branches: [] as Branch[],
    commits: [] as Commit[],
    changes: [] as Change[],
    selected: new Set<string>(),
    busy: undefined as boolean | undefined,
    loaded: undefined as boolean | undefined,
    error: undefined as string | undefined,
  }

  const rpc = {
    status: vi.fn(async (): Promise<Status> => ({ repo: "test-repo", branch: "main", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" })),
    pulls: vi.fn(async (): Promise<Pull[]> => []),
    issues: vi.fn(async (): Promise<Issue[]> => []),
    branches: vi.fn(async (): Promise<Branch[]> => []),
    commits: vi.fn(async (): Promise<Commit[]> => []),
    changes: vi.fn(async (): Promise<Change[]> => []),
  }

  const deps: LoadDeps = {
    directory: () => "/test/repo",
    guard,
    rpc: rpc as LoadDeps["rpc"],
    setStatus: (v) => { captured.status = v },
    setPulls: (v) => { captured.pulls = v },
    setIssues: (v) => { captured.issues = v },
    setBranches: (v) => { captured.branches = v },
    setCommits: (v) => { captured.commits = v },
    setChanges: (v) => { captured.changes = v },
    setSelected: (v) => { captured.selected = v },
    selected: () => captured.selected,
    setBusy: (v) => { captured.busy = v },
    setLoaded: (v) => { captured.loaded = v },
    setError: (v) => { captured.error = v },
    lastDirRef: { current: "" },
  }

  return { guard, rpc, captured, deps }
}

describe("load()", () => {
  it("chama RPC e define status quando diretório válido", async () => {
    const { rpc, captured, deps } = makeDeps()

    await load("/test/repo", deps)

    expect(rpc.status).toHaveBeenCalled()
    expect(captured.status?.repo).toBe("test-repo")
    expect(captured.loaded).toBe(true)
    expect(captured.busy).toBe(false)
    expect(captured.error).toBeUndefined()
  })

  it("não chama RPC quando diretório está vazio", async () => {
    const { rpc, captured, deps } = makeDeps()

    await load(undefined, { ...deps, directory: () => undefined })

    expect(rpc.status).not.toHaveBeenCalled()
    expect(captured.loaded).toBe(true)
    expect(captured.busy).toBe(false)
    expect(captured.error).toBeUndefined()
  })

  it("define error e loaded=true quando RPC falha", async () => {
    const { rpc, captured, deps } = makeDeps()
    rpc.status.mockRejectedValueOnce(new Error("falha de rede"))

    await load("/test/repo", deps)

    expect(captured.error).toBe("falha de rede")
    expect(captured.loaded).toBe(true)
    expect(captured.busy).toBe(false)
  })

  it("não atualiza signals quando token da guarda está desatualizado", async () => {
    const { rpc, captured, deps, guard } = makeDeps()
    let resolveStatus!: (value: Status) => void
    const statusPromise = new Promise<Status>((resolve) => { resolveStatus = resolve })
    rpc.status.mockReturnValue(statusPromise)

    const loadPromise = load("/test/repo", deps)

    // Invalida a guarda enquanto o RPC está pendente
    guard.invalidate()

    resolveStatus({ repo: "test-repo", branch: "main", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" })
    await loadPromise

    expect(captured.status).toBeUndefined()
    expect(captured.loaded).toBe(false)
    expect(captured.busy).toBe(true)
  })

  it("limpa estado ao trocar de diretório antes de carregar", async () => {
    const { rpc, captured, deps, guard } = makeDeps()

    // Primeiro carregamento estabelece lastDirRef (RPC resolvido imediatamente)
    const firstLastDirRef = { current: "" }
    await load("/old/repo", { ...deps, directory: () => "/old/repo", lastDirRef: firstLastDirRef })
    expect(firstLastDirRef.current).toBe("/old/repo")

    // Preenche estado antigo
    captured.status = { repo: "old", branch: "old", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" } as Status
    captured.pulls = [{ number: 1, title: "old", url: "", branch: "old", checks: "none" }] as Pull[]

    // Segundo carregamento com RPC pendente
    let resolveStatus!: (value: Status) => void
    const statusPromise = new Promise<Status>((resolve) => { resolveStatus = resolve })
    rpc.status.mockReturnValue(statusPromise)

    const secondLastDirRef = { current: firstLastDirRef.current }
    const loadPromise = load("/new/repo", { ...deps, directory: () => "/new/repo", lastDirRef: secondLastDirRef })
    // Estado deve ser limpo antes do RPC resolver
    expect(captured.status).toBeUndefined()
    expect(captured.pulls).toEqual([])

    resolveStatus({ repo: "test-repo", branch: "main", dirty: false, changes: 0, ahead: 0, behind: 0, upstream: "" })
    await loadPromise

    expect(secondLastDirRef.current).toBe("/new/repo")
  })

  it("usa directory() quando dir não é fornecido", async () => {
    const { rpc, captured, deps } = makeDeps()
    let directoryCalls = 0
    const directoryFn = () => { directoryCalls++; return "/from-signal" }

    await load(undefined, { ...deps, directory: directoryFn })

    expect(directoryCalls).toBe(1)
    expect(rpc.status).toHaveBeenCalledWith("/from-signal")
  })
})
