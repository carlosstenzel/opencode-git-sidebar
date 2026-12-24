// Git sidebar window plugin: branches, commits, PRs, issues and a selective
// file commit/diff workflow, running on the new desktop plugin API.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { classify, splitPath, parseDiff, statBlocks, CHANGE_KINDS } = require("./diff.js")
const { buildGraph, rowLanes } = require("./graph.js")
const { laneColor, laneWidth, laneX, MAX_LANES } = require("./graph-theme.js")
const { errorMessage, createLatestGuard, relative } = require("./ui-helpers.js")
const { validateUrl } = require("./url.js")
const { createRunner } = require("./git-exec.js")
const { createGitBackend } = require("./git.js")
const { load } = require("./load.js")

const PANEL_ID = "main"
const DIFF_PAGE = 2000
const TABS = [
  ["branches", "git.tab.branches"],
  ["commits", "git.tab.commits"],
  ["pulls", "git.tab.pulls"],
  ["issues", "git.tab.issues"],
  ["files", "git.tab.files"],
]

function sumStats(items) {
  let additions = 0
  let deletions = 0
  let known = false
  for (const item of items) {
    const change = item.change || item
    if (change.additions === undefined && change.deletions === undefined) continue
    known = true
    additions += change.additions || 0
    deletions += change.deletions || 0
  }
  return known ? { additions, deletions } : undefined
}

function fileStats(change) {
  if (!change) return undefined
  if (change.binary) return { additions: 0, deletions: 0, binary: true }
  if (change.additions === undefined && change.deletions === undefined) return undefined
  return { additions: change.additions || 0, deletions: change.deletions || 0 }
}

function fileItems(entry) {
  return entry.changes.map((change) => ({
    change,
    ...classify(change.status),
    ...splitPath(change.path),
  }))
}

function fileGroups(entry) {
  const items = fileItems(entry)
  return CHANGE_KINDS.map((kind) => ({ kind, items: items.filter((item) => item.kind === kind) })).filter(
    (group) => group.items.length > 0,
  )
}

function orderedItems(entry) {
  return fileGroups(entry).flatMap((group) => group.items)
}

function selectedItems(entry) {
  return orderedItems(entry).filter((item) => entry.selected.has(item.change.path))
}

