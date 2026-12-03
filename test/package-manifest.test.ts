import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { verifyPackageFiles } from "../scripts/verify-package.mjs"

describe("package manifest", () => {
  const fixturePaths = (name: string): string[] => {
    const report = JSON.parse(readFileSync(`test/fixtures/${name}.json`, "utf8"))
    return report[0].files.map((entry: { path: string }) => entry.path)
  }

  it("inclui docs/images na lista files", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"))
    expect(pkg.files).toContain("docs/images")
  })

  it("mantém Vitest fora das dependências de runtime", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"))
    expect(pkg.devDependencies.vitest).toBeTruthy()
    expect(pkg.dependencies?.vitest).toBeUndefined()
  })

  it("aceita o manifesto com todos os arquivos obrigatórios", () => {
    expect(verifyPackageFiles(fixturePaths("pack-valid"))).toEqual([])
  })

  it("rejeita manifesto sem um SVG referenciado", () => {
    expect(verifyPackageFiles(fixturePaths("pack-missing-image")).join("\n")).toContain(
      "docs/images/git-sidebar-files.svg",
    )
  })

  it("rejeita arquivos de desenvolvimento no tarball", () => {
    expect(verifyPackageFiles(fixturePaths("pack-forbidden")).join("\n")).toMatch(
      /test\/|scripts\//,
    )
  })
})
