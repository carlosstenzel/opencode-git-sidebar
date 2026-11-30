# @carlosstenzel/opencode-git-sidebar

Plugin de GUI para o **OpenCode Desktop (Electron)** que adiciona um painel **Git/PR** na região lateral — a mesma região do painel do navegador.

> Não confundir com o OpenCode Rune: o Rune usa plugins Luau e não carrega a API `gui-experimental` deste pacote.

## O que faz

- Painel lateral com branch, alterações, ahead/behind e botões de refresh, push e criação de PR.
- Entrada no menu `+` da região lateral e botão na barra de abas do painel.
- Linha com a branch no menu do projeto.
- Pílula acima do composer com PRs abertos do diretório da sessão.
- Comandos na paleta: `Git: open panel`, `Git: push branch`, `Git: create pull request`.
- RPC no servidor do plugin usando `git` e `gh`.

## Requisitos

- OpenCode Desktop baseado em Electron com suporte a `@opencode/plugin/gui`.
- `git` no PATH.
- `gh` (GitHub CLI) no PATH e autenticado com `gh auth login` para listar/criar PRs.

## Instalação

```sh
opencode plugin add @carlosstenzel/opencode-git-sidebar
```

O config é recarregado automaticamente. Para conferir:

```sh
opencode plugin list
opencode plugin check
```

Ou adicione manualmente em `~/.config/opencode/opencode.json`:

```json
{
  "plugins": ["@carlosstenzel/opencode-git-sidebar"]
}
```

A parte GUI é o export `./gui-experimental`; o bundle `dist/gui-experimental.cjs` é gerado no `prepack`.

## Desenvolvimento

```sh
npm install
npm run build
npm run typecheck
```

Rebuild automático:

```sh
npm run dev
```

O OpenCode recarrega a GUI após o build. Também é possível usar **Settings → Extensions → Plugins** para desligar a GUI sem remover o plugin.

## Publicação

```sh
npm publish --access public
```

O `prepack` roda `typecheck` e `build` antes de empacotar.

## Notas

- A API de GUI do OpenCode Desktop é experimental (`gui-experimental`).
- Nenhuma ação de push/PR é executada automaticamente; tudo é explícito.
- O plugin não mexe na configuração do navegador.

## Licença

MIT — veja `LICENSE`.