function decorationNames(refs) {
  return (refs || []).map((ref) => {
    let name = String(ref)
    if (name.startsWith("HEAD -> ")) name = name.slice("HEAD -> ".length)
    if (name.startsWith("tag: ")) name = name.slice("tag: ".length)
    return name
  })
}

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n")
  const Sessions = ctx.GetService("Sessions")
  const Process = ctx.GetService("Process")
  const Layout = ctx.GetService("Layout")
  const System = ctx.GetService("System")
  const Toast = ctx.GetService("Toast")
  const Dialog = ctx.GetService("Dialog")

  const runner = createRunner(Process)
  const rpc = createGitBackend(runner, (key, args) => I18n.T(key, args))
  const changed = ctx.CreateSignal()
  const diffChanged = ctx.CreateSignal()
  const filterEditor = ctx.CreateEditor("")

  let disposed = false
  let filterText = ""
  let diffState = null
  const entries = new Map()

  function localeId() {
    const locale = I18n.Locale()
    return typeof locale === "string" ? locale : (locale && locale.id) || ""
  }

  function redraw() {
    if (!disposed) changed.Fire()
  }

  function redrawDiff() {
    if (!disposed) diffChanged.Fire()
  }

  function makeEntry(dir) {
    return {
      dir,
      status: undefined,
      pulls: [],
      issues: [],
      branches: [],
      commits: [],
      changes: [],
      selected: new Set(),
      collapsed: new Set(),
      tab: "branches",
      view: "list",
      expanded: undefined,
      graph: undefined,
      graphLoading: false,
      graphDir: "",
      busy: false,
      loaded: false,
      error: undefined,
      pending: false,
      lastDirRef: { current: "" },
      guard: createLatestGuard(),
      graphGuard: createLatestGuard(),
    }
  }

  function ensureEntry(dir) {
    let entry = entries.get(dir)
    if (!entry) {
      entry = makeEntry(dir)
      entries.set(dir, entry)
    }
    return entry
  }

  function directoryFor(sessionId) {
    if (sessionId) {
      const session = Sessions.Get(sessionId)
      if (session && session.directory) return session.directory
    }
    const routed = Sessions.Routed()
    return (routed && routed.directory) || ""
  }

  function entryForSession(sessionId) {
    const dir = directoryFor(sessionId)
    return dir ? ensureLoaded(ensureEntry(dir)) : undefined
  }

  function loadDeps(entry) {
    return {
      directory: () => entry.dir,
      guard: entry.guard,
      rpc,
      selected: () => entry.selected,
      setStatus: (value) => {
        entry.status = value
      },
      setPulls: (value) => {
        entry.pulls = value
      },
      setIssues: (value) => {
        entry.issues = value
      },
      setBranches: (value) => {
        entry.branches = value
      },
      setCommits: (value) => {
        entry.commits = value
      },
      setChanges: (value) => {
        entry.changes = value
      },
      setSelected: (value) => {
        entry.selected = value
      },
      setBusy: (value) => {
        entry.busy = value
      },
      setLoaded: (value) => {
        entry.loaded = value
      },
      setError: (value) => {
        entry.error = value
      },
      lastDirRef: entry.lastDirRef,
    }
  }

  async function loadGraph(entry) {
    const token = entry.graphGuard.next()
    entry.graphLoading = true
    redraw()
    try {
      const commits = await rpc.commits(entry.dir, 100, true)
      if (!entry.graphGuard.isCurrent(token)) return
      entry.graph = { commits, layout: buildGraph(commits) }
      entry.graphDir = entry.dir
    } catch (cause) {
      if (!entry.graphGuard.isCurrent(token)) return
      entry.error = errorMessage(cause)
      Toast.Error(I18n.T("git.error"), errorMessage(cause))
    } finally {
      if (entry.graphGuard.isCurrent(token)) {
        entry.graphLoading = false
        redraw()
      }
    }
  }

  async function runLoad(entry) {
    await load(entry.dir, loadDeps(entry))
    if (!disposed && entry.view === "graph") await loadGraph(entry)
    redraw()
  }

  function ensureLoaded(entry) {
    if (entry.loaded || entry.busy || entry.pending) return entry
    entry.pending = true
    entry.busy = true
    task.defer(() => {
      entry.pending = false
      if (disposed) return
      task.spawn(() => runLoad(entry))
    })
    return entry
  }

  function reload(entry) {
    entry.pending = false
    entry.busy = true
    redraw()
    task.spawn(() => runLoad(entry))
  }

  async function reloadNow(entry) {
    entry.error = undefined
    entry.busy = true
    redraw()
    await runLoad(entry)
  }

  function openPanel(sessionId) {
    const routed = Sessions.Routed()
    const id = sessionId || (routed && routed.id) || ""
    if (!id) return
    Layout.OpenPanel(PANEL_ID, { sessionId: id })
  }

  function openUrl(url) {
    const checked = validateUrl(url)
    if (!checked.ok) {
      Toast.Error(I18n.T("git.open.failed"), checked.text)
      return
    }
    try {
      System.OpenExternal(checked.text)
    } catch (cause) {
      Toast.Error(I18n.T("git.open.failed"), errorMessage(cause))
    }
  }

  function notify(result) {
    const value = result || { ok: false, text: "" }
    if (value.ok) Toast.Success(I18n.T("git.done"), value.text)
    else Toast.Error(I18n.T("git.failed"), value.text)
  }

  async function safely(action) {
    try {
      return await action()
    } catch (cause) {
      return { ok: false, text: errorMessage(cause) }
    }
  }

  function setTab(entry, tab) {
    entry.tab = tab
    redraw()
  }

  function setView(entry, view) {
    entry.view = view
    redraw()
    if (view === "graph" && (!entry.graph || entry.graphDir !== entry.dir) && !entry.graphLoading) {
      task.spawn(() => loadGraph(entry))
    }
  }

  function toggleExpanded(entry, hash) {
    entry.expanded = entry.expanded === hash ? undefined : hash
    redraw()
  }

  function toggleFile(entry, path, checked) {
    const next = new Set(entry.selected)
    if (checked) next.add(path)
    else next.delete(path)
    entry.selected = next
    redraw()
    if (diffState && diffState.entry === entry) redrawDiff()
  }

  function toggleFiles(entry, items, checked) {
    const next = new Set(entry.selected)
    for (const item of items) {
      if (checked) next.add(item.change.path)
      else next.delete(item.change.path)
    }
    entry.selected = next
    redraw()
    if (diffState && diffState.entry === entry) redrawDiff()
  }

  function selectAllFiles(entry) {
    entry.selected = new Set(entry.changes.map((change) => change.path))
    redraw()
    if (diffState && diffState.entry === entry) redrawDiff()
  }

  function clearFiles(entry) {
    entry.selected = new Set()
    redraw()
    if (diffState && diffState.entry === entry) redrawDiff()
  }

  function toggleGroup(entry, kind) {
    const next = new Set(entry.collapsed)
    if (next.has(kind)) next.delete(kind)
    else next.add(kind)
    entry.collapsed = next
    redraw()
  }

  async function act(entry, kind) {
    try {
      if (kind === "commit") {
        const message = await Dialog.PromptAsync({
          title: I18n.T("git.commit.title"),
          placeholder: I18n.T("git.commit.placeholder"),
          confirmLabel: I18n.T("git.commit"),
          cancelLabel: I18n.T("git.cancel"),
        })
        if (message === null) return
        const text = String(message).trim()
        if (!text) return
        const confirmed = await Dialog.ConfirmAsync({
          title: I18n.T("git.commit.confirm", { count: entry.changes.length }),
          body: I18n.T("git.commit.detail"),
          confirmLabel: I18n.T("git.commit"),
          cancelLabel: I18n.T("git.cancel"),
        })
        if (!confirmed) return
        entry.busy = true
        redraw()
        const result = await safely(() => rpc.commit(entry.dir, text))
        notify(result)
        await reloadNow(entry)
        return
      }

      entry.busy = true
      redraw()
      const result =
        kind === "push"
          ? await safely(() => rpc.push(entry.dir))
          : kind === "pull"
            ? await safely(() => rpc.pull(entry.dir))
            : await safely(() => rpc.pr(entry.dir))
      notify(result)
      await reloadNow(entry)
    } catch (cause) {
      entry.busy = false
      redraw()
      Toast.Error(I18n.T("git.failed"), errorMessage(cause))
    }
  }

  async function actSelected(entry) {
    try {
      const items = selectedItems(entry)
      if (!items.length) {
        await Dialog.AlertAsync({ title: I18n.T("git.files.noneSelected") })
        return
      }
      const message = await Dialog.PromptAsync({
        title: I18n.T("git.commit.title"),
        placeholder: I18n.T("git.commit.placeholder"),
        confirmLabel: I18n.T("git.commit.selected"),
        cancelLabel: I18n.T("git.cancel"),
      })
      if (message === null) return
      const text = String(message).trim()
      if (!text) return
      const confirmed = await Dialog.ConfirmAsync({
        title: I18n.T("git.commit.selected.confirm", { count: items.length }),
        body: I18n.T("git.commit.selected.detail"),
        confirmLabel: I18n.T("git.commit.selected"),
        cancelLabel: I18n.T("git.cancel"),
      })
      if (!confirmed) return
      entry.busy = true
      redraw()
      const result = await safely(() =>
        rpc.commitSelected(
          entry.dir,
          text,
          items.map((item) => item.change.path),
        ),
      )
      if (result.ok) clearFiles(entry)
      notify(result)
      await reloadNow(entry)
    } catch (cause) {
      entry.busy = false
      redraw()
      Toast.Error(I18n.T("git.failed"), errorMessage(cause))
    }
  }

  async function branchAct(entry, action, name) {
    try {
      if (action === "create") {
        const value = await Dialog.PromptAsync({
          title: I18n.T("git.branch.create"),
          placeholder: I18n.T("git.branch.create.placeholder"),
          confirmLabel: I18n.T("git.branch.create"),
          cancelLabel: I18n.T("git.cancel"),
        })
        if (value === null) return
        name = String(value).trim()
        if (!name) return
      } else if (action === "delete") {
        const confirmed = await Dialog.ConfirmAsync({
          title: I18n.T("git.branch.delete.confirm", { name }),
          body: I18n.T("git.branch.delete.detail"),
          confirmLabel: I18n.T("git.branch.delete"),
          cancelLabel: I18n.T("git.cancel"),
          destructive: true,
        })
        if (!confirmed) return
      } else if (action === "merge") {
        const confirmed = await Dialog.ConfirmAsync({
          title: I18n.T("git.branch.merge.confirm", { name }),
          confirmLabel: I18n.T("git.branch.merge"),
          cancelLabel: I18n.T("git.cancel"),
        })
        if (!confirmed) return
      } else if (action === "checkout" && entry.status && entry.status.dirty) {
        const confirmed = await Dialog.ConfirmAsync({
          title: I18n.T("git.branch.checkout.confirm", { name }),
          body: I18n.T("git.branch.checkout.detail"),
          confirmLabel: I18n.T("git.branch.checkout"),
          cancelLabel: I18n.T("git.cancel"),
        })
        if (!confirmed) return
      }

      entry.busy = true
      redraw()
      const result = await safely(() => rpc.branchAction(entry.dir, action, name))
      notify(result)
      await reloadNow(entry)
    } catch (cause) {
      entry.busy = false
      redraw()
      Toast.Error(I18n.T("git.failed"), errorMessage(cause))
    }
  }

  // ---- Diff dialog ----

  function clearCopyTimer(state) {
    if (state && state.copyTimer) {
      task.cancel(state.copyTimer)
      state.copyTimer = null
    }
  }

  function resetDiffState(data, entry) {
    if (diffState) clearCopyTimer(diffState)
    diffState = {
      directory: data.directory,
      items: data.items,
      index: data.start || 0,
      scoped: !!data.scoped,
      entry,
      wrap: true,
      copied: false,
      limit: DIFF_PAGE,
      loaded: undefined,
      error: undefined,
      request: 0,
      cache: new Map(),
      copyTimer: null,
    }
  }

  function loadCurrentDiff() {
    const state = diffState
    if (!state) return
    const item = state.items[state.index]
    if (!item) return
    const key = `${item.change.path}\0${item.change.from || ""}`
    if (state.cache.has(key)) {
      state.loaded = state.cache.get(key)
      state.error = undefined
      redrawDiff()
      return
    }
    const request = ++state.request
    state.loaded = undefined
    state.error = undefined
    redrawDiff()
    rpc.fileDiff(state.directory, item.change.path, item.change.from).then(
      (result) => {
        if (disposed || diffState !== state || state.request !== request) return
        const text = result && typeof result.text === "string" ? result.text : ""
        const loaded = {
          text,
          parsed: parseDiff(text),
          truncated: !!(result && result.truncated),
        }
        state.cache.set(key, loaded)
        state.loaded = loaded
        redrawDiff()
      },
      (cause) => {
        if (disposed || diffState !== state || state.request !== request) return
        state.error = errorMessage(cause)
        redrawDiff()
      },
    )
  }

  function goDiff(state, step) {
    const next = state.index + step
    if (next < 0 || next >= state.items.length) return
    clearCopyTimer(state)
    state.index = next
    state.copied = false
    state.limit = DIFF_PAGE
    loadCurrentDiff()
    redrawDiff()
  }

  function copyDiff(state) {
    if (!state || !state.loaded || !state.loaded.text) return
    try {
      System.CopyText(state.loaded.text)
      state.copied = true
      clearCopyTimer(state)
      diffState.copyTimer = task.delay(1.6, () => {
        if (diffState === state) {
          state.copied = false
          state.copyTimer = null
          redrawDiff()
        }
      })
      redrawDiff()
    } catch (cause) {
      Toast.Error(I18n.T("git.diff.copyFailed"), errorMessage(cause))
    }
  }

  function openDiff(entry, path, onlySelected) {
    const ordered = orderedItems(entry)
    const selected = ordered.filter((item) => entry.selected.has(item.change.path))
    const scoped = onlySelected || (selected.length > 1 && entry.selected.has(path))
    const items = scoped ? selected : ordered
    if (!items.length) return
    const start = items.findIndex((item) => item.change.path === path)
    if (start < 0) return
    resetDiffState({ directory: entry.dir, items, start, scoped }, entry)
    Dialog.Open("diff", { directory: entry.dir, items, start, scoped })
    loadCurrentDiff()
  }

  function reviewSelected(entry) {
    const first = selectedItems(entry)[0]
    if (first) openDiff(entry, first.change.path, true)
  }

  function handleDiffKey(event) {
    const state = diffState
    if (!state || !event || state.items.length < 2) return
    if (event.ctrl || event.meta || event.alt) return
    const key = String(event.keyName || "").toLowerCase()
    if (key === "j") {
      goDiff(state, 1)
      event.preventDefault && event.preventDefault()
    } else if (key === "k") {
      goDiff(state, -1)
      event.preventDefault && event.preventDefault()
    }
  }

  // ---- View helpers ----

  function chip(key, text, tone) {
    const color =
      tone === "success"
        ? "status-success"
        : tone === "danger"
          ? "status-danger"
          : tone === "warning"
            ? "status-warning"
            : "text-weak"
    return ui.box({ key, px: 6, py: 2, radius: 10, fill: "bg-weak" }, [
      ui.text(String(text), { key: `${key}-t`, size: 11, color, tabular: true }),
    ])
  }

  function statBlocksView(key, additions, deletions) {
    const blocks = statBlocks(additions, deletions)
    return ui.row(
      { key, gap: 1, align: "center" },
      blocks.map((block, index) =>
        ui.box({
          key: `${key}-${index}`,
          w: 4,
          h: 6,
          radius: 1,
          fill:
            block === "add"
              ? "status-success"
              : block === "del"
                ? "status-danger"
                : "border-weak",
        }),
      ),
    )
  }

  function statView(key, stats, blocks) {
    if (!stats) return null
    if (stats.binary) {
      return ui.text(I18n.T("git.files.binary"), {
        key: `${key}-binary`,
        size: 11,
        color: "text-weak",
      })
    }
    const children = []
    if (stats.additions > 0) {
      children.push(
        ui.text(`+${stats.additions}`, {
          key: `${key}-add`,
          size: 11,
          mono: true,
          tabular: true,
          color: "status-success",
        }),
      )
    }
    if (stats.deletions > 0) {
      children.push(
        ui.text(`−${stats.deletions}`, {
          key: `${key}-del`,
          size: 11,
          mono: true,
          tabular: true,
          color: "status-danger",
        }),
      )
    }
    if (blocks && stats.additions + stats.deletions > 0) {
      children.push(statBlocksView(`${key}-blocks`, stats.additions, stats.deletions))
    }
    if (!children.length) return null
    return ui.row({ key, align: "center", gap: 4 }, children)
  }

  const GRAPH_ROW_HEIGHT = 38
  const COMMIT_GRAPH_ROW_HEIGHT = 44

  function graphGutter(row, lanes, key, minHeight = GRAPH_ROW_HEIGHT) {
    const lanesInfo = rowLanes(row, lanes)
    const width = laneWidth(lanesInfo.limit) + 4
    const children = []
    for (const rail of lanesInfo.rails) {
      const x = laneX(rail.lane) + 2
      const color = laneColor(rail.lane)
      if (rail.from === "top" && rail.to === "bottom") {
        children.push(
          ui.box({
            key: `${key}-line-${rail.lane}`,
            w: 2,
            radius: 1,
            fill: color,
            pin: { left: x - 1, top: 0, bottom: 0 },
          }),
        )
      } else if (rail.from === "top") {
        children.push(
          ui.box({
            key: `${key}-line-${rail.lane}`,
            w: 2,
            h: "50%",
            radius: 1,
            fill: color,
            pin: { left: x - 1, top: 0 },
          }),
        )
      } else {
        children.push(
          ui.box({
            key: `${key}-line-${rail.lane}`,
            w: 2,
            h: "50%",
            radius: 1,
            fill: color,
            pin: { left: x - 1, bottom: 0 },
          }),
        )
      }
    }
    for (const connector of lanesInfo.connectors) {
      const x1 = laneX(connector.from) + 2
      const x2 = laneX(connector.to) + 2
      const left = Math.min(x1, x2)
      const span = Math.max(Math.abs(x2 - x1), 2)
      children.push(
        ui.box(
          {
            key: `${key}-elbow-${connector.to}`,
            w: span,
            align: "center",
            justify: "center",
            pin: { left: left - 1, top: 0, bottom: 0 },
          },
          [
            ui.box({
              key: `${key}-elbow-line-${connector.to}`,
              w: "full",
              h: 2,
              radius: 1,
              fill: laneColor(connector.to),
            }),
          ],
        ),
      )
    }
    const dotX = laneX(lanesInfo.lane) + 2
    children.push(
      ui.box(
        {
          key: `${key}-dot-layer`,
          w: 10,
          align: "center",
          justify: "center",
          pin: { left: dotX - 5, top: 0, bottom: 0 },
        },
        [
          ui.box({
            key: `${key}-dot`,
            w: 8,
            h: 8,
            radius: 4,
            fill: laneColor(lanesInfo.lane),
          }),
        ],
      ),
    )
    return ui.box(
      {
        key,
        w: width,
        minW: width,
        minH: minHeight,
        align: "center",
        justify: "center",
        gap: 0,
      },
      children,
    )
  }

  function refChips(key, refs, limit) {
    const names = decorationNames(refs)
    const nodes = names
      .slice(0, limit)
      .map((name, index) => chip(`${key}-ref-${index}`, name, "info"))
    if (names.length > limit) nodes.push(chip(`${key}-more`, `+${names.length - limit}`))
    return nodes
  }

  function badgeTone(tone) {
    if (tone === "conflict") return { fill: "status-danger-bg", color: "status-danger-strong" }
    if (tone === "deleted") return { fill: "status-danger-bg", color: "status-danger" }
    if (tone === "added" || tone === "untracked")
      return { fill: "status-success-bg", color: "status-success" }
    if (tone === "renamed") return { fill: "accent-subtle", color: "text-interactive" }
    return { fill: "status-warning-bg", color: "status-warning" }
  }

  function errorBanner(view, entry) {
    if (!entry.error) return null
    return ui.row(
      {
        key: "error",
        w: "full",
        gap: 8,
        align: "center",
        pad: 8,
        radius: 8,
        fill: "status-danger-bg",
        role: "alert",
      },
      [
        ui.icon("circle-exclamation", { key: "icon", size: 16, color: "status-danger" }),
        ui.text(`${I18n.T("git.error")}: ${entry.error}`, {
          key: "text",
          size: 12,
          color: "status-danger",
          grow: 1,
          wrap: true,
        }),
        ui.button({
          key: "retry",
          text: I18n.T("git.retry"),
          variant: "outline",
          size: "small",
          disabled: entry.busy,
          loading: entry.busy,
          onPress: view.Handler(() => reload(entry)),
        }),
      ],
    )
  }

  function header(view, entry) {
    const status = entry.status || {}
    const chips = []
    if (status.dirty) chips.push(chip("changes", I18n.T("git.changes", { count: status.changes }), "warning"))
    else chips.push(chip("clean", I18n.T("git.clean"), "success"))
    if (status.ahead > 0) chips.push(chip("ahead", I18n.T("git.ahead", { count: status.ahead }), "success"))
    if (status.behind > 0) chips.push(chip("behind", I18n.T("git.behind", { count: status.behind }), "warning"))
    if (status.upstream) chips.push(chip("upstream", status.upstream))
    if (entry.issues.length > 0) chips.push(chip("issues", I18n.T("git.issues", { count: entry.issues.length })))

    return ui.col(
      {
        key: "header",
        w: "full",
        gap: 6,
        pad: 10,
        fill: "surface-1",
        border: "border-weak",
        radius: 8,
      },
      [
        ui.row({ key: "repo-row", w: "full", gap: 6, align: "center" }, [
          ui.icon("github", { key: "repo-icon", size: 16, color: "icon-weak" }),
          ui.text(status.repo || I18n.T("git.repo"), {
            key: "repo-name",
            size: 13,
            weight: "semibold",
            color: "text-strong",
            grow: 1,
            truncate: true,
          }),
        ]),
        ui.row({ key: "branch-row", w: "full", gap: 6, align: "center" }, [
          ui.icon("branch", { key: "branch-icon", size: 14, color: "icon-weak" }),
          ui.text(status.branch || "—", {
            key: "branch-name",
            size: 12,
            color: "text-base",
            grow: 1,
            truncate: true,
          }),
        ]),
        ui.row({ key: "chips", w: "full", gap: 4, align: "center", wrap: true }, chips),
      ],
    )
  }

  function tabBar(view, entry) {
    return ui.row(
      { key: "tabs", w: "full", gap: 4, align: "center", wrap: true },
      TABS.map(([tab, key]) =>
        ui.button({
          key: `tab-${tab}`,
          text: I18n.T(key),
          size: "small",
          variant: entry.tab === tab ? "contrast" : "ghost",
          pressed: entry.tab === tab,
          onPress: view.Handler(() => setTab(entry, tab)),
        }),
      ),
    )
  }

  function toolbar(view, entry) {
    const busy = entry.busy
    const run = (kind) =>
      view.Handler(() => {
        task.spawn(() => act(entry, kind))
      })
    return ui.row(
      { key: "toolbar", w: "full", gap: 6, align: "center", wrap: true },
      [
        ui.iconButton({
          key: "refresh",
          icon: "refresh",
          variant: "ghost",
          size: "small",
          label: I18n.T("git.refresh"),
          help: I18n.T("git.refresh"),
          disabled: busy,
          onPress: view.Handler(() => reload(entry)),
        }),
        ui.button({
          key: "push",
          text: I18n.T("git.push"),
          variant: "outline",
          size: "small",
          disabled: busy,
          loading: busy,
          onPress: run("push"),
        }),
        ui.button({
          key: "pull",
          text: I18n.T("git.pull"),
          variant: "outline",
          size: "small",
          disabled: busy,
          loading: busy,
          onPress: run("pull"),
        }),
        ui.button({
          key: "commit",
          text: I18n.T("git.commit"),
          variant: "outline",
          size: "small",
          disabled: busy,
          loading: busy,
          onPress: run("commit"),
        }),
        ui.button({
          key: "pr",
          text: I18n.T("git.pr"),
          variant: "outline",
          size: "small",
          disabled: busy,
          loading: busy,
          onPress: run("pr"),
        }),
      ],
    )
  }

  function branchActions(view, entry, name) {
    const busy = entry.busy
    const button = (key, icon, labelKey, action, variant) =>
      ui.iconButton({
        key,
        icon,
        variant: variant || "ghost",
        size: "small",
        label: `${I18n.T(labelKey)}: ${name}`,
        help: I18n.T(labelKey),
        disabled: busy,
        onPress: view.Handler(() => {
          task.spawn(() => branchAct(entry, action, name))
        }),
      })
    return ui.row({ key: `actions-${name}`, gap: 2, align: "center", shrink: false }, [
      button("checkout", "arrow-right", "git.branch.checkout", "checkout"),
      button("merge", "branch-out", "git.branch.merge", "merge"),
      button("delete", "close", "git.branch.delete", "delete"),
    ])
  }

  function branchList(view, entry) {
    const query = filterText.trim().toLowerCase()
    const list = query
      ? entry.branches.filter(
          (branch) =>
            branch.name.toLowerCase().includes(query) ||
            (branch.subject || "").toLowerCase().includes(query),
        )
      : entry.branches
    if (!list.length) {
      return ui.col({ key: "branches-empty", w: "full", pad: 14, align: "center" }, [
        ui.text(I18n.T("git.branches.empty"), {
          key: "text",
          size: 12,
          color: "text-weak",
          textAlign: "center",
        }),
      ])
    }
    return ui.col(
      { key: "branch-list", w: "full", gap: 2 },
      list.map((branch) => {
        const children = [
          ui.icon(branch.current ? "check" : "branch", {
            key: "icon",
            size: 14,
            color: branch.current ? "status-success" : "icon-weak",
          }),
          ui.col({ key: "info", grow: 1, minW: 0, gap: 1 }, [
            ui.text(branch.name, {
              key: "name",
              size: 13,
              weight: branch.current ? "semibold" : "medium",
              color: "text-strong",
              truncate: true,
              help: branch.name,
            }),
            ui.text(branch.subject || branch.hash, {
              key: "subject",
              size: 11,
              color: "text-weak",
              truncate: true,
            }),
          ]),
        ]
        if (branch.ahead > 0) children.push(chip("ahead", I18n.T("git.ahead", { count: branch.ahead }), "success"))
        if (branch.behind > 0) children.push(chip("behind", I18n.T("git.behind", { count: branch.behind }), "warning"))
        if (!branch.current) children.push(branchActions(view, entry, branch.name))
        return ui.row(
          {
            key: `branch-${branch.name}`,
            w: "full",
            gap: 6,
            align: "center",
            pad: 6,
            radius: 6,
            hover: "surface-hover",
            press: "surface-press",
          },
          children,
        )
      }),
    )
  }

  function branchAt(entry, commit) {
    if (!commit || !commit.refs || !commit.refs.length) return undefined
    const names = new Set(decorationNames(commit.refs))
    const matches = entry.branches.filter((branch) => names.has(branch.name))
    const isRemote = (branch) =>
      branch.name.startsWith("origin/") || branch.name.startsWith("upstream/")
    return (
      matches.find((branch) => branch.current) ||
      matches.find((branch) => !isRemote(branch)) ||
      matches[0]
    )
  }

  function branchGraph(view, entry) {
    if (entry.graphLoading && (!entry.graph || entry.graphDir !== entry.dir)) {
      return ui.row({ key: "graph-loading", gap: 6, align: "center", pad: 12 }, [
        ui.loader({ key: "loader", size: 16 }),
        ui.text(I18n.T("git.graph.loading"), { key: "text", size: 12, color: "text-weak" }),
      ])
    }
    const state = entry.graph
    if (!state) {
      return ui.col({ key: "graph-none", w: "full", pad: 12, align: "center" }, [
        ui.text(I18n.T("git.commits.empty"), { key: "text", size: 12, color: "text-weak" }),
      ])
    }
    const query = filterText.trim().toLowerCase()
    const commits = query
      ? state.commits.filter((commit) =>
          [commit.subject, commit.hash, commit.short, ...decorationNames(commit.refs)].some((text) =>
            String(text || "").toLowerCase().includes(query),
          ),
        )
      : state.commits
    const layout = query ? buildGraph(commits) : state.layout
    const rows = layout.rows.map((row, index) => ({ row, commit: commits[index] }))
    if (!rows.length) {
      return ui.col({ key: "graph-empty", w: "full", pad: 14, align: "center" }, [
        ui.text(I18n.T("git.commits.empty"), {
          key: "text",
          size: 12,
          color: "text-weak",
          textAlign: "center",
        }),
      ])
    }
    return ui.col(
      { key: "branch-graph", w: "full", gap: 0 },
      rows.map(({ row, commit }, index) => {
        if (!commit) return null
        const branch = branchAt(entry, commit)
        const children = [
          graphGutter(row, layout.lanes, `bg-${index}`),
          ui.icon(branch && branch.current ? "check" : "branch", {
            key: "icon",
            size: 14,
            color: branch && branch.current ? "status-success" : "icon-weak",
          }),
          ui.col({ key: "info", grow: 1, minW: 0, gap: 1, justify: "center" }, [
            ui.text(commit.subject || commit.short, {
              key: "subject",
              size: 12,
              color: "text-strong",
              truncate: true,
              help: commit.subject,
            }),
            ui.text(commit.short, {
              key: "short",
              size: 11,
              mono: true,
              tabular: true,
              color: "text-weak",
            }),
          ]),
          ...refChips(`refs-${index}`, commit.refs, 3),
        ]
        if (branch && branch.ahead > 0)
          children.push(chip("ahead", I18n.T("git.ahead", { count: branch.ahead }), "success"))
        if (branch && branch.behind > 0)
          children.push(chip("behind", I18n.T("git.behind", { count: branch.behind }), "warning"))
        if (branch && !branch.current) children.push(branchActions(view, entry, branch.name))
        return ui.row(
          {
            key: `graph-${commit.hash}`,
            w: "full",
            h: GRAPH_ROW_HEIGHT,
            gap: 6,
            align: "center",
            px: 4,
            radius: 6,
            hover: "surface-hover",
            press: "surface-press",
          },
          children,
        )
      }),
    )
  }

  function branchesTab(view, entry) {
    return ui.col({ key: "branches", w: "full", gap: 6 }, [
      ui.row({ key: "branch-controls", w: "full", gap: 6, align: "center", wrap: true }, [
        ui.button({
          key: "view-list",
          text: I18n.T("git.view.list"),
          size: "small",
          variant: entry.view === "list" ? "contrast" : "ghost",
          pressed: entry.view === "list",
          onPress: view.Handler(() => setView(entry, "list")),
        }),
        ui.button({
          key: "view-graph",
          text: I18n.T("git.view.graph"),
          size: "small",
          variant: entry.view === "graph" ? "contrast" : "ghost",
          pressed: entry.view === "graph",
          onPress: view.Handler(() => setView(entry, "graph")),
        }),
        ui.field({
          key: "filter",
          editor: filterEditor,
          variant: "filter",
          label: I18n.T("git.filter"),
          placeholder: I18n.T("git.filter.placeholder"),
          grow: 1,
          clearable: true,
        }),
        ui.iconButton({
          key: "create-branch",
          icon: "branch-out",
          variant: "ghost",
          size: "small",
          label: I18n.T("git.branch.create"),
          help: I18n.T("git.branch.create"),
          disabled: entry.busy,
          onPress: view.Handler(() => {
            task.spawn(() => branchAct(entry, "create"))
          }),
        }),
      ]),
      entry.view === "graph" ? branchGraph(view, entry) : branchList(view, entry),
    ])
  }

  function commitsTab(view, entry) {
    if (!entry.commits.length) {
      return ui.col({ key: "commits-empty", w: "full", pad: 14, align: "center" }, [
        ui.text(I18n.T("git.commits.empty"), {
          key: "text",
          size: 12,
          color: "text-weak",
          textAlign: "center",
        }),
      ])
    }
    const layout = buildGraph(entry.commits)
    return ui.col(
      { key: "commits", w: "full", gap: 0 },
      entry.commits.map((commit, index) => {
        const row = layout.rows[index] || { lane: 0, top: [], bottom: [], parents: [] }
        const files = commit.files || []
        const open = entry.expanded === commit.hash && files.length > 0
        const main = [
          ui.row({ key: "top", w: "full", gap: 6, align: "center" }, [
            ui.text(commit.short, {
              key: "short",
              size: 11,
              mono: true,
              tabular: true,
              color: "text-weak",
            }),
            ui.text(commit.subject, {
              key: "subject",
              size: 13,
              color: "text-strong",
              grow: 1,
              minW: 0,
              truncate: true,
              help: commit.subject,
            }),
            ...refChips(`crefs-${index}`, commit.refs, 2),
          ]),
          ui.row({ key: "meta", w: "full", gap: 6, align: "center" }, [
            ui.text(
              `${commit.author} · ${relative(commit.date, I18n.T("git.now"))}`,
              { key: "author", size: 11, color: "text-weak", grow: 1, minW: 0, truncate: true },
            ),
            chip("files", `${files.length} ${I18n.T("git.files")}`),
          ]),
        ]
        if (open) {
          main.push(
            ui.col(
              {
                key: "commit-files",
                w: "full",
                gap: 1,
                pl: 4,
                pt: 2,
              },
              files.map((file, fileIndex) =>
                ui.row({ key: `file-${fileIndex}`, w: "full", gap: 4, align: "center" }, [
                  ui.icon("file-document", { key: "icon", size: 12, color: "icon-weak" }),
                  ui.text(file, {
                    key: "name",
                    size: 11,
                    mono: true,
                    color: "text-weak",
                    truncate: true,
                    help: file,
                  }),
                ]),
              ),
            ),
          )
        }
        return ui.row(
          {
            key: `commit-${commit.hash}`,
            w: "full",
            gap: 6,
            align: "stretch",
            px: 4,
            radius: 6,
            hover: "surface-hover",
            role: files.length ? "button" : undefined,
            cursor: files.length ? "pointer" : undefined,
            onPress: files.length
              ? view.Handler(() => toggleExpanded(entry, commit.hash))
              : undefined,
          },
          [
            graphGutter(row, layout.lanes, `cg-${index}`, COMMIT_GRAPH_ROW_HEIGHT),
            ui.col(
              { key: "main", grow: 1, minW: 0, gap: 2, py: 4, justify: "center" },
              main,
            ),
          ],
        )
      }),
    )
  }

  function pullsTab(view, entry) {
    if (!entry.pulls.length) {
      return ui.col({ key: "pulls-empty", w: "full", pad: 14, align: "center" }, [
        ui.text(I18n.T("git.pulls.empty"), {
          key: "text",
          size: 12,
          color: "text-weak",
          textAlign: "center",
        }),
      ])
    }
    return ui.col(
      { key: "pulls", w: "full", gap: 2 },
      entry.pulls.map((pull) => {
        const icon =
          pull.checks === "success"
            ? "check"
            : pull.checks === "failure"
              ? "circle-exclamation"
              : "clock"
        const color =
          pull.checks === "success"
            ? "status-success"
            : pull.checks === "failure"
              ? "status-danger"
              : "icon-weak"
        return ui.row(
          {
            key: `pull-${pull.number}`,
            w: "full",
            gap: 8,
            align: "center",
            pad: 6,
            radius: 6,
            role: "button",
            cursor: "pointer",
            hover: "surface-hover",
            press: "surface-press",
            onPress: view.Handler(() => openUrl(pull.url)),
          },
          [
            ui.icon(icon, { key: "icon", size: 14, color }),
            ui.col({ key: "main", grow: 1, minW: 0, gap: 1 }, [
              ui.text(`#${pull.number} ${pull.title}`, {
                key: "title",
                size: 13,
                color: "text-strong",
                truncate: true,
                help: pull.title,
              }),
              ui.text(pull.branch || "", {
                key: "branch",
                size: 11,
                color: "text-weak",
                truncate: true,
              }),
            ]),
            ui.icon("arrow-right", { key: "arrow", size: 14, color: "icon-weak" }),
          ],
        )
      }),
    )
  }

  function issuesTab(view, entry) {
    if (!entry.issues.length) {
      return ui.col({ key: "issues-empty", w: "full", pad: 14, align: "center" }, [
        ui.text(I18n.T("git.issues.empty"), {
          key: "text",
          size: 12,
          color: "text-weak",
          textAlign: "center",
        }),
      ])
    }
    return ui.col(
      { key: "issues", w: "full", gap: 2 },
      entry.issues.map((issue) => {
        const children = [
          ui.icon("bullet-list", { key: "icon", size: 14, color: "icon-weak" }),
          ui.col({ key: "main", grow: 1, minW: 0, gap: 2 }, [
            ui.text(`#${issue.number} ${issue.title}`, {
              key: "title",
              size: 13,
              color: "text-strong",
              truncate: true,
              help: issue.title,
            }),
            ui.row({ key: "meta", w: "full", gap: 4, align: "center", wrap: true }, [
              ui.text(
                [issue.author, relative(issue.date, I18n.T("git.now"))].filter(Boolean).join(" · "),
                { key: "author", size: 11, color: "text-weak", grow: 1, truncate: true },
              ),
              ...(issue.labels || [])
                .slice(0, 3)
                .map((label, index) => chip(`label-${issue.number}-${index}`, label)),
            ]),
          ]),
        ]
        if (issue.comments > 0) children.push(chip("comments", String(issue.comments)))
        children.push(ui.icon("arrow-right", { key: "arrow", size: 14, color: "icon-weak" }))
        return ui.row(
          {
            key: `issue-${issue.number}`,
            w: "full",
            gap: 8,
            align: "center",
            pad: 6,
            radius: 6,
            role: "button",
            cursor: "pointer",
            hover: "surface-hover",
            press: "surface-press",
            onPress: view.Handler(() => openUrl(issue.url)),
          },
          children,
        )
      }),
    )
  }

  function fileRow(view, entry, item) {
    const path = item.change.path
    const checked = entry.selected.has(path)
    const tone = badgeTone(item.tone)
    const hint = item.change.from
      ? `${path}\n${I18n.T("git.files.renamedFrom", { name: item.change.from })}`
      : path
    const nameChildren = [
      ui.text(item.name, {
        key: "name",
        size: 12,
        color: "text-strong",
        truncate: true,
        help: hint,
        grow: 1,
      }),
    ]
    if (item.dir) {
      nameChildren.push(
        ui.text(item.dir, {
          key: "dir",
          size: 10,
          color: "text-weak",
          truncate: true,
        }),
      )
    }
    return ui.row(
      {
        key: `file-${path}`,
        w: "full",
        gap: 6,
        align: "center",
        pad: 4,
        radius: 6,
        hover: "surface-hover",
      },
      [
        ui.switch({
          key: "switch",
          label: I18n.T("git.files.select", { name: path }),
          checked,
          onChange: view.Handler((event) => {
            const next = !!(event && event.checked)
            toggleFile(entry, path, next)
          }),
        }),
        ui.box(
          {
            key: "badge",
            w: 18,
            h: 18,
            radius: 4,
            align: "center",
            justify: "center",
            fill: tone.fill,
            help: I18n.T(`git.files.status.${item.tone}`),
          },
          [
            ui.text(item.letter, {
              key: "letter",
              size: 10,
              weight: "semibold",
              mono: true,
              color: tone.color,
              textAlign: "center",
            }),
          ],
        ),
        ui.col(
          {
            key: "main",
            grow: 1,
            minW: 0,
            gap: 0,
            role: "button",
            cursor: "pointer",
            onPress: view.Handler(() => openDiff(entry, path)),
          },
          nameChildren,
        ),
        statView(`stats-${path}`, fileStats(item.change), true),
        ui.iconButton({
          key: "eye",
          icon: "eye",
          variant: "ghost",
          size: "small",
          label: `${I18n.T("git.files.diff")}: ${path}`,
          help: I18n.T("git.files.diff"),
          onPress: view.Handler(() => openDiff(entry, path)),
        }),
      ],
    )
  }

  function fileGroup(view, entry, group) {
    const title = I18n.T(`git.files.group.${group.kind}`)
    const collapsed = entry.collapsed.has(group.kind)
    const picked = group.items.filter((item) => entry.selected.has(item.change.path)).length
    const full = picked === group.items.length
    const groupAction = I18n.T(full ? "git.files.group.clear" : "git.files.group.select", { name: title })
    const body = []
    if (!collapsed) {
      for (const item of group.items) body.push(fileRow(view, entry, item))
    }
    return ui.col(
      {
        key: `group-${group.kind}`,
        w: "full",
        gap: 2,
        fill: "surface-1",
        border: "border-weak",
        radius: 8,
        pad: 4,
      },
      [
        ui.row(
          { key: "head", w: "full", gap: 6, align: "center", pad: 2, radius: 6 },
          [
            ui.row(
              {
                key: "toggle",
                grow: 1,
                minW: 0,
                gap: 6,
                align: "center",
                pad: 2,
                radius: 4,
                role: "button",
                cursor: "pointer",
                hover: "surface-hover",
                onPress: view.Handler(() => toggleGroup(entry, group.kind)),
              },
              [
                ui.icon(collapsed ? "chevron-right" : "chevron-down", {
                  key: "chevron",
                  size: 12,
                  color: "icon-weak",
                }),
                ui.box({
                  key: "dot",
                  w: 8,
                  h: 8,
                  radius: 4,
                  fill: laneColor(CHANGE_KINDS.indexOf(group.kind)),
                }),
                ui.text(title, {
                  key: "title",
                  size: 12,
                  weight: "semibold",
                  color: "text-strong",
                  truncate: true,
                }),
                ui.text(picked > 0 ? `${picked}/${group.items.length}` : String(group.items.length), {
                  key: "count",
                  size: 11,
                  tabular: true,
                  color: picked > 0 ? "text-strong" : "text-weak",
                }),
              ],
            ),
            statView(`group-stats-${group.kind}`, sumStats(group.items), true),
            ui.iconButton({
              key: "pick-group",
              icon: "checklist",
              variant: "ghost",
              size: "small",
              label: groupAction,
              help: groupAction,
              pressed: full,
              disabled: entry.busy,
              onPress: view.Handler(() => toggleFiles(entry, group.items, !full)),
            }),
          ],
        ),
        ...body,
      ],
    )
  }

  function commitBar(view, entry, items) {
    const total = items.length
    const selected = selectedItems(entry)
    const count = selected.length
    const pct = total ? Math.round((count / total) * 100) : 0
    const countText =
      count > 0
        ? I18n.T("git.files.selected", { count, total })
        : I18n.T("git.files.selectHint")
    return ui.col(
      {
        key: "commit-bar",
        w: "full",
        gap: 6,
        pad: 8,
        radius: 8,
        fill: "surface-2",
        border: "border-weak",
      },
      [
        ui.box({ key: "progress", w: "full", h: 3, radius: 2, fill: "surface-3" }, [
          ui.box({ key: "fill", w: `${pct}%`, h: 3, radius: 2, fill: "accent" }),
        ]),
        ui.row({ key: "bar-row", w: "full", gap: 6, align: "center", wrap: true }, [
          ui.text(countText, {
            key: "selected",
            size: 12,
            color: count > 0 ? "text-strong" : "text-weak",
            grow: 1,
            truncate: true,
          }),
          statView("selected-stats", sumStats(selected), true),
          ui.iconButton({
            key: "review",
            icon: "eye",
            variant: "ghost",
            size: "small",
            label: I18n.T("git.files.review"),
            help: I18n.T("git.files.review"),
            disabled: count === 0 || entry.busy,
            onPress: view.Handler(() => reviewSelected(entry)),
          }),
          ui.button({
            key: "commit-selected",
            text: `${I18n.T("git.commit.selected")} (${count})`,
            icon: "check",
            variant: "contrast",
            size: "small",
            disabled: count === 0 || entry.busy,
            loading: entry.busy,
            onPress: view.Handler(() => {
              task.spawn(() => actSelected(entry))
            }),
          }),
        ]),
      ],
    )
  }

  function filesTab(view, entry) {
    const items = fileItems(entry)
    if (!items.length) {
      return ui.col(
        {
          key: "files-empty",
          w: "full",
          grow: 1,
          align: "center",
          justify: "center",
          gap: 8,
          pad: 20,
        },
        [
          ui.icon("circle-check", { key: "icon", size: 32, color: "icon-weak" }),
          ui.text(I18n.T("git.files.empty"), {
            key: "text",
            size: 13,
            color: "text-weak",
            textAlign: "center",
          }),
        ],
      )
    }
    const groups = fileGroups(entry)
    const selected = selectedItems(entry)
    const count = selected.length
    const total = items.length
    const children = [
      ui.row({ key: "files-summary", w: "full", gap: 6, align: "center", wrap: true }, [
        ui.text(I18n.T("git.files.count", { count: total }), {
          key: "count",
          size: 13,
          weight: "semibold",
          color: "text-strong",
        }),
        statView("total-stats", sumStats(items), true),
        ui.button({
          key: "select-all",
          text: I18n.T("git.files.selectAll"),
          variant: "ghost",
          size: "small",
          disabled: count === total || entry.busy,
          onPress: view.Handler(() => selectAllFiles(entry)),
        }),
        ui.button({
          key: "clear",
          text: I18n.T("git.files.clear"),
          variant: "ghost",
          size: "small",
          disabled: count === 0 || entry.busy,
          onPress: view.Handler(() => clearFiles(entry)),
        }),
      ]),
    ]
    for (const group of groups) children.push(fileGroup(view, entry, group))
    children.push(commitBar(view, entry, items))
    return ui.col({ key: "files", w: "full", gap: 6 }, children)
  }

  function buildBody(view, entry) {
    if (entry.tab === "files") return filesTab(view, entry)
    if (entry.tab === "commits") return commitsTab(view, entry)
    if (entry.tab === "pulls") return pullsTab(view, entry)
    if (entry.tab === "issues") return issuesTab(view, entry)
    return branchesTab(view, entry)
  }

  function buildPanel(view, entry) {
    if (!entry.status || !entry.status.repo) {
      const loading = entry.busy || (!entry.loaded && entry.pending)
      const children = []
      const banner = errorBanner(view, entry)
      if (banner) children.push(banner)
      children.push(
        ui.col(
          {
            key: "fallback",
            w: "full",
            grow: 1,
            align: "center",
            justify: "center",
            gap: 8,
            pad: 20,
          },
          loading
            ? [
                ui.loader({ key: "loader", size: 20 }),
                ui.text(I18n.T("git.loading"), {
                  key: "loading",
                  size: 12,
                  color: "text-weak",
                  textAlign: "center",
                }),
              ]
            : [
                ui.icon("github", { key: "icon", size: 28, color: "icon-weak" }),
                ui.text(I18n.T("git.noRepo"), {
                  key: "empty",
                  size: 13,
                  color: "text-weak",
                  textAlign: "center",
                }),
              ],
        ),
      )
      return ui.col(
        {
          key: "root",
          w: "full",
          h: "full",
          fill: "bg-base",
          pad: 10,
          gap: 8,
          role: "region",
          label: I18n.T("git.title"),
        },
        children,
      )
    }

    const children = []
    const banner = errorBanner(view, entry)
    if (banner) children.push(banner)
    children.push(header(view, entry))
    children.push(tabBar(view, entry))
    children.push(toolbar(view, entry))
    children.push(
      ui.col(
        { key: "body", w: "full", grow: 1, minH: 0, gap: 6, scrollY: true },
        [buildBody(view, entry)],
      ),
    )
    return ui.col(
      {
        key: "root",
        w: "full",
        h: "full",
        fill: "bg-base",
        pad: 10,
        gap: 8,
        role: "region",
        label: I18n.T("git.title"),
      },
      children,
    )
  }

  function panelVersion(entry) {
    const status = entry.status
    return [
      changed.Version(),
      entry.dir,
      entry.loaded ? 1 : 0,
      entry.busy ? 1 : 0,
      entry.error || "",
      entry.tab,
      entry.view,
      entry.expanded || "",
      [...entry.selected].join(","),
      [...entry.collapsed].join(","),
      status
        ? `${status.repo}|${status.branch}|${status.dirty ? 1 : 0}|${status.changes}|${status.ahead}|${status.behind}|${status.upstream}`
        : "",
      entry.pulls.length,
      entry.issues.length,
      entry.branches.length,
      entry.commits.length,
      entry.changes.map((change) => `${change.status}:${change.path}:${change.additions}:${change.deletions}`).join(","),
      entry.graph
        ? `${entry.graph.commits.length}:${entry.graph.commits[0] ? entry.graph.commits[0].hash : ""}:${entry.graphLoading ? 1 : 0}`
        : "",
      filterText,
      localeId(),
    ].join("|")
  }

  // ---- Diff rendering ----

  function diffHeader(view, state, item, stats) {
    const entry = state.entry
    const rows = []
    rows.push(
      ui.box(
        {
          key: "badge",
          w: 20,
          h: 20,
          radius: 4,
          align: "center",
          justify: "center",
          fill: badgeTone(item.tone).fill,
        },
        [
          ui.text(item.letter, {
            key: "letter",
            size: 11,
            weight: "semibold",
            mono: true,
            color: badgeTone(item.tone).color,
          }),
        ],
      ),
    )
    rows.push(
      ui.col({ key: "path", grow: 1, minW: 0, gap: 0 }, [
        ui.text(item.name, {
          key: "name",
          size: 13,
          weight: "semibold",
          color: "text-strong",
          truncate: true,
          help: item.change.path,
        }),
        item.dir
          ? ui.text(item.dir, { key: "dir", size: 11, color: "text-weak", truncate: true })
          : null,
      ].filter(Boolean)),
    )
    const stat = statView("diff-stats", stats, true)
    if (stat) rows.push(stat)
    if (entry) {
      rows.push(
        ui.row({ key: "include", gap: 4, align: "center" }, [
          ui.text(I18n.T("git.diff.include"), {
            key: "include-label",
            size: 11,
            color: "text-weak",
          }),
          ui.switch({
            key: "include-switch",
            label: I18n.T("git.diff.include"),
            checked: entry.selected.has(item.change.path),
            onChange: view.Handler((event) => {
              toggleFile(entry, item.change.path, !!(event && event.checked))
              redrawDiff()
            }),
          }),
        ]),
      )
    }
    return ui.row(
      { key: "diff-header", w: "full", gap: 8, align: "center", wrap: true },
      rows,
    )
  }

  function diffToolbar(view, state) {
    const children = []
    if (state.items.length > 1) {
      const position = I18n.T(
        state.scoped ? "git.diff.position.selected" : "git.diff.position",
        { index: state.index + 1, count: state.items.length },
      )
      children.push(
        ui.iconButton({
          key: "prev",
          icon: "chevron-left",
          variant: "ghost",
          size: "small",
          label: I18n.T("git.diff.previous"),
          help: I18n.T("git.diff.previous"),
          disabled: state.index === 0,
          onPress: view.Handler(() => goDiff(state, -1)),
        }),
      )
      children.push(
        ui.text(position, {
          key: "position",
          size: 11,
          tabular: true,
          color: "text-weak",
        }),
      )
      children.push(
        ui.iconButton({
          key: "next",
          icon: "chevron-right",
          variant: "ghost",
          size: "small",
          label: I18n.T("git.diff.next"),
          help: I18n.T("git.diff.next"),
          disabled: state.index === state.items.length - 1,
          onPress: view.Handler(() => goDiff(state, 1)),
        }),
      )
    }
    children.push(
      ui.iconButton({
        key: "wrap",
        icon: "text-wrap",
        variant: "ghost",
        size: "small",
        label: I18n.T("git.diff.wrap"),
        help: I18n.T("git.diff.wrap"),
        pressed: state.wrap,
        onPress: view.Handler(() => {
          state.wrap = !state.wrap
          redrawDiff()
        }),
      }),
    )
    const copyLabel = I18n.T(state.copied ? "git.diff.copied" : "git.diff.copy")
    children.push(
      ui.iconButton({
        key: "copy",
        icon: state.copied ? "check" : "copy",
        variant: "ghost",
        size: "small",
        label: copyLabel,
        help: copyLabel,
        disabled: !state.loaded || !state.loaded.text,
        onPress: view.Handler(() => copyDiff(state)),
      }),
    )
    return ui.row(
      { key: "diff-toolbar", w: "full", gap: 4, align: "center", justify: "end", wrap: true },
      children,
    )
  }

  function diffCode(view, row, state, lineColor) {
    const parts = row.parts
    if (!parts || !parts.length) {
      const props = {
        key: "code",
        size: 11,
        mono: true,
        color: lineColor,
        selectable: true,
        grow: 1,
        minW: 0,
      }
      if (state.wrap) props.wrap = true
      else {
        props.noWrap = true
        props.truncate = true
      }
      return ui.text(row.text || " ", props)
    }
    const nested = parts.map((part, index) => {
      const props = {
        key: `part-${index}`,
        size: 11,
        mono: true,
        color: part.emph ? "accent" : lineColor,
        weight: part.emph ? "medium" : undefined,
        selectable: true,
      }
      if (state.wrap) props.wrap = true
      else {
        props.noWrap = true
        props.truncate = true
      }
      return ui.text(part.text || " ", props)
    })
    const props = { key: "code", gap: 0, align: "start", grow: 1, minW: 0 }
    if (state.wrap) props.wrap = true
    return ui.row(props, nested)
  }

  function diffRows(view, state, rows, digits) {
    const numWidth = digits * 7 + 4
    return rows.map((row, index) => {
      if (row.kind === "file") {
        return ui.row(
          { key: `r-${index}`, w: "full", gap: 6, align: "center", pad: 4, radius: 4, fill: "surface-2" },
          [
            ui.icon("file-document", { key: "icon", size: 13, color: "icon-weak" }),
            ui.text(row.text, {
              key: "text",
              size: 11,
              mono: true,
              color: "text-strong",
              truncate: true,
              grow: 1,
            }),
          ],
        )
      }
      if (row.kind === "hunk") {
        const children = [
          ui.text(row.range, {
            key: "range",
            size: 11,
            mono: true,
            color: "text-interactive",
            noWrap: true,
          }),
        ]
        if (row.text) {
          children.push(
            ui.text(row.text, {
              key: "context",
              size: 11,
              mono: true,
              color: "text-weak",
              grow: 1,
              truncate: true,
            }),
          )
        }
        return ui.row(
          { key: `r-${index}`, w: "full", gap: 6, align: "center", pad: 4, radius: 4, fill: "surface-2" },
          children,
        )
      }
      if (row.kind === "meta") {
        return ui.text(row.text, {
          key: `r-${index}`,
          w: "full",
          size: 11,
          mono: true,
          color: "text-weak",
          wrap: true,
          pad: 4,
        })
      }
      const isAdd = row.kind === "add"
      const isDel = row.kind === "del"
      const lineColor = isAdd ? "status-success" : isDel ? "status-danger" : "text-base"
      const before = isAdd ? "" : String(row.before === undefined ? "" : row.before)
      const after = isDel ? "" : String(row.after === undefined ? "" : row.after)
      const sign = isAdd ? "+" : isDel ? "-" : " "
      const props = { key: `r-${index}`, w: "full", gap: 6, align: "start", pad: 2, radius: 3 }
      if (isAdd) props.fill = "status-success-bg"
      else if (isDel) props.fill = "status-danger-bg"
      return ui.row(props, [
        ui.text(before || " ", {
          key: "before",
          w: numWidth,
          size: 11,
          mono: true,
          tabular: true,
          color: "text-weaker",
          textAlign: "end",
          selectable: true,
        }),
        ui.text(after || " ", {
          key: "after",
          w: numWidth,
          size: 11,
          mono: true,
          tabular: true,
          color: "text-weaker",
          textAlign: "end",
          selectable: true,
        }),
        ui.text(sign, {
          key: "sign",
          w: 10,
          size: 11,
          mono: true,
          color: lineColor,
          textAlign: "center",
          selectable: true,
        }),
        diffCode(view, row, state, lineColor),
      ])
    })
  }

  function buildDiffContent(view) {
    const state = diffState
    if (!state || !state.items.length) return null
    const item = state.items[state.index]
    if (!item) return null
    const loaded = state.loaded
    const parsed = loaded ? loaded.parsed : undefined
    const fallbackStats = fileStats(item.change)
    const stats = loaded && !state.error && parsed
      ? {
          additions: parsed.additions,
          deletions: parsed.deletions,
          binary: parsed.binary && parsed.additions + parsed.deletions === 0,
        }
      : fallbackStats
    const rows = parsed ? parsed.rows : []
    const body = []
    if (!loaded && !state.error) {
      body.push(
        ui.row({ key: "loading", gap: 8, align: "center", pad: 12 }, [
          ui.loader({ key: "loader", size: 16 }),
          ui.text(I18n.T("git.diff.loading"), { key: "text", size: 12, color: "text-weak" }),
        ]),
      )
    } else if (state.error) {
      body.push(
        ui.row(
          { key: "error", gap: 8, align: "center", pad: 10, radius: 6, fill: "status-danger-bg" },
          [
            ui.icon("circle-exclamation", { key: "icon", size: 16, color: "status-danger" }),
            ui.text(state.error, {
              key: "text",
              size: 12,
              color: "status-danger",
              grow: 1,
              wrap: true,
            }),
          ],
        ),
      )
    } else if (!rows.length) {
      body.push(
        ui.text(I18n.T("git.files.diff.empty"), {
          key: "empty",
          size: 12,
          color: "text-weak",
          pad: 10,
        }),
      )
    } else {
      const visible = rows.length > state.limit ? rows.slice(0, state.limit) : rows
      body.push(...diffRows(view, state, visible, parsed.digits || 2))
      if (rows.length > state.limit) {
        body.push(
          ui.button({
            key: "more",
            text: I18n.T("git.diff.more", { count: Math.min(DIFF_PAGE, rows.length - state.limit) }),
            variant: "ghost",
            size: "small",
            onPress: view.Handler(() => {
              state.limit += DIFF_PAGE
              redrawDiff()
            }),
          }),
        )
      }
    }
    if (loaded && !state.error && parsed && parsed.binary && parsed.additions + parsed.deletions === 0) {
      body.push(
        ui.row(
          { key: "binary", gap: 8, align: "center", pad: 8, radius: 6, fill: "surface-2" },
          [
            ui.icon("file-document", { key: "icon", size: 14, color: "icon-weak" }),
            ui.text(I18n.T("git.diff.binary"), {
              key: "text",
              size: 12,
              color: "text-weak",
              grow: 1,
              wrap: true,
            }),
          ],
        ),
      )
    }
    if (loaded && loaded.truncated) {
      body.push(
        ui.text(I18n.T("git.diff.truncated"), {
          key: "truncated",
          size: 11,
          color: "text-weak",
          wrap: true,
        }),
      )
    }
    return ui.frame(
      {
        key: "diff-root",
        w: "full",
        h: "full",
        grow: 1,
        minH: 0,
        gap: 8,
        focusable: true,
        keys: ["k", "j"],
        onKey: view.Handler((event) => handleDiffKey(event)),
      },
      [
        diffHeader(view, state, item, stats),
        diffToolbar(view, state),
        ui.col(
          {
            key: "diff-body",
            w: "full",
            grow: 1,
            minH: 0,
            gap: 2,
            scrollY: true,
            pad: 8,
            radius: 8,
            fill: "surface-1",
            border: "border-weak",
          },
          body,
        ),
        ui.row({ key: "diff-footer", w: "full", justify: "end", align: "center", gap: 6 }, [
          ui.button({
            key: "done",
            text: I18n.T("git.done"),
            variant: "primary",
            size: "small",
            onPress: view.Handler(() => Dialog.Close()),
          }),
        ]),
      ],
    )
  }

  function diffVersion(state) {
    if (!state) return "none"
    const item = state.items[state.index]
    const checked = state.entry && item ? (state.entry.selected.has(item.change.path) ? 1 : 0) : 0
    return [
      diffChanged.Version(),
      state.index,
      state.wrap ? 1 : 0,
      state.copied ? 1 : 0,
      state.limit,
      state.loaded ? `${state.loaded.text.length}:${state.loaded.parsed.rows.length}` : "-1",
      state.error || "",
      checked,
      localeId(),
    ].join("|")
  }

  // ---- Wiring ----

  filterEditor.Changed.Connect(() => {
    filterText = filterEditor.Text()
    redraw()
  })

  I18n.Changed.Connect(() => redraw())
  Sessions.RoutedChanged.Connect(() => {
    const routed = Sessions.Routed()
    if (routed && routed.directory) ensureLoaded(ensureEntry(routed.directory))
    redraw()
  })
  Sessions.Changed.Connect(() => redraw())

  ctx.Disposing.Connect(() => {
    disposed = true
    for (const entry of entries.values()) {
      entry.guard.invalidate()
      entry.graphGuard.invalidate()
      entry.pending = false
    }
    if (diffState) clearCopyTimer(diffState)
  })

  ctx.AddPanel({
    id: PANEL_ID,
    title: I18n.T("git.title"),
    description: I18n.T("git.menu.open"),
    icon: "github",
    order: 40,
    width: 300,
    launcher: false,
    fallback: true,
    mobile: { title: I18n.T("git.title"), order: 50, kind: "menu", icon: "github" },
    render: (view, props) => {
      const dir = (props && props.directory) || directoryFor(props && props.sessionId)
      if (!dir) {
        return ui.col(
          {
            key: "no-dir",
            w: "full",
            h: "full",
            align: "center",
            justify: "center",
            pad: 16,
            fill: "bg-base",
          },
          [
            ui.icon("github", { key: "icon", size: 28, color: "icon-weak" }),
            ui.text(I18n.T("git.noRepo"), {
              key: "text",
              size: 13,
              color: "text-weak",
              textAlign: "center",
            }),
          ],
        )
      }
      const entry = ensureLoaded(ensureEntry(dir))
      return view.Memo("git-panel", panelVersion(entry), () => buildPanel(view, entry))
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    title: I18n.T("git.menu.open"),
    order: 20,
    icon: "github",
    opened: (sessionId) => Layout.PanelState(PANEL_ID, sessionId) !== "closed",
    run: (target) => {
      const id =
        typeof target === "string" && target
          ? target
          : (Sessions.Routed() && Sessions.Routed().id) || ""
      openPanel(id)
    },
  })

  ctx.AddSlot({
    id: "git-panel-end",
    at: "session.panel.end",
    order: 20,
    render: (view, props) => {
      const sessionId = props && props.sessionId
      if (!sessionId) return null
      const open = Layout.PanelState(PANEL_ID, sessionId) !== "closed"
      return ui.iconButton({
        key: "git-panel-end",
        icon: "github",
        variant: "ghost",
        size: "small",
        label: I18n.T("git.menu.open"),
        help: I18n.T("git.menu.open"),
        pressed: open,
        onPress: view.Handler(() => openPanel(sessionId)),
      })
    },
  })

  ctx.AddSlot({
    id: "git-location-menu",
    at: "session.location.menu",
    order: 20,
    render: (view, props) => {
      const sessionId = props && props.sessionId
      const dir = (props && props.directory) || directoryFor(sessionId)
      const entry = dir ? ensureLoaded(ensureEntry(dir)) : undefined
      const status = entry && entry.status
      const label =
        status && status.branch
          ? `${I18n.T("git.branch")}: ${status.branch}${status.dirty ? " •" : ""}`
          : `${I18n.T("git.title")}: ${I18n.T("git.menu.open")}`
      return ui.row(
        {
          key: "git-location",
          w: "full",
          minH: 28,
          px: 10,
          py: 6,
          gap: 8,
          align: "center",
          radius: 6,
          role: "button",
          hover: "surface-hover",
          press: "surface-press",
          cursor: "pointer",
          onPress: view.Handler(() => openPanel(sessionId)),
        },
        [
          ui.icon("github", { key: "icon", size: 14, color: "icon-weak" }),
          ui.text(label, {
            key: "label",
            size: 12,
            color: "text-base",
            grow: 1,
            truncate: true,
          }),
          status && status.dirty
            ? ui.box({ key: "dirty", w: 6, h: 6, radius: 3, fill: "status-warning" })
            : null,
        ].filter(Boolean),
      )
    },
  })

  ctx.AddComposerPill({
    id: "pulls",
    order: 20,
    show: (props) => {
      const dir = (props && props.directory) || directoryFor(props && props.sessionId)
      const entry = dir ? ensureLoaded(ensureEntry(dir)) : undefined
      if (!entry || !entry.pulls.length) return null
      const rows = entry.pulls.map((pull) => ({
        id: String(pull.number),
        label: `#${pull.number} ${pull.title}`,
        detail: pull.branch,
        tone:
          pull.checks === "success"
            ? "success"
            : pull.checks === "failure"
              ? "danger"
              : "warning",
        run: () => openUrl(pull.url),
      }))
      return {
        label: I18n.T("git.pulls", { count: entry.pulls.length }),
        icon: "github",
        title: I18n.T("git.title"),
        rows,
      }
    },
    run: (props) => openPanel(props && props.sessionId),
  })

  ctx.AddCommand({
    id: "open",
    title: I18n.T("git.command.open"),
    group: I18n.T("git.title"),
    order: 10,
    requiresSession: true,
    run: (input) => {
      const id =
        typeof input === "string" && input
          ? input
          : (Sessions.Routed() && Sessions.Routed().id) || ""
      openPanel(id)
    },
  })

  function commandEntry() {
    const routed = Sessions.Routed()
    if (!routed || !routed.directory) return undefined
    return ensureLoaded(ensureEntry(routed.directory))
  }

  ctx.AddCommand({
    id: "push",
    title: I18n.T("git.command.push"),
    group: I18n.T("git.title"),
    order: 20,
    requiresSession: true,
    run: () => {
      const entry = commandEntry()
      if (entry) task.spawn(() => act(entry, "push"))
    },
  })

  ctx.AddCommand({
    id: "pull",
    title: I18n.T("git.command.pull"),
    group: I18n.T("git.title"),
    order: 30,
    requiresSession: true,
    run: () => {
      const entry = commandEntry()
      if (entry) task.spawn(() => act(entry, "pull"))
    },
  })

  ctx.AddCommand({
    id: "pr",
    title: I18n.T("git.command.pr"),
    group: I18n.T("git.title"),
    order: 40,
    requiresSession: true,
    run: () => {
      const entry = commandEntry()
      if (entry) task.spawn(() => act(entry, "pr"))
    },
  })

  ctx.AddCommand({
    id: "commit",
    title: I18n.T("git.command.commit"),
    group: I18n.T("git.title"),
    order: 50,
    requiresSession: true,
    run: () => {
      const entry = commandEntry()
      if (entry) task.spawn(() => act(entry, "commit"))
    },
  })

  ctx.AddCommand({
    id: "commitSelected",
    title: I18n.T("git.command.commitSelected"),
    group: I18n.T("git.title"),
    order: 60,
    requiresSession: true,
    run: () => {
      const entry = commandEntry()
      if (entry) task.spawn(() => actSelected(entry))
    },
  })

  ctx.AddDialog({
    id: "diff",
    title: I18n.T("git.diff.title"),
    size: "x-large",
    render: (view, props) => {
      if (!diffState || !props || !props.data) {
        return ui.box({ key: "diff-empty", w: "full", h: "full" })
      }
      return view.Memo("git-diff", diffVersion(diffState), () => buildDiffContent(view))
    },
  })
})
