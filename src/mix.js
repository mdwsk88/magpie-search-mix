// Asking the sources and merging what they found.
//
// mixSearch asks the first `width` sources at once (2 by default); one that
// fails, finds nothing, takes longer than perSourceMs or has every key
// resting gives its place to the next source not asked yet. One that keeps
// failing, as a free search does with its allowance used up, stands back and
// leaves its place to the others until it answers again. The pages are taken
// in turn, in the sources' order (each one's first, then each one's second…),
// a page two sources found kept once, at most `count`.
//
// The sources' order is the key field's ("listed", the default) or, with
// order "random", shuffled anew for each search; all of the above then
// follows the shuffled order.
//
// All empty is no pages. No pages and any failure is a plain error without
// a status, so magpie doesn't rest the whole key field.

import { createHash } from "node:crypto"
import { PAGE } from "./config.js"
import { discard, readText } from "./reply.js"
import { VENDORS, baseOf, firstRunes, statusReason, validRetryAfter } from "./vendors.js"

export const COUNT_DEFAULT = 6
export const COUNT_MOST = 20

// Leave room to merge and return within magpie's usual 30 s attempt.
const SEARCH_MS = 25_000

// ---- keys that rest after a refusal, and what stands back ----------------------
//
// A refused key rests as magpie rests it: until then it isn't asked. What is
// refused again after that is likely out for longer (a day's free searches are
// used up), and trying it first would hold up every search, so it also stands
// back, twice as long each time in a row, an hour at most. A source that fails
// in another way (no answer in time, a server error) twice in a row stands back
// too, ten minutes at most: that is known only after a wait. An answer ends it.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const rests = new Map() // keyID or sourceID → { at, times, until, back, why }
const turns = new Map() // source label → the key whose turn it is

export function resetState() {
  rests.clear()
  turns.clear()
}

const keysOf = (source) => (source.keys.length ? source.keys : [""])
const sourceID = (source) => `${source.vendor}|${source.url}`

function keyID(source, key) {
  const k = key ? createHash("sha256").update(key).digest("hex").slice(0, 12) : "free"
  return `${sourceID(source)}|${k}`
}

// again is how many times in a row id has failed, with the search asked at
// sent. Those asked before the last failure was known failed along with it.
function again(id, sent) {
  const last = rests.get(id)
  return last ? last.times + (sent < last.at ? 0 : 1) : 1
}

const doubled = (ms, times, most) => Math.min(ms * 2 ** (times - 1), most)
const back = (id, now) => now < (rests.get(id)?.back ?? 0)

// placeOf is where a source stands for a search: 0 in its own place; 1 behind
// the others, every key it has being refused: it says so at once, so it can
// still take a place nobody else does; 2 to be asked only when they found
// nothing, as it may take its whole time to fail
export function placeOf(source, now = Date.now()) {
  if (back(sourceID(source), now)) return 2
  return keysOf(source).every((k) => back(keyID(source, k), now)) ? 1 : 0
}

// restFor: a key turned away (401/403) rests 10 minutes; out of credit (402,
// Tavily's 432/433) an hour; rate limited as long as Retry-After says, held
// to 30 seconds through 10 minutes, a minute when it says nothing
export function restFor(vendor, status, retryAfter, now = Date.now()) {
  if (status === 401 || status === 403) return { ms: 10 * MINUTE, why: "turned away" }
  if (status === 402 || (vendor === "tavily" && (status === 432 || status === 433))) return { ms: HOUR, why: "out of credit" }
  let ms = MINUTE
  const s = validRetryAfter(retryAfter)
  if (/^\d+$/.test(s)) ms = Number(s) * 1000
  else if (s) ms = Date.parse(s) - now
  return { ms: Math.min(Math.max(ms, 30_000), 10 * MINUTE), why: "rate limited" }
}

function resting(source, key, now) {
  const r = rests.get(keyID(source, key))
  return r && now < r.until ? r : undefined
}

