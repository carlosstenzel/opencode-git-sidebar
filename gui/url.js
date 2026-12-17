function validateUrl(raw) {
  const value = String(raw || "").trim()
  if (!value) return { ok: false, text: "Empty URL" }
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    return { ok: false, text: "Invalid URL" }
  }
  const protocol = parsed.protocol
  if (protocol !== "http:" && protocol !== "https:") {
    return { ok: false, text: "Only http and https links can be opened" }
  }
  if (!parsed.hostname) return { ok: false, text: "Invalid URL" }
  return { ok: true, text: parsed.toString() }
}

module.exports = { validateUrl }
