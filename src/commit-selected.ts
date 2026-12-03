import { parseStatus, type Change } from "./git-parse.js"
import { errorMessage, repoRoot, run, runRaw, safePath } from "./git-exec.js"
import { lstat, readdir } from "node:fs/promises"
import { join } from "node:path"

export type CommitSelectionPlan = {
  root: string
  commitPaths: string[]
  intentPaths: string[]
}

// Filtra os selecionados com `safePath`, mantém a ordem e acrescenta o `from` de um rename
// logo após o respectivo caminho novo. `from` só entra quando o status contém `R` (rename),
// nunca para `C` (copy). Duplicatas são removidas.
export function commitPathsForSelection(selected: string[], changes: Change[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const add = (path: string) => {
    if (!safePath(path)) return
    if (!seen.has(path)) {
      seen.add(path)
      result.push(path)
    }
  }
  for (const path of selected) {
    add(path)
    const change = changes.find((c) => c.path === path && c.status.includes("R"))
    if (change?.from) {
      add(change.from)
    }
  }
  return result
}

export async function planCommitSelected(
  directory: string,
  selected: string[],
  signal?: AbortSignal,
): Promise<CommitSelectionPlan> {
  const root = await repoRoot(directory, signal)
  const raw = await runRaw("git", ["status", "--porcelain", "-z"], directory, { signal })
  const changes = parseStatus(raw)

  const initialPaths = commitPathsForSelection(selected, changes)

  // Os selecionados que aparecem como untracked (`??`) no status.
  const untrackedPaths = new Set(changes.filter((c) => c.status === "??").map((c) => c.path))

  const commitPaths: string[] = []
  const seenCommit = new Set<string>()
  // Paths mantidos como estão porque não há nada a commitar neles (ex.: diretório untracked vazio).
  // Nunca recebem intent-to-add.
  const keepAsIs = new Set<string>()
  const addCommit = (path: string) => {
    if (!seenCommit.has(path)) {
      seenCommit.add(path)
      commitPaths.push(path)
    }
  }
  for (const path of initialPaths) addCommit(path)

  // Expande diretórios untracked nos arquivos concretos que o git lista.
  for (const path of initialPaths) {
    if (!untrackedPaths.has(path)) continue
    const listed = await runRaw(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z", "--", `:(literal)${path}`],
      root,
      { signal },
    )
    const files = listed.split("\0").filter(Boolean)
    if (files.length === 0) {
      // Diretório vazio: mantém o path original e não cria intent-to-add.
      keepAsIs.add(path)
      continue
    }
    const isDirectory = files.some((file) => file !== path)
    if (isDirectory) {
      const idx = commitPaths.indexOf(path)
      if (idx !== -1) {
        commitPaths.splice(idx, 1)
        for (const file of files) addCommit(file)
      }
    }
    // Senão é um arquivo untracked único: já está na lista de commit.
  }

  // intentPaths: arquivos da lista de commit sem entrada no index E presentes no working tree
  // como untracked (--others). Arquivos já deletados/renomeados (não existem no working tree
  // nem no index) não são candidatos a intent-to-add.
  let indexedRaw = ""
  let othersRaw = ""
  if (commitPaths.length) {
    const [indexedResult, othersResult] = await Promise.all([
      runRaw("git", ["ls-files", "-z", "--", ...commitPaths.map((p) => `:(literal)${p}`)], root, { signal }),
      runRaw(
        "git",
        ["ls-files", "--others", "--exclude-standard", "-z", "--", ...commitPaths.map((p) => `:(literal)${p}`)],
        root,
        { signal },
      ),
    ])
    indexedRaw = indexedResult
    othersRaw = othersResult
  }
  const indexed = new Set(indexedRaw.split("\0").filter(Boolean))
  const others = new Set(othersRaw.split("\0").filter(Boolean))
  const intentPaths = commitPaths.filter((p) => !indexed.has(p) && others.has(p) && !keepAsIs.has(p))

  // Exclui paths de diretório vazio untracked: não há nada para commitar e
  // `git commit --only -- <dir-vazio>` falharia. `keepAsIs` já cobre o caso
  // detectado via `ls-files --others` vazio; este filtro cobre diretórios
  // vazios que o `git status` não lista (não aparecem como `??`).
  const finalCommitPaths: string[] = []
  for (const p of commitPaths) {
    if (keepAsIs.has(p)) continue
    try {
      const stat = await lstat(join(root, p))
      if (stat.isDirectory()) {
        const entries = await readdir(join(root, p))
        if (entries.length === 0) continue
      }
    } catch {
      // Se não dá para statar, mantém o path (deixa o commit reportar o erro).
    }
    finalCommitPaths.push(p)
  }

  return {
    root,
    commitPaths: finalCommitPaths.filter(safePath),
    intentPaths: intentPaths.filter(safePath),
  }
}

export async function commitSelectedPaths(
  directory: string,
  message: string,
  files: string[],
  signal?: AbortSignal,
): Promise<{ ok: boolean; text: string }> {
  const { root, commitPaths, intentPaths } = await planCommitSelected(directory, files, signal)
  if (!commitPaths.length) {
    return { ok: false, text: "Nenhum arquivo válido selecionado" }
  }

  const intentArgs = intentPaths.map((p) => `:(literal)${p}`)
  const commitArgs = commitPaths.map((p) => `:(literal)${p}`)

  try {
    if (intentPaths.length) {
      await run("git", ["add", "-N", "--", ...intentArgs], root, { signal })
    }
    const text = await run("git", ["commit", "--only", "-m", message, "--", ...commitArgs], root, {
      signal,
    })
    return { ok: true, text: text || "commit criado" }
  } catch (error) {
    // Desfaz o intent-to-add criado quando o commit falha (ex.: hook rejeitado).
    if (intentPaths.length) {
      await run("git", ["reset", "-q", "--", ...intentArgs], root, { signal }).catch(() => {})
    }
    return { ok: false, text: errorMessage(error) }
  }
}
