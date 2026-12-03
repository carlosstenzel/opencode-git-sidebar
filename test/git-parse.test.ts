import { describe, expect, it } from "vitest"
import {
  parseCommitLog,
  parseDiffTreeNames,
  parseNumstat,
  parseStatus,
  parseTrack,
} from "../src/git-parse.js"

describe("parseStatus", () => {
  it("lê staged, unstaged e untracked sem perder o espaço inicial", () => {
    expect(parseStatus(" M src/a.ts\0?? novo arquivo.txt\0")).toEqual([
      { status: "M", path: "src/a.ts" },
      { status: "??", path: "novo arquivo.txt" },
    ])
  })

  it("preserva a origem de rename e mantém a ordenação dos registros seguintes", () => {
    expect(parseStatus("R  novo.txt\0antigo.txt\0A  depois.txt\0")).toEqual([
      { status: "R", path: "novo.txt", from: "antigo.txt" },
      { status: "A", path: "depois.txt" },
    ])
  })
})

describe("parseNumstat", () => {
  it("lê adição, remoção, binário e rename com paths com espaços", () => {
    expect(parseNumstat("2\t1\tarquivo.txt\x00-\t-\timagem.png\x003\t1\t\x00antigo nome.txt\x00novo nome.txt\x00")).toEqual(
      new Map([
        ["arquivo.txt", { additions: 2, deletions: 1, binary: false }],
        ["imagem.png", { additions: 0, deletions: 0, binary: true }],
        ["novo nome.txt", { additions: 3, deletions: 1, binary: false }],
      ]),
    )
  })
})

describe("parseTrack", () => {
  it.each([
    ["", { ahead: 0, behind: 0 }],
    ["[ahead 2]", { ahead: 2, behind: 0 }],
    ["[behind 1]", { ahead: 0, behind: 1 }],
    ["[ahead 2, behind 1]", { ahead: 2, behind: 1 }],
    ["[gone]", { ahead: 0, behind: 0 }],
  ])("interpreta %s", (raw, expected) => {
    expect(parseTrack(raw)).toEqual(expected)
  })
})

describe("parseDiffTreeNames", () => {
  it("separa commits e remove somente o newline de framing do primeiro path", () => {
    const a = "a".repeat(40)
    const b = "b".repeat(40)
    const raw = `${a}\0\nfirst.txt\0\nleading-newline.txt\0\0${b}\0\nsecond.txt\0`
    expect(parseDiffTreeNames(raw)).toEqual(new Map([
      [a, ["first.txt", "\nleading-newline.txt"]],
      [b, ["second.txt"]],
    ]))
  })

  it("não confunde filename de 40 caracteres hexadecimais com hash de commit", () => {
    const commit = "c".repeat(40)
    const filename = "d".repeat(40)
    expect(parseDiffTreeNames(`${commit}\0\n${filename}\0`)).toEqual(
      new Map([[commit, [filename]]]),
    )
  })

  it("devolve mapa vazio para entrada vazia e omite commits sem paths", () => {
    expect(parseDiffTreeNames("")).toEqual(new Map())
  })
})

describe("parseCommitLog", () => {
  it("lê os cinco campos separados por unit separator e preserva a ordem", () => {
    const raw = [
      ["h1", "s1", "subject", "Alice", "2026-12-02T10:00:00-03:00"].join("\x1f"),
      ["h2", "s2", "other", "Bob", "2026-12-01T10:00:00-03:00"].join("\x1f"),
    ].join("\n")
    expect(parseCommitLog(raw).map((commit) => commit.hash)).toEqual(["h1", "h2"])
  })

  it("lê os pais e as decorações preservando os campos antigos", () => {
    const first = "a".repeat(40)
    const second = "b".repeat(40)
    const hash = "c".repeat(40)
    const raw = [
      hash,
      "c123456",
      "merge feature",
      "Alice",
      "2026-12-02T10:00:00-03:00",
      `${first} ${second}`,
      "HEAD -> main, tag: v1.2.3, origin/main",
    ].join("\x1f")
    expect(parseCommitLog(raw)).toEqual([
      {
        hash,
        short: "c123456",
        subject: "merge feature",
        author: "Alice",
        date: "2026-12-02T10:00:00-03:00",
        parents: [first, second],
        refs: ["HEAD -> main", "tag: v1.2.3", "origin/main"],
      },
    ])
  })

  it("devolve pais e refs vazios quando %P e %D vêm vazios", () => {
    const hash = "d".repeat(40)
    const raw = [
      hash,
      "d123456",
      "root commit",
      "Bob",
      "2026-12-01T10:00:00-03:00",
      "",
      "",
    ].join("\x1f")
    expect(parseCommitLog(raw)).toEqual([
      {
        hash,
        short: "d123456",
        subject: "root commit",
        author: "Bob",
        date: "2026-12-01T10:00:00-03:00",
        parents: [],
        refs: [],
      },
    ])
  })
})