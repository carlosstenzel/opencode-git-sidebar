// Only plain http(s) links with a host may be handed to System.OpenExternal.
function validateUrl(value) {
  const text = typeof value === "string" ? value.trim() : ""
  if (!text) return { ok: false, text: "URL is empty" }
  if (/[\u0000-\u001f\s]/.test(text)) {
    return { ok: false, text: "URL contains whitespace or control characters" }
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)
  const protocol = scheme ? `${scheme[1].toLowerCase()}:` : ""
  if (protocol !== "http:" && protocol !== "https:") {
    return { ok: false, text: `unsupported protocol: ${protocol || "none"}` }
  }
  if (!/^https?:\/\/[^/]+/i.test(text)) {
    return { ok: false, text: "URL has no host" }
  }
  return { ok: true, text }
}

module.exports = { validateUrl }
