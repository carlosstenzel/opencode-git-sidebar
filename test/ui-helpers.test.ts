import { describe, expect, it } from "vitest"
import {
  capture,
  createLatestGuard,
  errorMessage,
  relative,
} from "../src/ui-helpers.js"

describe("errorMessage", () => {
  it("retorna a mensagem de um Error", () => {
    expect(errorMessage(new Error("falhou"))).toBe("falhou")
  })

  it("converte valores não-Error para string", () => {
    expect(errorMessage("string erro")).toBe("string erro")
    expect(errorMessage(42)).toBe("42")
    expect(errorMessage(null)).toBe("null")
    expect(errorMessage(undefined)).toBe("undefined")
  })
})

describe("createLatestGuard", () => {
  it("gera tokens crescentes com next()", () => {
    const guard = createLatestGuard()
    expect(guard.next()).toBe(1)
    expect(guard.next()).toBe(2)
    expect(guard.next()).toBe(3)
  })

  it("isCurrent retorna true apenas para o token mais recente", () => {
    const guard = createLatestGuard()
    const t1 = guard.next()
    const t2 = guard.next()
    expect(guard.isCurrent(t1)).toBe(false)
    expect(guard.isCurrent(t2)).toBe(true)
  })

  it("invalidate invalida todos os tokens pendentes", () => {
    const guard = createLatestGuard()
    const t1 = guard.next()
    const t2 = guard.next()
    guard.invalidate()
    expect(guard.isCurrent(t1)).toBe(false)
    expect(guard.isCurrent(t2)).toBe(false)
    const t3 = guard.next()
    expect(guard.isCurrent(t3)).toBe(true)
  })
})

describe("capture", () => {
  it("retorna o resultado original quando a ação resolve", async () => {
    const action = async () => ({ ok: true, text: "feito" })
    expect(await capture(action)).toEqual({ ok: true, text: "feito" })
  })

  it("retorna { ok: false, text } quando a ação rejeita com Error", async () => {
    const action = async () => {
      throw new Error("algo deu errado")
    }
    expect(await capture(action)).toEqual({ ok: false, text: "algo deu errado" })
  })

  it("lida com rejeição de valor não-Error", async () => {
    const action = async () => {
      throw "erro string"
    }
    expect(await capture(action)).toEqual({ ok: false, text: "erro string" })
  })
})

describe("relative", () => {
  it("retorna nowLabel para diffs menores que 60s", () => {
    const now = 1_000_000_000_000
    expect(relative(new Date(now - 30_000).toISOString(), "agora", now)).toBe("agora")
  })

  it("formata minutos", () => {
    const now = 1_000_000_000_000
    expect(relative(new Date(now - 90_000).toISOString(), "agora", now)).toBe("1m")
  })

  it("formata horas", () => {
    const now = 1_000_000_000_000
    expect(relative(new Date(now - 3_600_000).toISOString(), "agora", now)).toBe("1h")
  })

  it("formata dias", () => {
    const now = 1_000_000_000_000
    expect(relative(new Date(now - 90_000_000).toISOString(), "agora", now)).toBe("1d")
  })

  it("usa toLocaleDateString para datas antigas (>= 30 dias)", () => {
    const now = 1_000_000_000_000
    const thirtyDaysAgo = now - 31 * 24 * 60 * 60 * 1000
    const result = relative(new Date(thirtyDaysAgo).toISOString(), "agora", now)
    expect(result).toBe(new Date(thirtyDaysAgo).toLocaleDateString())
  })

  it("retorna string vazia para input vazio", () => {
    expect(relative("", "agora")).toBe("")
  })

  it("usa now opcional para testes determinísticos", () => {
    const now = 1_000_000_000_000
    expect(relative(new Date(now - 30_000).toISOString(), "agora", now)).toBe("agora")
  })
})
