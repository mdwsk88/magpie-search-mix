import { callJSON as call, field, get, post, webPage } from "./vendors.js"
import { callMCPSearch, callSessionMCPTool, extractMCPResults } from "./mcp.js"

const PARALLEL_MCP = "https://mcp.parallel.ai/mcp"
const TINYFISH_MCP = "https://agent.tinyfish.ai/mcp"

function rows(list, what) {
  if (!Array.isArray(list)) throw new Error(`no ${what} in it`)
  return list
}

const word = (query) => String(query ?? "").trim().replace(/\s+/g, " ")
const excerpts = (value) => (Array.isArray(value) ? value.filter((s) => typeof s === "string" && s).join("\n\n") : "")

const parallelPages = (results) =>
  results
    .map((h) => webPage(field(h, "title"), field(h, "url"), excerpts(field(h, "excerpts")), field(h, "publish_date")))
    .filter(Boolean)

const tinyfishPages = (results) =>
  results.map((h) => webPage(field(h, "title"), field(h, "url"), field(h, "snippet"), field(h, "date"))).filter(Boolean)

const codingAt = (name, site, path) => ({
  name,
  base: site,
  paths: [path],
  async execute({ base, key, query, n, signal, fetchImpl }) {
    const { result } = await callSessionMCPTool({
      endpoint: `${base}${path}`,
      headers: { Authorization: `Bearer ${key}` },
      toolNames: ["web_search_prime", "webSearchPrime"],
      argumentsForSchema(schema) {
        const args = { search_query: word(query) }
        if (schema.properties && Object.hasOwn(schema.properties, "count")) args.count = n
        return args
      },
      signal,
      fetchImpl,
      label: name,
    })
    const { results } = extractMCPResults(result, name, { arrayKeys: ["results", "search_result"], maxJSONDepth: 3, decodeStructuredContent: true })
    return rows(results, "results")
      .map((h) => webPage(field(h, "title"), field(h, "link") || field(h, "url"), field(h, "content") || field(h, "snippet"), field(h, "publish_date")))
      .filter(Boolean)
      .slice(0, n)
  },
})

export const MCP = {
  parallel: {
    name: "Parallel",
    base: "https://api.parallel.ai",
    paths: ["/v1/search", "/mcp"],
    keyOptional: true,
    keylessURL: PARALLEL_MCP,
    async execute({ base, key, query, n, url, signal, fetchImpl }) {
      const q = word(query)
      if (key) {
        const body = {
          objective: q,
          search_queries: [q],
          mode: "fast",
          advanced_settings: { max_results: n, excerpt_settings: { max_chars_per_result: 4000 } },
        }
        const json = await call(fetchImpl, post(`${base}/v1/search`, body, { "x-api-key": key }), signal)
        return parallelPages(rows(field(json, "results"), "results")).slice(0, n)
      }
      // Keyless Parallel uses stateless direct tools/call (skips initialize/notifications/tools/list).
      // Relies on the public endpoint accepting direct calls without a negotiated Mcp-Session-Id.
      const endpoint = url ? `${base}/mcp` : PARALLEL_MCP
      const { results } = await callMCPSearch(endpoint, "web_search", { objective: q, search_queries: [q] }, { signal, fetchImpl, label: "Parallel" })
      return parallelPages(rows(results, "results")).slice(0, n)
    },
  },
  tinyfish: {
    name: "TinyFish",
    base: "https://api.search.tinyfish.ai/",
    paths: ["/mcp"],
    keyOptional: true,
    keylessURL: TINYFISH_MCP,
    async execute({ base, key, query, n, url, signal, fetchImpl }) {
      const q = word(query)
      const params = { query: q, domain_type: "web" }
      let json
      if (key) {
        const root = base.endsWith("/") ? base : `${base}/`
        json = await call(fetchImpl, get(root, params, { "X-API-Key": key }), signal)
      } else {
        // Keyless TinyFish uses stateless direct tools/call with X-TinyFish-Access-Mode: keyless
        // (skips MCP handshake); relies on the public endpoint accepting direct calls without a session.
        const endpoint = url ? `${base}/mcp` : TINYFISH_MCP
        json = await callMCPSearch(endpoint, "search", params, { signal, fetchImpl, label: "TinyFish", headers: { "X-TinyFish-Access-Mode": "keyless" } })
      }
      return tinyfishPages(rows(field(json, "results"), "results")).slice(0, n)
    },
  },
  "zai-coding": codingAt("Z.ai Coding Plan", "https://api.z.ai", "/api/mcp/web_search_prime/mcp"),
  "zhipu-coding": codingAt("Zhipu Coding Plan", "https://open.bigmodel.cn", "/api/mcp/web_search_prime/mcp"),
}
