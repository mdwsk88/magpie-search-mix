// The search APIs magpie-search-mix can ask. Each is asked, and its reply read,
// the way magpie asks the same API in its own Web search list
// (yetone/magpie, internal/gateway/search_api.go), so a source here
// behaves as that API does in magpie.
//
// A vendor is { name, base, paths, keyOptional?, needsURL?, request, pages,
// inBodyError?, refusalHint? }, or { name, base, paths, keyOptional?, execute } when the API
// makes its own request (vendors-rest.js, vendors-mcp.js):
//   request({ base, key, query, n, url }) → { url, init }  the HTTP request
//   pages(json) → [{ title, url, text, age }]              its pages, in order
//   inBodyError(json, status) → { status, code } | null    a known code or an empty string
//   zh?          its name in Chinese, when it has one
//   refusalHint(status, keyed) → string                    a local explanation
// Adding a search API is adding an entry here, with tests in test/vendors.test.js.

import { discard, readText } from "./reply.js"
import { REST } from "./vendors-rest.js"
import { MCP } from "./vendors-mcp.js"

export { discard }
export const VERSION = "0.9.1"
export const USER_AGENT = `magpie-search-mix/${VERSION} (+https://github.com/mdwsk88/magpie-search-mix)`

// the most of a page's text passed on; magpie cuts it again to its own limit
export const PAGE_TEXT = 1500

// ---- reading replies ----------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

// plain is text without the marks some APIs put around matches (Brave's
// <strong>, Baidu's control characters), its common HTML entities decoded, on
// one line
export function plain(s) {
  return String(s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    })
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
}

export function clip(s, n = PAGE_TEXT) {
  const r = [...s]
  return r.length <= n ? s : r.slice(0, n).join("") + "…"
}

const IMF_FIXDATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/

// validRetryAfter keeps only a non-negative integer-seconds value (up to 10 digits)
// or a strict RFC 9110 IMF-fixdate so upstream headers cannot smuggle arbitrary text.
export function validRetryAfter(raw) {
  if (typeof raw !== "string") return ""
  const s = raw.trim()
  if (!s) return ""
  if (/^\d{1,10}$/.test(s) && Number.isSafeInteger(Number(s))) return s
  if (IMF_FIXDATE.test(s)) {
    const ts = Date.parse(s)
    if (!Number.isNaN(ts) && new Date(ts).toUTCString() === s) return s
  }
  return ""
}

// statusReason maps an HTTP status to a purely local reason string without echoing upstream text.
export function statusReason(status) {
  const n = Number(status)
  if (n === 401 || n === 403) return `${n}: turned away`
  if (n === 402) return `${n}: out of credit`
  if (n === 429) return `${n}: rate limited`
  if (n >= 500 && n < 600) return `${n}: server error`
  return `${n}: HTTP error`
}

// failure carries the status (and validated Retry-After) that mix.js uses to rest a refused key.
export function failure(status, message, retryAfter) {
  const e = new Error(message)
  e.status = status
  const ra = validRetryAfter(retryAfter)
  if (ra) e.retryAfter = ra
  return e
}

// callJSON sends a JSON HTTP request without following redirects or echoing upstream error bodies.
// spent is how an API says a key is out of credit when not by a 402: a status and the words
// that come with it, looked for and never said.
export async function callJSON(fetchImpl, { url, init }, signal, { fixed = {}, spent } = {}) {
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
  if (res.status < 200 || res.status >= 300) {
    const retryAfter = res.headers?.get?.("retry-after") ?? ""
    const outOfCredit = spent?.status === res.status && spent.words.test(await readText(res, signal).catch(() => ""))
    discard(res)
    if (outOfCredit) throw failure(402, `${res.status}: its credits are used up`)
    throw failure(res.status, fixed[res.status] ?? statusReason(res.status), retryAfter)
  }
  const body = await readText(res, signal)
  let json
  try {
    json = JSON.parse(body)
  } catch {}
  if (json === undefined) throw new Error("unexpected reply: not JSON")
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("unexpected reply: not an object")
  return json
}

export function firstRunes(s, n) {
  const r = [...s]
  return r.length > n ? r.slice(0, n).join("") : s
}

