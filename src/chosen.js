// Sources chosen on the plugin's page, and the keys typed there.
//
// The page saves both in the plugin's options. magpie keeps those in a file
// only its user can read (plugins.json), as it does its own keys:
//
//   "sources": ["deepseek", "parallel", { "api": "searxng", "url": "https://searx.example.com" }]
//   "keys": { "deepseek": "sk-…", "tavily@https://relay.example.com": "tvly-a|tvly-b" }
//
// A key is kept for its source and address together, so a source moved to
// another address isn't given the old one's. By the name "keys" magpie knows to
// leave them out of a backup without keys. A source with no key there takes the
// one the key field in Settings › Models › Web search has for it.

import { ConfigError, baseURL, ids, parseSources } from "./config.js"
import { VENDORS } from "./vendors.js"

const idOf = ({ vendor, url }) => (url ? `${vendor}@${url}` : vendor)

// chosenSources reads the option "sources" into { sources, error }, undefined
// when it names none: the key field is read then, as before there was a page.
export function chosenSources(options) {
  const list = options?.sources
  if (!Array.isArray(list) || !list.length) return undefined
  const sources = []
  const errors = []
  const seen = new Map()
  list.forEach((entry, i) => {
    const at = `source ${i + 1}`
    const { api, url: address } = typeof entry === "string" ? { api: entry } : (entry ?? {})
    const vendor = String(api ?? "").trim().toLowerCase()
    if (!Object.hasOwn(VENDORS, vendor)) {
      errors.push(`${at}: unknown search API (one of ${ids()})`)
      return
    }
    const v = VENDORS[vendor]
    const { url, error } = baseURL(address)
    if (error) {
      errors.push(`${at} (${vendor}): ${error}`)
      return
    }
    if (!url && v.needsURL) {
      errors.push(`${at}: ${vendor} needs its address`)
      return
    }
    const source = { vendor, name: v.name, url, keys: [], id: idOf({ vendor, url }) }
    if (sources.some((s) => s.id === source.id)) {
      errors.push(`${at}: ${vendor} is there twice`)
      return
    }
    const n = (seen.get(vendor) ?? 0) + 1
    seen.set(vendor, n)
    sources.push({ ...source, label: n > 1 ? `${vendor}#${n}` : vendor })
  })
  if (!errors.length && sources.length < 2) errors.push("choose at least two sources")
  return { sources, error: errors.length ? new ConfigError(`magpie-search-mix's sources: ${errors.join("; ")}`) : undefined }
}

// savedKeys reads the option "keys" into { source: [key] }. Several for one
// source are split by "|", as in the key field, or by the spaces and commas
// they were pasted with.
export function savedKeys(options) {
  const all = options?.keys
  if (!all || typeof all !== "object" || Array.isArray(all)) return {}
  const split = (text) => (typeof text === "string" ? [...new Set(text.split(/[|\s,;]+/).filter(Boolean))] : [])
  return Object.fromEntries(Object.entries(all).map(([id, text]) => [id, split(text)]).filter(([, keys]) => keys.length))
}

// fieldKeys is the keys a key field holds, by source: {} for one that is empty
// or can't be read, which isn't an error when the sources are the page's.
export function fieldKeys(text) {
  const keys = {}
  try {
    for (const s of parseSources(text)) if (s.keys.length) keys[idOf(s)] = [...new Set([...(keys[idOf(s)] ?? []), ...s.keys])]
  } catch {
    return {}
  }
  return keys
}

// withKeys gives each source its keys from the first of kept that has them. One
// without the key it needs is still listed, so its turn goes to the next source
// with a reason.
export function withKeys(sources, ...kept) {
  return sources.map((s) => {
    const from = kept.find((keys) => Object.hasOwn(keys, s.id))
    if (from) return { ...s, keys: from[s.id] }
    return VENDORS[s.vendor].keyOptional ? s : { ...s, missingKey: true }
  })
}
