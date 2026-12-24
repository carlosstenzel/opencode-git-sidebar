# @carlosstenzel/opencode-git-sidebar

[English](README.md) · [Português (Brasil)](README-pt-br.md)

[npm](https://www.npmjs.com/package/@carlosstenzel/opencode-git-sidebar)

Plugin de GUI para o **OpenCode Desktop em Rust** (API de plugins GUI do desktop, contrato 1.21) que adiciona um painel **Git/PR** na região lateral — a mesma região do painel do navegador.

> Não confundir com o OpenCode Rune: o Rune usa plugins Luau e não carrega a API `gui-experimental` deste pacote.

## O que faz

- Painel lateral com cabeçalho estilo GitLens: repositório, badge da branch, chips de alterações/ahead/behind/upstream e botão de refresh.
- Abas **Branches / Commits / PRs / Issues / Arquivos**:
  - Branches: filtro, branch atual, ahead/behind, último commit, checkout, criar, mesclar e excluir (checkout com árvore suja e ações destrutivas pedem confirmação).
  - Commits: hash curto, assunto, autor, tempo relativo e arquivos alterados (expanda a linha para ver a lista).
  - PRs: lista aberta com ícone de status de checks e abertura no navegador.
  - Issues: issues abertas com número, título, autor, labels, contador de comentários e abertura no navegador.
  - Arquivos: alterações agrupadas por tipo (Conflitos, Modificados, Adicionados, Removidos, Não rastreados) com contadores, badge de status colorido, nome em destaque + diretório atenuado e estatística `+/-` por arquivo, grupo e total. Seleção por arquivo, por grupo, `Selecionar todos` / `Limpar`, e barra fixa com o contador de selecionados e **Commit selecionados** (faz o commit somente dos paths marcados com `git commit --only`, preservando o que já estava staged em outros arquivos).
  - Diff: clique no arquivo (ou no ícone de olho) para abrir o visualizador com linhas numeradas, gutter `+`/`-`, destaque do trecho alterado dentro da linha, quebra de linha opcional, copiar diff, `Incluir no commit` e navegação anterior/próximo (`K`/`J`) entre os arquivos selecionados — ou entre todos, quando o arquivo aberto não faz parte de uma seleção múltipla.
- Barra de ações: refresh, push, pull, commit-all (com confirmação e mensagem) e novo PR.
- Entrada no menu `+` da região lateral e botão na barra de abas do painel.
- Linha com a branch no menu do projeto.
- Pílula acima do composer com PRs abertos do diretório da sessão.
- Comandos na paleta: `Git: open panel`, `Git: push branch`, `Git: pull`, `Git: create pull request`, `Git: commit all changes`, `Git: commit selected files`.
- Executa `git` e `gh` pelo serviço `Process` do desktop com a capability `process`.
- Idiomas da interface: English, Português (Brasil) e 简体中文 — acompanha o idioma do app desktop (`gui/locales/en.json`, `br.json`, `zh.json`).

## Prévia

Imagens ilustrativas com dados fictícios (nenhum projeto, branch ou autor real):

![Visão geral do painel Git](docs/images/git-sidebar-overview.svg)

![Aba Arquivos com seleção e estatísticas](docs/images/git-sidebar-files.svg)

![Visualizador de diff](docs/images/git-sidebar-diff.svg)

## Requisitos

- OpenCode Desktop com a API de plugins GUI em Rust (`@opencode/plugin` 2.6+, contrato 1.21).
- `git` no PATH.
- `gh` (GitHub CLI) no PATH e autenticado com `gh auth login` para listar/criar PRs.

## Instalação

Instale pelo npm:

```sh
opencode plugin add @carlosstenzel/opencode-git-sidebar
```

Ou direto do GitHub (npm não é obrigatório):

```sh
opencode plugin add github:carlosstenzel/opencode-git-sidebar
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

A parte GUI é o export `./gui-experimental` (`gui/plugin.toml`), carregado diretamente como CommonJS a partir de `gui/init.js`; não há etapa de bundle.

## Desenvolvimento

```sh
npm install
npm run typecheck
npm test
```

O OpenCode recarrega a GUI após as alterações. Também é possível usar **Settings → Extensions → Plugins** para desligar a GUI sem remover o plugin.

## CI e release

O CI (`.github/workflows/ci.yml`) roda em todo pull request e em todo push para `main`: `npm ci`, typecheck, testes e `npm pack --dry-run`. Um push normal nunca publica nada.

A publicação acontece apenas quando uma tag é enviada e o `.github/workflows/release.yml` roda. A tag precisa ser exatamente `v` mais a `version` do `package.json` (por exemplo `v0.1.2`), e o commit marcado precisa já estar na `main`:

```sh
npm version patch   # ou minor / major
git push --follow-tags
```

A publicação usa trusted publishing do npm (OIDC): o workflow pede `id-token: write` e não configura secret de token npm. Executa `node scripts/verify-release-version.mjs` antes de publicar, depois `npm publish --access public`, e cria o GitHub Release em um job separado.

A tag precisa corresponder à `version` do `package.json`; aumente a versão em vez de reutilizar uma tag. O `prepack` roda `typecheck` e `test` antes de empacotar.

## Notas

- A API de plugins GUI do desktop é experimental (`gui-experimental`, contrato 1.21).
- Nenhuma ação de push, pull, commit, merge, delete ou PR é executada automaticamente; tudo é explícito e as ações destrutivas pedem confirmação.
- `commit all` adiciona todas as alterações (`git add -A`) antes de commitar.
- `commit selected` faz o commit somente dos paths marcados (e renames detectados) com `git commit --only`; o que já estava staged em outros arquivos é preservado — não é `git commit -a`.
- Excluir branch usa `git branch -d` (exclusão segura; branches não mescladas são recusadas pelo git).
- O plugin não mexe na configuração do navegador.

## Licença

MIT — veja `LICENSE`.
