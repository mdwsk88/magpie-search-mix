// Asking the sources and merging what they found.
//
// mixSearch asks the first `width` sources at once (2 by default); one that
// fails, finds nothing, takes longer than perSourceMs or has every key
// resting gives its place to the next source not asked yet. The pages are
// taken in turn, in the sources' order (each one's first, then each one's
// second…), a page two sources found kept once, at most `count`.
//
// The sources' order is the key field's ("listed", the default) or, with
// order "random", shuffled anew for each search; all of the above then
// follows the shuffled order.
//
// Nothing found anywhere is no pages: magpie then asks the next search API
// in its list. Every source failing is a plain error, never one with a
// status, so magpie doesn't rest the key field it came from.

import { createHash } from "node:crypto"
import { discard, readText } from "./reply.js"
import { VENDORS, baseOf, firstRunes, statusReason, validRetryAfter } from "./vendors.js"

export const COUNT_DEFAULT = 6
export const COUNT_MOST = 20

// ---- keys that rest after a refusal, as magpie rests them ----------------------

const rests = new Map() // "vendor|url|key digest" → { until, why }
const turns = new Map() // source label → the key whose turn it is

export function resetState() {
  rests.clear()
  turns.clear()
}

function keyID(source, key) {
  const k = key ? createHash("sha256").update(key).digest("hex").slice(0, 12) : "free"
  return `${source.vendor}|${source.url}|${k}`
}

// restFor: a key turned away (401/403) rests 10 minutes; out of credit (402,
// Tavily's 432/433) an hour; rate limited as long as Retry-After says, held
// to 30 seconds through 10 minutes, a minute when it says nothing
export function restFor(vendor, status, retryAfter, now = Date.now()) {
  if (status === 401 || status === 403) return { ms: 10 * 60_000, why: "turned away" }
  if (status === 402 || (vendor === "tavily" && (status === 432 || status === 433))) return { ms: 60 * 60_000, why: "out of credit" }
  let ms = 60_000
  const s = validRetryAfter(retryAfter)
  if (/^\d+$/.test(s)) ms = Number(s) * 1000
  else if (s) ms = Date.parse(s) - now
  return { ms: Math.min(Math.max(ms, 30_000), 10 * 60_000), why: "rate limited" }
}

function resting(source, key, now) {
  const r = rests.get(keyID(source, key))
  return r && now < r.until ? r : undefined
}

// keysInTurn are a source's keys in the order this search asks them, from
// the one whose turn it is, those resting left out; [""] for one with none
export function keysInTurn(source, now = Date.now()) {
  const keys = source.keys.length ? source.keys : [""]
  let order = keys.map((_, i) => i)
  if (keys.length > 1) {
    const start = (turns.get(source.label) ?? 0) % keys.length
    turns.set(source.label, start + 1)
    order = [...order.slice(start), ...order.slice(0, start)]
  }
  return order.map((i) => keys[i]).filter((k) => !resting(source, k, now))
}

// ---- asking one source --------------------------------------------------------

