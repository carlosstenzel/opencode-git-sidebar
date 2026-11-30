import {
  Command,
  ComposerPill,
  type ComposerPillView,
  MenuItem,
  Panel,
  Plugin,
  Slot,
  type SessionPanelMenuItem,
} from "@opencode/plugin/gui"
import { createEffect, createSignal, For, Show } from "solid-js"
import { Git } from "./rpc"

type Status = {
  branch: string
  dirty: boolean
  changes: number
  ahead: number
  behind: number
  upstream: string
}

type Pull = {
  number: number
  title: string
  url: string
  branch: string
  checks: "success" | "failure" | "none"
}

export default Plugin.define({
  i18n: {
    en: {
      "git.title": "Git",
      "git.branch": "Branch",
      "git.clean": "Clean working tree",
      "git.changes": "{count} changes",
      "git.ahead": "{count} ahead",
      "git.behind": "{count} behind",
      "git.refresh": "Refresh",
      "git.push": "Push branch",
      "git.pr": "Create PR",
      "git.pulls": "{count} open PRs",
      "git.open": "Open Git panel",
      "git.done": "Done",
      "git.failed": "Failed",
      "git.noRepo": "No Git repository in this session directory.",
      "git.error": "Git error",
      "git.menu.open": "Open Git panel",
      "git.command.open": "Git: open panel",
      "git.command.push": "Git: push branch",
      "git.command.pr": "Git: create pull request",
    },
    pt: {
      "git.title": "Git",
      "git.branch": "Branch",
      "git.clean": "Árvore limpa",
      "git.changes": "{count} alterações",
      "git.ahead": "{count} à frente",
      "git.behind": "{count} atrás",
      "git.refresh": "Atualizar",
      "git.push": "Enviar branch",
      "git.pr": "Criar PR",
      "git.pulls": "{count} PRs abertos",
      "git.open": "Abrir painel Git",
      "git.done": "Concluído",
      "git.failed": "Falhou",
      "git.noRepo": "Sem repositório Git neste diretório da sessão.",
      "git.error": "Erro no Git",
      "git.menu.open": "Abrir painel Git",
      "git.command.open": "Git: abrir painel",
      "git.command.push": "Git: enviar branch",
      "git.command.pr": "Git: criar pull request",
    },
  },

  setup(ctx) {
    const ui = ctx.ui
    const panelKey = () => `${ctx.id}:main`
    const directory = () => ctx.sessions.current()?.directory

    const [status, setStatus] = createSignal<Status>()
    const [pulls, setPulls] = createSignal<Pull[]>([])
    const [busy, setBusy] = createSignal(false)
    const [error, setError] = createSignal<string>()

    async function load() {
      const dir = directory()
      if (!dir) {
        setStatus(undefined)
        setPulls([])
        return
      }
      setBusy(true)
      setError(undefined)
      try {
        const [nextStatus, nextPulls] = (await Promise.all([
          ctx.client.rpc(Git).status({ directory: dir }),
          ctx.client.rpc(Git).pulls({ directory: dir }),
        ])) as [Status, Pull[]]
        setStatus(nextStatus)
        setPulls(nextPulls)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    createEffect(() => {
      directory()
      void load()
    })

    function openPanel() {
      const session = ctx.sessions.current()
      if (session) ctx.layout.open(panelKey(), session)
    }

    async function act(kind: "push" | "pr") {
      const dir = directory()
      if (!dir) return
      setBusy(true)
      try {
        const result = (kind === "push"
          ? await ctx.client.rpc(Git).push({ directory: dir })
          : await ctx.client.rpc(Git).pr({ directory: dir })) as { ok: boolean; text: string }
        await ctx.dialogs.alert({
          title: result.ok ? ctx.t("git.done") : ctx.t("git.failed"),
          description: result.text,
        })
        await load()
      } finally {
        setBusy(false)
      }
    }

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
        <div style={{ display: "flex", "flex-direction": "column", gap: "12px", padding: "12px" }}>
          <Show when={error()}>
            {(message) => (
              <div style={{ color: "var(--danger)" }}>{ctx.t("git.error")}: {message()}</div>
            )}
          </Show>

          <Show when={status()} fallback={<div>{ctx.t("git.noRepo")}</div>}>
            {(current) => (
              <>
                <div>
                  <strong>{ctx.t("git.branch")}:</strong> {current().branch}
                </div>
                <div>
                  {current().dirty
                    ? ctx.t("git.changes", { count: current().changes })
                    : ctx.t("git.clean")}
                </div>
                <div style={{ display: "flex", gap: "12px" }}>
                  <span>{ctx.t("git.ahead", { count: current().ahead })}</span>
                  <span>{ctx.t("git.behind", { count: current().behind })}</span>
                </div>

                <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
                  <ui.Button size="small" busy={busy()} onClick={() => void load()}>
                    {ctx.t("git.refresh")}
                  </ui.Button>
                  <ui.Button size="small" busy={busy()} onClick={() => void act("push")}>
                    {ctx.t("git.push")}
                  </ui.Button>
                  <ui.Button size="small" busy={busy()} onClick={() => void act("pr")}>
                    {ctx.t("git.pr")}
                  </ui.Button>
                </div>
              </>
            )}
          </Show>

          <Show when={pulls().length > 0}>
            <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
              <For each={pulls()}>
                {(pull) => (
                  <ui.Button
                    size="small"
                    variant="ghost"
                    onClick={() => void ctx.system.openExternal(pull.url)}
                  >
                    #{pull.number} {pull.title}
                  </ui.Button>
                )}
              </For>
            </div>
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
              label={`${ctx.t("git.branch")}: ${current().branch}`}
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
      id: "pr",
      title: ctx.t("git.command.pr"),
      run: () => void act("pr"),
    }))
  },
})
