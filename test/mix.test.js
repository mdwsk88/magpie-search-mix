import { beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeLog } from "../src/log.js"
import { Refused, askSource, countOf, interleave, keysInTurn, mixSearch, pageKey, resetState, restFor } from "../src/mix.js"

const S = (vendor, keys = [], url = "") => ({ vendor, name: vendor, keys, url, label: vendor })
const D = S("deepseek", ["sk-deepseek-secret-1234"])
const Y = S("you")
const T = S("tavily", ["tvly-secret-abcd"])

const deepseekReply = (urls) => JSON.stringify({ results: urls.map((u, i) => ({ title: `D${i + 1}`, url: u, summary: `ds ${i + 1}` })) })
const youReply = (urls) => JSON.stringify({ results: { web: urls.map((u, i) => ({ title: `Y${i + 1}`, url: u, snippets: [`you ${i + 1}`] })), news: [] } })
const tavilyReply = (urls) => JSON.stringify({ results: urls.map((u, i) => ({ title: `T${i + 1}`, url: u, content: `tv ${i + 1}` })) })
const urls = (prefix, n) => Array.from({ length: n }, (_, i) => `https://${prefix}.example/${i + 1}`)
const ok = (body) => new Response(body, { status: 200 })

const vendorOf = (url) => ["deepseek", "tavily", "anysearch", "serper"].find((v) => url.includes(v)) ?? "you"
function fakeFetch(plan) {
  const calls = []
  const f = async (url, init) => {
    const v = vendorOf(url)
    calls.push({ v, url, init })
    const p = plan[v]
    if (!p) throw new Error(`unexpected ask of ${v}`)
    return typeof p === "function" ? p(url, init) : p.clone()
  }
  f.calls = calls
  return f
}

// draws hands out these numbers in turn, as Math.random would. Shuffled with
// draws 0 and 0.5, [D, Y, T] comes out [T, Y, D]; with 0.9 and 0.9 it stays.
const draws = (...rs) => {
  let i = 0
  return () => rs[i++ % rs.length]
}

beforeEach(() => resetState())

describe("keys", () => {
  test("a refused key rests as magpie rests it, and the next key is asked", async () => {
    const two = S("tavily", ["tvly-one-1111", "tvly-two-2222"])
    let n = 0
    const f = fakeFetch({ tavily: () => (++n === 1 ? new Response('{"detail":{"error":"plan limit"}}', { status: 432 }) : ok(tavilyReply(["https://t.example"]))) })
    expect((await askSource(two, "q", 6, undefined, f)).length).toBe(1)
    expect(f.calls.map((c) => c.init.headers.Authorization)).toEqual(["Bearer tvly-one-1111", "Bearer tvly-two-2222"])
    expect(keysInTurn(two)).toEqual(["tvly-two-2222"])
  })

  test("rests: 10 minutes turned away, an hour out of credit, Retry-After held to 30 s–10 min", () => {
    expect(restFor("deepseek", 403)).toEqual({ ms: 600_000, why: "turned away" })
    expect(restFor("tavily", 432).why).toBe("out of credit")
    expect(restFor("brave", 432).why).toBe("rate limited")
    expect(restFor("you", 429, "5").ms).toBe(30_000)
    expect(restFor("you", 429, "9999").ms).toBe(600_000)
    expect(restFor("you", 429).ms).toBe(60_000)
  })

  test("several keys take turns", () => {
    const two = S("tavily", ["k1", "k2"])
    expect(keysInTurn(two)).toEqual(["k1", "k2"])
    expect(keysInTurn(two)).toEqual(["k2", "k1"])
  })
})

// a source that takes its own request: anysearch's reply is the one read
const AS = S("anysearch", ["as-one-1111", "as-two-2222"])
const asReply = (urls) => JSON.stringify({ code: 0, data: { results: urls.map((u, i) => ({ title: `A${i + 1}`, url: u, content: `as ${i + 1}` })) } })

