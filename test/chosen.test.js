// Sources chosen on the page (the option "sources") and the keys typed there
// (the option "keys"), and what is left to the key field.

import { beforeEach, describe, expect, test } from "bun:test"
import { SearchMix } from "../index.js"
import { chosenSources, fieldKeys, savedKeys, withKeys } from "../src/chosen.js"
import { ConfigError } from "../src/config.js"
import { resetState, testEach, isTest } from "../src/mix.js"

const realFetch = globalThis.fetch
beforeEach(() => {
  resetState()
  globalThis.fetch = realFetch
})

const page = (url) => JSON.stringify({ results: [{ title: url, url, content: "text" }] })

describe('the option "sources"', () => {
  test("names and entries are read in order, an address kept", () => {
    const { sources, error } = chosenSources({ sources: ["DeepSeek", "you", { api: "searxng", url: "https://searx.example.com/" }] })
    expect(error).toBeUndefined()
    expect(sources.map((s) => [s.id, s.label])).toEqual([["deepseek", "deepseek"], ["you", "you"], ["searxng@https://searx.example.com", "searxng"]])
  })

  test("one API at two addresses is two sources", () => {
    const { sources, error } = chosenSources({ sources: ["tavily", { api: "tavily", url: "https://relay.example.com" }] })
    expect(error).toBeUndefined()
    expect(sources.map((s) => s.label)).toEqual(["tavily", "tavily#2"])
  })

  test("none leaves the key field in charge", () => {
    for (const options of [undefined, {}, { sources: [] }, { sources: "deepseek" }]) expect(chosenSources(options)).toBeUndefined()
  })

  test("what is wrong is said by place, never what was written there", () => {
    const { error } = chosenSources({ sources: ["HiddenValue", { api: "you", url: "ftp://hidden.example" }, "searxng", "you", "you", null] })
    expect(error).toBeInstanceOf(ConfigError)
    expect(error.message).toContain("source 1: unknown search API (one of tavily,")
    expect(error.message).toContain("source 2 (you): its address isn't an http:// or https:// URL")
    expect(error.message).toContain("source 3: searxng needs its address")
    expect(error.message).toContain("source 5: you is there twice")
    expect(error.message).toContain("source 6: unknown search API")
    expect(error.message.toLowerCase()).not.toContain("hidden")
    expect(chosenSources({ sources: ["you"] }).error.message).toContain("at least two")
  })
})

describe("their keys", () => {
  const { sources } = chosenSources({ sources: ["deepseek", "you", "tavily", { api: "tavily", url: "https://relay.example.com" }] })
  const keysOf = (list) => list.map((s) => (s.missingKey ? "missing" : s.keys.join("|")))

  test("one is kept for its API and address together, several split however they were pasted", () => {
    const saved = savedKeys({ keys: { deepseek: " sk-1 ", tavily: "t-1|t-2, t-1", "tavily@https://relay.example.com": "r-1" } })
    expect(keysOf(withKeys(sources, saved))).toEqual(["sk-1", "", "t-1|t-2", "r-1"])
  })

  test("a source moved to another address isn't given the old address's key", () => {
    const moved = chosenSources({ sources: ["you", { api: "deepseek", url: "https://other.example" }] }).sources
    expect(keysOf(withKeys(moved, savedKeys({ keys: { deepseek: "sk-1" } }), fieldKeys("deepseek=sk-2+you")))).toEqual(["", "missing"])
  })

  test("a key for an API that needs none is used", () => {
    expect(keysOf(withKeys(sources, savedKeys({ keys: { you: "y-1" } })))[1]).toBe("y-1")
  })

  test("one typed on the page goes before the key field's, which fills in the rest", () => {
    const field = fieldKeys("deepseek=old-1+you+tavily=old-2|old-3+tavily=old-4@https://relay.example.com/")
    expect(keysOf(withKeys(sources, savedKeys({ keys: { deepseek: "new-1" } }), field))).toEqual(["new-1", "", "old-2|old-3", "old-4"])
  })

  test("what can't be read holds no keys", () => {
    for (const keys of [undefined, null, "sk-1", ["sk-1"], { deepseek: 1 }, { deepseek: ["sk-1"] }, { deepseek: " | " }]) expect(savedKeys({ keys })).toEqual({})
    for (const text of [undefined, "", "sk-1", "nosuch=sk-1+you", "deepseek"]) expect(fieldKeys(text)).toEqual({})
  })
})