// shortQuery is s cut to what You.com's free search and Brave take: 50 words
// and 400 characters. A longer one is refused (422), so the source is lost.
// It ends on a whole word where one is near, and never inside an emoji.
export function shortQuery(s, words = 50, chars = 400) {
  const all = s.trim().split(/\s+/)
  if (all.length <= words && s.length <= chars) return s
  const out = all.slice(0, words).join(" ")
  if (out.length <= chars) return out
  const space = out.lastIndexOf(" ", chars)
  let end = space > chars - 40 ? space : chars
  if (/[\uD800-\uDBFF]/.test(out[end - 1])) end--
  return out.slice(0, end)
}

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v))

// field is o[name], else the key that differs only in case: Go's
// encoding/json, which magpie reads these replies with, matches so too
export function field(o, name) {
  if (!o || typeof o !== "object") return undefined
  if (name in o) return o[name]
  const want = name.toLowerCase()
  for (const k of Object.keys(o)) if (k.toLowerCase() === want) return o[k]
  return undefined
}

function page(title, url, text, age) {
  return { title: plain(title) || url, url, text: clip(plain(text)), age: str(age) }
}

// webPage drops a hit nobody can open: no http(s) address, or one with a login.
export function webPage(title, url, text, age) {
  const s = str(url).trim()
  let u
  try {
    u = new URL(s)
  } catch {
    return undefined
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return undefined
  return page(title, s, text, age)
}

// generic reads {results: [{title, url, content | summary | text |
// description | markdown | snippet, date}]}: Tavily, Exa, SearXNG, DeepSeek,
// Brave's web.results and Firecrawl's data.web
function generic(rs) {
  if (!Array.isArray(rs)) return []
  const out = []
  for (const r of rs) {
    const url = str(field(r, "url"))
    if (!url) continue
    let text = str(field(r, "content"))
    for (const k of ["summary", "text", "description", "markdown", "snippet"]) {
      if (text === "") text = str(field(r, k))
    }
    const age = ["date", "publishedDate", "published_date", "page_age", "age"].map((k) => str(field(r, k))).find(Boolean) ?? ""
    out.push(page(field(r, "title"), url, text, age))
  }
  return out
}

function youPages(j) {
  const r = field(j, "results")
  if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("no results in it")
  const hits = [...(Array.isArray(field(r, "web")) ? field(r, "web") : []), ...(Array.isArray(field(r, "news")) ? field(r, "news") : [])]
  const out = []
  for (const h of hits) {
    const url = str(field(h, "url"))
    if (!url) continue
    const snippets = field(h, "snippets")
    const text = (Array.isArray(snippets) ? snippets.map(str).join(" ") : "") || str(field(h, "description"))
    out.push(page(field(h, "title"), url, text, field(h, "page_age")))
  }
  return out
}

function volcPages(j) {
  const r = field(j, "Result")
  if (!r || typeof r !== "object") throw new Error("no Result in it")
  const hits = field(r, "WebResults")
  const out = []
  for (const h of Array.isArray(hits) ? hits : []) {
    const url = str(field(h, "Url"))
    if (!url) continue
    let text = str(field(h, "Summary"))
    if (!text.trim()) text = str(field(h, "Snippet"))
    let age = str(field(h, "PublishTime"))
    if (age.startsWith("1970-01-01")) age = "" // its time for a page it has none for
    out.push(page(field(h, "Title"), url, text, age))
  }
  return out
}

function wsaPages(j) {
  const r = field(j, "Response")
  const ps = field(r, "Pages")
  if (!r || !Array.isArray(ps)) throw new Error("no Response.Pages in it")
  const out = []
  for (const s of ps) {
    let h
    try {
      h = typeof s === "string" ? JSON.parse(s) : s
    } catch {
      continue
    }
    const url = str(field(h, "url"))
    if (!url) continue
    const title = str(field(h, "title"))
    let text = str(field(h, "passage"))
    // a passage that is only its title says less than its content
    if (plain(text) === "" || plain(text) === plain(title)) {
      const c = str(field(h, "content"))
      if (plain(c) !== "") text = c
    }
    out.push(page(title, url, text, field(h, "date")))
  }
  return out
}

// Baidu leaves references out when it found nothing
function qianfanPages(j) {
  const hits = field(j, "references") ?? []
  if (!Array.isArray(hits)) throw new Error("no references in it")
  return hits.map((h) => webPage(field(h, "title"), field(h, "url"), str(field(h, "content")) || field(h, "snippet"), field(h, "date"))).filter(Boolean)
}

// ---- errors sent with a 200 ---------------------------------------------------

// The code can change the HTTP status for key rotation. Only known codes may
// appear in diagnostics, never Message, an arbitrary suffix or an unknown code.
const VOLC_STATUS = new Map([
  [10401, 403], [10403, 403], [10409, 403],
  [10406, 402], [10408, 402], [10410, 402], [10412, 402],
  [700429, 429],
])

function volcError(j, status) {
  const e = field(field(j, "ResponseMetadata"), "Error")
  if (!e || typeof e !== "object") return null
  const numeric = field(e, "CodeN")
  const fallback = field(e, "Code")
  let code = typeof numeric === "number" || typeof numeric === "string" ? Number(numeric) : 0
  if (!code && (typeof fallback === "number" || typeof fallback === "string")) code = parseInt(fallback, 10)
  const mapped = VOLC_STATUS.get(code)
  return {
    status: mapped ?? (status < 300 ? 502 : status),
    code: mapped || code === 10400 || code === 10500 ? String(code) : "",
  }
}

// Tencent classifies by the part before the first dot. Only display a full
// dotted code when the entire value is known.
const WSA_STATUS = new Map([
  ["AuthFailure", 403], ["UnauthorizedOperation", 403], ["ResourceNotFound", 403],
  ["ResourceUnavailable", 402], ["LimitExceeded", 402], ["ResourceInsufficient", 402],
  ["RequestLimitExceeded", 429],
])
const WSA_CODES = new Set(["AuthFailure.SignatureFailure", "RequestLimitExceeded.UinLimitExceeded", "InvalidParameter", "InternalError"])

function wsaError(j, status) {
  const raw = field(field(field(j, "Response"), "Error"), "Code")
  if (raw === null || raw === undefined || raw === "") return null
  const head = typeof raw === "string" ? raw.split(".", 1)[0] : ""
  const mapped = WSA_STATUS.get(head)
  return {
    status: mapped ?? (status < 300 ? 502 : status),
    code: WSA_CODES.has(raw) ? raw : mapped ? head : "",
  }
}

// Baidu's gateway says what went wrong by a number, its search by a word, some
// of them with a 200. The day's free searches used up and an account in arrears
// come as 429, but wait for tomorrow or a payment as a 402 does.
const QIANFAN_STATUS = new Map([
  ["216003", 401], ["276002", 403], ["276003", 403], ["276004", 403],
  ["QUOTA_USER_DAILY_FREE", 402], ["BILLING_INSUFFICIENT_BALANCE", 402],
  ["276001", 429], ["RATE_LIMIT_SEARCH_QPS", 429],
])
const QIANFAN_CODES = new Set(["InternalError", "InvalidArgument"])

function qianfanError(j, status) {
  const code = str(field(j, "code"))
  if (code === "" || code === "0") return null
  const mapped = QIANFAN_STATUS.get(code)
  return {
    status: mapped ?? (status < 300 ? 502 : status),
    code: mapped || QIANFAN_CODES.has(code) ? code : "",
  }
}

// ---- asking -------------------------------------------------------------------

export const YOU_FREE = "https://api.you.com/v1/agents/search"

// wsaCntFor is the Cnt Yuanbao Search is asked for to find n pages: the
// fewest of the 10/20/30/40/50 it takes that covers n
export function wsaCntFor(n) {
  return Math.min(Math.max(Math.ceil(n / 10) * 10, 10), 50)
}

function headers(extra) {
  return { Accept: "application/json", "User-Agent": USER_AGENT, ...extra }
}
export function post(url, body, extra = {}) {
  return { url, init: { method: "POST", headers: headers({ "Content-Type": "application/json", ...extra }), body: JSON.stringify(body) } }
}
export function get(url, query, extra = {}) {
  const q = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))
  return { url: `${url}?${q}`, init: { method: "GET", headers: headers(extra) } }
}
export const bearer = (key) => (key ? { Authorization: `Bearer ${key}` } : {})

