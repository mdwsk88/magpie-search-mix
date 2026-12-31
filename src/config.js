// magpie-search-mix's sources are written in its key field in magpie (Settings ›
// Models › Web search), so their keys stay in magpie's own key store:
//
//   deepseek=sk-…+parallel+tavily=tvly-a|tvly-b+searxng@https://searx.example.com
//
// Sources are joined by "+", in the order they are asked unless the plugin's
// option {"order": "random"} shuffles them for each search. Each is
//   <api>[=<key>[|<key>…]][@<base url>]
// magpie splits a key field at commas, semicolons, spaces and new lines into
// several keys and hands a search API one of them per search, so the sources
// have to be one unbroken string. (Spaces, semicolons and commas are read as
// "+" too, for scripts/try.js; in magpie they never reach the plugin.)

import { VENDORS } from "./vendors.js"

const TOKEN = /^([a-z][a-z0-9-]*)(?:=([^@]*))?(?:@(.+))?$/i

export class ConfigError extends Error {}

export const ids = () => Object.keys(VENDORS).join(", ")

// what the plugin's page is called in magpie's sidebar, in English and Chinese
export const PAGE = "the Search Mix page (混合搜索)"

export const HOW = 'join sources with "+" in one field, without spaces, commas or semicolons'

// baseURL reads a source's own address: { url } without its closing slash, ""
// for none, or { error } saying what is wrong with it, never the address.
export function baseURL(text) {
  const raw = String(text ?? "").trim()
  if (!raw) return { url: "" }
  let u
  try {
    u = new URL(raw)
  } catch {}
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:") || !u.host) return { error: "its address isn't an http:// or https:// URL" }
  if (u.search || u.hash) return { error: "give its base URL alone, without ?query or #fragment" }
  return { url: u.href.replace(/\/+$/, "") }
}

// parseSources reads the key field into [{ vendor, name, keys, url, label }].
// What is wrong is said by place and API, never by a key.
export function parseSources(text) {
  const raw = String(text ?? "").trim()
  if (!raw) {
    throw new ConfigError(`no sources in magpie-search-mix's key field: ${HOW}`)
  }
  const sources = []
  const errors = []
  const seen = new Map()
  // Preserve explicit empty slots, but keep accepting lists from scripts/try.js.
  const tokens = raw.split("+").flatMap((part) => {
    const fields = part.split(/[\s;,]+/).filter(Boolean)
    return fields.length ? fields : [""]
  })
  tokens.forEach((token, i) => {
    const at = `source ${i + 1}`
    const m = TOKEN.exec(token)
    if (!m) {
      errors.push(token ? `${at}: expected <api>[=<key>][@<url>]` : `${at}: empty source`)
      return
    }
    const vendor = m[1].toLowerCase()
    // A missing "=" or a "+" inside a key can put a secret in the API slot,
    // so what is there is never said, only what could be.
    if (!Object.hasOwn(VENDORS, vendor)) {
      errors.push(`${at}: unknown search API (one of ${ids()})`)
      return
    }
    const v = VENDORS[vendor]
    const keys = (m[2] ?? "").split("|").map((k) => k.trim()).filter(Boolean)
    const { url, error } = baseURL(m[3])
    if (error) {
      errors.push(`${at} (${vendor}): ${error}`)
      return
    }
    if (!keys.length && !v.keyOptional) {
      errors.push(`${at}: ${vendor} needs its key, as ${vendor}=<key>`)
      return
    }
    if (!url && v.needsURL) {
      errors.push(`${at}: ${vendor} needs its address, as ${vendor}@https://…`)
      return
    }
    const n = (seen.get(vendor) ?? 0) + 1
    seen.set(vendor, n)
    sources.push({ vendor, name: v.name, keys, url, label: n > 1 ? `${vendor}#${n}` : vendor })
  })
  if (errors.length) throw new ConfigError(`magpie-search-mix's key field: ${errors.join("; ")}. ${HOW}`)
  return sources
}