describe("a source that takes its own request", () => {
  test("its pages come back, at most n", async () => {
    const f = fakeFetch({ anysearch: ok(asReply(urls("a", 8))) })
    const pages = await askSource(AS, "q", 3, undefined, f)
    expect(pages.map((p) => p.title)).toEqual(["A1", "A2", "A3"])
    expect(f.calls.length).toBe(1)
    expect(f.calls[0].init.headers.Authorization).toBe("Bearer as-one-1111")
  })

  test("a refused key rests and the next is asked", async () => {
    let n = 0
    const f = fakeFetch({ anysearch: () => (++n === 1 ? new Response('{"message":"slow down"}', { status: 429 }) : ok(asReply(["https://a.example/1"]))) })
    const pages = await askSource(AS, "q", 6, undefined, f)
    expect(pages.map((p) => p.url)).toEqual(["https://a.example/1"])
    expect(f.calls.map((c) => c.init.headers.Authorization)).toEqual(["Bearer as-one-1111", "Bearer as-two-2222"])
    expect(keysInTurn(AS)).toEqual(["as-two-2222"])
  })

  test("a key refused with no other is said with its status, and then rests", async () => {
    const one = S("anysearch", ["as-one-1111"])
    const f = fakeFetch({ anysearch: () => new Response('{"message":"nope"}', { status: 401 }) })
    const err = await askSource(one, "q", 6, undefined, f).catch((e) => e)
    expect(err).toBeInstanceOf(Refused)
    expect(err.status).toBe(401)
    expect(err.message).toContain("(turned away)")
    expect(restFor("anysearch", 401).why).toBe("turned away")
    const again = await askSource(one, "q", 6, undefined, f).catch((e) => e)
    expect(again.message).toMatch(/^every key is resting after a refusal \(.+, until \d\d:\d\d\)$/)
    expect(f.calls.length).toBe(1)
  })

  test("one that took no answer in time is said so", async () => {
    const c = new AbortController()
    c.abort()
    const f = fakeFetch({ anysearch: () => { throw new Error("aborted") } })
    const err = await askSource(AS, "q", 6, c.signal, f).catch((e) => e)
    expect(err.message).toBe("no answer in time")
  })

  test("its error uses a local reason without echoing the upstream body or key", async () => {
    const key = "se-143c560fa2"
    const f = fakeFetch({ serper: () => new Response(JSON.stringify({ message: `key ${key} is not allowed` }), { status: 400 }) })
    const err = await askSource(S("serper", [key]), "q", 6, undefined, f).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.status).toBeUndefined()
    expect(err.message).toContain("400")
    expect(err.message).not.toContain("not allowed")
    expect(err.message).not.toContain(key)
  })
})

describe("merging", () => {
  test("a page two APIs give is kept once, by its address", () => {
    expect(pageKey("http://WWW.Example.com/a/#top")).toBe(pageKey("https://example.com/a"))
    expect(pageKey("https://example.com/a?id=1")).not.toBe(pageKey("https://example.com/a?id=2"))
  })

  test("what only says where a link was clicked doesn't make another page", () => {
    const page = pageKey("https://example.com/a?id=1&lang=zh%20CN")
    for (const url of [
      "https://example.com/a?utm_source=x&id=1&lang=zh%20CN&utm_medium=email",
      "https://example.com/a?id=1&lang=zh%20CN&gclid=Cj0K",
      "https://example.com/a?fbclid=IwAR&id=1&lang=zh%20CN#top",
      "https://example.com/a?id=1&UTM_Campaign=spring&lang=zh%20CN&msclkid=9&srsltid=Af",
    ]) expect(pageKey(url)).toBe(page)
    expect(pageKey("https://example.com/a/?utm_source=x&gclid=y")).toBe(pageKey("https://example.com/a"))
  })

  test("any other part of the query may be another page, however it looks", () => {
    const urls = ["https://example.com/a", "https://example.com/a?ref=main", "https://example.com/a?ref=dev", "https://example.com/a?source=x", "https://example.com/a?utm=1", "https://example.com/a?my_gclid=1", "https://example.com/a?id=1&id=2", "https://example.com/a?id=2&id=1", "https://example.com/a?q=utm_source"]
    expect(new Set(urls.map(pageKey)).size).toBe(urls.length)
  })

  test("a page found with and without a tracking address is given once, as it was found first", () => {
    const got = interleave([[{ url: "https://x.example/1?utm_source=news", text: "" }], [{ url: "https://x.example/1", text: "b" }, { url: "https://x.example/1?page=2", text: "c" }]], 6)
    expect(got).toEqual([{ url: "https://x.example/1?utm_source=news", text: "b" }, { url: "https://x.example/1?page=2", text: "c" }])
  })

  test("each list's first, then each one's second, at most n", () => {
    const a = [{ url: "https://x/1", text: "" }, { url: "https://x/2", text: "a2" }, { url: "https://x/3", text: "a3" }]
    const b = [{ url: "https://y/1", text: "b1" }, { url: "http://x/1/", text: "b-dup" }, { url: "https://y/3", text: "b3" }]
    const got = interleave([a, b], 4)
    expect(got.map((p) => p.url)).toEqual(["https://x/1", "https://y/1", "https://x/2", "https://x/3"])
    expect(got[0].text).toBe("b-dup")
  })
})

