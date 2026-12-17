function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function createLatestGuard() {
  let latest = 0
  return {
    next() {
      return ++latest
    },
    isCurrent(token) {
      return token === latest
    },
    invalidate() {
      latest += 1
    },
  }
}

async function capture(action) {
  try {
    return await action()
  } catch (error) {
    return { ok: false, text: errorMessage(error) }
  }
}

function relative(iso, nowLabel, now) {
  if (!iso) return ""
  const date = new Date(iso)
  const diff = (now ?? Date.now()) - date.getTime()
  if (!Number.isFinite(diff)) return ""
  if (diff < 60000) return nowLabel
  const minutes = Math.floor(diff / 60000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(iso).toLocaleDateString()
}

module.exports = { errorMessage, createLatestGuard, capture, relative }