export class Refused extends Error {
  constructor(status, message, retryAfter) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

const REFUSALS = new Set([401, 402, 403, 429, 432, 433])

export function mask(key) {
  if (!key) return ""
  return key.length <= 8 ? "…" : `${key.slice(0, 4)}…${key.slice(-4)}`
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// encodedRegex matches a URL-encoded form with case-insensitive %XX hex digits
// while keeping all non-escape characters exact-case.
function encodedRegex(encoded) {
  const pattern = escapeRegExp(encoded).replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => {
    const a = hex[0]
    const b = hex[1]
    const p1 = /[a-fA-F]/.test(a) ? `[${a.toLowerCase()}${a.toUpperCase()}]` : a
    const p2 = /[a-fA-F]/.test(b) ? `[${b.toLowerCase()}${b.toUpperCase()}]` : b
    return `%${p1}${p2}`
  })
  return new RegExp(pattern, "g")
}

function replaceAllForms(text, raw, replacement) {
  if (!raw) return text
  const forms = new Set([raw])
  try {
    forms.add(encodeURIComponent(raw))
  } catch {}
  try {
    forms.add(new URLSearchParams({ v: raw }).toString().slice(2))
  } catch {}
  let out = text
  for (const form of [...forms].filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = form.includes("%") ? out.replace(encodedRegex(form), () => replacement) : out.split(form).join(replacement)
  }
  return out
}

function unsay(s, key) {
  return key ? replaceAllForms(String(s), String(key), mask(key)) : String(s)
}

// gatewayBlind drops a custom gateway's host from text that is about to be
// said or logged: runtime fetch errors often carry the full request URL, and
// a self-hosted address is the operator's fingerprint, not an error reason.
function gatewayBlind(s, source) {
  let out = String(s)
  if (!source?.url) return out
  let host = ""
  try {
    host = new URL(source.url).host
  } catch {}
  if (host) out = out.split(host).join("[gateway]")
  return out
}

function recordRest(source, key, status, rawRetryAfter, now) {
  const retryAfter = validRetryAfter(rawRetryAfter)
  const t = now()
  const r = restFor(source.vendor, status, retryAfter, t)
  rests.set(keyID(source, key), { until: t + r.ms, why: r.why })
  return { retryAfter, why: r.why }
}

// Only Volcengine and WSA can override an HTTP error with a business status.
// An unreadable error body leaves the HTTP status and Retry-After authoritative.
async function legacyJSON(v, res, signal) {
  const ok = res.status >= 200 && res.status < 300
  if (!ok && !v.inBodyError) {
    discard(res)
    return
  }
  let body
  try {
    body = await readText(res, signal)
  } catch (e) {
    if (ok) throw e
    return
  }
  try {
    return JSON.parse(body)
  } catch {
    if (ok) throw new Error("unexpected reply: not JSON")
  }
}

// askSource asks a source with its keys in turn until one is taken: a key
// refused (401/402/403/429/432/433) rests and the next is asked; anything
// else (no answer in time, 5xx, a reply it can't read) isn't the key's
// doing, and no other key is tried
export async function askSource(source, query, n, signal, fetchImpl = fetch, now = Date.now) {
  const v = VENDORS[source.vendor]
  const keys = keysInTurn(source, now())
  if (keys.length === 0) throw new Error("every key is resting after a refusal")
  if (typeof v.execute === "function") return askedByHook(source, keys, query, n, signal, fetchImpl, now)
  let last
  for (const key of keys) {
    if (signal?.aborted) throw new Error("no answer in time")
    const { url, init } = v.request({ base: baseOf(source), key, query, n, url: source.url })
    let res
    try {
      res = await fetchImpl(url, { ...init, signal, redirect: "manual" })
    } catch {
      if (signal?.aborted) throw new Error("no answer in time")
      throw new Error("request failed")
    }
    if (res.status >= 300 && res.status < 400) {
      discard(res)
      throw new Error(`${res.status}: it sends the search on to another address, which isn't given its key; set that address instead`)
    }
    const json = await legacyJSON(v, res, signal)
    const error = v.inBodyError?.(json, res.status)
    const status = error?.status ?? res.status
    if (REFUSALS.has(status)) {
      const { retryAfter, why } = recordRest(source, key, status, res.headers?.get?.("retry-after"), now)
      if (signal?.aborted) throw new Error("no answer in time")
      const hint = error?.code || v.refusalHint?.(status, Boolean(key))
      last = new Refused(status, `${status}${hint ? `: ${hint}` : ""} (${why})`, retryAfter)
      continue
    }
    if (signal?.aborted) throw new Error("no answer in time")
    if (status < 200 || status >= 300) {
      const reason = statusReason(status)
      throw new Error(error?.code ? `${error.code} (${reason})` : reason)
    }
    rests.delete(keyID(source, key))
    let pages
    try {
      pages = v.pages(json)
    } catch (e) {
      throw new Error(`unexpected reply: ${gatewayBlind(e?.message ?? e, source)}`)
    }
    return pages.slice(0, n)
  }
  throw last
}

// askedByHook asks a source whose vendor makes its own request (execute).
async function askedByHook(source, keys, query, n, signal, fetchImpl, now) {
  const v = VENDORS[source.vendor]
  let last
  for (const key of keys) {
    if (signal?.aborted) throw new Error("no answer in time")
    let pages
    try {
      pages = await v.execute({ base: baseOf(source), key, query, n, url: source.url, signal, fetchImpl })
    } catch (e) {
      const status = Number(e?.status)
      if (REFUSALS.has(status)) {
        const msg = gatewayBlind(unsay(e?.message ?? e, key), source)
        const { retryAfter, why } = recordRest(source, key, status, e?.retryAfter, now)
        last = new Refused(status, `${msg} (${why})`, retryAfter)
        if (signal?.aborted) throw new Error("no answer in time")
        continue
      }
      if (signal?.aborted) throw new Error("no answer in time")
      throw new Error(unsay(e?.message ?? e, key))
    }
    rests.delete(keyID(source, key))
    if (!Array.isArray(pages)) throw new Error("unexpected reply: no pages")
    return pages.slice(0, n)
  }
  throw last
}

// ---- merging ------------------------------------------------------------------

// pageKey is a page's address as two APIs may write it apart: http and
// https alike, the host in lower case without www., no #fragment or closing
// slash; its ?query kept, as another query may be another page
export function pageKey(raw) {
  const s = String(raw ?? "").trim()
  try {
    const u = new URL(s)
    return `https://${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`
  } catch {
    return s
  }
}

// interleave takes each list's first page, then each one's second…, a page
// already taken left out (its text given to the first when that had none),
// at most n
export function interleave(lists, n) {
  const out = []
  const at = new Map()
  const deepest = Math.max(0, ...lists.map((l) => l.length))
  for (let rank = 0; rank < deepest && out.length < n; rank++) {
    for (const l of lists) {
      const p = l[rank]
      if (!p) continue
      const k = pageKey(p.url)
      const seen = at.get(k)
      if (seen !== undefined) {
        if (!out[seen].text && p.text) out[seen] = { ...out[seen], text: p.text }
        continue
      }
      if (out.length >= n) continue
      at.set(k, out.length)
      out.push(p)
    }
  }
  return out
}

// ---- a mixed search -----------------------------------------------------------

export function countOf(count) {
  const n = Math.trunc(Number(count))
  return Number.isFinite(n) && n > 0 ? Math.min(n, COUNT_MOST) : COUNT_DEFAULT
}

function queryVariants(query) {
  const raw = String(query ?? "")
  const trimmed = raw.trim()
  if (!trimmed) return []
  const collapsed = trimmed.replace(/\s+/g, " ")
  const bases = new Set([raw, trimmed, collapsed])
  for (const limit of [70, 100, 128]) {
    for (const base of [raw, trimmed, collapsed]) {
      const cut = firstRunes(base, limit)
      if (cut) {
        bases.add(cut)
        const cutTrim = cut.trim()
        if (cutTrim) {
          bases.add(cutTrim)
          bases.add(cutTrim.replace(/\s+/g, " "))
        }
      }
    }
  }
  return [...bases].filter(Boolean).sort((a, b) => b.length - a.length)
}

// hide keeps the query (including truncated/normalized/encoded forms) and keys out of what is said and logged.
// Keep the short-query fallback even though it can obscure a letter in a local reason.
function hide(text, query, keys) {
  let s = String(text ?? "")
  for (const k of keys) if (k) s = replaceAllForms(s, String(k), mask(k))
  for (const q of queryVariants(query)) s = replaceAllForms(s, q, "…")
  return s.slice(0, 300)
}

// shuffled is a copy of list in an order drawn with random (Fisher–Yates),
// every order as likely as any other
function shuffled(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const t = out[i]
    out[i] = out[j]
    out[j] = t
  }
  return out
}