// keysInTurn are a source's keys in the order this search asks them, from
// the one whose turn it is, those standing back last and those resting left
// out; [""] for one with none
export function keysInTurn(source, now = Date.now()) {
  const keys = keysOf(source)
  let order = keys.map((_, i) => i)
  if (keys.length > 1) {
    const start = (turns.get(source.label) ?? 0) % keys.length
    turns.set(source.label, start + 1)
    order = [...order.slice(start), ...order.slice(0, start)]
  }
  const last = (k) => Number(back(keyID(source, k), now))
  return order.map((i) => keys[i]).filter((k) => !resting(source, k, now)).sort((a, b) => last(a) - last(b))
}

// restingSaid is why a source with every key resting isn't asked, and when it is again
function restingSaid(source, now) {
  const [first] = keysOf(source).map((k) => resting(source, k, now)).filter(Boolean).sort((a, b) => a.until - b.until)
  const at = new Date(first.until)
  const clock = [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":")
  return `${source.keys.length ? "every key" : "its free search"} is resting after a refusal (${first.why}, until ${clock})`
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
  return key ? "…" : ""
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

function recordRest(source, key, status, rawRetryAfter, now, sent) {
  const retryAfter = validRetryAfter(rawRetryAfter)
  const id = keyID(source, key)
  const t = now()
  const { ms, why } = restFor(source.vendor, status, retryAfter, t)
  const times = again(id, sent)
  rests.set(id, { at: t, times, until: t + ms, back: t + doubled(ms, times, HOUR), why })
  return { retryAfter, why }
}

// recordFailure notes a source that failed, whatever its key: once may be
// chance, so it stands back from the second in a row
function recordFailure(source, now, sent) {
  const id = sourceID(source)
  const t = now()
  const times = again(id, sent)
  rests.set(id, { at: t, times, until: 0, back: times > 1 ? t + doubled(MINUTE, times - 1, 10 * MINUTE) : 0 })
}

// Only Volcengine, WSA and Qianfan can override an HTTP error with a business status.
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
  if (source.missingKey) throw new Error(`needs its key, typed on ${PAGE}`)
  const v = VENDORS[source.vendor]
  const keys = keysInTurn(source, now())
  if (keys.length === 0) throw new Error(restingSaid(source, now()))
  if (typeof v.execute === "function") return askedByHook(source, keys, query, n, signal, fetchImpl, now)
  let last
  for (const key of keys) {
    if (signal?.aborted) throw new Error("no answer in time")
    const sent = now()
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
      const { retryAfter, why } = recordRest(source, key, status, res.headers?.get?.("retry-after"), now, sent)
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
    const sent = now()
    let pages
    try {
      pages = await v.execute({ base: baseOf(source), key, query, n, url: source.url, signal, fetchImpl })
    } catch (e) {
      const status = Number(e?.status)
      if (REFUSALS.has(status)) {
        const msg = gatewayBlind(unsay(e?.message ?? e, key), source)
        const { retryAfter, why } = recordRest(source, key, status, e?.retryAfter, now, sent)
        last = new Refused(status, `${msg} (${why})`, retryAfter)
        if (signal?.aborted) throw new Error("no answer in time")
        continue
      }
      if (signal?.aborted) throw new Error("no answer in time")
      throw new Error(gatewayBlind(unsay(e?.message ?? e, key), source))
    }
    if (signal?.aborted) throw new Error("no answer in time")
    rests.delete(keyID(source, key))
    if (!Array.isArray(pages)) throw new Error("unexpected reply: no pages")
    return pages.slice(0, n)
  }
  throw last
}

// ---- merging ------------------------------------------------------------------