describe("a mixed search", () => {
  test("asks the first two at once and takes their pages in turn; the third isn't asked", async () => {
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 6))), you: ok(youReply(urls("y", 6))) })
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })
    expect(got.map((p) => p.title)).toEqual(["D1", "Y1", "D2", "Y2", "D3", "Y3"])
    expect(f.calls.map((c) => c.v).sort()).toEqual(["deepseek", "you"])
  })

  test("width 3 asks three at once", async () => {
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 2))), you: ok(youReply(urls("y", 2))), tavily: ok(tavilyReply(urls("t", 2))) })
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], width: 3, fetchImpl: f })
    expect(got.map((p) => p.title)).toEqual(["D1", "Y1", "T1", "D2", "Y2", "T2"])
  })

  test("one source alone is asked alone", async () => {
    const f = fakeFetch({ you: ok(youReply(urls("y", 3))) })
    expect((await mixSearch({ query: "q", count: 6, sources: [Y], fetchImpl: f })).length).toBe(3)
  })

  test("one that fails gives its place to the next", async () => {
    const f = fakeFetch({ deepseek: new Response("boom", { status: 500 }), you: ok(youReply(urls("y", 3))), tavily: ok(tavilyReply(urls("t", 3))) })
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })
    expect(got.map((p) => p.title)).toEqual(["Y1", "T1", "Y2", "T2", "Y3", "T3"])
  })

  test("one that found nothing gives its place to the next", async () => {
    const f = fakeFetch({ deepseek: ok('{"results":[]}'), you: ok(youReply(urls("y", 2))), tavily: ok(tavilyReply(urls("t", 2))) })
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })
    expect(got.map((p) => p.title)).toEqual(["Y1", "T1", "Y2", "T2"])
  })

  test("one rate limited rests, and the next search doesn't ask it", async () => {
    const f = fakeFetch({
      deepseek: new Response('{"error":{"message":"slow down"}}', { status: 429, headers: { "retry-after": "120" } }),
      you: ok(youReply(urls("y", 3))),
      tavily: ok(tavilyReply(urls("t", 3))),
    })
    await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })
    const before = f.calls.filter((c) => c.v === "deepseek").length
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })
    expect(f.calls.filter((c) => c.v === "deepseek").length).toBe(before)
    expect(got.map((p) => p.title)).toEqual(["Y1", "T1", "Y2", "T2", "Y3", "T3"])
  })

  test("one too slow gives its place to the next", async () => {
    const hang = (_url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))))
    const f = fakeFetch({ deepseek: hang, you: ok(youReply(urls("y", 2))), tavily: ok(tavilyReply(urls("t", 2))) })
    const lines = []
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f, perSourceMs: 50, log: (e) => lines.push(e) })
    expect(got.map((p) => p.title)).toEqual(["Y1", "T1", "Y2", "T2"])
    expect(lines[0].asked.find((a) => a.source === "deepseek").error).toBe("no answer in time")
  })

  test("all failing is a plain error naming each, without a key or the query", async () => {
    const query = "secret project name"
    const echo = (_url, init) => new Response(JSON.stringify({ error: { message: `bad ${JSON.parse(init.body ?? "{}").query} with ${init.headers.Authorization}` } }), { status: 400 })
    const f = fakeFetch({ deepseek: echo, you: new Response("down", { status: 503 }), tavily: echo })
    const err = await mixSearch({ query, count: 6, sources: [D, Y, T], fetchImpl: f }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.status).toBeUndefined()
    for (const s of ["deepseek:", "you:", "tavily:"]) expect(err.message).toContain(s)
    expect(err.message).not.toContain(query)
    expect(err.message).not.toContain("sk-deepseek-secret-1234")
    expect(err.message).not.toContain("tvly-secret-abcd")
  })

  test("all finding nothing is no pages, not an error", async () => {
    const f = fakeFetch({ deepseek: ok('{"results":[]}'), you: ok('{"results":{"web":[],"news":[]}}'), tavily: ok('{"results":[]}') })
    expect(await mixSearch({ query: "q", count: 6, sources: [D, Y, T], fetchImpl: f })).toEqual([])
  })

  for (const status of [401, 402, 403, 429]) {
    test(`a normal empty reply and a ${status} give a plain error and rest only the refused key`, async () => {
      const f = fakeFetch({
        deepseek: ok(deepseekReply([])),
        tavily: new Response("SyntheticPrivateBody", { status }),
      })
      const opts = { query: "SyntheticProbe", sources: [D, T], width: 1, fetchImpl: f }
      const err = await mixSearch(opts).catch((e) => e)
      expect(err).toBeInstanceOf(Error)
      expect(err.status).toBeUndefined()
      expect(err.message).toContain("deepseek: found nothing")
      expect(err.message).toContain(`tavily: ${status}`)
      expect(err.message).not.toContain("Synthetic")
      expect(keysInTurn(D)).toEqual(D.keys)
      expect(keysInTurn(T)).toEqual([])
      await expect(mixSearch(opts)).rejects.toThrow("every key is resting")
      expect(f.calls.map((c) => c.v)).toEqual(["deepseek", "tavily", "deepseek"])
    })
  }

  test("each source is asked for the count magpie gives, 6 when none, at most 20", async () => {
    expect([countOf(undefined), countOf(0), countOf("8"), countOf(50)]).toEqual([6, 6, 8, 20])
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 12))), you: ok(youReply(urls("y", 12))) })
    const got = await mixSearch({ query: "q", count: 12, sources: [D, Y], fetchImpl: f })
    expect(got.length).toBe(12)
    expect(JSON.parse(f.calls.find((c) => c.v === "deepseek").init.body).count).toBe(12)
  })

  test("the log has times and counts, never the query or a key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mixlog-"))
    const f = fakeFetch({ deepseek: new Response("nope", { status: 401 }), you: ok(youReply(urls("y", 2))), tavily: ok(tavilyReply(urls("t", 2))) })
    await mixSearch({ query: "private words", count: 6, sources: [D, Y, T], fetchImpl: f, log: makeLog(dir) })
    const line = readFileSync(join(dir, "search-mix.jsonl"), "utf8")
    const e = JSON.parse(line)
    expect(e.merged).toBe(4)
    expect(e.asked.find((a) => a.source === "deepseek").status).toBe(401)
    expect(line).not.toContain("private words")
    expect(line).not.toContain("sk-deepseek-secret-1234")
  })
})

