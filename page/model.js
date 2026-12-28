// What the page edits, apart from how it is drawn: the plugin's options read
// into a draft, checked, said in words and written back. No key is ever here.
globalThis.mixModel = ((catalog) => {
  const DEFAULTS = { width: 2, order: "listed", seconds: 10 }
  const MOST_SECONDS = 25 // a whole search's (src/mix.js)

  // address is a base URL as the plugin takes it (src/config.js), without its
  // closing slash; null for one it refuses. One with a login is refused here:
  // options are shown as they are in magpie, so no secret belongs in them.
  function address(text) {
    const raw = String(text ?? "").trim()
    if (!raw) return ""
    try {
      const u = new URL(raw)
      if (!/^https?:$/.test(u.protocol) || !u.host || u.search || u.hash || u.username || u.password) return null
      return u.href.replace(/\/+$/, "")
    } catch {
      return null
    }
  }

  // read gives { rows, width, order, seconds, unknown }: unknown is how many
  // entries this version doesn't know and saving would leave out
  function read(options) {
    const rows = []
    let unknown = 0
    for (const entry of Array.isArray(options?.sources) ? options.sources : []) {
      const { api, url, key } = typeof entry === "string" ? { api: entry } : (entry ?? {})
      const id = String(api ?? "").trim().toLowerCase()
      if (!Object.hasOwn(catalog, id)) unknown++
      else rows.push({ api: id, url: typeof url === "string" ? url : "", key: catalog[id].keyOptional ? key === true : true })
    }
    const width = Math.trunc(Number(options?.width))
    const seconds = Math.trunc(Number(options?.perSourceSeconds))
    return {
      rows,
      unknown,
      width: width >= 1 ? width : DEFAULTS.width,
      order: options?.order === "random" ? "random" : DEFAULTS.order,
      seconds: seconds >= 1 ? Math.min(seconds, MOST_SECONDS) : DEFAULTS.seconds,
    }
  }

  // write puts the draft into the options magpie has now, so logDir and
  // whatever else is there stays. No sources clears the option: the key field
  // is asked again.
  function write(draft, options) {
    const { sources: _, ...rest } = options ?? {}
    const sources = draft.rows.map(({ api, url, key }) => {
      const more = { ...(address(url) ? { url: address(url) } : {}), ...(key && catalog[api].keyOptional ? { key: true } : {}) }
      return Object.keys(more).length ? { api, ...more } : api
    })
    return { ...rest, ...(sources.length ? { sources } : {}), width: draft.width, order: draft.order, perSourceSeconds: draft.seconds }
  }

  // check is what is wrong with each row ("", "needsURL", "badURL" or "twice")
  // and whether the draft can be saved: none at all, or two and more, all right
  function check(rows) {
    const seen = new Set()
    const wrong = rows.map(({ api, url }) => {
      const at = address(url)
      if (at === null) return "badURL"
      if (!at && catalog[api].needsURL) return "needsURL"
      const id = api + "@" + at
      if (seen.has(id)) return "twice"
      seen.add(id)
      return ""
    })
    return { wrong, few: rows.length === 1, ok: rows.length !== 1 && !wrong.some(Boolean) }
  }

  const same = (a, b) => JSON.stringify(write(a, {})) === JSON.stringify(write(b, {}))
  const keyed = (rows) => rows.filter((r) => r.key)
  const idOf = ({ api, url }) => api + "@" + (address(url) || "")

  // waiting is the sources whose key is still to be typed, as far as the page
  // can tell: typed holds those taken to have theirs, and is undefined until
  // magpie has the sign-in
  const waiting = (rows, typed) => keyed(rows).filter((r) => !typed?.has(idOf(r)))

  // plan is who a search asks first and who stands by
  function plan({ rows, width, order }) {
    const n = Math.min(width, rows.length)
    return { random: order === "random" && n < rows.length, first: rows.slice(0, n), spare: rows.slice(n) }
  }

  return { DEFAULTS, MOST_SECONDS, address, read, write, check, same, keyed, idOf, waiting, plan }
})(globalThis.mixCatalog)
