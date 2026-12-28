import { afterEach, beforeEach, expect, jest, test } from "bun:test"
import { SearchMix } from "../index.js"
import { parseSources } from "../src/config.js"
import { keysInTurn, mixSearch, resetState } from "../src/mix.js"

// Let response streams and promise continuations drain between clock steps.
const nextTurn = setImmediate
const realFetch = globalThis.fetch
const advance = async (ms) => {
  if (ms > 0) jest.advanceTimersByTime(ms)
  await new Promise((resolve) => nextTurn(resolve))
}
beforeEach(() => {
  resetState()
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
  globalThis.fetch = realFetch
  resetState()
})

const query = "synthetic"
const field = ["a", "b", "c", "d", "e"].map((id) => `tavily=demo-${id}@https://${id}.invalid`).join("+")
const sources = parseSources(field)
const hit = () => Response.json({ results: [{ title: "A", url: "https://result.invalid/" }] })
const empty = () => Response.json({ results: [] })
const stalled = () => new Promise(() => {})

// Inspect settlement without waiting indefinitely for a deliberately stuck stub.
function observe(promise) {
  const result = {}
  promise.then((pages) => { result.pages = pages }, (error) => { result.error = error })
  return result
}

test("one budget spans all replacements, even if fetch ignores abort and later returns a refusal", async () => {
  const calls = [], logs = []
  let finish
  const fetchImpl = (url, { signal }) => {
    calls.push({ host: new URL(url).host, signal, at: performance.now() })
    if (calls.length === 1) return hit()
    if (calls.length === 4) return new Promise((resolve) => { finish = resolve })
    return stalled()
  }
  const result = observe(mixSearch({ query, sources, fetchImpl, log: (e) => logs.push(e) }))
  await advance(0)
  await advance(10_000)
  await advance(10_000)
  await advance(4_999)
  expect(calls.map((c) => [c.host, c.at])).toEqual([
    ["a.invalid", 0], ["b.invalid", 0], ["c.invalid", 10_000], ["d.invalid", 20_000],
  ])
  expect(result).toEqual({})
  await advance(1)
  expect(result.pages?.map((p) => p.title)).toEqual(["A"])
  expect(calls.slice(1).every((c) => c.signal.aborted)).toBe(true)
  expect(calls).toHaveLength(4)
  expect(logs).toHaveLength(1)
  expect(logs[0].ms).toBe(25_000)
  expect(logs[0].asked.map((a) => a.error ?? a.pages)).toEqual([
    1, "no answer in time", "no answer in time", "search time limit reached",
  ])
  const snapshot = JSON.stringify(logs)
  finish(new Response(null, { status: 429 }))
  await advance(60_000)
  expect(JSON.stringify(logs)).toBe(snapshot)
  expect(calls).toHaveLength(4)
  for (const source of sources) expect(keysInTurn(source)).toEqual(source.keys)
  expect(jest.getTimerCount()).toBe(0)
})

test("the plugin returns before a simulated 30s host cutoff even with a longer per-source limit", async () => {
  const host = new AbortController()
  const signals = []
  globalThis.fetch = async (_, { signal }) => {
    signals.push(signal)
    return signals.length === 1 ? hit() : stalled()
  }
  const mix = (await SearchMix({}, { perSourceSeconds: 90 })).search.mix
  const timer = setTimeout(() => host.abort(), 30_000)
  const result = observe(mix.execute({ query, key: field }, { abort: host.signal }))
  await advance(0)
  await advance(25_000)
  expect(host.signal.aborted).toBe(false)
  expect(result.pages?.map((p) => p.title)).toEqual(["A"])
  expect(signals).toHaveLength(2)
  expect(signals[1].aborted).toBe(true)
  clearTimeout(timer)
  expect(jest.getTimerCount()).toBe(0)
})

test("a deadline with no pages is a plain error, even if another source returned zero", async () => {
  let calls = 0
  const fetchImpl = () => ++calls === 1 ? empty() : stalled()
  const result = observe(mixSearch({ query, sources, width: 1, perSourceMs: 50_000, fetchImpl }))
  await advance(0)
  await advance(25_000)
  expect(result.error).toBeInstanceOf(Error)
  expect(result.error.message).toBe("tavily: found nothing; tavily#2: search time limit reached")
  expect(result.error.status).toBeUndefined()
  expect(calls).toBe(2)
  expect(keysInTurn(sources[1])).toEqual(sources[1].keys)
})

