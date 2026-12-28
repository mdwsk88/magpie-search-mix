// Sources chosen on the page (the option "sources") and their keys, typed in
// magpie's sign-in. The sign-in is run as magpie's plugin host runs it:
// prompts whose condition holds, in order, then authorize with the answers.

import { beforeEach, describe, expect, test } from "bun:test"
import { SearchMix } from "../index.js"
import { PROVIDER, chosenSources, keysSignIn, readKeys, withKeys } from "../src/chosen.js"
import { ConfigError } from "../src/config.js"
import { resetState, testEach, isTest } from "../src/mix.js"

const realFetch = globalThis.fetch
beforeEach(() => {
  resetState()
  globalThis.fetch = realFetch
})

// signIn answers the prompts magpie would show, in its order
async function signIn(hooks, typed, ctx) {
  const method = hooks.auth.methods[0]
  const answers = {}
  const asked = []
  for (const p of method.prompts) {
    if (!p.condition(answers)) continue
    asked.push(p)
    answers[p.key] = typed[p.key] ?? ""
  }
  return { asked, result: await method.authorize(answers, ctx) }
}

const page = (url) => JSON.stringify({ results: [{ title: url, url, content: "text" }] })

describe('the option "sources"', () => {
  test("names and entries are read in order, an address and a wanted key kept", () => {
    const { sources, error } = chosenSources({ sources: ["DeepSeek", "you", { api: "searxng", url: "https://searx.example.com/" }, { api: "parallel", key: true }] })
    expect(error).toBeUndefined()
    expect(sources.map((s) => [s.id, s.label, s.needsKey])).toEqual([
      ["deepseek", "deepseek", true],
      ["you", "you", false],
      ["searxng@https://searx.example.com", "searxng", false],
      ["parallel", "parallel", true],
    ])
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

describe("the keys, typed in magpie's sign-in", () => {
  const { sources } = chosenSources({ sources: ["deepseek", "you", "tavily", { api: "tavily", url: "https://relay.example.com" }] })
  const signInOf = () => keysSignIn(sources)

  test("only sources that need a key are asked, one at a time, unseen", async () => {
    const { asked, result } = await signIn(signInOf(), { deepseek: "sk-1", tavily: "t-1 | t-2", "tavily@https://relay.example.com": "r-1" })
    expect(asked.map((p) => p.key)).toEqual(["deepseek", "tavily", "tavily@https://relay.example.com"])
    expect(asked.every((p) => p.type === "password")).toBe(true)
    expect(asked[0].messages.zh).toBe("1/3 · DeepSeek 的密钥。以前填过的可以留空")
    expect(asked[2].message).toContain("Tavily (relay.example.com)")
    expect(result.type).toBe("success")
    expect(readKeys(result.key)).toEqual({ deepseek: ["sk-1"], tavily: ["t-1", "t-2"], "tavily@https://relay.example.com": ["r-1"] })
  })

  test("the account is named for its sources, never by a key", async () => {
    const { result } = await signIn(signInOf(), { deepseek: "secret-tail-9999" }, { account: { key: "{}" } })
    expect(result.metadata).toEqual({ email: "DeepSeek · ✗ Tavily · ✗ Tavily" })
    expect(JSON.stringify(result.metadata)).not.toContain("9999")
  })

  test("a whole key field pasted once answers for every source", async () => {
    const { asked, result } = await signIn(signInOf(), { deepseek: "deepseek=sk-1+you+tavily=t-1|t-2+tavily=r-1@https://relay.example.com/" })
    expect(asked.map((p) => p.key)).toEqual(["deepseek"])
    expect(readKeys(result.key)).toEqual({ deepseek: ["sk-1"], tavily: ["t-1", "t-2"], "tavily@https://relay.example.com": ["r-1"] })
  })

  test('a key with "+" or "=" in it is a key', async () => {
    const { result } = await signIn(signInOf(), { deepseek: "a+b=c==", tavily: "t", "tavily@https://relay.example.com": "r" })
    expect(readKeys(result.key).deepseek).toEqual(["a+b=c=="])
  })

  test("a key left empty is kept from the account magpie listed", async () => {
    const hooks = signInOf()
    const saved = JSON.stringify({ deepseek: ["sk-1"], tavily: ["t-1"], "tavily@https://relay.example.com": ["r-1"] })
    await hooks.provider.models({}, { auth: { type: "api", key: saved } })
    const { result } = await signIn(hooks, { tavily: "t-new" })
    expect(readKeys(result.key)).toEqual({ deepseek: ["sk-1"], tavily: ["t-new"], "tavily@https://relay.example.com": ["r-1"] })
  })

  test("a key left empty is refused when the saved account can't be seen, so none is lost", async () => {
    const { result } = await signIn(signInOf(), { tavily: "t-new" })
    expect(result.type).toBe("failed")
    expect(result.error).toContain("type them all: DeepSeek, Tavily, Tavily")
    expect(result.error).not.toContain("t-new")
  })

  test("no key at all is refused", async () => {
    const hooks = signInOf()
    await hooks.provider.models({}, {})
    expect((await signIn(hooks, {})).result).toEqual({ type: "failed", error: "no key was typed for DeepSeek, Tavily, Tavily · 没有填写密钥" })
  })

  test("with nothing to ask for, it says why and asks nothing", async () => {
    for (const [hooks, why] of [[keysSignIn(), "choose the sources on the Search Mix page first"], [keysSignIn(chosenSources({ sources: ["you", "parallel"] }).sources), "none of the sources needs a key"]]) {
      // as magpie's host tells a way that asks its own key from one it asks for
      expect(hooks.auth.methods[0].prompts.some((p) => p.type === "password")).toBe(true)
      const { asked, result } = await signIn(hooks, {})
      expect(asked).toEqual([])
      expect(result.error).toContain(why)
    }
  })

  test("a source moved to another address isn't given the old address's key", () => {
    const moved = chosenSources({ sources: ["you", { api: "deepseek", url: "https://other.example" }] }).sources
    expect(withKeys(moved, { deepseek: ["sk-1"] })[1]).toMatchObject({ keys: [], missingKey: true })
  })

  test("an account it can't read has no keys", () => {
    for (const text of [undefined, "", "not json", "[]", "null", '{"deepseek":"sk"}', '{"deepseek":[]}', '{"deepseek":[1]}']) expect(readKeys(text)).toEqual({})
  })
})

describe("the plugin, with sources chosen on the page", () => {
  const asking = (sources, options = {}) => SearchMix({}, { sources, ...options })
  const account = (keys) => ({ getAuth: async () => ({ type: "api", key: JSON.stringify(keys) }) })

  test("a search asks for the sign-in only when a source needs a key; the sign-in itself is always there", async () => {
    const keyed = await asking(["deepseek", "you"])
    expect(keyed.search.mix.auth).toBe(PROVIDER)
    expect(keyed.auth.provider).toBe(PROVIDER)
    const free = await asking(["you", "parallel"])
    expect(free.search.mix.auth).toBeUndefined()
    expect(free.search.mix.keyOptional).toBe(true)
    expect(free.auth.provider).toBe(PROVIDER)
    const field = await SearchMix({}, { width: 2 })
    expect(field.search.mix.keyOptional).toBe(false)
    expect(field.search.mix.auth).toBeUndefined()
    expect(field.auth.provider).toBe(PROVIDER)
  })

  test("each key goes to its own API and address", async () => {
    const seen = []
    globalThis.fetch = async (url, init) => {
      seen.push([new URL(url).host, init.headers.Authorization])
      return new Response(page(`https://${new URL(url).host}/a`))
    }
    const { search } = await asking(["deepseek", { api: "tavily", url: "https://relay.example.com" }])
    const pages = await search.mix.execute({ query: "q", count: 6 }, account({ deepseek: ["sk-1"], "tavily@https://relay.example.com": ["r-1"] }))
    expect(pages).toHaveLength(2)
    expect(seen).toEqual([["api.deepseek.com", "Bearer sk-1"], ["relay.example.com", "Bearer r-1"]])
  })

  test("a source whose key isn't saved gives its place to the next, and is never asked", async () => {
    const hosts = []
    globalThis.fetch = async (url) => {
      hosts.push(new URL(url).host)
      return new Response(url.includes("you.com") ? JSON.stringify({ results: { web: [{ url: "https://y.example/", title: "Y" }] } }) : page("https://t.example/"))
    }
    const { search } = await asking(["deepseek", "tavily", "you"])
    const pages = await search.mix.execute({ query: "q", count: 6 }, account({ tavily: ["t-1"] }))
    expect(pages.map((p) => p.url).sort()).toEqual(["https://t.example/", "https://y.example/"])
    expect(hosts).not.toContain("api.deepseek.com")
  })

  test("a magpie without sign-in for searches is told what to do", async () => {
    const { search } = await asking(["deepseek", "you"])
    await expect(search.mix.execute({ query: "q", count: 6, key: "" }, {})).rejects.toThrow("too old for keys typed in its sign-in")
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
    expect(e.message).toBe("✗ DEEPSEEK: 401 (turned away) · ✗ EXA: found nothing · ✗ BRAVE: its key isn't saved in magpie yet · ✓ TAVILY · ✓ TAVILY#2")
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