// TRACKING names the parts of a ?query that say where a link was clicked, not
// which page it opens: campaigns (utm_*) and the click ids of Google, Meta,
// Microsoft, X, TikTok, LinkedIn, Yandex, Mailchimp and HubSpot. Only names
// that mean nothing else are here. One such as "ref" or "source" may choose the
// page, and a page wrongly taken for another is lost.
const TRACKING = /^(?:utm_\w+|gclid|gclsrc|dclid|gbraid|wbraid|gad_source|gad_campaignid|srsltid|_ga|_gl|fbclid|igshid|msclkid|twclid|ttclid|li_fat_id|yclid|mc_cid|mc_eid|_hsenc|_hsmi)$/i

// pageKey is a page's address as two APIs may write it apart: http and
// https alike, the host in lower case without www., no #fragment or closing
// slash; its ?query kept but for tracking, as another query may be another page
export function pageKey(raw) {
  const s = String(raw ?? "").trim()
  try {
    const u = new URL(s)
    const query = u.search.slice(1).split("&").filter((part) => part && !TRACKING.test(part.split("=", 1)[0])).join("&")
    return `https://${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${query && "?" + query}`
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

// Bound the wait as well as signalling cancellation. A transport or stream
// cleanup that ignores abort must not hold a slot or the merged result open.
async function askBefore(source, query, n, perSourceMs, { deadline, signal: parent }, fetchImpl, now) {
  const until = Math.min(deadline, performance.now() + perSourceMs)
  const controller = new AbortController()
  const { signal } = controller
  const expired = () => signal.aborted || performance.now() >= until
  const timeout = () => new Error("no answer in time")
  if (parent?.aborted || expired()) throw timeout()

  // Check every dispatch (including another key or MCP step) and drop late
  // replies before they can change cooldowns. MCP session teardown has its
  // own one-second signal and never starts a search.
  const sent = now()
  let asked = false
  const guardedFetch = async (url, init) => {
    if (init.method === "DELETE") return fetchImpl(url, init)
    if (expired()) throw timeout()
    asked = true
    const res = await fetchImpl(url, init)
    if (!expired()) return res
    discard(res)
    throw timeout()
  }
  let stop
  const interrupted = new Promise((_, reject) => {
    stop = () => {
      reject(timeout())
      controller.abort()
    }
  })
  // The shared signal owns the final timeout for every slot.
  const timer = until < deadline ? setTimeout(stop, Math.ceil(until - performance.now())) : undefined
  parent?.addEventListener("abort", stop, { once: true })
  try {
    const work = askSource(source, query, n, signal, guardedFetch, now)
    const pages = await Promise.race([work, interrupted])
    if (expired()) throw timeout()
    rests.delete(sourceID(source))
    return pages
  } catch (e) {
    // a refusal is its key's, and a search given up says nothing of the source
    if (asked && !(e instanceof Refused) && !parent?.aborted) recordFailure(source, now, sent)
    throw e
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener("abort", stop)
  }
}

// searchBudget is the time one search may take: a signal every slot shares,
// and why it is over, if it is. end() lets its timer go.
function searchBudget(signal, startedAt) {
  const deadline = startedAt + SEARCH_MS
  // Timer callbacks and performance.now() can disagree by a fraction of a
  // millisecond. Once the shared timer fires, no slot can start a replacement.
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), Math.max(0, Math.ceil(deadline - performance.now())))
  return {
    deadline,
    signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal,
    stopped() {
      if (signal?.aborted) return "search cancelled"
      if (limit.signal.aborted || performance.now() >= deadline) return "search time limit reached"
    },
    end: () => clearTimeout(timer),
  }
}