export const VENDORS = {
  tavily: {
    name: "Tavily",
    base: "https://api.tavily.com",
    paths: ["/search"],
    request: ({ base, key, query, n }) => post(`${base}/search`, { query, max_results: n, search_depth: "basic" }, bearer(key)),
    pages: (j) => generic(field(j, "results")),
  },
  brave: {
    name: "Brave Search",
    base: "https://api.search.brave.com",
    paths: ["/res/v1/web/search"],
    request: ({ base, key, query, n }) => get(`${base}/res/v1/web/search`, { q: shortQuery(query), count: n }, key ? { "X-Subscription-Token": key } : {}),
    pages: (j) => generic(field(field(j, "web"), "results")),
  },
  exa: {
    name: "Exa",
    base: "https://api.exa.ai",
    paths: ["/search"],
    refusalHint: (status) => status === 401 ? "bad key" : "",
    request: ({ base, key, query, n }) =>
      post(`${base}/search`, { query, numResults: n, contents: { text: { maxCharacters: PAGE_TEXT } } }, key ? { "X-API-Key": key } : {}),
    pages: (j) => generic(field(j, "results")),
  },
  firecrawl: {
    name: "Firecrawl",
    base: "https://api.firecrawl.dev",
    paths: ["/v2/search"],
    request: ({ base, key, query, n }) => post(`${base}/v2/search`, { query, limit: n }, bearer(key)),
    pages: (j) => {
      const d = field(j, "data")
      return generic(Array.isArray(d) ? d : field(d, "web")) // {web: […]} on v2, […] on v1
    },
  },
  you: {
    name: "You.com",
    base: "https://ydc-index.io",
    paths: ["/v1/search", "/v1/agents/search"],
    keyOptional: true, // its free search: 100 a day for each address
    request: ({ base, key, query, n, url }) =>
      key ? post(`${base}/v1/search`, { query, count: n }, { "X-API-Key": key }) : get(url ? `${base}/v1/agents/search` : YOU_FREE, { query: shortQuery(query), count: n }),
    pages: youPages,
    refusalHint: (status, keyed) => status === 402 && !keyed ? "Free searches used up for today" : "",
  },
  deepseek: {
    name: "DeepSeek",
    base: "https://api.deepseek.com",
    paths: ["/v1/tools/search"],
    // a query of 1 to 128 characters; its page text is its summary
    request: ({ base, key, query, n }) => post(`${base}/v1/tools/search`, { query: firstRunes(query, 128), count: n }, bearer(key)),
    pages: (j) => generic(field(j, "results")),
  },
  volcengine: {
    name: "Doubao Search (Volcengine)",
    zh: "豆包搜索",
    base: "https://open.feedcoopapi.com",
    paths: ["/search_api/web_search"],
    // a query of 1 to 100 characters, web pages only, and only those with a URL
    request: ({ base, key, query, n }) =>
      post(`${base}/search_api/web_search`, { Query: firstRunes(query, 100), SearchType: "web", Count: n, Filter: { NeedUrl: true } }, bearer(key)),
    pages: volcPages,
    inBodyError: volcError,
  },
  wsa: {
    name: "Yuanbao Search (Tencent Cloud)",
    zh: "元宝搜索",
    base: "https://api.wsa.cloud.tencent.com",
    paths: ["/SearchPro"],
    request: ({ base, key, query, n }) => post(`${base}/SearchPro`, { Query: query, Cnt: wsaCntFor(n) }, bearer(key)),
    pages: wsaPages,
    inBodyError: wsaError,
  },
  qianfan: {
    name: "Baidu Qianfan",
    zh: "百度千帆",
    base: "https://qianfan.baidubce.com",
    paths: ["/v2/ai_search/web_search"],
    // of a longer query it reads the first 72 characters, a Chinese one as two
    request: ({ base, key, query, n }) =>
      post(`${base}/v2/ai_search/web_search`, { messages: [{ role: "user", content: query }], search_source: "baidu_search_v2", resource_type_filter: [{ type: "web", top_k: n }] }, bearer(key)),
    pages: qianfanPages,
    inBodyError: qianfanError,
  },
  searxng: {
    name: "SearXNG",
    base: "",
    paths: ["/search"],
    keyOptional: true,
    needsURL: true,
    request: ({ base, key, query }) => get(`${base}/search`, { q: query, format: "json" }, bearer(key)),
    pages: (j) => generic(field(j, "results")),
  },
  ...REST,
  ...MCP,
}

// baseOf is where a source is asked: its own address without a closing
// slash or the vendor's path (a URL given with /search is that base), else
// the vendor's
export function baseOf(source) {
  const v = VENDORS[source.vendor]
  if (!source.url) return v.base
  let u = source.url.replace(/\/+$/, "")
  for (const p of v.paths) {
    if (u.length > p.length && u.toLowerCase().endsWith(p.toLowerCase())) {
      u = u.slice(0, -p.length).replace(/\/+$/, "")
      break
    }
  }
  return u
}
