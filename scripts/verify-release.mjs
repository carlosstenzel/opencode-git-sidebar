#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const NPM_NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const SHA_PATTERN = /^[0-9a-f]{7,64}$/

// Marcadores de "versão ausente" no npm.
const NOT_FOUND_MARKERS = [/\bE404\b/i, /\b404\s+Not\s+Found\b/i]

// Qualquer um destes torna o resultado ambíguo e, portanto, fail-closed.
const FAILURE_MARKERS = [
  /\bE40[123]\b/i,
  /\bE(?:401|403|429|500|502|503|504)\b/i,
  /\b(?:ETIMEDOUT|ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EPIPE)\b/i,
  /\b(?:unauthori[sz]ed|forbidden|authentication|permission denied|network)\b/i,
]

// Chaves de ambiente cujo valor nunca deve ser impresso.
const SECRET_KEY_PATTERN = /(?:token|secret|password|passwd|credential|auth)/i

/**
 * Valida se a tag de release é exatamente `v` + version do package.json.
 *
 * @param {string} tag Tag recebida (por exemplo, `v0.1.2`).
 * @param {string} version Versão de `package.json` (por exemplo, `0.1.2`).
 * @returns {string | null} Mensagem de erro, ou `null` quando a tag é válida.
 */
export function validateTagVersion(tag, version) {
  if (typeof version !== "string" || version.trim() === "") {
    return "version do package.json ausente ou vazia; não é possível validar a tag de release."
  }

  if (typeof tag !== "string" || tag.trim() === "") {
    return "tag de release ausente; defina GITHUB_REF_NAME ou use --tag <tag>."
  }

  const expected = `v${version}`
  if (tag !== expected) {
    return `tag "${tag}" não corresponde à version "${version}" do package.json (esperado "${expected}").`
  }

  return null
}

/**
 * Indica se a saída de `npm view` significa "versão ainda não publicada".
 * Só aceita E404 / "404 Not Found" com exit 1 e sem erro concorrente.
 *
 * @param {{ status?: number | null, stdout?: string, stderr?: string }} result
 * @returns {boolean}
 */
export function isNpmVersionMissing({ status, stdout = "", stderr = "" } = {}) {
  if (status !== 1) {
    return false
  }

  const output = `${stdout ?? ""}\n${stderr ?? ""}`
  const notFound = NOT_FOUND_MARKERS.some((marker) => marker.test(output))
  if (!notFound) {
    return false
  }

  return !FAILURE_MARKERS.some((marker) => marker.test(output))
}

/**
 * Remove valores de ambiente sensíveis de qualquer texto que vá para o log.
 *
 * @param {unknown} text
 * @returns {string}
 */
function sanitize(text) {
  let result = String(text ?? "")

  for (const [key, value] of Object.entries(process.env)) {
    if (!value || value.length < 8 || !SECRET_KEY_PATTERN.test(key)) {
      continue
    }
    result = result.split(value).join("***")
  }

  return result
}

/**
 * Compara paths de forma portátil (case-insensitive onde o filesystem é).
 *
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function samePath(left, right) {
  const normalize = (value) => {
    const resolved = path.resolve(value)
    return process.platform === "win32" || process.platform === "darwin"
      ? resolved.toLowerCase()
      : resolved
  }

  return normalize(left) === normalize(right)
}

/**
 * Executa um processo externo sem depender de shims específicos de plataforma.
 * Só o `npm` precisa de shell no Windows (`npm.cmd`); o Git for Windows instala
 * `git.exe`, que o Node executa sem shell. Com `shell: true` os argumentos não
 * são escapados e o `cmd.exe` consome o `^` de `^{commit}`, então o git nunca
 * deve passar por shell. Um ENOENT é reportado explicitamente em vez de virar
 * uma exceção opaca.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, timeout?: number }} [options]
 * @returns {{ status: number | null, stdout: string, stderr: string, error: string | null }}
 */
function runProcess(command, args, { cwd = PROJECT_ROOT, timeout = 120_000 } = {}) {
  const shell = process.platform === "win32" && command === "npm"

  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell,
    timeout,
    maxBuffer: 8 * 1024 * 1024,
  })

  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code
    const detail =
      code === "ENOENT"
        ? `comando não encontrado: ${command}`
        : `falha ao executar ${command}: ${result.error.message}`

    return { status: null, stdout: "", stderr: detail, error: code ?? "UNKNOWN" }
  }

  return {
    status: typeof result.status === "number" ? result.status : null,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: null,
  }
}

/**
 * @param {string} root
 * @returns {{ name: string, version: string }}
 */
function readPackageManifest(root) {
  let raw
  try {
    raw = readFileSync(path.join(root, "package.json"), "utf8")
  } catch (error) {
    throw new Error(`não foi possível ler package.json: ${sanitize(error.message)}`)
  }

  let pkg
  try {
    pkg = JSON.parse(raw)
  } catch {
    throw new Error("package.json não é JSON válido.")
  }

  if (typeof pkg.name !== "string" || !NPM_NAME_PATTERN.test(pkg.name)) {
    throw new Error("package.json tem um campo name inválido.")
  }
  if (typeof pkg.version !== "string" || !SEMVER_PATTERN.test(pkg.version)) {
    throw new Error("package.json tem um campo version inválido.")
  }

  return { name: pkg.name, version: pkg.version }
}

