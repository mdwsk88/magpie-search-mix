// In-memory HTTP responses only. Deliberately independent of the production limit.
import { beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeLog } from "../src/log.js"
import { Refused, askSource, keysInTurn, mixSearch, resetState } from "../src/mix.js"

const LIMIT = 10 * 1024 * 1024
const tooLarge = `payload exceeds ${LIMIT} bytes`
const encode = (s) => new TextEncoder().encode(s)
const clock = 1_000_000
const key = 'demo/"\\$&-key-9Z'
const query = '合成/"\\ AX-29 only'
const source = (vendor, keys = [key]) => ({ vendor, keys, label: vendor, url: "https://relay.example/demo" })
const ask = (s, fetchImpl, signal, q = query) => askSource(s, q, 3, signal, fetchImpl, () => clock)

async function failure(p) {
  try {
    await p
  } catch (e) {
    return e
  }
  throw new Error("expected failure")
}

beforeEach(resetState)

// Supply a finite stream, even on 0.3.0. Do not prefetch the chunk after the limit.
function streamed(parts, status = 200, headers = {}) {
  let pulls = 0
  let cancels = 0
  const body = new ReadableStream({
    pull(c) {
      const part = parts[pulls++]
      if (part === undefined) c.close()
      else c.enqueue(typeof part === "string" ? encode(part) : part)
    },
    cancel() { cancels++ },
  }, { highWaterMark: 0 })
  return { res: new Response(body, { status, headers }), state: () => [pulls, cancels, body.locked] }
}

