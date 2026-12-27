// UI policy is stricter than scripts/try.js: the result must survive Magpie's
// own splitting and fit one clipboard operation. Diagnostics are codes only.
globalThis.mixForm = ((catalog) => {
  const limit = 64 * 1024
  const mask = "••••"
  const separators = /[+\s;,\u0000-\u001f\u007f]/
  const blank = (vendor) => ({ vendor, keys: [""], url: "" })

  function address(value) {
    if (!value || separators.test(value) || /[?#\\]/.test(value) || !/^https?:\/\/[^/]/i.test(value)) return null
    try {
      const u = new URL(value)
      if (!u.host || u.username || u.password || value.split("/")[2].includes("@")) return null
      return u.href.replace(/\/+$/, "")
    } catch { return null }
  }

  // Match baseOf in src/vendors.js, including an optional API path.
  function endpoint(vendor, url) {
    const spec = catalog[vendor]
    if (!url) return spec.base.replace(/\/+$/, "")
    const tail = spec.paths.find(p => url.length > p.length && url.toLowerCase().endsWith(p.toLowerCase()))
    return tail ? url.slice(0, -tail.length).replace(/\/+$/, "") : url
  }

  function check(rows) {
    const seen = new Map()
    let length = Math.max(0, rows.length - 1)
    const errors = rows.map(({ vendor, keys, url }, i) => {
      if (!Object.hasOwn(catalog, vendor)) return { code: "unknown" }
      const spec = catalog[vendor]
      const e = {}
      const used = new Set()
      const keyErrors = keys.map(k => {
        if (!k) return keys.length > 1 || !spec.keyOptional ? "missingKey" : ""
        if (k === mask) return "maskedKey"
        if (separators.test(k) || /[@|]/.test(k)) return "badKey"
        if (used.has(k)) return "sameKey"
        used.add(k)
        return ""
      })
      if (keyErrors.some(Boolean)) e.keys = keyErrors
      if (spec.needsURL && !url) e.url = "missingURL"
      const canonical = url && address(url)
      if (url && !canonical) e.url = "badURL"
      if (!e.url) {
        // Two default entries for one vendor are duplicates. Also compare
        // an explicit address with the actual keyed or keyless default.
        const base = endpoint(vendor, canonical || (!keys.some(Boolean) && spec.keylessURL))
        if (!address(base)) e.url = "badURL"
        const ids = [vendor + "@" + base]
        if (!url) ids.push(vendor)
        for (const id of ids) {
          if (seen.has(id)) {
            e.code = "duplicate"
            e.previous = seen.get(id) + 1
          } else seen.set(id, i)
        }
      }
      length += vendor.length + keys.reduce((sum, k) => sum + (k ? k.length + 1 : 0), 0) + (url ? url.length + 1 : 0)
      return e
    })
    const problem = rows.length < 2 ? "tooFew" : length > limit ? "tooLong"
      : errors.some(e => e.code || e.url || e.keys) ? "incomplete" : ""
    return { ok: !problem, problem, errors }
  }

  // Never put the complete string into the preview or a message.
  function format(rows, hidden) {
    return rows.map(({ vendor, keys, url }) => {
      const values = keys.filter(Boolean).map(k => hidden ? mask : k)
      return vendor + (values.length ? "=" + values.join("|") : "") + (url ? "@" + (hidden ? mask : url) : "")
    }).join("+")
  }
  const preview = rows => format(rows, true)
  const encode = rows => check(rows).ok ? format(rows, false) : null

  function decode(input) {
    const raw = input.trim()
    if (!raw) return { error: "empty" }
    if (raw.length > limit) return { error: "tooLong" }
    const rows = []
    for (const token of raw.split("+")) {
      const at = rows.length + 1
      const m = /^([a-z][a-z0-9-]*)(?:=([^@]+))?(?:@(.+))?$/i.exec(token)
      if (!m || separators.test(token)) return { error: "syntax", at }
      const vendor = m[1].toLowerCase()
      if (!Object.hasOwn(catalog, vendor)) return { error: "unknown", at }
      const keys = m[2] ? m[2].split("|") : [""]
      const url = m[3] || ""
      const row = { vendor, keys, url }
      const problem = check([row]).errors[0]
      // Duplicate instances can be fixed in the editor. Never drop an
      // incomplete key or silently split a malformed input on whitespace.
      if (problem.url || problem.keys) return { error: problem.url || problem.keys.find(Boolean), at }
      rows.push(row)
    }
    if (rows.length < 2) return { error: "tooFew" }
    return { rows }
  }

  function settings({ width, order, perSourceSeconds }) {
    if (!Number.isInteger(width) || width < 1 || !["listed", "random"].includes(order) ||
        !Number.isInteger(perSourceSeconds) || perSourceSeconds < 1 || perSourceSeconds > 25) return null
    return JSON.stringify({ width, order, perSourceSeconds })
  }
  return { blank, check, preview, encode, decode, settings, endpoint }
})(globalThis.mixCatalog)