describe("order", () => {
  test('"random" shuffles the sources anew for each search and takes their pages in that order', async () => {
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 2))), you: ok(youReply(urls("y", 2))), tavily: ok(tavilyReply(urls("t", 2))) })
    const random = draws(0, 0.5, 0.9, 0.9)
    const first = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], order: "random", random, fetchImpl: f })
    const second = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], order: "random", random, fetchImpl: f })
    expect(first.map((p) => p.title)).toEqual(["T1", "Y1", "T2", "Y2"])
    expect(second.map((p) => p.title)).toEqual(["D1", "Y1", "D2", "Y2"])
  })

  test('"random": one that fails gives its place to the next in the shuffled order', async () => {
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 2))), you: ok(youReply(urls("y", 2))), tavily: new Response("boom", { status: 500 }) })
    const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], width: 1, order: "random", random: draws(0, 0.5), fetchImpl: f })
    expect(f.calls.map((c) => c.v)).toEqual(["tavily", "you"])
    expect(got.map((p) => p.title)).toEqual(["Y1", "Y2"])
  })

  test('"listed", the default, asks in the key field\'s order and draws nothing', async () => {
    const f = fakeFetch({ deepseek: ok(deepseekReply(urls("d", 2))), you: ok(youReply(urls("y", 2))) })
    const random = () => {
      throw new Error("drew a number")
    }
    for (const order of [undefined, "listed"]) {
      const got = await mixSearch({ query: "q", count: 6, sources: [D, Y, T], order, random, fetchImpl: f })
      expect(got.map((p) => p.title)).toEqual(["D1", "Y1", "D2", "Y2"])
    }
  })
})

