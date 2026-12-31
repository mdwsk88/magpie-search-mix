// What a search does with a source that keeps failing: a free search with its
// allowance used up, an API that is down. The others take its place without
// waiting for it, and it has its place back once it answers.

import { beforeEach, describe, expect, test } from "bun:test"
import { askSource, keysInTurn, mixSearch, resetState, testEach } from "../src/mix.js"

const S = (vendor, keys = []) => ({ vendor, name: vendor, keys, url: "", label: vendor })
const [K, P, T, A] = ["keenable", "parallel", "tinyfish", "anysearch"].map((v) => S(v))
const FREE = [K, P, T, A]

const MIN = 60_000
let clock
const now = () => clock
beforeEach(() => {
  resetState()
  clock = 1_000_000_000_000
})

// each source answers one page of its own name, unless how says otherwise:
// a status it refuses with, "hangs", "breaks" (the request fails) or "nothing"
function web(how = {}) {
  const asked = []
  const fetchImpl = async (url, { signal }) => {
    const v = url.includes("keenable") ? "keenable" : url.includes("parallel") ? "parallel" : url.includes("tinyfish") ? "tinyfish" : "anysearch"
    asked.push(v)
    const h = how[v]
    if (h === "hangs") return new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted"))))
    if (h === "breaks") throw new Error("ECONNRESET")
    if (h) if (h !== "nothing") return new Response("no", { status: h })
    const results = h ? [] : [{ title: v, url: `https://${v}.example/`, snippet: "s", content: "c", excerpts: ["e"] }]
    return Response.json(v === "anysearch" ? { code: 0, data: { results } } : v === "keenable" ? { results } : { jsonrpc: "2.0", id: 1, result: { structuredContent: { results } } })
  }
  const search = async (sources = FREE, more = {}) => {
    asked.length = 0
    const pages = await mixSearch({ query: "zz", sources, fetchImpl, now, perSourceMs: 20, ...more }).catch((e) => e)
    return { asked: [...asked], got: Array.isArray(pages) ? pages.map((p) => p.title) : pages.message }
  }
  return { how, fetchImpl, search }
}

describe("one whose free searches are used up", () => {
  test("leaves its place to the next, which then takes it without waiting", async () => {
    const { search } = web({ keenable: 429 })
    // the search that finds out asks it first
    expect(await search()).toEqual({ asked: ["keenable", "parallel", "tinyfish"], got: ["parallel", "tinyfish"] })
    for (let i = 0; i < 3; i++) expect(await search()).toEqual({ asked: ["parallel", "tinyfish"], got: ["parallel", "tinyfish"] })
  })

  test("is tried again after 1, 2, 4… minutes, an hour at most", async () => {
    const { search } = web({ keenable: 429 })
    const tried = []
    const start = clock
    for (; clock < start + 6 * 60 * MIN; clock += MIN / 2) if ((await search()).asked.includes("keenable")) tried.push((clock - start) / MIN)
    expect(tried).toEqual([0, 1, 3, 7, 15, 31, 63, 123, 183, 243, 303])
  })

  test("has its place back as soon as it answers, as if nothing had been", async () => {
    const { how, search } = web({ keenable: 429 })
    await search()
    clock += MIN
    await search() // refused twice: 2 minutes now
    how.keenable = undefined
    clock += MIN
    expect((await search()).asked).toEqual(["parallel", "tinyfish"])
    clock += MIN
    expect(await search()).toEqual({ asked: ["keenable", "parallel"], got: ["keenable", "parallel"] })
    how.keenable = 429
    await search()
    clock += MIN // a first refusal again: a minute
    expect((await search()).asked[0]).toBe("keenable")
  })

  test("is asked beside the others once its rest is over when nobody can take its place", async () => {
    const { search } = web({ keenable: 429 })
    for (let i = 0; i < 4; i++) {
      const { asked, got } = await search([K, P])
      expect([asked.sort(), got]).toEqual([["keenable", "parallel"], ["parallel"]])
      expect((await search([K, P])).asked).toEqual(["parallel"]) // resting
      clock += MIN
    }
  })

  test("a relay down the list: the free ones used up one by one, the last still answers", async () => {
    const { how, search } = web()
    const got = [(await search()).got]
    for (const v of ["keenable", "parallel", "tinyfish"]) {
      how[v] = v === "parallel" ? 402 : 429
      await search()
      got.push((await search()).got)
    }
    expect(got).toEqual([["keenable", "parallel"], ["parallel", "tinyfish"], ["tinyfish", "anysearch"], ["anysearch"]])
  })

  test("searches asked side by side that it refuses together count once", async () => {
    const { search } = web({ keenable: 429 })
    let t = clock
    const ticking = () => t++ // no two at the same moment
    await Promise.all(Array.from({ length: 5 }, () => search(FREE, { now: ticking })))
    clock = t + MIN
    expect((await search()).asked[0]).toBe("keenable")
  })

  test("a key refused again is asked after the source's others", async () => {
    const refuse = async () => new Response("", { status: 429 })
    for (let i = 0; i < 2; i++) {
      await askSource(S("anysearch", ["as-one"]), "zz", 1, undefined, refuse, now).catch(() => {})
      clock += MIN
    }
    // refused twice, its rest over: still behind the other, whoever's turn it is
    const two = S("anysearch", ["as-one", "as-two"])
    expect([keysInTurn(two, clock), keysInTurn(two, clock)]).toEqual([["as-two", "as-one"], ["as-two", "as-one"]])
    clock += MIN
    expect([keysInTurn(two, clock), keysInTurn(two, clock)]).toEqual([["as-one", "as-two"], ["as-two", "as-one"]])
  })
})

