export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createLatestGuard() {
  let latest = 0
  return {
    next(): number {
      return ++latest
    },
    isCurrent(token: number): boolean {
      return token === latest
    },
    invalidate(): void {
      latest += 1
    },
  }
}

export async function capture(
  action: () => Promise<{ ok: boolean; text: string }>,
): Promise<{ ok: boolean; text: string }> {
  try {
    return await action()
  } catch (error) {
    return { ok: false, text: errorMessage(error) }
  }
}

export function relative(iso: string, nowLabel: string, now?: number): string {
  if (!iso) return ""
  const date = new Date(iso)
  const diff = (now ?? Date.now()) - date.getTime()
  if (!Number.isFinite(diff)) return ""
  if (diff < 60_000) return nowLabel
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(iso).toLocaleDateString()
}
