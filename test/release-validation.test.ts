import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isNpmVersionMissing, validateTagVersion } from "../scripts/verify-release.mjs"

describe("validateTagVersion", () => {
  it("aceita somente a tag v exata da versão", () => {
    expect(validateTagVersion("v0.1.2", "0.1.2")).toBeNull()
    expect(validateTagVersion("v0.1.3", "0.1.2")).toMatch(/tag|version/i)
    expect(validateTagVersion("0.1.2", "0.1.2")).toMatch(/tag|version/i)
  })

  it("rejeita tag vazia, version vazia e prefixo extra", () => {
    expect(validateTagVersion("", "0.1.2")).toMatch(/tag|version/i)
    expect(validateTagVersion("v0.1.2", "")).toMatch(/tag|version/i)
    expect(validateTagVersion("vv0.1.2", "0.1.2")).toMatch(/tag|version/i)
    expect(validateTagVersion("v0.1.2-extra", "0.1.2")).toMatch(/tag|version/i)
  })
})

describe("isNpmVersionMissing", () => {
  it("reconhece somente E404 como versão ausente", () => {
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "npm error code E404" })).toBe(true)
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "404 Not Found" })).toBe(true)
  })

  it("falha fechado para versão existente, autenticação e rede", () => {
    expect(isNpmVersionMissing({ status: 0, stdout: "0.1.2", stderr: "" })).toBe(false)
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "E401 Unauthorized" })).toBe(false)
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "ETIMEDOUT" })).toBe(false)
  })

  it("falha fechado em saída ambígua ou status desconhecido", () => {
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "" })).toBe(false)
    expect(isNpmVersionMissing({ status: null, stdout: "", stderr: "404 Not Found" })).toBe(false)
    expect(
      isNpmVersionMissing({ status: 1, stdout: "", stderr: "E404\nE401 Unauthorized" }),
    ).toBe(false)
    expect(isNpmVersionMissing({ status: 1, stdout: "", stderr: "ENOTFOUND registry.npmjs.org" }))
      .toBe(false)
  })
})

describe("workflows e scripts de release", () => {
  const workflow = (name: string): string =>
    readFileSync(`.github/workflows/${name}.yml`, "utf8")

  it("CI roda em pull request e push na main sem permissão de escrita", () => {
    const ci = workflow("ci")
    expect(ci).toMatch(/pull_request:/)
    expect(ci).toMatch(/branches:\s*\[main\]/)
    expect(ci).toMatch(/contents:\s*read/)
    expect(ci).not.toMatch(/npm publish/)
    expect(ci).toContain("node scripts/verify-package.mjs")
  })

  it("release dispara apenas em tags v* e publica com provenance", () => {
    const release = workflow("release")
    expect(release).toMatch(/tags:\s*\["v\*"\]/)
    expect(release).toMatch(/contents:\s*write/)
    expect(release).toMatch(/id-token:\s*write/)
    expect(release).toMatch(/cancel-in-progress:\s*false/)
    expect(release).toContain("fetch-depth: 0")

    // A validação precisa rodar antes de qualquer publish.
    const verifyIndex = release.indexOf("node scripts/verify-release.mjs")
    const publishIndex = release.indexOf("npm publish")
    expect(verifyIndex).toBeGreaterThan(-1)
    expect(publishIndex).toBeGreaterThan(verifyIndex)

    // Publish com provenance e acesso público.
    expect(release).toContain("npm publish")
    expect(release).toContain("--provenance")
    expect(release).toContain("--access public")

    // O segredo só pode existir no passo de publish, nunca no env do job.
    expect(release.match(/NODE_AUTH_TOKEN/g) ?? []).toHaveLength(1)
    expect(release.indexOf("NODE_AUTH_TOKEN")).toBeGreaterThan(publishIndex)
    expect(release).not.toMatch(/^ {4}env:/m)
    expect(release).toMatch(/NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/)
  })

  it("expõe o script verify:release em package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"))
    expect(pkg.scripts["verify:release"]).toBe("node scripts/verify-release.mjs")
  })
})
