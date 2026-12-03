import {
  Command,
  ComposerPill,
  type ComposerPillView,
  MenuItem,
  Panel,
  Plugin,
  Slot,
  Style,
  type SessionPanelMenuItem,
} from "@opencode/plugin/gui"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import {
  CHANGE_KINDS,
  type ChangeKind,
  type ChangeTone,
  classify,
  type DiffRow,
  type ParsedDiff,
  parseDiff,
  splitPath,
  statBlocks,
} from "./diff"
import { buildGraph, type Graph, type GraphRow } from "./graph"
import { GraphCanvas } from "./graph-canvas"
import { laneWidth } from "./graph-theme"
import { Git } from "./rpc"
import { capture, createLatestGuard, errorMessage, relative } from "./ui-helpers.js"
import { load, type LoadDeps } from "./gui-load.js"
import { css } from "./style"

type Status = {
  repo: string
  branch: string
  dirty: boolean
  changes: number
  ahead: number
  behind: number
  upstream: string
}

type Branch = {
  name: string
  current: boolean
  upstream: string
  ahead: number
  behind: number
  hash: string
  subject: string
  date: string
}

type Commit = {
  hash: string
  short: string
  subject: string
  author: string
  date: string
  files: string[]
  parents: string[]
  refs: string[]
}

type Change = {
  status: string
  path: string
  from?: string
  additions?: number
  deletions?: number
  binary?: boolean
}

type FileItem = {
  change: Change
  kind: ChangeKind
  tone: ChangeTone
  letter: string
  name: string
  dir: string
}

type Stats = { additions: number; deletions: number; binary?: boolean }
type DiffState = { text: string; parsed: ParsedDiff; truncated: boolean; error?: string }

// Rows the diff viewer renders at once; a longer diff shows the rest on demand.
const DIFF_PAGE = 2000

// A div acting as a button: Enter or Space activates it, and Space must not scroll the pane.
function keyActivate(run: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    run()
  }
}

function sumStats(items: FileItem[]): Stats | undefined {
  let additions = 0
  let deletions = 0
  let known = false
  for (const item of items) {
    if (item.change.additions === undefined && item.change.deletions === undefined) continue
    known = true
    additions += item.change.additions ?? 0
    deletions += item.change.deletions ?? 0
  }
  return known ? { additions, deletions } : undefined
}

type Pull = {
  number: number
  title: string
  url: string
  branch: string
  checks: "success" | "failure" | "none"
}

type Issue = {
  number: number
  title: string
  url: string
  author: string
  labels: string[]
  comments: number
  date: string
}

type Result = { ok: boolean; text: string }
type Tab = "branches" | "commits" | "pulls" | "issues" | "files"
type BranchAction = "checkout" | "create" | "delete" | "merge"
type BranchView = "list" | "graph"
type GraphState = { layout: Graph; commits: Commit[] }
type GraphEntry = { row: GraphRow; commit: Commit }

