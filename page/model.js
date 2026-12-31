// What the page edits, apart from how it is drawn: the plugin's options read
// into a draft, checked and written back.
globalThis.mixModel = ((catalog) => {
  const DEFAULTS = { width: 2, order: "listed", seconds: 10 }
  const MOST_SECONDS = 25 // a whole search's (src/mix.js)
  // the sources that answer with no key, in the order their pages did best in
  // our test (README, "How many pages"). You.com isn't one to count
  // on: its free search is often refused
  const FREE = ["keenable", "parallel", "tinyfish", "anysearch"]
  // what a page with no sources offers to start from: the first two asked at
  // once, the rest standing by. Those need no key, so one whose allowance is
  // used up is replaced for nothing
  const MIXES = [["deepseek", "parallel", "keenable"], FREE]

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

  // idOf names a source and the key kept for it, as src/chosen.js does
  const idOf = ({ api, url }) => (address(url) ? `${api}@${address(url)}` : api)

  // read gives { rows, keys, width, order, seconds, unknown }: keys is each
  // source's as saved, unknown how many entries this version doesn't know and
  // saving would leave out
  function read(options) {
    const rows = []
    let unknown = 0
    for (const entry of Array.isArray(options?.sources) ? options.sources : []) {
      const { api, url } = typeof entry === "string" ? { api: entry } : (entry ?? {})
      const id = String(api ?? "").trim().toLowerCase()
      if (!Object.hasOwn(catalog, id)) unknown++
      else rows.push({ api: id, url: typeof url === "string" ? url : "" })
    }
    const had = options?.keys
    const keys = had && typeof had === "object" && !Array.isArray(had) ? Object.fromEntries(Object.entries(had).filter(([, key]) => typeof key === "string" && key.trim())) : {}
    const width = Math.trunc(Number(options?.width))
    const seconds = Math.trunc(Number(options?.perSourceSeconds))
    return {
      rows,
      keys,
      unknown,
      width: width >= 1 ? width : DEFAULTS.width,
      order: options?.order === "random" ? "random" : DEFAULTS.order,
      seconds: seconds >= 1 ? Math.min(seconds, MOST_SECONDS) : DEFAULTS.seconds,
    }
  }

  // blank is the draft of a page never set up. Saved over one that was, it
  // leaves no source and no key in the options.
  const blank = () => read({})

  // keyOf is a row's key: what was typed since the last save ("" when it was
  // cleared), else the one saved for this API at this address. An address
  // changed has none, so a key never goes where it wasn't typed for.
  const keyOf = (row, keys) => row.typed?.trim() ?? (Object.hasOwn(keys, idOf(row)) ? keys[idOf(row)] : "")

  // keysOf is a row's keys one by one, split as src/chosen.js splits them
  const keysOf = (row, keys) => [...new Set(keyOf(row, keys).split(/[|\s,;]+/).filter(Boolean))]

  // lacking is the rows without the key they need
  const lacking = ({ rows, keys }) => rows.filter((r) => !catalog[r.api].keyOptional && !keysOf(r, keys).length)

  // lines is keys copied one a line, put as one field takes them (null for
  // one line): a field of one line would run them together
  function lines(text) {
    const each = String(text).split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean)
    return each.length > 1 ? each.join(each.every(pasted) ? "+" : "|") : null
  }

  // write puts the draft into the options magpie has now, so logDir and
  // whatever else is there stays. No sources clears them and their keys: the
  // key field is asked again.
  function write(draft, options) {
    const { sources: _, keys: __, ...rest } = options ?? {}
    const sources = draft.rows.map((row) => (address(row.url) ? { api: row.api, url: address(row.url) } : row.api))
    const keys = Object.fromEntries(draft.rows.map((row) => [idOf(row), keyOf(row, draft.keys)]).filter(([, key]) => key))
    return { ...rest, ...(sources.length ? { sources } : {}), ...(Object.keys(keys).length ? { keys } : {}), width: draft.width, order: draft.order, perSourceSeconds: draft.seconds }
  }

  // pasted reads a key field written before ("deepseek=…+parallel+tavily=…@https://…")
  // put where one key goes: its sources as { api, url, key }, null for a key.
  // It holds the keys of others too, so it must not be taken for one.
  function pasted(text) {
    const parts = String(text).trim().split("+").map((part) => /^\s*([a-z][a-z0-9-]*)(?:=([^@]*))?(?:@(.+))?\s*$/i.exec(part))
      .filter((m) => m && Object.hasOwn(catalog, m[1].toLowerCase()))
      .map(([, api, key = "", url = ""]) => ({ api: api.toLowerCase(), url: url.trim(), key: key.trim() }))
    return parts.some((p) => p.key) ? parts : null
  }

  // check is what is wrong with each row ("", "needsURL", "badURL" or "twice")
  // and whether the draft can be saved: none at all, or two and more, all right
  function check(rows) {
    const seen = new Set()
    const wrong = rows.map(({ api, url }) => {
      const at = address(url)
      if (at === null) return "badURL"
      if (!at && catalog[api].needsURL) return "needsURL"
      const id = idOf({ api, url })
      if (seen.has(id)) return "twice"
      seen.add(id)
      return ""
    })
    return { wrong, few: rows.length === 1, ok: rows.length !== 1 && !wrong.some(Boolean) }
  }

  const same = (a, b) => JSON.stringify(write(a, {})) === JSON.stringify(write(b, {}))

  // plan is who a search asks first and who stands by
  function plan({ rows, width, order }) {
    const n = Math.min(width, rows.length)
    return { random: order === "random" && n < rows.length, first: rows.slice(0, n), spare: rows.slice(n) }
  }

  // free is who could stand by for nothing when nobody does: the first two of
  // FREE that aren't there yet
  function free({ rows, width, order }) {
    if (rows.length < 2 || rows.length > width || order === "random") return []
    return FREE.filter((api) => !rows.some((row) => row.api === api)).slice(0, 2)
  }

  // standBy puts these behind the rest and gives their rows. A width set
  // beyond the rest is brought down to it, or they would be asked first too
  function standBy(draft, ids) {
    const added = ids.map((api) => ({ api, url: "" }))
    draft.width = Math.min(draft.width, draft.rows.length)
    draft.rows.push(...added)
    return added
  }

  return { DEFAULTS, MOST_SECONDS, FREE, MIXES, address, idOf, read, blank, keyOf, keysOf, lacking, lines, write, pasted, check, same, plan, free, standBy }
})(globalThis.mixCatalog)