describe("redaction and abort preservation", () => {
  test("even a numeric error code matching a key hides both ends in errors and logs", async () => {
    const key = "824675359138"
    const logs = []
    const fetchImpl = async () => ok(JSON.stringify({ code: key }))
    const source = S("anysearch", [key])
    const err = await mixSearch({ query: "probe", sources: [source], fetchImpl, log: (e) => logs.push(e) }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toContain("upstream error")
    expect(logs).toHaveLength(1)
    for (const text of [err.message, JSON.stringify(logs[0].asked[0].error)]) {
      expect(text).not.toContain(key.slice(0, 4))
      expect(text).not.toContain(key.slice(-4))
    }
  })

  test("logs and final errors never leak encoded keys, truncated/normalized queries, or session IDs", async () => {
    const serpKey = "sp+secret/key=123 456"
    const serpEnc = encodeURIComponent(serpKey)
    const serpParams = new URLSearchParams({ k: serpKey }).toString().slice(2)
    const zhipuKey = "zp-secret-key-9999"
    const deepseekKey = "Ds+Secret/Key=8888"
    const deepseekEncLower = encodeURIComponent(deepseekKey).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())
    const volcKey = "vc-secret-key-7777"
    const mcpKey = "zc-secret-key-6666"
    const sessionLeak = "sess-leak-ident-999"

    // Query > 130 chars with extra whitespace so 70/100/128-char prefixes and normalized forms are all distinct
    const query = "  alpha   beta   gamma " + "x".repeat(55) + "Y".repeat(35) + "Z".repeat(35) + " tail-end  "
    const prefix70 = [...query].slice(0, 70).join("")
    const prefix100 = [...query].slice(0, 100).join("")
    const prefix128 = [...query].slice(0, 128).join("")
    const normalized = query.trim().replace(/\s+/g, " ")

    const sources = [
      S("serpapi", [serpKey]),
      S("zhipu", [zhipuKey]),
      S("deepseek", [deepseekKey]),
      S("volcengine", [volcKey]),
      S("parallel", [""]),
      S("zai-coding", [mcpKey]),
    ]

    const f = async (url) => {
      if (url.includes("serpapi.com")) {
        return new Response(JSON.stringify({ error: `bad url api_key=${serpEnc} & ${serpParams} raw=${serpKey}` }), {
          status: 401,
          headers: { "retry-after": `secret-${serpKey}` },
        })
      }
      if (url.includes("open.bigmodel.cn")) {
        return new Response(JSON.stringify({ code: 1211, message: `rejected query: ${prefix70}` }), { status: 200 })
      }
      if (url.includes("deepseek.com")) {
        return new Response(JSON.stringify({ error: { message: `echo ${prefix128} and ${deepseekEncLower}` } }), { status: 400 })
      }
      if (url.includes("feedcoopapi.com")) {
        return new Response(JSON.stringify({ ResponseMetadata: { Error: { CodeN: 10400, Message: `echo ${prefix100}` } } }), { status: 200 })
      }
      if (url.includes("mcp.parallel.ai")) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: `bad query: ${normalized}` } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.includes("api.z.ai")) {
        return new Response(JSON.stringify({ error: { message: `init refused for ${mcpKey} session=${sessionLeak}` } }), {
          status: 401,
          headers: { "retry-after": "not-a-valid-date-or-seconds" },
        })
      }
      return new Response("", { status: 500 })
    }

    const logs = []
    const err = await mixSearch({ query, count: 6, sources, width: 6, fetchImpl: f, log: (e) => logs.push(e) }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(logs.length).toBe(1)

    const logText = JSON.stringify(logs[0])
    const forbidden = [
      serpKey, serpEnc, serpParams,
      zhipuKey, deepseekKey, deepseekEncLower, volcKey, mcpKey,
      sessionLeak, query.trim(), prefix70, prefix100, prefix128, normalized,
    ]
    for (const secret of forbidden) {
      expect(err.message).not.toContain(secret)
      expect(logText).not.toContain(secret)
    }
  })

  test("restFor ignores invalid Retry-After strings and accepts valid seconds or IMF-fixdate", () => {
    const now = Date.parse("Sat, 12 Dec 2026 00:00:00 GMT")
    expect(restFor("serpapi", 429, "120", now).ms).toBe(120_000)
    expect(restFor("serpapi", 429, "Sat, 12 Dec 2026 00:03:00 GMT", now).ms).toBe(180_000)
    // Invalid / smuggling Retry-After values fall back to default 60s
    expect(restFor("serpapi", 429, "secret 2026", now).ms).toBe(60_000)
    expect(restFor("serpapi", 429, "9".repeat(50), now).ms).toBe(60_000)
    expect(restFor("serpapi", 429, "Tue, 31 Feb 2026 00:00:00 GMT", now).ms).toBe(60_000)
  })

  test("keys containing replacement metacharacters ($&) never expand into leaked secrets", async () => {
    const trickyKey = "sk-12345678$&"
    const encoded = encodeURIComponent(trickyKey)
    const f = async () =>
      new Response(JSON.stringify({ error: { message: `bad api_key=${encoded} raw=${trickyKey}` } }), { status: 400 })
    const logs = []
    const err = await mixSearch({ query: "hello world", count: 6, sources: [S("deepseek", [trickyKey])], fetchImpl: f, log: (e) => logs.push(e) }).catch((e) => e)
    expect(err.message).not.toContain(trickyKey)
    expect(err.message).not.toContain(encoded)
    expect(JSON.stringify(logs[0])).not.toContain(trickyKey)
    expect(JSON.stringify(logs[0])).not.toContain(encoded)
  })

  test("askSource scrubs query before 200-char slicing so boundary-straddling queries never leak", async () => {
    const query = "sensitive-boundary-query-token-987654321"
    const padded = "x".repeat(185) + query + " trailing"
    const f = async () => new Response(padded, { status: 500 })
    const logs = []
    const err = await mixSearch({ query, count: 6, sources: [D], fetchImpl: f, log: (e) => logs.push(e) }).catch((e) => e)
    expect(err.message).not.toContain("sensitive-boundary")
    expect(JSON.stringify(logs[0])).not.toContain("sensitive-boundary")
  })

  test("HTTP 429 with invalid Retry-After header drops the header and uses default 60s rest", async () => {
    const key = "sp-key-invalid-ra"
    const source = S("serpapi", [key])
    const clock = 2_000_000
    const f = async () => new Response("slow down", { status: 429, headers: { "retry-after": "secret 2026" } })
    const err = await askSource(source, "latest go", 6, undefined, f, () => clock).catch((e) => e)
    expect(err).toBeInstanceOf(Refused)
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBe("")
    expect(keysInTurn(source, clock + 59_000)).toEqual([])
    expect(keysInTurn(source, clock + 60_000)).toEqual([key])
  })

  test("askSource preserves 429 and Retry-After when aborted while reading body, without trying next key", async () => {
    // Volcengine still needs to check a 429 body for a business status.
    const keys = ["vc-first-1111", "vc-second-2222"]
    const source = S("volcengine", keys)
    const controller = new AbortController()
    const clock = 3_000_000
    let calls = 0
    let cancelled = false
    const f = async () => {
      calls++
      const body = new ReadableStream({
        pull(c) {
          controller.abort()
          if (!cancelled) c.error(new Error("aborted while reading body"))
        },
        cancel() { cancelled = true },
      }, { highWaterMark: 0 })
      return new Response(body, { status: 429, headers: { "retry-after": "120" } })
    }
    const err = await askSource(source, "latest go", 6, controller.signal, f, () => clock).catch((e) => e)
    expect(err.message).toBe("no answer in time")
    expect(calls).toBe(1)
    expect(cancelled).toBe(true)
    expect(keysInTurn(source, clock + 119_000)).toEqual([keys[1]])
    expect(keysInTurn(source, clock + 120_000).sort()).toEqual([...keys].sort())
  })

  // hide() still covers short queries in logs and combined errors, even
  // when the same letters appear inside a locally generated diagnostic.
  test("mixSearch hides a single-character query from logs and final error on legacy sources (accepted collateral: the message loses that letter everywhere)", async () => {
    const logs = []
    const f = async () => new Response(JSON.stringify({ message: "a is not a query" }), { status: 500 })
    const err = await mixSearch({
      query: "a",
      sources: [S("deepseek", ["ds-single-char-key-1234"])],
      fetchImpl: f,
      log: (entry) => logs.push(entry),
    }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).not.toContain("a is not")
    expect(JSON.stringify(logs[0])).not.toContain("a is not")
  })

  test("mixSearch hides 1-2 character queries and their lowercase %xx encoding from logs and final error on legacy sources", async () => {
    for (const [query, echoed] of [
      ["AI", "AI"],
      ["A+", "A%2b"],
    ]) {
      const logs = []
      const f = async () => new Response(JSON.stringify({ message: `failed for ${echoed} token` }), { status: 500 })
      const err = await mixSearch({
        query,
        sources: [S("deepseek", ["ds-short-query-key-1234"])],
        fetchImpl: f,
        log: (entry) => logs.push(entry),
      }).catch((e) => e)
      expect(err).toBeInstanceOf(Error)
      expect(err.message).not.toContain(echoed)
      expect(err.message).not.toContain(query)
      expect(JSON.stringify(logs[0])).not.toContain(echoed)
      expect(JSON.stringify(logs[0])).not.toContain(query)
    }
  })

  test("a custom gateway address never reaches the log or the final error when the network call fails", async () => {
    const gateway = "https://gw.internal.example:8443/v1"
    const key = "sk-gateway-leak-secret-1234"
    const query = "gateway leak audit"
    const throwWithUrl = async (url) => {
      throw new Error(`fetch failed ${url}`)
    }
    for (const vendor of ["brave", "exa"]) {
      resetState()
      const source = S(vendor, [key], gateway)
      const direct = await askSource(source, query, 3, undefined, throwWithUrl).catch((e) => e)
      expect(direct.message).toBe("request failed")
      expect(direct.message).not.toContain("gw.internal.example")
      expect(direct.message).not.toContain(key)
      const logs = []
      const mixed = await mixSearch({ query, count: 3, sources: [source], fetchImpl: throwWithUrl, log: (entry) => logs.push(entry) }).catch((e) => e)
      expect(mixed.message).toBe(`${vendor}: request failed`)
      expect(JSON.stringify(logs)).not.toContain("gw.internal.example")
      expect(JSON.stringify(logs)).not.toContain(key)
    }
    resetState()
    const brave = S("brave", [key], gateway)
    // Brave now discards HTTP errors unread. A 200 still consumes the stream.
    const readFails = async () => new Response(new ReadableStream({
      start(c) {
        c.error(new Error(`read failed ${gateway}/res/v1/web/search?q=${encodeURIComponent(query)}`))
      },
    }))
    const readErr = await askSource(brave, query, 3, undefined, readFails).catch((e) => e)
    expect(readErr.message).toBe("request failed")
    expect(readErr.message).not.toContain("gw.internal.example")
    const badShape = async () => new Response(JSON.stringify({ results: "nope" }), { status: 200 })
    const shapeErr = await askSource(S("you", [key], gateway), query, 3, undefined, badShape).catch((e) => e)
    expect(shapeErr.message).toBe("unexpected reply: no results in it")
    expect(shapeErr.message).not.toContain("gw.internal.example")
    resetState()
    const refusalEcho = async () => new Response(JSON.stringify({ message: `denied via ${gateway} key=${key}` }), { status: 401 })
    const refused = await askSource(S("brave", [key], gateway), query, 3, undefined, refusalEcho).catch((e) => e)
    expect(refused.message).not.toContain("gw.internal.example")
    expect(refused.message).not.toContain(key)
    resetState()
    const refusedEx = await askSource(S("exa", [key], gateway), query, 3, undefined, refusalEcho).catch((e) => e)
    expect(refusedEx.message).not.toContain("gw.internal.example")
    expect(refusedEx.message).not.toContain(key)
  })
})