export default Plugin.define({
  i18n: {
    en: {
      "git.title": "Git",
      "git.repo": "Repository",
      "git.branch": "Branch",
      "git.clean": "Clean tree",
      "git.changes": "{{count}} changes",
      "git.ahead": "↑ {{count}}",
      "git.behind": "↓ {{count}}",
      "git.refresh": "Refresh",
      "git.push": "Push",
      "git.pull": "Pull",
      "git.pr": "New PR",
      "git.commit": "Commit all",
      "git.commit.selected": "Commit selected",
      "git.commit.selected.confirm": "Commit {{count}} selected files?",
      "git.commit.selected.detail": "Only the checked files will be added and committed.",
      "git.files.selectAll": "Select all",
      "git.files.clear": "Clear",
      "git.files.empty": "No changes in this repository.",
      "git.files.diff": "View diff",
      "git.files.diff.empty": "No visible diff for this file.",
      "git.files.noneSelected": "Select at least one file first.",
      "git.files.count.one": "{{count}} change",
      "git.files.count.other": "{{count}} changes",
      "git.files.selected.one": "{{count}} of {{total}} selected",
      "git.files.selected.other": "{{count}} of {{total}} selected",
      "git.files.selectHint": "Select files to commit",
      "git.files.select": "Select {{name}}",
      "git.files.review": "Review selected diffs",
      "git.files.binary": "binary",
      "git.files.renamedFrom": "Renamed from {{name}}",
      "git.files.group.conflict": "Conflicts",
      "git.files.group.modified": "Modified",
      "git.files.group.added": "Added",
      "git.files.group.deleted": "Deleted",
      "git.files.group.untracked": "Untracked",
      "git.files.group.select": "Select all in {{name}}",
      "git.files.group.clear": "Deselect all in {{name}}",
      "git.files.status.conflict": "Conflict",
      "git.files.status.modified": "Modified",
      "git.files.status.renamed": "Renamed",
      "git.files.status.added": "Added",
      "git.files.status.deleted": "Deleted",
      "git.files.status.untracked": "Untracked",
      "git.diff.label": "Diff of {{name}}",
      "git.diff.previous": "Previous file",
      "git.diff.next": "Next file",
      "git.diff.position": "{{index}} / {{count}}",
      "git.diff.position.selected": "{{index}} / {{count}} selected",
      "git.diff.copy": "Copy diff",
      "git.diff.copied": "Diff copied",
      "git.diff.copyFailed": "Could not copy the diff",
      "git.diff.wrap": "Wrap long lines",
      "git.diff.include": "Include in commit",
      "git.diff.loading": "Loading diff…",
      "git.diff.binary": "Binary file: there is no text diff to show.",
      "git.diff.more": "Show {{count}} more lines",
      "git.diff.truncated": "This folder has more files than the viewer shows.",
      "git.branch.checkout.confirm": "Checkout {{name}}?",
      "git.branch.checkout.detail": "Your local changes would be overwritten. Commit or stash them first, then try again.",
      "git.command.commitSelected": "Git: commit selected files",
      "git.tab.branches": "Branches",
      "git.tab.commits": "Commits",
      "git.tab.pulls": "PRs",
      "git.tab.issues": "Issues",
      "git.tab.files": "Files",
      "git.view.list": "List",
      "git.view.graph": "Graph",
      "git.graph.loading": "Loading graph…",
      "git.filter": "Filter branches",
      "git.filter.placeholder": "name or commit",
      "git.files": "files",
      "git.noRepo": "No Git repository in this session directory.",
      "git.now": "now",
      "git.loading": "Loading…",
      "git.retry": "Retry",
      "git.branches.empty": "No branches match this filter.",
      "git.commits.empty": "No commits yet.",
      "git.pulls.empty": "No open pull requests.",
      "git.issues.empty": "No open issues.",
      "git.issues": "{{count}} issues",
      "git.error": "Git error",
      "git.done": "Done",
      "git.failed": "Failed",
      "git.branch.create": "New branch",
      "git.branch.create.placeholder": "feature/my-change",
      "git.branch.checkout": "Checkout branch",
      "git.branch.delete": "Delete branch",
      "git.branch.delete.confirm": "Delete branch {{name}}?",
      "git.branch.delete.detail": "This only deletes the local branch. Make sure its commits are merged or pushed.",
      "git.branch.merge": "Merge into current branch",
      "git.branch.merge.confirm": "Merge {{name}}?",
      "git.commit.title": "Commit message",
      "git.commit.placeholder": "Describe this change",
      "git.commit.confirm": "Commit {{count}} changed files?",
      "git.commit.detail": "All current changes will be staged and committed.",
      "git.menu.open": "Open Git panel",
      "git.command.open": "Git: open panel",
      "git.command.push": "Git: push branch",
      "git.command.pull": "Git: pull",
      "git.command.pr": "Git: create pull request",
      "git.command.commit": "Git: commit all changes",
      "git.pulls": "{{count}} open PRs",
      "git.open": "Open Git panel",
    },
    pt: {
      "git.title": "Git",
      "git.repo": "Repositório",
      "git.branch": "Branch",
      "git.clean": "Árvore limpa",
      "git.changes": "{{count}} alterações",
      "git.ahead": "↑ {{count}}",
      "git.behind": "↓ {{count}}",
      "git.refresh": "Atualizar",
      "git.push": "Enviar",
      "git.pull": "Puxar",
      "git.pr": "Novo PR",
      "git.commit": "Commit tudo",
      "git.commit.selected": "Commit selecionados",
      "git.commit.selected.confirm": "Fazer commit de {{count}} arquivos selecionados?",
      "git.commit.selected.detail": "Somente os arquivos marcados serão adicionados e commitados.",
      "git.files.selectAll": "Selecionar todos",
      "git.files.clear": "Limpar",
      "git.files.empty": "Sem alterações neste repositório.",
      "git.files.diff": "Ver diff",
      "git.files.diff.empty": "Sem diff visível para este arquivo.",
      "git.files.noneSelected": "Selecione ao menos um arquivo.",
      "git.files.count.one": "{{count}} alteração",
      "git.files.count.other": "{{count}} alterações",
      "git.files.selected.one": "{{count}} de {{total}} selecionado",
      "git.files.selected.other": "{{count}} de {{total}} selecionados",
      "git.files.selectHint": "Selecione arquivos para o commit",
      "git.files.select": "Selecionar {{name}}",
      "git.files.review": "Revisar diffs dos selecionados",
      "git.files.binary": "binário",
      "git.files.renamedFrom": "Renomeado de {{name}}",
      "git.files.group.conflict": "Conflitos",
      "git.files.group.modified": "Modificados",
      "git.files.group.added": "Adicionados",
      "git.files.group.deleted": "Removidos",
      "git.files.group.untracked": "Não rastreados",
      "git.files.group.select": "Selecionar todos em {{name}}",
      "git.files.group.clear": "Desmarcar todos em {{name}}",
      "git.files.status.conflict": "Conflito",
      "git.files.status.modified": "Modificado",
      "git.files.status.renamed": "Renomeado",
      "git.files.status.added": "Adicionado",
      "git.files.status.deleted": "Removido",
      "git.files.status.untracked": "Não rastreado",
      "git.diff.label": "Diff de {{name}}",
      "git.diff.previous": "Arquivo anterior",
      "git.diff.next": "Próximo arquivo",
      "git.diff.position": "{{index}} / {{count}}",
      "git.diff.position.selected": "{{index}} / {{count}} selecionados",
      "git.diff.copy": "Copiar diff",
      "git.diff.copied": "Diff copiado",
      "git.diff.copyFailed": "Não foi possível copiar o diff",
      "git.diff.wrap": "Quebrar linhas longas",
      "git.diff.include": "Incluir no commit",
      "git.diff.loading": "Carregando diff…",
      "git.diff.binary": "Arquivo binário: não há diff de texto para mostrar.",
      "git.diff.more": "Mostrar mais {{count}} linhas",
      "git.diff.truncated": "Esta pasta tem mais arquivos do que o visualizador mostra.",
      "git.branch.checkout.confirm": "Trocar para {{name}}?",
      "git.branch.checkout.detail": "Suas alterações locais seriam sobrescritas. Faça commit ou stash antes de trocar.",
      "git.command.commitSelected": "Git: fazer commit dos arquivos selecionados",
      "git.tab.branches": "Branches",
      "git.tab.commits": "Commits",
      "git.tab.pulls": "PRs",
      "git.tab.issues": "Issues",
      "git.tab.files": "Arquivos",
      "git.view.list": "Lista",
      "git.view.graph": "Grafo",
      "git.graph.loading": "Carregando grafo…",
      "git.filter": "Filtrar branches",
      "git.filter.placeholder": "nome ou commit",
      "git.files": "arquivos",
      "git.noRepo": "Sem repositório Git neste diretório da sessão.",
      "git.now": "agora",
      "git.loading": "Carregando…",
      "git.retry": "Tentar novamente",
      "git.branches.empty": "Nenhuma branch corresponde ao filtro.",
      "git.commits.empty": "Ainda não há commits.",
      "git.pulls.empty": "Nenhum PR aberto.",
      "git.issues.empty": "Nenhuma issue aberta.",
      "git.issues": "{{count}} issues",
      "git.error": "Erro no Git",
      "git.done": "Concluído",
      "git.failed": "Falhou",
      "git.branch.create": "Nova branch",
      "git.branch.create.placeholder": "feature/minha-mudanca",
      "git.branch.checkout": "Trocar para branch",
      "git.branch.delete": "Excluir branch",
      "git.branch.delete.confirm": "Excluir a branch {{name}}?",
      "git.branch.delete.detail": "Isso só exclui a branch local. Confirme que os commits foram mesclados ou enviados.",
      "git.branch.merge": "Mesclar na branch atual",
      "git.branch.merge.confirm": "Mesclar {{name}}?",
      "git.commit.title": "Mensagem do commit",
      "git.commit.placeholder": "Descreva esta mudança",
      "git.commit.confirm": "Fazer commit de {{count}} arquivos alterados?",
      "git.commit.detail": "Todas as alterações atuais serão adicionadas e commitadas.",
      "git.menu.open": "Abrir painel Git",
      "git.command.open": "Git: abrir painel",
      "git.command.push": "Git: enviar branch",
      "git.command.pull": "Git: puxar",
      "git.command.pr": "Git: criar pull request",
      "git.command.commit": "Git: fazer commit das alterações",
      "git.pulls": "{{count}} PRs abertos",
      "git.open": "Abrir painel Git",
    },
  },

  setup(ctx) {
    const ui = ctx.ui
    const guard = createLatestGuard()
    onCleanup(() => guard.invalidate())
    const graphGuard = createLatestGuard()
    onCleanup(() => graphGuard.invalidate())
    const lastDirRef = { current: "" }
    let graphDir = ""
    const panelKey = () => `${ctx.id}:main`
    const directory = () => ctx.sessions.current()?.directory

    const [status, setStatus] = createSignal<Status>()
    const [pulls, setPulls] = createSignal<Pull[]>([])
    const [issues, setIssues] = createSignal<Issue[]>([])
    const [branches, setBranches] = createSignal<Branch[]>([])
    const [commits, setCommits] = createSignal<Commit[]>([])
    const [changes, setChanges] = createSignal<Change[]>([])
    const [busy, setBusy] = createSignal(false)
    const [loaded, setLoaded] = createSignal(false)
    const [error, setError] = createSignal<string>()
    const [tab, setTab] = createSignal<Tab>("branches")
    const [filter, setFilter] = createSignal("")
    const [view, setView] = createSignal<BranchView>("list")
    const [graph, setGraph] = createSignal<GraphState>()
    const [graphLoading, setGraphLoading] = createSignal(false)
    const [expanded, setExpanded] = createSignal<string>()
    const [selected, setSelected] = createSignal<Set<string>>(new Set())
    const [collapsed, setCollapsed] = createSignal<ReadonlySet<ChangeKind>>(new Set())

    // Scroll host of the commit/branch lists: offsetTop of a `data-graph-row` is
    // relative to it, so the overlapping GraphCanvas can align its dots.
    let graphScroll: HTMLDivElement | undefined

    const filteredBranches = createMemo(() => {
      const query = filter().trim().toLowerCase()
      if (!query) return branches()
      return branches().filter(
        (branch) =>
          branch.name.toLowerCase().includes(query) || branch.subject.toLowerCase().includes(query),
      )
    })

    // `%D` keeps decoration prefixes; branch matching needs the plain names.
    function decorationNames(refs: string[]): string[] {
      return refs.map((ref) => {
        const name = ref.startsWith("HEAD -> ") ? ref.slice("HEAD -> ".length) : ref
        return name.startsWith("tag: ") ? name.slice("tag: ".length) : name
      })
    }

    // A graph row can carry several refs; prefer a branch the user can still act on.
    function branchAt(commit: Commit): Branch | undefined {
      if (!commit.refs.length) return undefined
      const names = new Set(decorationNames(commit.refs))
      const matches = branches().filter((branch) => names.has(branch.name))
      const isRemote = (branch: Branch) =>
        branch.name.startsWith("origin/") || branch.name.startsWith("upstream/")
      // Prefer a local branch so the row keeps its current/ahead-behind affordances.
      return (
        matches.find((branch) => branch.current) ??
        matches.find((branch) => !isRemote(branch)) ??
        matches[0]
      )
    }

    const commitGraph = createMemo(() => buildGraph(commits()))

    const graphRows = createMemo(() => {
      const state = graph()
      if (!state) return { rows: [] as GraphEntry[], lanes: 0 }
      const query = filter().trim().toLowerCase()
      const commits = query
        ? state.commits.filter((commit) =>
            [commit.subject, commit.hash, commit.short, ...decorationNames(commit.refs)].some((text) =>
              text.toLowerCase().includes(query),
            ),
          )
        : state.commits
      const layout = query ? buildGraph(commits) : state.layout
      return {
        lanes: layout.lanes,
        rows: layout.rows.map((row, index) => ({ row, commit: commits[index] })),
      }
    })

    const fileItems = createMemo<FileItem[]>(() =>
      changes().map((change) => ({ change, ...classify(change.status), ...splitPath(change.path) })),
    )
    const fileGroups = createMemo(() =>
      CHANGE_KINDS.map((kind) => ({ kind, items: fileItems().filter((item) => item.kind === kind) })).filter(
        (group) => group.items.length > 0,
      ),
    )
    // The files in the order the tab lists them, which is the order the diff viewer walks.
    const orderedFiles = createMemo(() => fileGroups().flatMap((group) => group.items))
    const selectedFiles = createMemo(() => orderedFiles().filter((item) => selected().has(item.change.path)))
    const totalStats = createMemo(() => sumStats(fileItems()))
    const selectedStats = createMemo(() => sumStats(selectedFiles()))

    function toggleFile(path: string, checked: boolean) {
      const next = new Set(selected())
      if (checked) next.add(path)
      else next.delete(path)
      setSelected(next)
    }

    function toggleFiles(items: FileItem[], checked: boolean) {
      const next = new Set(selected())
      for (const item of items) {
        if (checked) next.add(item.change.path)
        else next.delete(item.change.path)
      }
      setSelected(next)
    }

    function selectAllFiles() {
      setSelected(new Set(changes().map((change) => change.path)))
    }

    function clearFiles() {
      setSelected(new Set<string>())
    }

    function toggleGroup(kind: ChangeKind) {
      const next = new Set(collapsed())
      if (!next.delete(kind)) next.add(kind)
      setCollapsed(next)
    }

    // Opens the diff viewer on a file. It walks the selected files when the file is one of several selected (or when
    // asked to), and every changed file otherwise.
    function openDiff(path: string, onlySelected = false) {
      const dir = directory()
      if (!dir) return
      const chosen = selectedFiles()
      const scoped = onlySelected || (chosen.length > 1 && selected().has(path))
      const items = scoped ? chosen : orderedFiles()
      const start = items.findIndex((item) => item.change.path === path)
      if (start < 0) return
      ctx.dialogs.open((dialog) => (
        <DiffDialog directory={dir} items={items} start={start} scoped={scoped} close={() => dialog.close()} />
      ))
    }

    function reviewSelected() {
      const first = selectedFiles()[0]
      if (first) openDiff(first.change.path, true)
    }

    function StatView(props: { stats?: Stats; blocks?: boolean }) {
      return (
        <Show when={props.stats}>
          {(stats) => (
            <Show
              when={!stats().binary}
              fallback={<span class="gs-stat gs-stat-muted">{ctx.t("git.files.binary")}</span>}
            >
              <span class="gs-stat">
                <Show when={stats().additions > 0}>
                  <span class="gs-stat-add">+{stats().additions}</span>
                </Show>
                <Show when={stats().deletions > 0}>
                  <span class="gs-stat-del">−{stats().deletions}</span>
                </Show>
                <Show when={props.blocks && stats().additions + stats().deletions > 0}>
                  <span class="gs-blocks" aria-hidden="true">
                    <For each={statBlocks(stats().additions, stats().deletions)}>
                      {(block) => <span class={`gs-block gs-block-${block}`} />}
                    </For>
                  </span>
                </Show>
              </span>
            </Show>
          )}
        </Show>
      )
    }

    function Badge(props: { item: FileItem }) {
      return (
        <span
          class={`gs-badge gs-tone-${props.item.tone}`}
          title={ctx.t(`git.files.status.${props.item.tone}`)}
        >
          {props.item.letter}
        </span>
      )
    }

    function fileStats(change: Change): Stats | undefined {
      if (change.binary) return { additions: 0, deletions: 0, binary: true }
      if (change.additions === undefined && change.deletions === undefined) return undefined
      return { additions: change.additions ?? 0, deletions: change.deletions ?? 0 }
    }

    function FileRow(props: { item: FileItem }) {
      const item = props.item
      const path = item.change.path
      const checked = () => selected().has(path)
      const hint = item.change.from ? `${path}\n${ctx.t("git.files.renamedFrom", { name: item.change.from })}` : path
      return (
        <div class={`gs-frow gs-frow-${item.kind}`} classList={{ "gs-frow-on": checked() }}>
          <span class="gs-fswitch">
            <ui.Switch
              label={ctx.t("git.files.select", { name: path })}
              hideLabel
              checked={checked()}
              onChange={(next) => toggleFile(path, next)}
            />
          </span>
          <Badge item={item} />
          <div class="gs-fmain" title={hint} onClick={() => openDiff(path)}>
            <span class="gs-fname">{item.name}</span>
            <Show when={item.dir}>
              <span class="gs-fdir">{item.dir}</span>
            </Show>
          </div>
          <StatView stats={fileStats(item.change)} />
          <ui.Tooltip value={ctx.t("git.files.diff")}>
            <ui.IconButton
              icon="eye"
              label={`${ctx.t("git.files.diff")}: ${path}`}
              size="small"
              onClick={() => openDiff(path)}
            />
          </ui.Tooltip>
        </div>
      )
    }

    function FileGroup(props: { kind: ChangeKind; items: FileItem[] }) {
      const title = () => ctx.t(`git.files.group.${props.kind}`)
      const closed = () => collapsed().has(props.kind)
      const picked = () => props.items.filter((item) => selected().has(item.change.path)).length
      const full = () => picked() === props.items.length
      const action = () => ctx.t(full() ? "git.files.group.clear" : "git.files.group.select", { name: title() })
      return (
        <section class={`gs-group gs-tone-${props.kind}`}>
          <div class="gs-ghead">
            <div
              class="gs-gtoggle"
              role="button"
              tabindex="0"
              aria-expanded={!closed()}
              onClick={() => toggleGroup(props.kind)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return
                event.preventDefault()
                toggleGroup(props.kind)
              }}
            >
              <ui.Icon name={closed() ? "chevron-right" : "chevron-down"} size="small" class="gs-gchevron" />
              <span class="gs-gdot" />
              <span class="gs-gtitle">{title()}</span>
              <span class="gs-gcount" classList={{ "gs-gcount-on": picked() > 0 }}>
                {picked() > 0 ? `${picked()}/${props.items.length}` : props.items.length}
              </span>
            </div>
            <StatView stats={sumStats(props.items)} />
            <ui.Tooltip value={action()}>
              <ui.IconButton
                icon="checklist"
                label={action()}
                size="small"
                pressed={full()}
                onClick={() => toggleFiles(props.items, !full())}
              />
            </ui.Tooltip>
          </div>
          <Show when={!closed()}>
            <div class="gs-gbody">
              <For each={props.items}>{(item) => <FileRow item={item} />}</For>
            </div>
          </Show>
        </section>
      )
    }

    function FilesPane() {
      const total = () => fileItems().length
      const count = () => selectedFiles().length
      return (
        <div class="gs-fpane">
          <Show
            when={total() > 0}
            fallback={
              <div class="gs-fempty">
                <ui.Icon name="circle-check" size="large" />
                <span>{ctx.t("git.files.empty")}</span>
              </div>
            }
          >
            <div class="gs-fbar">
              <div class="gs-fbar-info">
                <span class="gs-fbar-title">{ctx.plural("git.files.count", total())}</span>
                <StatView stats={totalStats()} blocks />
              </div>
              <div class="gs-fbar-actions">
                <ui.Button size="small" variant="ghost" disabled={count() === total()} onClick={() => selectAllFiles()}>
                  {ctx.t("git.files.selectAll")}
                </ui.Button>
                <ui.Button size="small" variant="ghost" disabled={count() === 0} onClick={() => clearFiles()}>
                  {ctx.t("git.files.clear")}
                </ui.Button>
              </div>
            </div>
            <div class="gs-flist">
              <For each={fileGroups()}>{(group) => <FileGroup kind={group.kind} items={group.items} />}</For>
            </div>
            <div class="gs-commitbar" classList={{ "gs-commitbar-on": count() > 0 }}>
              <div class="gs-progress" aria-hidden="true">
                <div class="gs-progress-fill" style={{ width: `${(count() / total()) * 100}%` }} />
              </div>
              <div class="gs-commitbar-row">
                <div class="gs-commitbar-info">
                  <span class="gs-commitbar-count">
                    {count() > 0
                      ? ctx.plural("git.files.selected", count(), { total: total() })
                      : ctx.t("git.files.selectHint")}
                  </span>
                  <Show when={count() > 0}>
                    <StatView stats={selectedStats()} />
                  </Show>
                </div>
                <div class="gs-commitbar-actions">
                  <ui.Tooltip value={ctx.t("git.files.review")}>
                    <ui.IconButton
                      icon="eye"
                      label={ctx.t("git.files.review")}
                      size="small"
                      disabled={count() === 0}
                      onClick={() => reviewSelected()}
                    />
                  </ui.Tooltip>
                  <ui.Button
                    size="small"
                    variant="contrast"
                    icon="check"
                    busy={busy()}
                    disabled={count() === 0}
                    onClick={() => void actSelected()}
                  >
                    {ctx.t("git.commit.selected")} ({count()})
                  </ui.Button>
                </div>
              </div>
            </div>
          </Show>
        </div>
      )
    }

    function BranchActions(props: { branch: Branch }) {
      return (
        <Show when={!props.branch.current}>
          <div class="gs-actions" onClick={(event) => event.stopPropagation()}>
            <ui.Tooltip value={ctx.t("git.branch.checkout")}>
              <ui.IconButton
                icon="arrow-right"
                label={ctx.t("git.branch.checkout")}
                size="small"
                busy={busy()}
                onClick={() => void branchAct("checkout", props.branch.name)}
              />
            </ui.Tooltip>
            <ui.Tooltip value={ctx.t("git.branch.merge")}>
              <ui.IconButton
                icon="branch-out"
                label={ctx.t("git.branch.merge")}
                size="small"
                busy={busy()}
                onClick={() => void branchAct("merge", props.branch.name)}
              />
            </ui.Tooltip>
            <ui.Tooltip value={ctx.t("git.branch.delete")}>
              <ui.IconButton
                icon="close"
                label={ctx.t("git.branch.delete")}
                size="small"
                busy={busy()}
                onClick={() => void branchAct("delete", props.branch.name)}
              />
            </ui.Tooltip>
          </div>
        </Show>
      )
    }

    // Graph view of every branch tip: read-only rows, with branch actions still available.
    function BranchGraph() {
      return (
        <Show when={!graphLoading()} fallback={<div class="gs-empty">{ctx.t("git.graph.loading")}</div>}>
          <Show
            when={graphRows().rows.length > 0}
            fallback={<div class="gs-empty">{ctx.t("git.commits.empty")}</div>}
          >
            <GraphCanvas
              rows={() => graphRows().rows.map((entry) => entry.row)}
              commits={() => graphRows().rows.map((entry) => entry.commit)}
              lanes={() => graphRows().lanes}
              target={() => graphScroll}
            />
            <For each={graphRows().rows}>
              {(entry) => {
                const branch = () => branchAt(entry.commit)
                return (
                  <div
                    class="gs-row gs-row-static gs-graphrow"
                    data-graph-row="true"
                    style={{ "padding-left": `${8 + laneWidth(graphRows().lanes)}px` }}
                  >
                    <ui.Icon name={branch()?.current ? "check" : "branch"} size="small" />
                    <div class="gs-row-main">
                      <div class="gs-name">{entry.commit.subject || entry.commit.short}</div>
                      <div class="gs-detail">
                        <span class="gs-mono">{entry.commit.short}</span>
                      </div>
                      <Show when={entry.commit.refs.length > 0}>
                        <div class="gs-chips">
                          <For each={entry.commit.refs.slice(0, 3)}>
                            {(ref) => (
                              <span class="gs-ref" title={ref}>
                                {ref}
                              </span>
                            )}
                          </For>
                          <Show when={entry.commit.refs.length > 3}>
                            <span class="gs-ref" title={entry.commit.refs.join(", ")}>
                              +{entry.commit.refs.length - 3}
                            </span>
                          </Show>
                        </div>
                      </Show>
                    </div>
                    <Show when={branch()}>
                      {(current) => (
                        <>
                          <div class="gs-chips">
                            <Show when={current().ahead > 0}>
                              <span class="gs-chip">{ctx.t("git.ahead", { count: current().ahead })}</span>
                            </Show>
                            <Show when={current().behind > 0}>
                              <span class="gs-chip">{ctx.t("git.behind", { count: current().behind })}</span>
                            </Show>
                          </div>
                          <BranchActions branch={current()} />
                        </>
                      )}
                    </Show>
                  </div>
                )
              }}
            </For>
          </Show>
        </Show>
      )
    }

    function DiffLineView(props: { row: DiffRow }) {
      const row = props.row
      if (row.kind === "file")
        return (
          <div class="gs-dl gs-dl-file">
            <ui.Icon name="file-document" size="small" />
            <span>{row.text}</span>
          </div>
        )
      if (row.kind === "hunk")
        return (
          <div class="gs-dl gs-dl-hunk">
            <span class="gs-dl-range">{row.range}</span>
            <span class="gs-dl-scope">{row.text}</span>
          </div>
        )
      if (row.kind === "meta") return <div class="gs-dl gs-dl-meta">{row.text}</div>
      return (
        <div class={`gs-dl gs-dl-line gs-dl-${row.kind}`}>
          <span class="gs-dl-num">{row.before ?? ""}</span>
          <span class="gs-dl-num">{row.after ?? ""}</span>
          <span class="gs-dl-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "-" : ""}</span>
          <span class="gs-dl-code">
            <Show when={row.parts} fallback={row.text}>
              {(parts) => (
                <For each={parts()}>
                  {(part) => (part.emph ? <mark class="gs-dl-emph">{part.text}</mark> : part.text)}
                </For>
              )}
            </Show>
          </span>
        </div>
      )
    }

    function DiffDialog(props: {
      directory: string
      items: FileItem[]
      start: number
      scoped: boolean
      close: () => void
    }) {
      const [index, setIndex] = createSignal(props.start)
      const [wrap, setWrap] = createSignal(true)
      const [copied, setCopied] = createSignal(false)
      const [limit, setLimit] = createSignal(DIFF_PAGE)
      const [loaded, setLoaded] = createSignal<DiffState>()
      const cache = new Map<string, DiffState>()
      const item = () => props.items[index()]
      const path = () => item().change.path
      const rows = () => loaded()?.parsed.rows ?? []
      const visible = createMemo(() => (rows().length > limit() ? rows().slice(0, limit()) : rows()))
      const stats = (): Stats | undefined => {
        const state = loaded()
        if (!state || state.error) return fileStats(item().change)
        return {
          additions: state.parsed.additions,
          deletions: state.parsed.deletions,
          binary: state.parsed.binary && state.parsed.additions + state.parsed.deletions === 0,
        }
      }
      let viewport: HTMLDivElement | undefined
      let request = 0
      let copyTimer: ReturnType<typeof setTimeout> | undefined

      createEffect(() => {
        const target = item().change
        const id = ++request
        setLimit(DIFF_PAGE)
        setCopied(false)
        if (viewport) viewport.scrollTop = 0
        const cacheKey = `${target.path}\u0000${target.from ?? ""}`
        const hit = cache.get(cacheKey)
        setLoaded(hit)
        if (hit) return
        ctx.client
          .rpc(Git)
          .fileDiff({ directory: props.directory, path: target.path, ...(target.from ? { from: target.from } : {}) })
          .then(
            (result): DiffState => {
              const { text, truncated } = result as { text: string; truncated?: boolean }
              return { text, parsed: parseDiff(text), truncated: !!truncated }
            },
            (cause): DiffState => ({
              text: "",
              parsed: parseDiff(""),
              truncated: false,
              error: cause instanceof Error ? cause.message : String(cause),
            }),
          )
          .then((state) => {
            if (!state.error) cache.set(cacheKey, state)
            if (id === request) setLoaded(state)
          })
      })

      onMount(() => viewport?.focus({ preventScroll: true }))
      onCleanup(() => clearTimeout(copyTimer))

      function go(step: number) {
        const next = index() + step
        if (next >= 0 && next < props.items.length) setIndex(next)
      }

      async function copy() {
        const text = loaded()?.text
        if (!text) return
        try {
          await ctx.system.copy(text)
          setCopied(true)
          clearTimeout(copyTimer)
          copyTimer = setTimeout(() => setCopied(false), 1600)
        } catch (cause) {
          ctx.toast.show({
            title: ctx.t("git.diff.copyFailed"),
            description: cause instanceof Error ? cause.message : String(cause),
            variant: "error",
          })
        }
      }

      function onKeyDown(event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey || props.items.length < 2) return
        const key = event.key.toLowerCase()
        if (key !== "j" && key !== "k") return
        event.preventDefault()
        go(key === "j" ? 1 : -1)
      }

      return (
        <ui.Dialog
          title={item().name}
          size="x-large"
          footer={<ui.Button onClick={() => props.close()}>{ctx.t("git.done")}</ui.Button>}
        >
          <div class="gs-diff" onKeyDown={onKeyDown}>
            <div class="gs-diff-head">
              <Badge item={item()} />
              <div class="gs-diff-path" title={path()}>
                <span class="gs-diff-dir">{item().dir}</span>
                <span class="gs-diff-name">{item().name}</span>
              </div>
              <StatView stats={stats()} blocks />
              <div class="gs-diff-tools">
                <ui.Switch
                  label={ctx.t("git.diff.include")}
                  checked={selected().has(path())}
                  onChange={(next) => toggleFile(path(), next)}
                />
                <Show when={props.items.length > 1}>
                  <div class="gs-diff-nav">
                    <ui.Tooltip value={ctx.t("git.diff.previous")} keys={["K"]}>
                      <ui.IconButton
                        icon="chevron-left"
                        label={ctx.t("git.diff.previous")}
                        size="small"
                        disabled={index() === 0}
                        onClick={() => go(-1)}
                      />
                    </ui.Tooltip>
                    <span class="gs-diff-pos">
                      {ctx.t(props.scoped ? "git.diff.position.selected" : "git.diff.position", {
                        index: index() + 1,
                        count: props.items.length,
                      })}
                    </span>
                    <ui.Tooltip value={ctx.t("git.diff.next")} keys={["J"]}>
                      <ui.IconButton
                        icon="chevron-right"
                        label={ctx.t("git.diff.next")}
                        size="small"
                        disabled={index() === props.items.length - 1}
                        onClick={() => go(1)}
                      />
                    </ui.Tooltip>
                  </div>
                </Show>
                <ui.Tooltip value={ctx.t("git.diff.wrap")}>
                  <ui.IconButton
                    icon="text-wrap"
                    label={ctx.t("git.diff.wrap")}
                    size="small"
                    pressed={wrap()}
                    onClick={() => setWrap(!wrap())}
                  />
                </ui.Tooltip>
                <ui.Tooltip value={ctx.t(copied() ? "git.diff.copied" : "git.diff.copy")}>
                  <ui.IconButton
                    icon={copied() ? "check" : "copy"}
                    label={ctx.t(copied() ? "git.diff.copied" : "git.diff.copy")}
                    size="small"
                    disabled={!loaded()?.text}
                    onClick={() => void copy()}
                  />
                </ui.Tooltip>
              </div>
            </div>
            <div
              class="gs-diff-view"
              classList={{ "gs-diff-wrap": wrap() }}
              ref={viewport}
              tabindex="0"
              role="region"
              aria-label={ctx.t("git.diff.label", { name: path() })}
              style={{ "--gs-digits": String(loaded()?.parsed.digits ?? 2) }}
            >
              <Show
                when={loaded()}
                fallback={
                  <div class="gs-diff-note">
                    <ui.Loader />
                    <span>{ctx.t("git.diff.loading")}</span>
                  </div>
                }
              >
                {(state) => (
                  <Show
                    when={!state().error}
                    fallback={
                      <div class="gs-diff-note">
                        <ui.Icon name="circle-exclamation" />
                        <span>{state().error}</span>
                      </div>
                    }
                  >
                    <Show
                      when={rows().length > 0}
                      fallback={<div class="gs-diff-note">{ctx.t("git.files.diff.empty")}</div>}
                    >
                      <div class="gs-diff-rows">
                        <For each={visible()}>{(row) => <DiffLineView row={row} />}</For>
                      </div>
                      <Show when={state().parsed.binary && state().parsed.additions + state().parsed.deletions === 0}>
                        <div class="gs-diff-note">{ctx.t("git.diff.binary")}</div>
                      </Show>
                      <Show when={rows().length > limit()}>
                        <div class="gs-diff-more">
                          <ui.Button size="small" onClick={() => setLimit(limit() + DIFF_PAGE)}>
                            {ctx.t("git.diff.more", { count: Math.min(DIFF_PAGE, rows().length - limit()) })}
                          </ui.Button>
                        </div>
                      </Show>
                      <Show when={state().truncated}>
                        <div class="gs-diff-note">{ctx.t("git.diff.truncated")}</div>
                      </Show>
                    </Show>
                  </Show>
                )}
              </Show>
            </div>
          </div>
        </ui.Dialog>
      )
    }

    createEffect(on(directory, (current) => void load(current, {
      directory,
      guard,
      rpc: {
        status: (d) => ctx.client.rpc(Git).status({ directory: d }) as Promise<Status>,
        pulls: (d) => ctx.client.rpc(Git).pulls({ directory: d }) as Promise<Pull[]>,
        issues: (d) => ctx.client.rpc(Git).issues({ directory: d }) as Promise<Issue[]>,
        branches: (d, l = 60) => ctx.client.rpc(Git).branches({ directory: d, limit: l }) as Promise<Branch[]>,
        commits: (d, l = 20) => ctx.client.rpc(Git).commits({ directory: d, limit: l }) as Promise<Commit[]>,
        changes: (d) => ctx.client.rpc(Git).changes({ directory: d }) as Promise<Change[]>,
      },
      setStatus,
      setPulls,
      setIssues,
      setBranches,
      setCommits,
      setChanges,
      setSelected,
      selected: () => selected(),
      setBusy,
      setLoaded,
      setError,
      lastDirRef,
    })))

    const buildDeps = (): LoadDeps => ({
      directory,
      guard,
      rpc: {
        status: (d) => ctx.client.rpc(Git).status({ directory: d }) as Promise<Status>,
        pulls: (d) => ctx.client.rpc(Git).pulls({ directory: d }) as Promise<Pull[]>,
        issues: (d) => ctx.client.rpc(Git).issues({ directory: d }) as Promise<Issue[]>,
        branches: (d, l = 60) => ctx.client.rpc(Git).branches({ directory: d, limit: l }) as Promise<Branch[]>,
        commits: (d, l = 20) => ctx.client.rpc(Git).commits({ directory: d, limit: l }) as Promise<Commit[]>,
        changes: (d) => ctx.client.rpc(Git).changes({ directory: d }) as Promise<Change[]>,
      },
      setStatus,
      setPulls,
      setIssues,
      setBranches,
      setCommits,
      setChanges,
      setSelected,
      selected: () => selected(),
      setBusy,
      setLoaded,
      setError,
      lastDirRef,
    })

    // Refreshing state also refreshes the branch graph, otherwise commits made
    // after this panel opened stay invisible there until the view is toggled.
    const reload = async () => {
      await load(directory(), buildDeps())
      if (view() === "graph") await loadGraph()
    }

    function openPanel() {
      const session = ctx.sessions.current()
      if (session) ctx.layout.open(panelKey(), session)
    }

    async function notify(result: Result) {
      await ctx.dialogs.alert({
        title: result.ok ? ctx.t("git.done") : ctx.t("git.failed"),
        description: result.text,
      })
    }

    async function act(kind: "push" | "pull" | "pr" | "commit") {
      const dir = directory()
      if (!dir) return
      let message = ""
      if (kind === "commit") {
        const prompted = await ctx.dialogs.prompt({
          title: ctx.t("git.commit.title"),
          placeholder: ctx.t("git.commit.placeholder"),
        })
        if (!prompted) return
        message = prompted.trim()
        if (!message) return
        const confirmed = await ctx.dialogs.confirm({
          title: ctx.t("git.commit.confirm", { count: changes().length }),
          description: ctx.t("git.commit.detail"),
          confirm: ctx.t("git.commit"),
        })
        if (!confirmed) return
      }
      setBusy(true)
      try {
        const result = await capture(async (): Promise<Result> => {
          switch (kind) {
            case "push":
              return (await ctx.client.rpc(Git).push({ directory: dir })) as Result
            case "pull":
              return (await ctx.client.rpc(Git).pull({ directory: dir })) as Result
            case "pr":
              return (await ctx.client.rpc(Git).pr({ directory: dir })) as Result
            case "commit":
              return (await ctx.client.rpc(Git).commit({ directory: dir, message })) as Result
          }
        }) as Result
        await notify(result)
        await reload()
      } finally {
        setBusy(false)
      }
    }

    async function actSelected() {
      const dir = directory()
      if (!dir) return
      const files = [...selected()]
      if (!files.length) {
        await ctx.dialogs.alert({ title: ctx.t("git.files.noneSelected") })
        return
      }
      const prompted = await ctx.dialogs.prompt({
        title: ctx.t("git.commit.title"),
        placeholder: ctx.t("git.commit.placeholder"),
      })
      if (!prompted) return
      const message = prompted.trim()
      if (!message) return
      const confirmed = await ctx.dialogs.confirm({
        title: ctx.t("git.commit.selected.confirm", { count: files.length }),
        description: ctx.t("git.commit.selected.detail"),
        confirm: ctx.t("git.commit.selected"),
      })
      if (!confirmed) return
      setBusy(true)
      try {
        const result = await capture(async (): Promise<Result> => {
          return (await ctx.client.rpc(Git).commitSelected({ directory: dir, message, files })) as Result
        }) as Result
        await notify(result)
        if (result.ok) clearFiles()
        await reload()
      } finally {
        setBusy(false)
      }
    }

    async function branchAct(kind: BranchAction, name?: string) {
      const dir = directory()
      if (!dir) return
      let target = name ?? ""
      if (kind === "create") {
        const prompted = await ctx.dialogs.prompt({
          title: ctx.t("git.branch.create"),
          placeholder: ctx.t("git.branch.create.placeholder"),
        })
        if (!prompted) return
        target = prompted.trim()
        if (!target) return
      }
      if (!target) return
      const needsConfirm =
        kind === "delete" || kind === "merge" || (kind === "checkout" && !!status()?.dirty)
      if (needsConfirm) {
        const title =
          kind === "delete"
            ? ctx.t("git.branch.delete.confirm", { name: target })
            : kind === "merge"
              ? ctx.t("git.branch.merge.confirm", { name: target })
              : ctx.t("git.branch.checkout.confirm", { name: target })
        const description =
          kind === "delete"
            ? ctx.t("git.branch.delete.detail")
            : kind === "merge"
              ? undefined
              : ctx.t("git.branch.checkout.detail")
        const confirm =
          kind === "delete"
            ? ctx.t("git.branch.delete")
            : kind === "merge"
              ? ctx.t("git.branch.merge")
              : ctx.t("git.branch.checkout")
        const confirmed = await ctx.dialogs.confirm({
          title,
          description,
          confirm,
          danger: kind === "delete",
        })
        if (!confirmed) return
      }
      setBusy(true)
      try {
        const result = await capture(async (): Promise<Result> => {
          return (await ctx.client
            .rpc(Git)
            .branchAction({ directory: dir, action: kind, name: target })) as Result
        }) as Result
        await notify(result)
        await reload()
      } finally {
        setBusy(false)
      }
    }

    async function loadGraph() {
      const dir = directory()
      if (!dir) return
      // A different directory must never show the previous repository's graph.
      if (dir !== graphDir) {
        graphDir = dir
        setGraph(undefined)
        setError(undefined)
      }
      const token = graphGuard.next()
      setGraphLoading(true)
      try {
        const commits = (await ctx.client
          .rpc(Git)
          .commits({ directory: dir, limit: 100, all: true })) as Commit[]
        if (!graphGuard.isCurrent(token)) return
        setGraph({ layout: buildGraph(commits), commits })
        setError(undefined)
      } catch (cause) {
        if (!graphGuard.isCurrent(token)) return
        setError(errorMessage(cause))
      } finally {
        if (graphGuard.isCurrent(token)) setGraphLoading(false)
      }
    }

    createEffect(
      on([view, directory], ([mode, dir]) => {
        if (mode === "graph" && dir) void loadGraph()
      }),
    )

    ctx.add(Style, css)

    ctx.add(Panel, {
      id: "main",
      region: "side",
      width: "narrow",
      list: (input) =>
        input.open.includes("main")
          ? [
              {
                id: "main",
                title: ctx.t("git.title"),
                icon: "github",
                closable: "compact",
                fallback: true,
              },
            ]
          : [],
      render: () => (
        <div class="gs-root">
          <Show when={error()}>
            {(message) => (
              <div class="gs-error" role="alert">
                {ctx.t("git.error")}: {message()}
                <ui.Button size="small" onClick={() => { setError(undefined); void reload() }}>
                  {ctx.t("git.retry")}
                </ui.Button>
              </div>
            )}
          </Show>

          <div class="gs-card">
            <div class="gs-head">
              <ui.Icon name="github" size="small" />
              <span class="gs-repo">{status()?.repo || ctx.t("git.repo")}</span>
              <span class="gs-branch">
                <ui.Icon name="branch" size="small" />
                {status()?.branch || "—"}
              </span>
            </div>
            <div class="gs-chips">
              <span class="gs-chip">
                {status()?.dirty
                  ? ctx.t("git.changes", { count: status()?.changes ?? 0 })
                  : ctx.t("git.clean")}
              </span>
              <Show when={(status()?.ahead ?? 0) > 0}>
                <span class="gs-chip">{ctx.t("git.ahead", { count: status()?.ahead ?? 0 })}</span>
              </Show>
              <Show when={(status()?.behind ?? 0) > 0}>
                <span class="gs-chip">{ctx.t("git.behind", { count: status()?.behind ?? 0 })}</span>
              </Show>
              <Show when={status()?.upstream}>
                <span class="gs-chip">{status()?.upstream}</span>
              </Show>
              <Show when={issues().length > 0}>
                <span class="gs-chip">{ctx.t("git.issues", { count: issues().length })}</span>
              </Show>
            </div>
          </div>

          <div class="gs-tabs">
            <ui.Button
              class="gs-tab"
              size="small"
              variant={tab() === "branches" ? "contrast" : "ghost"}
              onClick={() => setTab("branches")}
            >
              {ctx.t("git.tab.branches")}
            </ui.Button>
            <ui.Button
              class="gs-tab"
              size="small"
              variant={tab() === "commits" ? "contrast" : "ghost"}
              onClick={() => setTab("commits")}
            >
              {ctx.t("git.tab.commits")}
            </ui.Button>
            <ui.Button
              class="gs-tab"
              size="small"
              variant={tab() === "pulls" ? "contrast" : "ghost"}
              onClick={() => setTab("pulls")}
            >
              {ctx.t("git.tab.pulls")}
            </ui.Button>
            <ui.Button
              class="gs-tab"
              size="small"
              variant={tab() === "issues" ? "contrast" : "ghost"}
              onClick={() => setTab("issues")}
            >
              {ctx.t("git.tab.issues")}
            </ui.Button>
            <ui.Button
              class="gs-tab"
              size="small"
              variant={tab() === "files" ? "contrast" : "ghost"}
              onClick={() => setTab("files")}
            >
              {ctx.t("git.tab.files")}
            </ui.Button>
          </div>

          <div class="gs-toolbar">
            <ui.Tooltip value={ctx.t("git.refresh")}>
              <ui.IconButton
                icon="outline-rotate-clockwise"
                label={ctx.t("git.refresh")}
                size="small"
                busy={busy()}
                onClick={() => void reload()}
              />
            </ui.Tooltip>
            <ui.Button size="small" busy={busy()} onClick={() => void act("push")}>
              {ctx.t("git.push")}
            </ui.Button>
            <ui.Button size="small" busy={busy()} onClick={() => void act("pull")}>
              {ctx.t("git.pull")}
            </ui.Button>
            <ui.Button size="small" busy={busy()} onClick={() => void act("commit")}>
              {ctx.t("git.commit")}
            </ui.Button>
            <ui.Button size="small" busy={busy()} onClick={() => void act("pr")}>
              {ctx.t("git.pr")}
            </ui.Button>
          </div>

          <Show
            when={status()?.repo}
            fallback={
              busy() && !loaded()
                ? <div class="gs-empty">{ctx.t("git.loading")}</div>
                : <div class="gs-empty">{ctx.t("git.noRepo")}</div>
            }
          >
            <Show when={tab() !== "files"} fallback={<FilesPane />}>
              <div class="gs-scroll" ref={(element) => (graphScroll = element)}>
                <Show when={tab() === "branches"}>
                  <div class="gs-viewtoggle" role="tablist" aria-label={ctx.t("git.tab.branches")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view() === "list"}
                      disabled={busy()}
                      onClick={() => setView("list")}
                    >
                      {ctx.t("git.view.list")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view() === "graph"}
                      disabled={busy()}
                      onClick={() => setView("graph")}
                    >
                      {ctx.t("git.view.graph")}
                    </button>
                  </div>
                  <div class="gs-branchbar">
                    <ui.TextInput
                      class="gs-branchfilter"
                      label={ctx.t("git.filter")}
                      placeholder={ctx.t("git.filter.placeholder")}
                      type="search"
                      value={filter()}
                      onInput={setFilter}
                    />
                    <ui.Tooltip value={ctx.t("git.branch.create")}>
                      <ui.IconButton
                        icon="branch-out"
                        label={ctx.t("git.branch.create")}
                        size="small"
                        busy={busy()}
                        onClick={() => void branchAct("create")}
                      />
                    </ui.Tooltip>
                  </div>
                  <Show when={view() === "list"} fallback={<BranchGraph />}>
                    <Show
                      when={filteredBranches().length > 0}
                      fallback={<div class="gs-empty">{ctx.t("git.branches.empty")}</div>}
                    >
                      <For each={filteredBranches()}>
                        {(branch) => (
                          <div class="gs-row">
                            <ui.Icon name={branch.current ? "check" : "branch"} size="small" />
                            <div class="gs-row-main">
                              <div class="gs-name">{branch.name}</div>
                              <div class="gs-sub">{branch.subject || branch.hash}</div>
                            </div>
                            <div class="gs-chips">
                              <Show when={branch.ahead > 0}>
                                <span class="gs-chip">{ctx.t("git.ahead", { count: branch.ahead })}</span>
                              </Show>
                              <Show when={branch.behind > 0}>
                                <span class="gs-chip">{ctx.t("git.behind", { count: branch.behind })}</span>
                              </Show>
                            </div>
                            <BranchActions branch={branch} />
                          </div>
                        )}
                      </For>
                    </Show>
                  </Show>
                </Show>

                <Show when={tab() === "commits"}>
                  <Show
                    when={commits().length > 0}
                    fallback={<div class="gs-empty">{ctx.t("git.commits.empty")}</div>}
                  >
                    <GraphCanvas
                      rows={() => commitGraph().rows}
                      commits={commits}
                      lanes={() => commitGraph().lanes}
                      target={() => graphScroll}
                    />
                    <For each={commits()}>
                      {(commit) => (
                        <>
                          <div
                            class="gs-row gs-graphrow"
                            data-graph-row="true"
                            style={{ "padding-left": `${8 + laneWidth(commitGraph().lanes)}px` }}
                            role={commit.files.length > 0 ? "button" : undefined}
                            tabIndex={commit.files.length > 0 ? 0 : undefined}
                            aria-expanded={
                              commit.files.length > 0 ? expanded() === commit.hash : undefined
                            }
                            aria-controls={
                              commit.files.length > 0 && expanded() === commit.hash
                                ? `gs-files-${commit.hash}`
                                : undefined
                            }
                            onClick={() => setExpanded(expanded() === commit.hash ? undefined : commit.hash)}
                            onKeyDown={keyActivate(() =>
                              setExpanded(expanded() === commit.hash ? undefined : commit.hash),
                            )}
                          >
                            <span class="gs-mono">{commit.short}</span>
                            <div class="gs-row-main">
                              <div class="gs-name">{commit.subject}</div>
                              <Show when={commit.refs.length > 0}>
                                <div class="gs-chips">
                                  <For each={commit.refs.slice(0, 2)}>
                                    {(ref) => (
                                      <span class="gs-ref" title={ref}>
                                        {ref}
                                      </span>
                                    )}
                                  </For>
                                  <Show when={commit.refs.length > 2}>
                                    <span class="gs-ref" title={commit.refs.join(", ")}>
                                      +{commit.refs.length - 2}
                                    </span>
                                  </Show>
                                </div>
                              </Show>
                              <div class="gs-detail">
                                <span>{commit.author}</span>
                                <span>·</span>
                                <span>{relative(commit.date, ctx.t("git.now"))}</span>
                              </div>
                            </div>
                            <span class="gs-chip">
                              {commit.files.length} {ctx.t("git.files")}
                            </span>
                          </div>
                          <Show when={expanded() === commit.hash && commit.files.length > 0}>
                            <div class="gs-files" id={`gs-files-${commit.hash}`}>
                              <For each={commit.files}>{(file) => <div class="gs-file">{file}</div>}</For>
                            </div>
                          </Show>
                        </>
                      )}
                    </For>
                  </Show>
                </Show>

                <Show when={tab() === "pulls"}>
                  <Show
                    when={pulls().length > 0}
                    fallback={<div class="gs-empty">{ctx.t("git.pulls.empty")}</div>}
                  >
                    <For each={pulls()}>
                      {(pull) => (
                        <div
                          class="gs-row"
                          role="button"
                          tabIndex={0}
                          onClick={() => void ctx.system.openExternal(pull.url)}
                          onKeyDown={keyActivate(() => void ctx.system.openExternal(pull.url))}
                        >
                          <ui.Icon
                            name={
                              pull.checks === "success"
                                ? "check"
                                : pull.checks === "failure"
                                  ? "circle-exclamation"
                                  : "clock"
                            }
                            size="small"
                          />
                          <div class="gs-row-main">
                            <div class="gs-name">#{pull.number} {pull.title}</div>
                            <div class="gs-sub">{pull.branch}</div>
                          </div>
                          <ui.Icon name="arrow-right" size="small" />
                        </div>
                      )}
                    </For>
                  </Show>
                </Show>

                <Show when={tab() === "issues"}>
                  <Show
                    when={issues().length > 0}
                    fallback={<div class="gs-empty">{ctx.t("git.issues.empty")}</div>}
                  >
                    <For each={issues()}>
                      {(issue) => (
                        <div
                          class="gs-row"
                          role="button"
                          tabIndex={0}
                          onClick={() => void ctx.system.openExternal(issue.url)}
                          onKeyDown={keyActivate(() => void ctx.system.openExternal(issue.url))}
                        >
                          <ui.Icon name="bullet-list" size="small" />
                          <div class="gs-row-main">
                            <div class="gs-name">#{issue.number} {issue.title}</div>
                            <div class="gs-sub">
                              {[issue.author, relative(issue.date, ctx.t("git.now"))].filter(Boolean).join(" · ")}
                            </div>
                            <Show when={issue.labels.length > 0}>
                              <div class="gs-chips">
                                <For each={issue.labels.slice(0, 3)}>
                                  {(label) => <span class="gs-chip">{label}</span>}
                                </For>
                              </div>
                            </Show>
                          </div>
                          <Show when={issue.comments > 0}>
                            <span class="gs-chip">{issue.comments}</span>
                          </Show>
                          <ui.Icon name="arrow-right" size="small" />
                        </div>
                      )}
                    </For>
                  </Show>
                </Show>
              </div>
            </Show>
          </Show>
        </div>
      ),
    })

    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "open",
        title: ctx.t("git.menu.open"),
        icon: "github",
        opened: !!session && ctx.layout.state(panelKey(), session) !== "closed",
        run: () => openPanel(),
      } satisfies SessionPanelMenuItem
    })

    ctx.add(Slot, {
      at: "session.panel.end",
      render: () => (
        <ui.IconButton icon="github" label={ctx.t("git.menu.open")} onClick={() => openPanel()} />
      ),
    })

    ctx.add(Slot, {
      at: "session.location.menu",
      render: () => (
        <Show when={status()}>
          {(current) => (
            <ui.MenuItem
              label={`${ctx.t("git.branch")}: ${current().branch}${current().dirty ? " •" : ""}`}
              icon="github"
              onSelect={() => openPanel()}
            />
          )}
        </Show>
      ),
    })

    ctx.add(ComposerPill, {
      id: "pulls",
      show: (): ComposerPillView | undefined => {
        const list = pulls()
        if (!list.length) return undefined
        return {
          label: ctx.t("git.pulls", { count: list.length }),
          icon: "github",
          title: ctx.t("git.pulls", { count: list.length }),
          rows: list.map((pull) => ({
            id: String(pull.number),
            label: `#${pull.number} ${pull.title}`,
            detail: pull.branch,
            tone:
              pull.checks === "success"
                ? "success"
                : pull.checks === "failure"
                  ? "danger"
                  : "warning",
            run: () => void ctx.system.openExternal(pull.url),
          })),
          run: () => openPanel(),
        }
      },
    })

    ctx.add(Command, () => ({
      id: "open",
      title: ctx.t("git.command.open"),
      run: () => openPanel(),
    }))

    ctx.add(Command, () => ({
      id: "push",
      title: ctx.t("git.command.push"),
      run: () => void act("push"),
    }))

    ctx.add(Command, () => ({
      id: "pull",
      title: ctx.t("git.command.pull"),
      run: () => void act("pull"),
    }))

    ctx.add(Command, () => ({
      id: "pr",
      title: ctx.t("git.command.pr"),
      run: () => void act("pr"),
    }))

    ctx.add(Command, () => ({
      id: "commit",
      title: ctx.t("git.command.commit"),
      run: () => void act("commit"),
    }))

    ctx.add(Command, () => ({
      id: "commitSelected",
      title: ctx.t("git.command.commitSelected"),
      run: () => void actSelected(),
    }))
  },
})