export async function mixSearch({
  query, count, sources: listed, width = 2, order = "listed", perSourceMs = 10_000,
  signal, fetchImpl = fetch, now = Date.now, random = Math.random, log, startedAt = performance.now(),
}) {
  const budget = searchBudget(signal, startedAt)
  const { stopped } = budget
  const n = countOf(count)
  const started = now()
  const places = new Map(listed.map((s) => [s, placeOf(s, started)]))
  const sources = (order === "random" ? shuffled(listed, random) : [...listed]).sort((a, b) => places.get(a) - places.get(b))
  let next = 0
  const found = new Array(sources.length)
  const asked = []
  const allKeys = sources.flatMap((s) => s.keys)
  const slot = async (end) => {
    while (next < end && !stopped()) {
      const index = next++
      const source = sources[index]
      const t0 = now()
      try {
        const pages = await askBefore(source, query, n, perSourceMs, budget, fetchImpl, now)
        asked.push({ source: source.label, ms: now() - t0, pages: pages.length })
        if (pages.length) {
          found[index] = pages
          return
        }
      } catch (e) {
        asked.push({
          source: source.label,
          ms: now() - t0,
          error: stopped() ?? hide(e?.message ?? e, query, allKeys),
          ...(e instanceof Refused ? { status: e.status } : {}),
        })
      }
    }
  }
  const w = Math.max(1, Math.min(Math.trunc(Number(width)) || 2, sources.length))
  // those that may take their whole time to fail are kept for a search with no page yet
  const ask = (end) => Promise.all(Array.from({ length: w }, () => slot(end)))
  try {
    await ask(sources.filter((s) => places.get(s) < 2).length)
    if (!found.some(Boolean)) await ask(sources.length)
  } finally {
    budget.end()
  }
  const lists = found.filter(Boolean)
  const pages = interleave(lists, n)
  const stoodBack = sources.slice(next).filter((s) => places.get(s)).map((s) => s.label)
  log?.({ at: new Date(started).toISOString(), count: n, width: w, ms: now() - started, asked, ...(stoodBack.length ? { stoodBack } : {}), merged: pages.length })
  if (lists.length) return pages
  if (!asked.some((a) => a.error)) {
    const reason = stopped()
    if (reason) throw new Error(reason)
    return []
  }
  throw new Error(asked.map((a) => `${a.source}: ${a.error ?? "found nothing"}`).join("; "))
}

// ---- magpie's Test button -------------------------------------------------------

// isTest tells the search magpie's Test sends (Settings › Models › Web search,
// and Quick check): "magpie", one page. A mix that answers says nothing of its
// other sources, so a test asks each of them.
export const isTest = ({ query, count }) => query === "magpie" && Number(count) === 1

// testEach asks every source once, together. With pages from all of them it is
// a search that worked; else its error names each source and how it did.
export async function testEach({ query, sources, perSourceMs = 10_000, signal, fetchImpl = fetch, now = Date.now, log, startedAt = performance.now() }) {
  const budget = searchBudget(signal, startedAt)
  const allKeys = sources.flatMap((s) => s.keys)
  const started = now()
  let asked
  try {
    asked = await Promise.all(sources.map(async (source) => {
      const t0 = now()
      const done = (r) => ({ source: source.label, ms: now() - t0, ...r })
      try {
        const pages = await askBefore(source, query, 1, perSourceMs, budget, fetchImpl, now)
        return [done({ pages: pages.length }), pages]
      } catch (e) {
        return [done({ error: budget.stopped() ?? hide(e?.message ?? e, "", allKeys) }), []]
      }
    }))
  } finally {
    budget.end()
  }
  log?.({ at: new Date(started).toISOString(), test: true, count: 1, width: sources.length, ms: now() - started, asked: asked.map(([a]) => a), merged: Math.min(1, asked.flatMap(([, p]) => p).length) })
  const name = (i) => sources[i].name + sources[i].label.slice(sources[i].vendor.length)
  const failed = asked.flatMap(([a], i) => (a.pages ? [] : [`✗ ${name(i)}: ${a.error ?? "found nothing"}`]))
  if (!failed.length) return asked[0][1]
  throw new Error([...failed, ...asked.flatMap(([a], i) => (a.pages ? [`✓ ${name(i)}`] : []))].join(" · "))
}
