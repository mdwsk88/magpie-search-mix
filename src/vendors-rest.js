// REST search APIs from magpie-websearch's providers and search1api.

import { bearer, callJSON as call, field, firstRunes, get, post, webPage } from "./vendors.js"

function upstreamError(vendor, code) {
  const c = code === null || code === undefined ? "" : String(code).trim()
  if (/^-?\d{1,12}$/.test(c)) return new Error(`${vendor}: upstream error (code ${c})`)
  return new Error(`${vendor}: upstream error`)
}

function rows(list, what) {
  if (!Array.isArray(list)) throw new Error(`no ${what} in it`)
  return list
}

const moonshotAt = (name, site) => ({
  name,
  base: site,
  paths: ["/v1/tools/search"],
  async execute({ base, key, query, n, signal, fetchImpl }) {
    const json = await call(fetchImpl, post(`${base}/v1/tools/search`, { text_query: query, limit: n }, bearer(key)), signal)
    const hits = field(json, "search_results")
    if (hits === null || hits === undefined) return []
    return rows(hits, "search_results").map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet"), field(h, "date"))).filter(Boolean)
  },
})

const zhipuAt = (name, site, china) => ({
  name,
  base: site,
  paths: ["/api/paas/v4/web_search"],
  async execute({ base, key, query, n, signal, fetchImpl }) {
    const body = {
      search_query: china ? firstRunes(query, 70) : query,
      search_engine: china ? "search_std" : "search-prime",
      ...(china ? { search_intent: false } : {}),
      count: n,
    }
    const json = await call(fetchImpl, post(`${base}/api/paas/v4/web_search`, body, bearer(key)), signal)
    const code = field(json, "code")
    if (code !== null && code !== undefined && ![0, "0", 200, "200"].includes(code)) throw upstreamError(name.toLowerCase(), code)
    return rows(field(json, "search_result"), "search_result")
      .map((h) => webPage(field(h, "title"), field(h, "link"), field(h, "content"), field(h, "publish_date")))
      .filter(Boolean)
  },
})