describe("one that is down", () => {
  for (const how of ["hangs", "breaks", 500]) {
    test(`${how}: from the second time in a row it is left out, so the searches after don't wait for it`, async () => {
      const { search } = web({ keenable: how })
      for (let i = 0; i < 2; i++) expect(await search()).toEqual({ asked: ["keenable", "parallel", "tinyfish"], got: ["parallel", "tinyfish"] })
      expect(await search()).toEqual({ asked: ["parallel", "tinyfish"], got: ["parallel", "tinyfish"] })
      expect(await search([K, P])).toEqual({ asked: ["parallel"], got: ["parallel"] })
    })
  }

  test("is tried again after 1, 2, 4 and 8 minutes, then every 10", async () => {
    const { search } = web({ keenable: "breaks" })
    await search()
    const tried = []
    const start = clock
    for (; clock < start + 40 * MIN; clock += MIN / 2) if ((await search()).asked.includes("keenable")) tried.push((clock - start) / MIN)
    expect(tried).toEqual([0, 1, 3, 7, 15, 25, 35])
  })

  test("one failure alone changes nothing, and an answer between two starts the count again", async () => {
    const { how, search } = web({ keenable: "breaks" })
    await search()
    how.keenable = undefined
    expect((await search()).got).toEqual(["keenable", "parallel"])
    how.keenable = "breaks"
    await search()
    how.keenable = undefined
    expect((await search()).got).toEqual(["keenable", "parallel"])
  })

  test("is still asked when the others found nothing", async () => {
    const { how, search } = web({ keenable: "breaks" })
    for (let i = 0; i < 2; i++) await search()
    Object.assign(how, { keenable: undefined, parallel: "nothing", tinyfish: 500, anysearch: 402 })
    expect(await search()).toEqual({ asked: ["parallel", "tinyfish", "anysearch", "keenable"], got: ["keenable"] })
  })

  test("with all of them down, all are asked, and the first ones answer once the network is back", async () => {
    const { how, search } = web(Object.fromEntries(FREE.map((s) => [s.vendor, "breaks"])))
    for (let i = 0; i < 3; i++) {
      const { asked, got } = await search()
      expect(asked).toEqual(FREE.map((s) => s.vendor))
      expect(got).toBe("keenable: request failed; parallel: request failed; tinyfish: request failed; anysearch: request failed")
    }
    for (const s of FREE) how[s.vendor] = undefined
    expect(await search()).toEqual({ asked: ["keenable", "parallel"], got: ["keenable", "parallel"] })
  })

  test("a search given up says nothing of the sources it was asking", async () => {
    const { search } = web({ keenable: "hangs", parallel: "hangs" })
    for (let i = 0; i < 3; i++) {
      const { asked } = await search(FREE, { signal: AbortSignal.timeout(5), perSourceMs: 1000 })
      expect(asked).toEqual(["keenable", "parallel"])
    }
  })
})

test("drawn at random, those that keep failing are still drawn last", async () => {
  const { search } = web({ keenable: 429, parallel: "breaks" })
  const random = { order: "random", width: 1 }
  await search([K])
  for (let i = 0; i < 2; i++) await search([P])
  for (let i = 0; i < 20; i++) expect(["tinyfish", "anysearch"]).toContain((await search(FREE, random)).asked[0])
})

test("magpie's Test asks each of them wherever it stands, and an answer there gives its place back", async () => {
  const { how, fetchImpl, search } = web({ keenable: "breaks" })
  for (let i = 0; i < 3; i++) await search()
  const press = () => testEach({ query: "magpie", sources: [K, P], fetchImpl, now }).then(() => "all answer", (e) => e.message)
  expect(await press()).toBe("✗ keenable: request failed · ✓ parallel")
  how.keenable = undefined
  expect(await press()).toBe("all answer")
  expect((await search()).got).toEqual(["keenable", "parallel"])
})

test("the log names those it passed over, by source and nothing else", async () => {
  const { search } = web({ keenable: 429, tinyfish: "breaks" })
  const lines = []
  const log = (e) => lines.push(e)
  for (let i = 0; i < 3; i++) await search(FREE, { log })
  expect(lines.map((l) => l.stoodBack)).toEqual([undefined, ["keenable"], ["keenable", "tinyfish"]])
  expect(lines[2].asked.map((a) => a.source).sort()).toEqual(["anysearch", "parallel"])
})
