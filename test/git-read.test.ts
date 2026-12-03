import { execFile } from "node:child_process"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
import { promisify } from "node:util"
import { readBranches, readChanges, readCommits, readStatus } from "../src/git-read.js"
import { createRepo, testGitEnv } from "./helpers/repo.js"

const exec = promisify(execFile)

// readStatus/readChanges spawn git with the process environment: keep them hermetic too.
process.env.GIT_CONFIG_GLOBAL = "/dev/null"
process.env.GIT_CONFIG_NOSYSTEM = "1"
const emptyStatus = {
  repo: "",
  branch: "",
  dirty: false,
  changes: 0,
  ahead: 0,
  behind: 0,
  upstream: "",
}

async function nonRepoDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "git-sidebar-nonrepo-"))
  return {
    directory,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}

describe("readStatus", () => {
  it("retorna status vazio fora de um work tree", async () => {
    const nonRepo = await nonRepoDirectory()
    try {
      expect(await readStatus(nonRepo.directory)).toEqual(emptyStatus)
    } finally {
      await nonRepo.cleanup()
    }
  })

  it("retorna status vazio em repositório bare", async () => {
    const repo = await createRepo({ bare: true })
    try {
      expect(await readStatus(repo.directory)).toEqual(emptyStatus)
    } finally {
      await repo.cleanup()
    }
  })

  it("usa o basename do top-level quando chamado de um subdiretório", async () => {
    const repo = await createRepo()
    try {
      await repo.write("src/nested/arquivo.txt", "conteudo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("src/nested/novo.txt", "novo\n")

      const nested = join(repo.directory, "src/nested")
      const rootStatus = await readStatus(repo.directory)
      const nestedStatus = await readStatus(nested)
      expect(nestedStatus).toEqual(rootStatus)
      expect(nestedStatus.repo).toBe(basename(repo.directory))

      const rootChanges = await readChanges(repo.directory)
      const nestedChanges = await readChanges(nested)
      expect(nestedChanges).toEqual(rootChanges)
      expect(nestedChanges).toEqual([
        { status: "??", path: "src/nested/novo.txt", additions: 1, deletions: 0, binary: false },
      ])
    } finally {
      await repo.cleanup()
    }
  })

  it("mantém (desanexado) somente para HEAD destacado em repositório real", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("checkout", "--detach", "-q")

      const status = await readStatus(repo.directory)
      expect(status.branch).toBe("(desanexado)")
      expect(status.repo).toBe(basename(repo.directory))
      expect(status.changes).toBe(0)
    } finally {
      await repo.cleanup()
    }
  })

  it("mantém o nome da branch em repositório recém-inicializado sem commits", async () => {
    const repo = await createRepo()
    try {
      const branch = await repo.git("symbolic-ref", "--short", "HEAD")
      const status = await readStatus(repo.directory)
      expect(branch).not.toBe("")
      expect(status.branch).toBe(branch)
      expect(status.branch).not.toBe("(desanexado)")
      expect(status.repo).toBe(basename(repo.directory))
    } finally {
      await repo.cleanup()
    }
  })
})

describe("readChanges", () => {
  it("preserva staged, unstaged, untracked e stats atuais", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "one\ntwo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")

      await repo.write("a.txt", "one\ntwo\nthree\n")
      await repo.write("staged.txt", "l1\nl2\n")
      await repo.git("add", "staged.txt")
      await repo.write("untracked.txt", "u1\nu2\nu3\n")

      expect(await readChanges(repo.directory)).toEqual([
        { status: "M", path: "a.txt", additions: 1, deletions: 0, binary: false },
        { status: "A", path: "staged.txt", additions: 2, deletions: 0, binary: false },
        { status: "??", path: "untracked.txt", additions: 3, deletions: 0, binary: false },
      ])
    } finally {
      await repo.cleanup()
    }
  })

  it("devolve lista vazia fora de um repositório", async () => {
    const nonRepo = await nonRepoDirectory()
    try {
      expect(await readChanges(nonRepo.directory)).toEqual([])
    } finally {
      await nonRepo.cleanup()
    }
  })
})

async function createBare() {
  const bare = await mkdtemp(join(tmpdir(), "git-sidebar-bare-"))
  await exec("git", ["init", "--bare", "-q", bare], { env: testGitEnv })
  await exec("git", ["symbolic-ref", "HEAD", "refs/heads/main"], { cwd: bare, env: testGitEnv })
  return bare
}

