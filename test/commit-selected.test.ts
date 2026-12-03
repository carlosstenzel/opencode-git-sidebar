import { describe, expect, it } from "vitest"
import { execFile } from "node:child_process"
import { join } from "node:path"
import { promisify } from "node:util"
import {
  commitPathsForSelection,
  planCommitSelected,
  commitSelectedPaths,
  type CommitSelectionPlan,
} from "../src/commit-selected.js"
import { createRepo } from "./helpers/repo.js"

const exec = promisify(execFile)

describe("commitPathsForSelection", () => {
  it("mantém apenas paths válidos e a ordem original", () => {
    const changes = [
      { status: "M", path: "a.txt" },
      { status: "M", path: "b.txt" },
    ]
    expect(
      commitPathsForSelection(["../evil", "a.txt", "", "-d", "b.txt"], changes),
    ).toEqual(["a.txt", "b.txt"])
  })

  it("acrescenta from após o respectivo rename (R), nunca para C", () => {
    expect(
      commitPathsForSelection(["novo.txt"], [{ status: "R", path: "novo.txt", from: "antigo.txt" }]),
    ).toEqual(["novo.txt", "antigo.txt"])

    expect(
      commitPathsForSelection(["novo.txt"], [{ status: "C", path: "novo.txt", from: "antigo.txt" }]),
    ).toEqual(["novo.txt"])
  })

  it("deduplica caminhos e froms preservando a ordem", () => {
    expect(
      commitPathsForSelection(["a.txt", "a.txt", "b.txt"], [
        { status: "M", path: "a.txt" },
        { status: "M", path: "b.txt" },
      ]),
    ).toEqual(["a.txt", "b.txt"])

    expect(
      commitPathsForSelection(["novo.txt", "antigo.txt"], [
        { status: "R", path: "novo.txt", from: "antigo.txt" },
      ]),
    ).toEqual(["novo.txt", "antigo.txt"])
  })

  it("devolve lista vazia para seleção vazia ou só paths inválidos", () => {
    const changes = [{ status: "M", path: "a.txt" }]
    expect(commitPathsForSelection([], changes)).toEqual([])
    expect(commitPathsForSelection(["../evil", ""], changes)).toEqual([])
  })
})

describe("planCommitSelected", () => {
  it("retorna root e commitPaths para um arquivo modificado tracked", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("a.txt", "a2\n")

      const plan = await planCommitSelected(repo.directory, ["a.txt"])
      expect(plan.root).toBe(repo.directory)
      expect(plan.commitPaths).toEqual(["a.txt"])
      expect(plan.intentPaths).toEqual([])
    } finally {
      await repo.cleanup()
    }
  })

  it("expande um diretório untracked nos arquivos concretos e marca todos como intent", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("sub/dir/b.txt", "b\n")
      await repo.write("sub/dir/c.txt", "c\n")

      // O status mostra o diretório como uma única entrada ?? sub/
      const plan = await planCommitSelected(repo.directory, ["sub/"])
      expect(plan.commitPaths).toEqual(["sub/dir/b.txt", "sub/dir/c.txt"])
      expect(plan.intentPaths).toEqual(["sub/dir/b.txt", "sub/dir/c.txt"])
    } finally {
      await repo.cleanup()
    }
  })

  it("marca como intent apenas arquivos sem entrada no index", async () => {
    const repo = await createRepo()
    try {
      await repo.write("tracked.txt", "t1\n")
      await repo.write("novo.txt", "novo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("tracked.txt", "t2\n") // modificado, já tem entrada no index
      await repo.write("outro-novo.txt", "outro\n") // untracked, sem entrada no index

      const plan = await planCommitSelected(repo.directory, ["tracked.txt", "outro-novo.txt"])
      expect(plan.commitPaths).toEqual(["tracked.txt", "outro-novo.txt"])
      expect(plan.intentPaths).toEqual(["outro-novo.txt"])
    } finally {
      await repo.cleanup()
    }
  })
})