test("a budget timer firing just before the clock catches up cannot start another request", async () => {
  // On a real Bun host the timeout callback can run just before
  // performance.now() reaches the requested time. Model a 1 ms difference.
  const schedule = globalThis.setTimeout
  const signals = [], logs = []
  const fetchImpl = (_, { signal }) => {
    signals.push(signal)
    return signals.length === 1 ? hit() : stalled()
  }
  let result
  try {
    globalThis.setTimeout = (fn, ms, ...args) => schedule(fn, ms === 25_000 ? 24_999 : ms, ...args)
    result = observe(mixSearch({ query, sources, perSourceMs: 60_000, fetchImpl, log: e => logs.push(e) }))
  } finally {
    globalThis.setTimeout = schedule
  }
  await advance(0)
  await advance(24_999)
  await advance(1)
  expect(signals).toHaveLength(2)
  expect(signals[1].aborted).toBe(true)
  expect(logs[0].asked.map(a => a.error ?? a.pages)).toEqual([1, "search time limit reached"])
  expect(result.pages?.map(p => p.title)).toEqual(["A"])
  expect(jest.getTimerCount()).toBe(0)
})

test("all unfinished slots stop together and a late refusal cannot rotate or rest a key", async () => {
  const pool = parseSources("tavily=one|two@https://a.invalid+anysearch=three|four@https://b.invalid+you")
  const pending = []
  const fetchImpl = (_, { signal }) => new Promise((resolve) => pending.push({ signal, resolve }))
  const result = observe(mixSearch({ query, sources: pool, perSourceMs: 60_000, fetchImpl }))
  await advance(25_000)
  expect(pending).toHaveLength(2)
  expect(result.error?.message).toBe("tavily: search time limit reached; anysearch: search time limit reached")
  expect(result.error.status).toBeUndefined()
  for (const { signal, resolve } of pending) {
    expect(signal.aborted).toBe(true)
    resolve(new Response(null, { status: 401 }))
  }
  await advance(0)
  expect(pending).toHaveLength(2)
  for (const source of pool.slice(0, 2)) expect(keysInTurn(source)).toHaveLength(2)
  expect(jest.getTimerCount()).toBe(0)
})

test("a refusal can rotate a key within a slot but cannot restart its timer", async () => {
  const pool = parseSources("tavily=first|second@https://a.invalid+tavily=third@https://b.invalid")
  const attempts = []
  const fetchImpl = async (url, { signal }) => {
    attempts.push({ host: new URL(url).host, signal })
    if (attempts.length === 1) {
      await new Promise((resolve) => setTimeout(resolve, 8_000))
      return new Response(null, { status: 429 })
    }
    if (attempts.length === 2) return stalled()
    return hit()
  }
  const result = observe(mixSearch({ query, sources: pool, width: 1, fetchImpl }))
  await advance(8_000)
  expect(attempts).toHaveLength(2)
  await advance(2_000)
  expect(attempts.map((a) => a.host)).toEqual(["a.invalid", "a.invalid", "b.invalid"])
  expect(attempts[1].signal.aborted).toBe(true)
  expect(keysInTurn(pool[0])).toEqual(["second"])
  expect(result.pages).toHaveLength(1)
  expect(jest.getTimerCount()).toBe(0)
})

test("host cancellation keeps completed pages locally and does not propagate an abort reason", async () => {
  const host = new AbortController()
  const signals = [], logs = []
  const fetchImpl = (_, { signal }) => {
    signals.push(signal)
    return signals.length === 1 ? hit() : stalled()
  }
  const opts = { query, sources, signal: host.signal, fetchImpl, log: (e) => logs.push(e) }
  const result = observe(mixSearch(opts))
  await advance(0)
  host.abort(new Error("SyntheticAbortDetail"))
  await advance(0)
  expect(result.pages?.map((p) => p.title)).toEqual(["A"])
  expect(signals[1].aborted).toBe(true)
  expect(logs[0].asked[1].error).toBe("search cancelled")
  await expect(mixSearch(opts)).rejects.toThrow("search cancelled")
  expect(JSON.stringify(logs)).not.toContain("SyntheticAbortDetail")
  expect(signals).toHaveLength(2)
  expect(jest.getTimerCount()).toBe(0)
})

test("aborting an in-progress body cancels the reader without waiting for its cleanup", async () => {
  let cancelled = 0
  const fetchImpl = () => new Response(new ReadableStream({
    cancel() { cancelled++; return stalled() },
  }))
  const result = observe(mixSearch({ query, sources, width: 1, perSourceMs: 40_000, fetchImpl }))
  await advance(0)
  await advance(25_000)
  expect(cancelled).toBe(1)
  expect(result.error?.message).toBe("tavily: search time limit reached")
  expect(jest.getTimerCount()).toBe(0)
})

test("success before cutoff preserves merge order, deduplication and the result limit", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("a.invalid")) await new Promise((resolve) => setTimeout(resolve, 9_000))
    const id = new URL(url).host[0]
    return Response.json({ results: [
      { title: id, url: "https://same.invalid" }, { title: id + "2", url: url + "/2" },
    ] })
  }
  const result = observe(mixSearch({ query, sources, count: 2, fetchImpl }))
  await advance(0)
  await advance(9_000)
  expect(result.pages?.map((p) => p.title)).toEqual(["a", "a2"])
  expect(jest.getTimerCount()).toBe(0)
})
