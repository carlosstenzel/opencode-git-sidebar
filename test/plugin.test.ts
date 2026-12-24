import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf-8")

const manifest = read("../gui/plugin.toml")
const init = read("../gui/init.js")
const packageJson = JSON.parse(read("../package.json"))
const en = JSON.parse(read("../gui/locales/en.json"))
const br = JSON.parse(read("../gui/locales/br.json"))
const zh = JSON.parse(read("../gui/locales/zh.json"))
const guiFiles = readdirSync(fileURLToPath(new URL("../gui", import.meta.url)))
  .filter((name: string) => name.endsWith(".js"))
  .map((name: string) => read(`../gui/${name}`))
const source = guiFiles.join("\n")

test("manifest targets the new desktop GUI plugin contract", () => {
  assert.match(manifest, /^id = "git-sidebar"$/m)
  assert.match(manifest, /^name = "Git Sidebar"$/m)
  assert.match(manifest, /^version = "0\.2\.0"$/m)
  assert.match(manifest, /^contract = "1\.21"$/m)
  assert.match(manifest, /^entry = "init\.js"$/m)
  assert.match(manifest, /^capabilities = \["process"\]$/m)
  assert.equal(packageJson.version, "0.2.0")
  assert.equal(packageJson.exports["./gui-experimental"], "./gui/plugin.toml")
  assert.equal(packageJson.exports["./rpc"], undefined)
  assert.ok(packageJson.files.includes("gui"))
  assert.equal(packageJson.scripts.build, undefined)
  assert.equal(packageJson.scripts.prepack, "npm run typecheck && npm test")
  assert.ok(packageJson.scripts.typecheck.includes("gui/tsconfig.json"))
})

test("legacy Electron and Vite GUI dependencies are gone", () => {
  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies }
  for (const name of ["solid-js", "vite", "vite-plugin-solid", "vitest", "yaml", "effect"]) {
    assert.equal(deps[name], undefined, `unexpected legacy dependency ${name}`)
  }
  assert.ok(packageJson.dependencies["@opencode/plugin"].startsWith("^2.6"))
})

test("GUI plugin is CommonJS and uses the new window API", () => {
  assert.match(init, /require\("@opencode\/plugin"\)/)
  assert.match(init, /require\("@opencode\/ui"\)/)
  assert.match(init, /plugin\.defineWindow\(/)
  assert.match(init, /module\.exports =/)
  assert.equal(/\bimport\s|\bexport\s/.test(init), false)
  assert.equal(/solid-js|@opencode\/plugin\/gui|\.css\b|style\.ts/.test(init), false)
  assert.equal(existsSync(fileURLToPath(new URL("../src/gui.tsx", import.meta.url))), false)
  assert.equal(existsSync(fileURLToPath(new URL("../src/style.ts", import.meta.url))), false)
  assert.equal(existsSync(fileURLToPath(new URL("../dist/gui-experimental.cjs", import.meta.url))), false)
})

test("plugin contributes the panel, menu, slots, pill, dialog and commands", () => {
  for (const method of [
    "AddPanel",
    "AddMenuItem",
    "AddSlot",
    "AddComposerPill",
    "AddCommand",
    "AddDialog",
  ]) {
    assert.ok(init.includes(`ctx.${method}(`), `missing ctx.${method}`)
  }
  assert.ok(init.includes('at: "session.panel.end"'))
  assert.ok(init.includes('at: "session.location.menu"'))
  assert.ok(init.includes('menu: "session.panel"'))
  assert.ok(init.includes("mobile:"))
  assert.ok(init.includes("fallback: true"))
  assert.ok(init.includes("size: \"x-large\""))
  for (const id of [
    'id: "open"',
    'id: "push"',
    'id: "pull"',
    'id: "pr"',
    'id: "commit"',
    'id: "commitSelected"',
    'id: "diff"',
  ]) {
    assert.ok(init.includes(id), `missing contribution ${id}`)
  }
})

test("git and gh run through the Process service only", () => {
  assert.ok(init.includes('ctx.GetService("Process")'))
  assert.ok(source.includes("Process.RunAsync("))
  for (const program of ['"git"', '"gh"']) {
    assert.ok(source.includes(program), `missing program ${program}`)
  }
  assert.equal(/child_process|execFile|execSync|node:fs|node:os/.test(source), false)
  assert.equal(/shell:\s*true/.test(source), false)
  assert.equal(manifest.includes("network"), false)
  assert.equal(manifest.includes("server-write"), false)
})

test("destructive actions and branch names are validated", () => {
  assert.ok(init.includes("Dialog.ConfirmAsync("))
  assert.ok(init.includes("destructive: true"))
  assert.ok(init.includes("safeRef(") === false)
  const exec = read("../gui/git-exec.js")
  assert.ok(exec.includes("function safeRef("))
  assert.ok(exec.includes("function safePath("))
  assert.ok(exec.includes("!name.startsWith(\"-\")"))
  assert.ok(exec.includes("!path.split(\"/\").includes(\"..\")"))
  const backend = read("../gui/git.js")
  assert.ok(backend.includes("safeRef(name)"))
  assert.ok(backend.includes("safePath(path)"))
  assert.ok(exec.includes("EMPTY_TREE"))
})

test("the GUI uses semantic color tokens only", () => {
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(source), false, "no hard-coded hex colors in the GUI")
  assert.ok(init.includes('fill: "bg-base"'))
  assert.ok(init.includes('color: "text-base"'))
  assert.ok(init.includes('hover: "surface-hover"'))
  assert.ok(init.includes('"status-success"'))
  assert.ok(init.includes('"status-danger"'))
  assert.ok(init.includes('"surface-press"'))
})

