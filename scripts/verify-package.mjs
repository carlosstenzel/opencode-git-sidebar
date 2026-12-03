#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const REQUIRED_FILES = [
  "dist/gui-experimental.cjs",
  "src/index.ts",
  "README.md",
  "README-pt-br.md",
  "LICENSE",
]

const REQUIRED_IMAGES = [
  "docs/images/git-sidebar-diff.svg",
  "docs/images/git-sidebar-files.svg",
  "docs/images/git-sidebar-overview.svg",
]

const FORBIDDEN_PREFIXES = ["test/", "scripts/", "docs/superpowers/", ".github/", "node_modules/"]

/**
 * Valida a lista de paths de um tarball npm.
 *
 * @param {string[]} paths Paths listados por `npm pack --dry-run --json`.
 * @returns {string[]} Problemas encontrados (vazio significa manifesto OK).
 */
export function verifyPackageFiles(paths) {
  const present = new Set(paths)
  const problems = []

  for (const required of [...REQUIRED_FILES, ...REQUIRED_IMAGES]) {
    if (!present.has(required)) {
      problems.push(`arquivo obrigatório ausente: ${required}`)
    }
  }

  for (const entry of paths) {
    const prefix = FORBIDDEN_PREFIXES.find((candidate) => entry.startsWith(candidate))
    if (prefix) {
      problems.push(`arquivo de desenvolvimento no tarball: ${entry}`)
    }
  }

  return problems
}

function readPackManifest(root) {
  let stdout
  try {
    stdout = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    })
  } catch (error) {
    const detail = String(error.stderr || error.message || error).trim()
    throw new Error(`falha ao executar "npm pack --dry-run --json --ignore-scripts": ${detail}`)
  }

  let report
  try {
    report = JSON.parse(stdout)
  } catch {
    const start = stdout.indexOf("[")
    const end = stdout.lastIndexOf("]")
    if (start === -1 || end <= start) {
      throw new Error(
        `saída de "npm pack --dry-run --json" não é JSON válido: ${stdout.slice(0, 200)}`,
      )
    }
    try {
      report = JSON.parse(stdout.slice(start, end + 1))
    } catch {
      throw new Error(
        `saída de "npm pack --dry-run --json" não é JSON válido: ${stdout.slice(0, 200)}`,
      )
    }
  }

  if (!Array.isArray(report) || !report[0] || !Array.isArray(report[0].files)) {
    throw new Error(
      'formato inesperado de "npm pack --dry-run --json": esperado um array com [0].files',
    )
  }

  return report[0].files.map((entry) => entry.path)
}

function main() {
  let paths
  try {
    paths = readPackManifest(PROJECT_ROOT)
  } catch (error) {
    console.error(`verify-package: ${error.message}`)
    process.exitCode = 1
    return
  }

  const problems = verifyPackageFiles(paths)
  if (problems.length > 0) {
    console.error(`verify-package: ${problems.length} problema(s) no tarball:`)
    for (const problem of problems) {
      console.error(`  - ${problem}`)
    }
    process.exitCode = 1
    return
  }

  console.log(`verify-package: manifesto OK (${paths.length} arquivos no tarball)`)
  for (const image of REQUIRED_IMAGES) {
    console.log(`  presente: ${image}`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