/**
 * @param {string[]} argv
 * @returns {{ tag: string | null }}
 */
function parseArgs(argv) {
  let tag = null

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]

    if (arg === "--tag") {
      tag = argv[index + 1] ?? ""
      index += 1
      continue
    }

    if (arg.startsWith("--tag=")) {
      tag = arg.slice("--tag=".length)
      continue
    }

    throw new Error(`argumento desconhecido: ${sanitize(arg)}`)
  }

  return { tag }
}

/**
 * @param {string[]} args
 * @param {string} root
 * @returns {{ status: number | null, stdout: string, stderr: string, error: string | null }}
 */
function git(args, root) {
  return runProcess("git", args, { cwd: root })
}

/**
 * Executa todas as checagens fail-closed do release.
 *
 * @param {{ root: string, tag: string, name: string, version: string }} input
 * @returns {{ headSha: string, mainSha: string }}
 */
function verifyRelease({ root, tag, name, version }) {
  const tagProblem = validateTagVersion(tag, version)
  if (tagProblem) {
    throw new Error(tagProblem)
  }

  const head = git(["rev-parse", "HEAD"], root)
  const headSha = head.stdout.trim().toLowerCase()
  if (head.status !== 0 || !SHA_PATTERN.test(headSha)) {
    const detail = sanitize(head.stderr.trim()) || "sem detalhes"
    throw new Error(`não foi possível resolver o commit atual (git rev-parse HEAD): ${detail}`)
  }

  const tagged = git(["rev-list", "-n", "1", tag], root)
  const taggedSha = tagged.stdout.trim().toLowerCase()
  if (tagged.status !== 0 || !SHA_PATTERN.test(taggedSha)) {
    const detail = sanitize(tagged.stderr.trim()) || "sem detalhes"
    throw new Error(`a tag ${tag} não aponta para um commit válido: ${detail}`)
  }

  if (taggedSha !== headSha) {
    throw new Error(
      `HEAD (${headSha.slice(0, 12)}) não é o commit da tag ${tag} (${taggedSha.slice(0, 12)}).`,
    )
  }

  const mainRef = git(["rev-parse", "--verify", "--quiet", "origin/main"], root)
  const mainSha = mainRef.stdout.trim().toLowerCase()
  if (mainRef.status !== 0 || !SHA_PATTERN.test(mainSha)) {
    throw new Error("origin/main não existe; faça fetch de origin/main antes de publicar.")
  }

  const ancestor = git(["merge-base", "--is-ancestor", "HEAD", "origin/main"], root)
  if (ancestor.status === 1) {
    throw new Error(
      `HEAD (${headSha.slice(0, 12)}) não está contido em origin/main; release só é permitido a partir da main.`,
    )
  }
  if (ancestor.status !== 0) {
    const detail = sanitize(ancestor.stderr.trim()) || "sem detalhes"
    throw new Error(`falha ao verificar ancestralidade em origin/main: ${detail}`)
  }

  const npmView = runProcess(
    "npm",
    ["view", `${name}@${version}`, "version", "--json"],
    { cwd: root },
  )

  if (npmView.status === 0) {
    throw new Error(
      `a versão ${version} já existe no npm; aumente a version em vez de reutilizar a tag.`,
    )
  }

  if (!isNpmVersionMissing(npmView)) {
    const detail = sanitize(npmView.stderr.trim() || npmView.stdout.trim()) || "sem detalhes"
    throw new Error(
      `npm view ${name}@${version} falhou de forma não conclusiva (exit ${npmView.status ?? "desconhecido"}); abortando: ${detail}`,
    )
  }

  return { headSha, mainSha }
}

/**
 * @param {string[]} argv
 * @returns {number} Código de saída (0 = todas as checagens passaram).
 */
function main(argv = process.argv.slice(2)) {
  try {
    const pkg = readPackageManifest(PROJECT_ROOT)
    const { tag: cliTag } = parseArgs(argv)
    const tag = cliTag ?? process.env.GITHUB_REF_NAME ?? ""

    // A validação tag == v+version acontece uma única vez, no início de verifyRelease.
    const { headSha, mainSha } = verifyRelease({
      root: PROJECT_ROOT,
      tag,
      name: pkg.name,
      version: pkg.version,
    })

    console.log(
      `verify-release: OK — tag ${tag} == version ${pkg.version}; commit ${headSha.slice(0, 12)} está em origin/main (${mainSha.slice(0, 12)}) e a versão não existe no npm.`,
    )
    return 0
  } catch (error) {
    console.error(`verify-release: ${sanitize(error instanceof Error ? error.message : error)}`)
    return 1
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  process.exitCode = main()
}