describe("commitSelectedPaths em repositório temporário", () => {
  it("commita somente a modificação selecionada e preserva o outro staged", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.write("b.txt", "b1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")

      await repo.write("a.txt", "a2\n")
      await repo.write("b.txt", "b2\n")
      await repo.git("add", "b.txt") // b staged, a não staged

      const result = await commitSelectedPaths(repo.directory, "só a", ["a.txt"])
      expect(result.ok).toBe(true)
      expect(result.text).toContain("só a")

      const committed = (await repo.git("diff", "--name-only", "HEAD~1", "HEAD")).split("\n").filter(Boolean)
      expect(committed).toEqual(["a.txt"])

      // b continua staged (não entrou no commit nem foi tocado)
      const staged = (await repo.git("diff", "--cached", "--name-only")).split("\n").filter(Boolean)
      expect(staged).toContain("b.txt")
      expect(staged).not.toContain("a.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("adiciona um arquivo untracked via intent-to-add e commita", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("novo.txt", "conteudo novo\n")

      const result = await commitSelectedPaths(repo.directory, "adiciona novo", ["novo.txt"])
      expect(result.ok).toBe(true)

      const content = await repo.git("show", "HEAD:novo.txt")
      expect(content).toBe("conteudo novo")
    } finally {
      await repo.cleanup()
    }
  })

  it("expande diretório untracked e commita os arquivos concretos", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.write("sub/dir/b.txt", "b\n")
      await repo.write("sub/dir/c.txt", "c\n")

      const result = await commitSelectedPaths(repo.directory, "adiciona sub", ["sub/"])
      expect(result.ok).toBe(true)

      const committed = (await repo.git("diff", "--name-only", "HEAD~1", "HEAD")).split("\n").filter(Boolean)
      expect(committed).toEqual(["sub/dir/b.txt", "sub/dir/c.txt"])
      expect(await repo.git("show", "HEAD:sub/dir/b.txt")).toBe("b")
      expect(await repo.git("show", "HEAD:sub/dir/c.txt")).toBe("c")
    } finally {
      await repo.cleanup()
    }
  })

  it("comita uma exclusão staged de arquivo", async () => {
    const repo = await createRepo()
    try {
      await repo.write("del.txt", "conteudo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("rm", "-q", "del.txt")

      const result = await commitSelectedPaths(repo.directory, "remove del", ["del.txt"])
      expect(result.ok).toBe(true)

      const files = (await repo.git("ls-tree", "--name-only", "HEAD")).split("\n").filter(Boolean)
      expect(files).not.toContain("del.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("comita um rename selecionando o novo caminho (from incluso)", async () => {
    const repo = await createRepo()
    try {
      await repo.write("antigo.txt", "conteudo\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")
      await repo.git("mv", "antigo.txt", "novo.txt")

      const result = await commitSelectedPaths(repo.directory, "renomeia", ["novo.txt"])
      expect(result.ok).toBe(true)

      expect(await repo.git("show", "HEAD:novo.txt")).toBe("conteudo")
      const files = (await repo.git("ls-tree", "--name-only", "HEAD")).split("\n").filter(Boolean)
      expect(files).not.toContain("antigo.txt")
      expect(files).toContain("novo.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("commita o working tree do selecionado e preserva o staged não selecionado", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "v1\n")
      await repo.write("b.txt", "b1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")

      await repo.write("a.txt", "v2\n")
      await repo.git("add", "a.txt") // staged: v2
      await repo.write("a.txt", "v3\n") // working tree: v3 (não staged)
      await repo.write("b.txt", "b2\n")
      await repo.git("add", "b.txt") // b staged: b2

      const result = await commitSelectedPaths(repo.directory, "divergencia", ["a.txt"])
      expect(result.ok).toBe(true)

      // o selecionado pega o working tree (v3), não o staged (v2)
      expect(await repo.git("show", "HEAD:a.txt")).toBe("v3")
      // b continua staged (não entrou no commit nem foi tocado)
      const staged = (await repo.git("diff", "--cached", "--name-only")).split("\n").filter(Boolean)
      expect(staged).toContain("b.txt")
      expect(staged).not.toContain("a.txt")
    } finally {
      await repo.cleanup()
    }
  })

  it("exclui diretório untracked vazio dos paths de commit (não chega ao git commit)", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")

      // Diretório vazio no working tree: não aparece como ?? no git status,
      // mas o path pode ser selecionado pelo usuário.
      await exec("mkdir", ["emptydir"], { cwd: repo.directory })

      const plan = await planCommitSelected(repo.directory, ["emptydir"])
      expect(plan.commitPaths).not.toContain("emptydir")
      expect(plan.intentPaths).not.toContain("emptydir")

      // O commit não chega a falhar com pathspec inválido: não há paths válidos.
      const result = await commitSelectedPaths(repo.directory, "dir vazio", ["emptydir"])
      expect(result.ok).toBe(false)
      expect(result.text).toBe("Nenhum arquivo válido selecionado")
    } finally {
      await repo.cleanup()
    }
  })

  it("limpa o intent-to-add após falha de hook de commit", async () => {
    const repo = await createRepo()
    try {
      await repo.write("a.txt", "a1\n")
      await repo.git("add", "-A")
      await repo.git("commit", "-m", "initial")

      // hook pre-commit que sempre falha
      await repo.write(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n")
      await exec("chmod", ["+x", join(repo.directory, ".git/hooks/pre-commit")])

      await repo.write("novo.txt", "conteudo novo\n")
      const result = await commitSelectedPaths(repo.directory, "falha de hook", ["novo.txt"])
      expect(result.ok).toBe(false)

      // o intent-to-add foi desfeito: novo.txt não está mais no index
      const indexed = (await repo.git("ls-files", "-z", "--", "novo.txt")).split("\0").filter(Boolean)
      expect(indexed).toEqual([])
    } finally {
      await repo.cleanup()
    }
  })
})