export async function mixSearch({ query, count, sources: listed, width = 2, order = "listed", perSourceMs = 10_000, signal, fetchImpl = fetch, now = Date.now, random = Math.random, log }) {
  const sources = order === "random" ? shuffled(listed, random) : listed
  const n = countOf(count)
  const started = now()
  const queue = [...sources]
  const found = new Array(sources.length)
  const asked = []
  const allKeys = sources.flatMap((s) => s.keys)
  const slot = async () => {
    while (queue.length && !signal?.aborted) {
      const source = queue.shift()
      const t0 = now()
      const one = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(perSourceMs)])
      try {
        const pages = await askSource(source, query, n, one, fetchImpl, now)
        asked.push({ source: source.label, ms: now() - t0, pages: pages.length })
        if (pages.length) {
          found[sources.indexOf(source)] = pages
          return
        }
      } catch (e) {
        const timedOut = one.aborted && !signal?.aborted
        asked.push({
          source: source.label,
          ms: now() - t0,
          error: hide(timedOut ? "no answer in time" : e?.message ?? e, query, allKeys),
          ...(e instanceof Refused ? { status: e.status } : {}),
        })
      }
    }
  }
  const w = Math.max(1, Math.min(Math.trunc(Number(width)) || 2, sources.length))
  await Promise.all(Array.from({ length: w }, slot))
  const lists = found.filter(Boolean)
  const pages = interleave(lists, n)
  log?.({ at: new Date(started).toISOString(), count: n, width: w, ms: now() - started, asked, merged: pages.length })
  if (lists.length) return pages
  if (!asked.some((a) => a.error)) return []
  throw new Error(asked.map((a) => `${a.source}: ${a.error ?? "found nothing"}`).join("; "))
}