describe("the plugin, with sources chosen on the page", () => {
  const reply = (url) => new Response(url.includes("you.com") ? JSON.stringify({ results: { web: [{ url: "https://y.example/", title: "Y" }] } }) : page(`https://${new URL(url).host}/a`))

  test("it is a search API and nothing else: no sign-in, no provider among magpie's", async () => {
    for (const options of [{}, { sources: ["deepseek", "you"] }, { sources: ["deepseek", "you"], keys: { deepseek: "sk-1" } }, { sources: ["you", "parallel"] }]) {
      const hooks = await SearchMix({}, options)
      expect(Object.keys(hooks)).toEqual(["search"])
      expect(hooks.search.mix.auth).toBeUndefined()
    }
  })

  test("the key field is needed only while nothing is chosen", async () => {
    expect((await SearchMix({}, { width: 2 })).search.mix.keyOptional).toBe(false)
    expect((await SearchMix({}, { sources: ["deepseek", "you"] })).search.mix.keyOptional).toBe(true)
  })

  test("each key goes to its own API and address", async () => {
    const seen = []
    globalThis.fetch = async (url, init) => {
      seen.push([new URL(url).host, init.headers.Authorization])
      return reply(url)
    }
    const { search } = await SearchMix({}, { sources: ["deepseek", { api: "tavily", url: "https://relay.example.com" }], keys: { deepseek: "sk-1", "tavily@https://relay.example.com": "r-1", tavily: "t-1" } })
    expect(await search.mix.execute({ query: "q", count: 6 }, {})).toHaveLength(2)
    expect(seen.sort()).toEqual([["api.deepseek.com", "Bearer sk-1"], ["relay.example.com", "Bearer r-1"]])
  })

  test("a key field written before still gives its keys, in the page's order and after the page's own", async () => {
    const seen = []
    globalThis.fetch = async (url, init) => {
      seen.push([new URL(url).host, init.headers.Authorization])
      return reply(url)
    }
    const { search } = await SearchMix({}, { sources: ["tavily", "deepseek", "you"], keys: { deepseek: "sk-new" } })
    await search.mix.execute({ query: "q", count: 6, key: "deepseek=sk-old+you+tavily=t-old" }, {})
    expect(seen.sort()).toEqual([["api.deepseek.com", "Bearer sk-new"], ["api.tavily.com", "Bearer t-old"]])
  })

  test("a source without its key gives its place to the next, and is never asked", async () => {
    const hosts = []
    globalThis.fetch = async (url) => {
      hosts.push(new URL(url).host)
      return reply(url)
    }
    const { search } = await SearchMix({}, { sources: ["deepseek", "tavily", "you"], keys: { tavily: "t-1" } })
    const pages = await search.mix.execute({ query: "q", count: 6, key: "" }, {})
    expect(pages.map((p) => p.url).sort()).toEqual(["https://api.tavily.com/a", "https://y.example/"])
    expect(hosts).not.toContain("api.deepseek.com")
  })

  test("with no key at all it fails saying where to type them, so magpie asks its next API", async () => {
    const { search } = await SearchMix({}, { sources: ["deepseek", "tavily"] })
    await expect(search.mix.execute({ query: "q", count: 6 }, {})).rejects.toThrow("deepseek: needs its key, typed on the Search Mix page; tavily: needs its key")
  })
})

describe("magpie's Test button", () => {
  const src = (vendor, more = {}) => ({ vendor, name: vendor.toUpperCase(), url: "https://api.example.com/" + vendor, keys: ["key-of-" + vendor], label: vendor, ...more })

  test("only the search the Test sends is a test", () => {
    expect(isTest({ query: "magpie", count: 1 })).toBe(true)
    expect(isTest({ query: "magpie", count: 6 })).toBe(false)
    expect(isTest({ query: "magpies", count: 1 })).toBe(false)
  })

  test("it asks every source, past width, and passes when each has a page", async () => {
    const hosts = []
    const fetchImpl = async (url) => {
      hosts.push(new URL(url).pathname.split("/")[1])
      return new Response(page("https://x.example/"))
    }
    const pages = await testEach({ query: "magpie", sources: [src("tavily"), src("deepseek"), src("exa")], fetchImpl })
    expect(pages).toHaveLength(1)
    expect(hosts.sort()).toEqual(["deepseek", "exa", "tavily"])
  })

  test("one that fails is named with why, the others said to have answered, and no key shown", async () => {
    const logs = []
    const fetchImpl = async (url) => {
      if (url.includes("/deepseek")) return new Response("key-of-deepseek is wrong", { status: 401 })
      if (url.includes("/exa")) return new Response('{"results":[]}')
      return new Response(page("https://x.example/"))
    }
    const e = await testEach({ query: "magpie", sources: [src("tavily"), src("deepseek"), src("exa"), src("brave", { keys: [], missingKey: true }), src("tavily", { label: "tavily#2" })], fetchImpl, log: (x) => logs.push(x) }).catch((x) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e.status).toBeUndefined()
    expect(e.message).toBe("✗ DEEPSEEK: 401 (turned away) · ✗ EXA: found nothing · ✗ BRAVE: needs its key, typed on the Search Mix page · ✓ TAVILY · ✓ TAVILY#2")
    expect(logs).toMatchObject([{ test: true, merged: 1 }])
    expect(JSON.stringify(logs)).not.toContain("key-of")
  })

  test("the key field's sources are tested the same way", async () => {
    globalThis.fetch = async (url) => (url.includes("deepseek") ? new Response("", { status: 429 }) : new Response(page("https://x.example/")))
    const { search } = await SearchMix({}, {})
    await expect(search.mix.execute({ query: "magpie", count: 1, key: "deepseek=key-aa+tavily=key-bb" }, {})).rejects.toThrow("✗ DeepSeek: 429 (rate limited) · ✓ Tavily")
    expect(await search.mix.execute({ query: "magpie", count: 2, key: "deepseek=key-aa+tavily=key-bb" }, {})).toHaveLength(1)
  })
})