describe("legacy diagnostics", () => {
  const escaped = JSON.stringify({ trace: [query, key] }).replace("合", "\\u5408")
  const cut = encodeURIComponent(query).slice(0, 19).toLowerCase()
  const note = `PRIVATE-9Z ${cut} ${query.slice(0, 8)} ${key.slice(0, 6)} relay.example`
  const wsa = (Code) => ({ Response: { Error: { Code, Message: note } } })
  const volc = (CodeN) => ({ ResponseMetadata: { Error: { CodeN, Message: note } } })
  // Exact assertions also reject fragments that cannot be predicted by a scrubber.
  for (const [vendor, status, body, want, refusal, q = query] of [
    ["deepseek", 500, escaped.slice(0, -1), "500: server error"],
    ["brave", 400, escaped, "400: HTTP error"],
    ["tavily", 400, { detail: { error: note } }, "400: HTTP error"],
    ["firecrawl", 500, { error: { message: note } }, "500: server error"],
    ["searxng", 503, "<html>PRIVATE-9Z A%2b</html>", "503: server error", undefined, "A+"],
    ["exa", 401, { error: `bad key ${note}` }, "401: bad key (turned away)", 401],
    ["you", 402, { message: note }, "402 (out of credit)", 402],
    ["volcengine", 200, volc(10400), "10400 (502: server error)"],
    ["volcengine", 401, volc(10401), "403: 10401 (turned away)", 403],
    ["volcengine", 200, volc(987654321), "502: server error"],
    ["wsa", 200, wsa("RequestLimitExceeded.PRIVATE-9Z"), "429: RequestLimitExceeded (rate limited)", 429],
    ["wsa", 200, wsa("PRIVATE-9Z"), "502: server error"],
    ["wsa", 403, wsa("AuthFailure.SignatureFailure"), "403: AuthFailure.SignatureFailure (turned away)", 403],
    ["volcengine", 500, { responsemetadata: { error: { code: "700429", message: note } } }, "429: 700429 (rate limited)", 429],
  ]) {
    test(`${vendor} ${status} gives only local diagnostics (${want})`, async () => {
      const s = source(vendor)
      const f = async () => new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status, headers: { "retry-after": "PRIVATE-9Z" },
      })
      const direct = await failure(ask(s, f, undefined, q))
      expect(direct.message).toBe(want)
      expect(direct.status).toBe(refusal)
      expect(direct instanceof Refused).toBe(refusal !== undefined)
      expect(direct.retryAfter).toBe(refusal ? "" : undefined)
      resetState()
      const logs = []
      const mixed = await failure(mixSearch({ query: q, sources: [s], fetchImpl: f, log: (e) => logs.push(e) }))
      expect(mixed.message).toBe(`${vendor}: ${want}`)
      expect(mixed.status).toBeUndefined()
      expect(logs[0].asked[0].error).toBe(want)
      expect(logs[0].asked[0].status).toBe(refusal)
      expect(JSON.stringify(logs)).not.toContain("PRIVATE-9Z")
    })
  }

  test("an escaped payload cannot reach the JSONL log, including on partial success", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mix-reply-"))
    try {
      const opts = {
        query, width: 1, log: makeLog(dir),
        fetchImpl: async (url, init) => init.headers.Authorization
          ? new Response(escaped, { status: 500 })
          : new Response('{"organic":[{"link":"https://hit.example/"}]}'),
      }
      const bad = source("deepseek")
      const err = await failure(mixSearch({ ...opts, sources: [bad] }))
      const pages = await mixSearch({ ...opts, sources: [bad, source("serper")] })
      const rows = readFileSync(join(dir, "search-mix.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
      expect(pages[0].url).toBe("https://hit.example/")
      expect(rows.map((row) => row.asked[0].error)).toEqual(["500: server error", "500: server error"])
      expect(err.message).toBe("deepseek: 500: server error")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("free You.com 402 keeps its local hint even if the body changes", async () => {
    const err = await failure(ask(source("you", []), async () => new Response(note, { status: 402 })))
    expect(err.message).toBe("402: Free searches used up for today (out of credit)")
  })

  test("Tavily 432 and 433 keep the one-hour cooldown regardless of the body or Retry-After", async () => {
    for (const status of [432, 433]) {
      const s = source("tavily", [`demo-${status}`])
      const r = streamed([note], status, { "retry-after": "90" })
      const err = await failure(ask(s, async () => r.res))
      expect(err).toBeInstanceOf(Refused)
      expect(err.status).toBe(status)
      expect(err.retryAfter).toBe("90")
      expect(err.message).toBe(`${status} (out of credit)`)
      expect(keysInTurn(s, clock + 3_599_999)).toEqual([])
      expect(keysInTurn(s, clock + 3_600_000)).toEqual(s.keys)
      expect(r.state()).toEqual([0, 1, false])
    }
  })

  test("redirects and errors without a vendor status mapping discard the body unread", async () => {
    for (const [vendor, status] of [["wsa", 302], ["brave", 500], ["deepseek", 429], ["serper", 503], ["parallel", 401]]) {
      const r = streamed([note], status)
      const err = await failure(ask(source(vendor, vendor === "parallel" ? [] : [key]), async () => r.res))
      expect(err.message).toContain(String(status))
      expect(r.state()).toEqual([0, 1, false])
    }
  })

  test("an abort at the headers still rests the first DeepSeek key, never asks the second", async () => {
    const s = source("deepseek", ["demo-one", "demo-two"])
    const c = new AbortController()
    let calls = 0
    const f = async () => {
      calls++
      c.abort()
      return new Response(note, { status: 429, headers: { "retry-after": "120" } })
    }
    expect((await failure(ask(s, f, c.signal))).message).toBe("no answer in time")
    expect(calls).toBe(1)
    expect(keysInTurn(s, clock + 119999)).toEqual([s.keys[1]])
    expect(keysInTurn(s, clock + 120000).sort()).toEqual(s.keys)
  })
})

describe("limits apply to bytes before JSON parsing", () => {
  // All three are valid if the implementation accidentally accepts the extra whitespace.
  const routes = [
    ["deepseek", [key], '{"results":[]}'],
    ["serper", [key], '{"organic":[]}'],
    ["parallel", [], '{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"results":[]}}}'],
  ]
  for (const [vendor, keys, json] of routes) {
    test(`${vendor} accepts exactly 10 MiB without Content-Length`, async () => {
      const r = streamed([json, new Uint8Array(LIMIT - json.length).fill(32)])
      expect(await ask(source(vendor, keys), async () => r.res)).toEqual([])
      expect(r.res.body.locked).toBe(false)
    })

    test(`${vendor} cancels at byte 10 MiB + 1 despite a small header`, async () => {
      const r = streamed([json, new Uint8Array(LIMIT - json.length).fill(32), " ", " "], 200, { "content-length": "1" })
      const s = source(vendor, keys.length ? [key, "demo-spare"] : [])
      let calls = 0
      const err = await failure(ask(s, async () => { calls++; return r.res }))
      expect(err.message).toContain(tooLarge)
      expect(err.status).toBeUndefined()
      expect(calls).toBe(1)
      expect(r.state()).toEqual([3, 1, false])
      expect(keysInTurn(s, clock).sort()).toEqual(keys.length ? [...s.keys].sort() : [""])
    })
  }

  test("an oversized length cancels before reading and mix moves to the next source", async () => {
    const r = streamed(['{"results":[]}'], 200, { "content-length": String(LIMIT + 1) })
    const logs = []
    const pages = await mixSearch({
      sources: [source("tavily"), source("serper")], width: 1, query,
      fetchImpl: async (url, init) => init.headers.Authorization ? r.res : new Response('{"organic":[{"link":"https://hit.example/"}]}'),
      log: (e) => logs.push(e),
    })
    expect(pages[0].url).toBe("https://hit.example/")
    expect(logs[0].asked[0].error).toContain(tooLarge)
    expect(r.state()).toEqual([0, 1, false])
  })

  test("a split UTF-8 code point and BOM decode correctly, bytes count after decompression", async () => {
    const bytes = encode('\ufeff{"results":[{"url":"https://hit.example/","title":"雪🪶"}]}')
    const split = bytes.indexOf(0xf0) + 1
    const r = streamed([bytes.slice(0, 1), bytes.slice(1, split), bytes.slice(split)])
    expect((await ask(source("exa"), async () => r.res))[0].title).toBe("雪🪶")
    const big = streamed([bytes, new Uint8Array(LIMIT + 1 - bytes.length).fill(32)], 200,
      { "content-encoding": "gzip", "content-length": "24" })
    expect((await failure(ask(source("exa"), async () => big.res))).message).toContain(tooLarge)
    expect(big.state()).toEqual([2, 1, false])
  })

  test("an oversized business error cannot hide an HTTP refusal or invent one", async () => {
    for (const status of [429, 500]) {
      resetState()
      const r = streamed([new Uint8Array(LIMIT + 1).fill(32)], status, { "retry-after": "120" })
      const s = source("wsa")
      const err = await failure(ask(s, async () => r.res))
      expect(err.status).toBe(status === 429 ? 429 : undefined)
      expect(err.message).toBe(status === 429 ? "429 (rate limited)" : "500: server error")
      expect(keysInTurn(s, clock + 119999)).toEqual(status === 429 ? [] : [key])
      expect(keysInTurn(s, clock + 120000)).toEqual([key])
      expect(r.state()).toEqual([1, 1, false])
    }
  })

  test("a read error after HTTP 429 preserves cooldown and rotates to the next key", async () => {
    const s = source("volcengine", ["demo-one", "demo-two"])
    let calls = 0
    const f = async () => ++calls === 1
      ? new Response(new ReadableStream({ start(c) { c.error(new Error("PRIVATE-9Z")) } }), { status: 429 })
      : new Response('{"Result":{"WebResults":[]}}')
    expect(await ask(s, f)).toEqual([])
    expect(calls).toBe(2)
    expect(keysInTurn(s, clock)).toEqual([s.keys[1]])
  })

  test("a non-streaming substitute cannot opt out of the byte budget", async () => {
    let reads = 0
    const f = async () => ({ status: 200, text: async () => { reads++; return '{"results":[]}' } })
    expect((await failure(ask(source("brave"), f))).message).toBe("request failed")
    expect(reads).toBe(0)
  })

  test("aborting a pending 200 read discards valid partial JSON and releases the lock", async () => {
    const c = new AbortController()
    let pulls = 0
    let cancelled = false
    const body = new ReadableStream({
      pull(controller) {
        if (++pulls === 1) controller.enqueue(encode('{"organic":[]}'))
        else {
          c.abort()
          if (!cancelled) controller.close()
        }
      },
      cancel() { cancelled = true },
    }, { highWaterMark: 0 })
    const err = await failure(ask(source("serper"), async () => new Response(body), c.signal))
    expect(err.message).toBe("no answer in time")
    expect(cancelled).toBe(true)
    expect(body.locked).toBe(false)
  })

  test("MCP SSE still stops at the matching event and rejects oversized events", async () => {
    const headers = { "content-type": "text/event-stream" }
    const s = source("parallel", [])
    const event = `data: ${routes[2][2]}\n\n`
    const good = streamed([event, "unused"], 200, headers)
    expect(await ask(s, async () => good.res)).toEqual([])
    expect(good.state()).toEqual([1, 1, false])
    const big = streamed([new Uint8Array(LIMIT + 1), event], 200, headers)
    expect((await failure(ask(s, async () => big.res))).message).toContain(tooLarge)
    expect(big.state()).toEqual([1, 1, false])
  })
})