test("URL opening only accepts http and https", () => {
  const urlFile = read("../gui/url.js")
  assert.ok(urlFile.includes('protocol !== "http:" && protocol !== "https:"'))
  assert.ok(init.includes("validateUrl(url)"))
  assert.ok(init.includes("System.OpenExternal("))
  assert.ok(init.includes("System.CopyText("))
})

test("locale catalogs have the same keys, placeholders and non-empty copy", () => {
  const enKeys = Object.keys(en).sort()
  assert.ok(enKeys.length > 80)
  const placeholders = (value: string) =>
    [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort()
  for (const [locale, catalog] of [["br", br], ["zh", zh]] as const) {
    assert.deepEqual(Object.keys(catalog).sort(), enKeys, `${locale} keys differ`)
    for (const key of enKeys) {
      assert.equal(typeof catalog[key], "string", `${key} ${locale}`)
      assert.ok(catalog[key].length > 0, `${key} ${locale} empty`)
      assert.deepEqual(placeholders(catalog[key]), placeholders(en[key]), `${key} ${locale} placeholders differ`)
    }
  }
  for (const key of enKeys) {
    assert.equal(typeof en[key], "string", `${key} en`)
    assert.ok(en[key].length > 0, `${key} en empty`)
  }
  for (const key of ["git.files.count.other", "git.files.selected.other", "git.branch.checkout.confirm"]) {
    assert.ok(en[key].includes("{{"), `${key} should keep its placeholder`)
  }
  assert.ok(en["git.files.count.one"].includes("{{count}}"))
  assert.equal(existsSync(fileURLToPath(new URL("../gui/locales/pt.json", import.meta.url))), false)
})

test("local icons are sanitized currentColor SVGs", () => {
  for (const icon of [
    "github",
    "branch",
    "branch-out",
    "check",
    "close",
    "chevron-left",
    "chevron-right",
    "chevron-down",
    "eye",
    "checklist",
    "text-wrap",
    "copy",
    "circle-check",
    "circle-exclamation",
    "clock",
    "arrow-right",
    "file-document",
    "bullet-list",
    "refresh",
  ]) {
    const path = `../gui/icons/${icon}.svg`
    assert.ok(existsSync(fileURLToPath(new URL(path, import.meta.url))), `missing ${path}`)
    const svg = read(path)
    assert.ok(svg.includes("<svg"))
    assert.ok(svg.includes("viewBox="))
    assert.ok(svg.includes("currentColor"))
    assert.equal(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(svg), false)
    assert.equal(/<script|<foreignObject|\son\w+=/i.test(svg), false)
  }
})
