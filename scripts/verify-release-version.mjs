import { readFileSync } from "node:fs";

const tag = process.env.GITHUB_REF_NAME;
if (!tag) {
  console.error("GITHUB_REF_NAME is required (expected a v* tag).");
  process.exit(1);
}

const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const expectedTag = `v${version}`;

if (tag !== expectedTag) {
  console.error(
    `Tag ${tag} does not match package.json version ${version}; expected ${expectedTag}.`,
  );
  process.exit(1);
}

console.log(`Releasing ${expectedTag}.`);
