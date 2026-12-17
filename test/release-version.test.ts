import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("../scripts/verify-release-version.mjs", import.meta.url))
const root = fileURLToPath(new URL("..", import.meta.url))
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version as string

function run(tag: string) {
  return spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, GITHUB_REF_NAME: tag },
    encoding: "utf8",
  })
}

test("verify-release-version accepts a v tag matching package.json", () => {
  const result = run(`v${version}`)
  assert.equal(result.status, 0)
  assert.ok(result.stdout.includes(version))
})

test("verify-release-version rejects a tag that differs from package.json", () => {
  const result = run("v0.0.0-mismatch")
  assert.equal(result.status, 1)
  assert.match(result.stderr, /does not match package\.json version/)
})