async function setupWithRemote() {
  const repo = await createRepo()
  const bare = await createBare()
  await repo.git("remote", "add", "origin", bare)
  return { repo, bare }
}

async function cloneOf(bare: string) {
  const directory = await mkdtemp(join(tmpdir(), "git-sidebar-clone-"))
  await exec("git", ["clone", "-q", bare, directory], { env: testGitEnv })
  await exec("git", ["config", "user.name", "Git Sidebar Tests"], { cwd: directory, env: testGitEnv })
  await exec("git", ["config", "user.email", "git-sidebar-tests@example.com"], {
    cwd: directory,
    env: testGitEnv,
  })
  const git = async (...args: string[]) => {
    const { stdout } = await execFile("git", args, { cwd: directory, env: testGitEnv, encoding: "utf8" })
    return String(stdout ?? "").trim()
  }
  return {
    directory,
    git,
    write: async (path: string, content: string) => {
      const file = join(directory, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, content)
    },
  }
}

describe("readBranches", () => {
  it("preserva ordem local/remota, branch atual e pula origin/HEAD", async () => {
    const { repo, bare } = await setupWithRemote()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("branch", "-m", "main")
      await repo.git("push", "-u", "origin", "main")

      await repo.write("b.txt", "b\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "feature commit")
      await repo.git("checkout", "-b", "feature")
      await repo.git("push", "-u", "origin", "feature")
      await repo.git("checkout", "feature")

      const branches = await readBranches(repo.directory)
      const names = branches.map((b) => b.name)
      expect(names).not.toContain("origin/HEAD")
      expect(names).toContain("main")
      expect(names).toContain("feature")
      const current = branches.find((b) => b.current)
      expect(current?.name).toBe("feature")
      const main = branches.find((b) => b.name === "main")
      expect(main?.upstream).toBe("origin/main")
    } finally {
      await repo.cleanup()
      await rm(bare, { recursive: true, force: true })
    }
  })

  it("retorna ahead/behind de upstream ahead, behind e ahead+behind", async () => {
    const { repo, bare } = await setupWithRemote()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("branch", "-m", "main")
      await repo.git("push", "-u", "origin", "main")

      // ahead: commit local que o remoto não tem
      await repo.write("extra.txt", "extra\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "local only")

      const branches = await readBranches(repo.directory)
      const main = branches.find((b) => b.name === "main")
      expect(main?.ahead).toBe(1)
      expect(main?.behind).toBe(0)

      // behind+ ahead: outro repo faz push de um commit diferente, depois fetch
      const otherDir = await mkdtemp(join(tmpdir(), "git-sidebar-other-"))
      try {
        await exec("git", ["init", "-q", otherDir], { env: testGitEnv })
        await exec("git", ["config", "user.name", "Git Sidebar Tests"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["config", "user.email", "git-sidebar-tests@example.com"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["remote", "add", "origin", bare], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["fetch", "origin"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["checkout", "-b", "main", "origin/main"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["branch", "-m", "main"], { cwd: otherDir, env: testGitEnv })
        const otherWrite = async (path: string, content: string) => {
          const file = join(otherDir, path)
          await mkdir(dirname(file), { recursive: true })
          await writeFile(file, content)
        }
        await otherWrite("remote.txt", "remote\n")
        await exec("git", ["add", "-A"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["commit", "-q", "-m", "remote only"], { cwd: otherDir, env: testGitEnv })
        await exec("git", ["push", "origin", "main"], { cwd: otherDir, env: testGitEnv })
        await repo.git("fetch", "origin")

        const branches2 = await readBranches(repo.directory)
        const main2 = branches2.find((b) => b.name === "main")
        expect(main2?.ahead).toBe(1)
        expect(main2?.behind).toBe(1)
      } finally {
        await rm(otherDir, { recursive: true, force: true })
      }
    } finally {
      await repo.cleanup()
      await rm(bare, { recursive: true, force: true })
    }
  })

  it("trata upstream ausente e [gone] como zero/zero", async () => {
    const { repo, bare } = await setupWithRemote()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("branch", "-m", "main")
      await repo.git("push", "-u", "origin", "main")
      await repo.git("checkout", "-b", "feature-branch")
      await repo.git("push", "-u", "origin", "feature-branch")

      // branch local sem upstream
      await repo.git("checkout", "-b", "no-upstream")
      await repo.write("x.txt", "x\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "no upstream")

      // upstream gone: deletar branch remota e fazer fetch com prune
      await exec("git", ["push", "origin", "--delete", "feature-branch"], { cwd: repo.directory, env: testGitEnv })
      await repo.git("fetch", "--prune", "origin")

      const branches = await readBranches(repo.directory)
      const noUpstream = branches.find((b) => b.name === "no-upstream")
      expect(noUpstream?.upstream).toBe("")
      expect(noUpstream?.ahead).toBe(0)
      expect(noUpstream?.behind).toBe(0)

      const gone = branches.find((b) => b.name === "feature-branch")
      expect(gone?.upstream).toBe("origin/feature-branch")
      expect(gone?.ahead).toBe(0)
      expect(gone?.behind).toBe(0)
    } finally {
      await repo.cleanup()
      await rm(bare, { recursive: true, force: true })
    }
  })

  it("respeita limit", async () => {
    const { repo, bare } = await setupWithRemote()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("branch", "-m", "main")
      await repo.git("push", "-u", "origin", "main")

      for (let i = 1; i <= 5; i++) {
        await repo.git("checkout", `-b`, `branch-${i}`)
        await repo.write(`file-${i}.txt`, `${i}\n`)
        await repo.git("add", "-A")
        await repo.git("commit", `-m`, `branch ${i}`)
        await repo.git("checkout", "main")
      }

      const branches = await readBranches(repo.directory, 3)
      expect(branches.length).toBe(3)
    } finally {
      await repo.cleanup()
      await rm(bare, { recursive: true, force: true })
    }
  })
})

describe("readCommits", () => {
  it("preserva ordem, limite e metadados", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "first commit")
      await repo.write("b.txt", "b\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "second commit")

      const commits = await readCommits(repo.directory, 1)
      expect(commits.length).toBe(1)
      expect(commits[0].subject).toBe("second commit")
      expect(commits[0].author).toBe("Git Sidebar Tests")
      expect(commits[0].date).toContain("202")
      expect(Array.isArray(commits[0].files)).toBe(true)
    } finally {
      await repo.cleanup()
    }
  })

  it("associa arquivos a cada commit, incluindo paths com espaços", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "commit com arquivo simples")
      await repo.write("meu documento.txt", "conteudo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "commit com caminho com espacos")

      const commits = await readCommits(repo.directory)
      const withSpace = commits.find((c) => c.subject === "commit com caminho com espacos")
      expect(withSpace?.files).toContain("meu documento.txt")
      const simple = commits.find((c) => c.subject === "commit com arquivo simples")
      expect(simple?.files).toContain("a.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("mantém lista vazia para commit sem arquivos", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "commit com arquivo")
      await repo.git("commit", "--allow-empty", "-m", "commit vazio")

      const commits = await readCommits(repo.directory)
      const empty = commits.find((c) => c.subject === "commit vazio")
      expect(empty?.files).toEqual([])
    } finally {
      await repo.cleanup()
    }
  })

  it("lê os pais do merge e as refs da branch", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      const branch = await repo.git("symbolic-ref", "--short", "HEAD")

      await repo.git("checkout", "-b", "feature")
      await repo.write("b.txt", "b\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "feature commit")
      await repo.git("checkout", branch)
      await repo.write("c.txt", "c\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "main commit")
      await repo.git("merge", "--no-ff", "feature", "-m", "merge feature")

      const commits = await readCommits(repo.directory)
      const merge = commits.find((commit) => commit.subject === "merge feature")
      expect(merge?.parents.length).toBe(2)
      expect(merge?.refs).toContain(`HEAD -> ${branch}`)
      const feature = commits.find((commit) => commit.subject === "feature commit")
      expect(feature?.refs).toContain("feature")
    } finally {
      await repo.cleanup()
    }
  })

  it("com all inclui commit de outra branch e respeita o limite", async () => {
    const repo = await createRepo()
    try {
      const commitAt = async (message: string, date: string) => {
        await repo.git("add", "-A")
        await exec("git", ["commit", "-m", message], {
          cwd: repo.directory,
          env: { ...testGitEnv, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
          encoding: "utf8",
        })
      }
      await repo.write("base.txt", "base\n")
      await commitAt("base", "2026-01-01T10:00:00+00:00")
      const branch = await repo.git("symbolic-ref", "--short", "HEAD")
      for (let i = 1; i <= 5; i++) {
        await repo.write(`main-${i}.txt`, `${i}\n`)
        await commitAt(`main ${i}`, `2026-01-0${i + 1}T10:00:00+00:00`)
      }

      await repo.git("checkout", "-b", "other")
      await repo.write("other.txt", "other\n")
      await commitAt("other only", "2026-01-07T10:00:00+00:00")
      await repo.git("checkout", branch)

      const defaultCommits = await readCommits(repo.directory, 5)
      expect(defaultCommits.map((commit) => commit.subject)).not.toContain("other only")

      const allCommits = await readCommits(repo.directory, 5, undefined, true)
      expect(allCommits.length).toBe(5)
      expect(allCommits.map((commit) => commit.subject)).toContain("other only")
      // O commit exclusivo da outra branch precisa vir com os arquivos da mesma flag: sem `all`
      // na chamada `--name-only`, ele apareceria com `files: []`.
      expect(allCommits.find((commit) => commit.subject === "other only")?.files).toContain("other.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("com all ignora stash e inclui commits de tag e de branch remota", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "base")

      await repo.write("tagged.txt", "tagged\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "tagged only")
      await repo.git("tag", "v1.0")
      await repo.git("reset", "--hard", "HEAD~1")

      await repo.write("remote.txt", "remote\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "remote only")
      const remoteHash = await repo.git("rev-parse", "HEAD")
      await repo.git("update-ref", "refs/remotes/origin/remote-only", remoteHash)
      await repo.git("reset", "--hard", "HEAD~1")

      await repo.write("a.txt", "dirty\n")
      await repo.git("stash")
      expect(await repo.git("stash", "list")).not.toBe("")

      const commits = await readCommits(repo.directory, 50, undefined, true)
      const subjects = commits.map((commit) => commit.subject)
      expect(
        subjects.some((subject) => subject.startsWith("WIP on") || subject.startsWith("index on")),
      ).toBe(false)
      expect(subjects).toContain("tagged only")
      expect(subjects).toContain("remote only")
    } finally {
      await repo.cleanup()
    }
  })

  it("usa decoração curta mesmo com log.decorate=full configurado", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      const branch = await repo.git("symbolic-ref", "--short", "HEAD")
      await repo.git("config", "log.decorate", "full")

      const commits = await readCommits(repo.directory)
      expect(commits[0]?.refs).toContain(`HEAD -> ${branch}`)
      expect(commits[0]?.refs.some((ref) => ref.includes("refs/heads/"))).toBe(false)
    } finally {
      await repo.cleanup()
    }
  })

  it("preserva a semântica atual para root e merge sem --root/-m", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "root commit")
      await repo.git("commit", "--allow-empty", "-m", "empty commit")

      const commits = await readCommits(repo.directory)
      const root = commits.find((c) => c.subject === "root commit")
      expect(root?.files).toEqual(["a.txt"])
      const empty = commits.find((c) => c.subject === "empty commit")
      expect(empty?.files).toEqual([])
    } finally {
      await repo.cleanup()
    }
  })

  it("ordena pais depois dos filhos mesmo com datas invertidas entre branches", async () => {
    const repo = await createRepo()
    const commitAt = async (message: string, date: string) => {
      const env = { ...testGitEnv, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
      await exec("git", ["commit", "--allow-empty", "-m", message], {
        cwd: repo.directory,
        env,
      })
    }
    try {
      // Two tips: the parent is dated later than its child, so the default
      // commit-date walk lists the parent first and the lane layout loses the edge.
      await commitAt("parent", "2020-06-01T00:00:00Z")
      await repo.git("checkout", "-q", "-b", "feat")
      await commitAt("child", "2019-01-01T00:00:00Z")
      await repo.git("checkout", "-q", "master")

      const commits = await readCommits(repo.directory, 20, undefined, true)
      expect(commits.map((c) => c.subject)).toEqual(["child", "parent"])
      expect(commits[0]?.parents).toEqual([commits[1]?.hash])
    } finally {
      await repo.cleanup()
    }
  })
})