export const REST = {
  anysearch: {
    name: "AnySearch",
    base: "https://api.anysearch.com",
    paths: ["/v1/search"],
    keyOptional: true, // it answers without a key, at a smaller allowance
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/v1/search`, { query, max_results: Math.min(n, 10), format: "markdown" }, bearer(key)), signal, {
        fixed: { 402: "402: its quota is used up; add a new key or wait for it to reset" },
      })
      const code = field(json, "code")
      if (code === undefined) throw new Error("unexpected reply: no code in it")
      if (Number(code) !== 0) throw upstreamError("anysearch", code)
      return rows(field(field(json, "data"), "results"), "data.results")
        .map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "content") ?? field(h, "snippet")))
        .filter(Boolean)
    },
  },
  bocha: {
    name: "Bocha",
    zh: "博查",
    base: "https://api.bochaai.com",
    paths: ["/v1/web-search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/v1/web-search`, { query, count: n, summary: false }, bearer(key)), signal)
      const code = field(json, "code")
      if (code !== undefined && Number(code) !== 200) throw upstreamError("bocha", code)
      const data = field(json, "data")
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("unexpected reply: no data in it")
      const web = field(data, "webPages")
      if (web === null || web === undefined) return []
      return rows(field(web, "value"), "webPages.value")
        .map((h) => webPage(field(h, "name"), field(h, "url"), field(h, "snippet"), field(h, "datePublished") ?? field(h, "dateLastCrawled")))
        .filter(Boolean)
    },
  },
  jina: {
    name: "Jina",
    base: "https://s.jina.ai",
    paths: ["/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/search`, { q: query, num: n }, { ...bearer(key), "X-Respond-With": "no-content" }), signal)
      const code = field(json, "code")
      const state = field(json, "status")
      if ((code !== undefined && Number(code) !== 200) || (state !== undefined && Number(state) !== 20000)) {
        throw upstreamError("jina", state !== undefined && Number(state) !== 20000 ? state : code)
      }
      return rows(field(json, "data"), "data")
        .map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "description"), field(h, "publishedTime")))
        .filter(Boolean)
    },
  },
  kagi: {
    name: "Kagi",
    base: "https://kagi.com",
    paths: ["/api/v1/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/api/v1/search`, { query, workflow: "search", limit: n }, bearer(key)), signal)
      const error = field(json, "error")
      if (error !== null && error !== undefined) throw upstreamError("kagi")
      const data = field(json, "data")
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("unexpected reply: no data in it")
      const hits = field(data, "search")
      if (hits === null || hits === undefined) return []
      return rows(hits, "data.search").map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet"), field(h, "time"))).filter(Boolean)
    },
  },
  keenable: {
    name: "Keenable",
    base: "https://api.keenable.ai",
    paths: ["/v1/search", "/v1/search/public"],
    keyOptional: true, // its public endpoint answers without a key
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const where = key ? `${base}/v1/search` : `${base}/v1/search/public`
      const json = await call(fetchImpl, post(where, { query, max_results: n }, { "X-Keenable-Title": "magpie-search-mix", ...(key ? { "X-API-Key": key } : {}) }), signal, {
        fixed: key ? { 402: "402: its credits are used up; add credits or wait for the allowance to reset" } : {},
      })
      return rows(field(json, "results"), "results")
        .map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet") ?? field(h, "description"), field(h, "published_at")))
        .filter(Boolean)
    },
  },
  linkup: {
    name: "Linkup",
    base: "https://api.linkup.so",
    paths: ["/v1/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/v1/search`, { q: query, depth: "fast", outputType: "searchResults", maxResults: n }, bearer(key)), signal)
      return rows(field(json, "results"), "results")
        .filter((h) => field(h, "type") !== "image") // an image has no page to open
        .map((h) => webPage(field(h, "name"), field(h, "url"), field(h, "content")))
        .filter(Boolean)
    },
  },
  metaso: {
    name: "Metaso",
    zh: "秘塔",
    base: "https://metaso.cn",
    paths: ["/api/v1/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/api/v1/search`, { q: query, scope: "webpage", size: n, concise: true }, bearer(key)), signal)
      const hits = field(json, "webpages") ?? field(json, "results") ?? field(json, "papers") ?? field(json, "documents") ?? field(json, "data")
      if (hits === null || hits === undefined) return []
      return rows(hits, "webpages")
        .map((h) => webPage(field(h, "title"), field(h, "link") ?? field(h, "url"), field(h, "snippet") ?? field(h, "content"), field(h, "date")))
        .filter(Boolean)
    },
  },
  moonshot: moonshotAt("Moonshot", "https://api.moonshot.ai"),
  "moonshot-cn": { ...moonshotAt("Moonshot CN", "https://api.moonshot.cn"), zh: "Moonshot 中国站" },
  ollama: {
    name: "Ollama",
    base: "https://ollama.com",
    paths: ["/api/web_search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/api/web_search`, { query, max_results: Math.min(n, 10) }, bearer(key)), signal)
      return rows(field(json, "results"), "results").map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "content"))).filter(Boolean)
    },
  },
  perplexity: {
    name: "Perplexity",
    base: "https://api.perplexity.ai",
    paths: ["/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/search`, { query, max_results: n, search_type: "web" }, bearer(key)), signal)
      return rows(field(json, "results"), "results")
        .map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet"), field(h, "date") ?? field(h, "last_updated")))
        .filter(Boolean)
    },
  },
  querit: {
    name: "Querit",
    base: "https://api.querit.ai",
    paths: ["/v1/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/v1/search`, { query, count: n }, bearer(key)), signal)
      const code = field(json, "error_code")
      if (code !== undefined && Number(code) !== 200) throw upstreamError("querit", code)
      const hits = field(field(json, "results"), "result")
      if (hits === null || hits === undefined) return []
      return rows(hits, "results.result")
        .map((h) => {
          const sentence = field(h, "sentence")
          const text = field(h, "snippet") ?? (Array.isArray(sentence) ? sentence.join(" ") : "")
          return webPage(field(h, "title"), field(h, "url"), text, field(h, "page_age"))
        })
        .filter(Boolean)
    },
  },
  serpapi: {
    name: "SerpApi",
    base: "https://serpapi.com",
    paths: ["/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      // its key is a query parameter: mix.js masks it in what a refusal says
      const json = await call(fetchImpl, get(`${base}/search`, { engine: "google", output: "json", q: query, api_key: key }), signal)
      const state = field(field(json, "search_metadata"), "status")
      if (state === "Error") throw new Error("serpapi couldn't run the search")
      if (state === "Processing" || state === "Queued") throw new Error(`serpapi is still ${String(state).toLowerCase()} the search`)
      const hits = field(json, "organic_results")
      if (hits === null || hits === undefined) return []
      return rows(hits, "organic_results").map((h) => webPage(field(h, "title"), field(h, "link"), field(h, "snippet"), field(h, "date"))).filter(Boolean)
    },
  },
  serper: {
    name: "Serper",
    base: "https://google.serper.dev",
    paths: ["/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/search`, { q: query, num: n }, { "X-API-KEY": key }), signal, {
        spent: { status: 400, words: /not enough credits/i },
      })
      const word = field(json, "message")
      if (word !== null && word !== undefined || field(json, "error") !== null && field(json, "error") !== undefined) throw upstreamError("serper")
      const hits = field(json, "organic")
      if (hits === null || hits === undefined) return []
      return rows(hits, "organic").map((h) => webPage(field(h, "title"), field(h, "link"), field(h, "snippet"), field(h, "date"))).filter(Boolean)
    },
  },
  stepfun: {
    name: "StepFun",
    base: "https://api.stepfun.com",
    paths: ["/v1/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const json = await call(fetchImpl, post(`${base}/v1/search`, { query, n }, bearer(key)), signal)
      return rows(field(json, "results"), "results")
        .map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet") ?? field(h, "content"), field(h, "time")))
        .filter(Boolean)
    },
  },
  zai: zhipuAt("Z.ai", "https://api.z.ai", false),
  zhipu: { ...zhipuAt("Zhipu", "https://open.bigmodel.cn", true), zh: "智谱" },
  search1api: {
    name: "Search1API",
    base: "https://api.search1api.com",
    paths: ["/search"],
    async execute({ base, key, query, n, signal, fetchImpl }) {
      const asked = { query: String(query ?? "").trim(), search_service: "google", max_results: Math.min(Math.max(Math.trunc(n) || 1, 1), 50), crawl_results: 0 }
      const json = await call(fetchImpl, post(`${base}/search`, asked, bearer(key)), signal)
      return rows(field(json, "results"), "results")
        .map((h) => webPage(field(h, "title"), field(h, "link"), field(h, "snippet"), field(h, "published_date")))
        .filter(Boolean)
    },
  },
}
