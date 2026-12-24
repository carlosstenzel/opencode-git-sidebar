# @carlosstenzel/opencode-git-sidebar

[English](README.md) · [Português (Brasil)](README-pt-br.md)

[npm](https://www.npmjs.com/package/@carlosstenzel/opencode-git-sidebar)

A GUI plugin for the **Rust-based OpenCode Desktop** (desktop GUI plugin API, contract 1.21) that adds a **Git/PR** panel to the side region — the same region used by the browser panel.

> Not to be confused with OpenCode Rune: Rune uses Luau plugins and does not load this package's `gui-experimental` API.

## Features

- Side panel with a GitLens-style header: repository, branch badge, changes/ahead/behind/upstream chips, and a refresh button.
- Tabs **Branches / Commits / PRs / Issues / Files**:
  - Branches: filter, current branch, ahead/behind, latest commit, checkout, create, merge and delete (checkout with a dirty tree and destructive actions ask for confirmation).
  - Commits: short hash, subject, author, relative time and changed files (expand a row to see the list).
  - PRs: open pull requests with check-status icons and browser opening.
  - Issues: open issues with number, title, author, labels, comment count and browser opening.
  - Files: changes grouped by type (Conflicts, Modified, Added, Removed, Untracked) with counters, colored status badges, prominent filename + muted directory, and `+/-` stats per file, group and total. Select individual files, a whole group, `Select all` / `Clear`, plus a sticky bar with the selected count and **Commit selected** (commits only the checked paths with `git commit --only`, leaving anything else already staged untouched).
  - Diff: click a file (or the eye icon) to open the viewer with numbered lines, `+`/`-` gutters, inline highlight of the changed fragment, optional line wrapping, copy diff, `Include in commit`, and previous/next navigation (`K`/`J`) across selected files — or across all files when the open file is not part of a multi-selection.
- Action bar: refresh, push, pull, commit-all (with message and confirmation) and new PR.
- Entry in the side region's `+` menu and a button in the panel tab strip.
- Branch row in the project menu.
- Pill above the composer with open PRs for the session directory.
- Palette commands: `Git: open panel`, `Git: push branch`, `Git: pull`, `Git: create pull request`, `Git: commit all changes`, `Git: commit selected files`.
- Runs `git` and `gh` through the desktop `Process` service capability (`process`).
- Interface languages: English, Português (Brasil) and 简体中文 — follows the desktop app's language (`gui/locales/en.json`, `br.json`, `zh.json`).

## Preview

Illustrative images with fictional data (no real project, branch or author):

![Git panel overview](docs/images/git-sidebar-overview.svg)

![Files tab with selection and stats](docs/images/git-sidebar-files.svg)

![Diff viewer](docs/images/git-sidebar-diff.svg)

## Requirements

- OpenCode Desktop with the Rust desktop GUI plugin API (`@opencode/plugin` 2.6+, contract 1.21).
- `git` on PATH.
- `gh` (GitHub CLI) on PATH and authenticated with `gh auth login` to list/create PRs.

## Installation

Install from npm:

```sh
opencode plugin add @carlosstenzel/opencode-git-sidebar
```

Or directly from GitHub (npm is not required):

```sh
opencode plugin add github:carlosstenzel/opencode-git-sidebar
```

The config reloads automatically. To check it:

```sh
opencode plugin list
opencode plugin check
```

Or add it manually to `~/.config/opencode/opencode.json`:

```json
{
  "plugins": ["@carlosstenzel/opencode-git-sidebar"]
}
```

The GUI part is the `./gui-experimental` export (`gui/plugin.toml`), loaded directly as CommonJS from `gui/init.js`; there is no bundle build step.

## Development

```sh
npm install
npm run typecheck
npm test
```

OpenCode reloads the GUI after changes. You can also use **Settings → Extensions → Plugins** to turn the GUI off without removing the plugin.

## CI and releases

CI (`.github/workflows/ci.yml`) runs on every pull request and on every push to `main`: `npm ci`, typecheck, tests and `npm pack --dry-run`. A normal push never publishes anything.

Publishing happens only when a tag is pushed and `.github/workflows/release.yml` runs. The tag must be exactly `v` plus the `version` in `package.json` (for example `v0.1.2`), and the tagged commit must already be on `main`:

```sh
npm version patch   # or minor / major
git push --follow-tags
```

Publishing uses npm trusted publishing (OIDC): the workflow requests `id-token: write` and configures no npm token secret. It runs `node scripts/verify-release-version.mjs` before publishing, then `npm publish --access public`, and creates the GitHub Release in a separate job.

The tag must match the `version` in `package.json`; bump the version instead of reusing a tag. `prepack` runs `typecheck` and `test` before packaging.

## Notes

- The desktop GUI plugin API is experimental (`gui-experimental`, contract 1.21).
- No push, pull, commit, merge, delete or PR action runs automatically; everything is explicit and destructive actions ask for confirmation.
- `commit all` stages every change (`git add -A`) before committing.
- `commit selected` commits only the checked paths (and detected renames) with `git commit --only`; other staged changes are preserved and it is not `git commit -a`.
- Deleting a branch uses `git branch -d` (safe delete; unmerged branches are refused by git).
- The plugin does not touch the browser configuration.

## License

MIT — see `LICENSE`.
