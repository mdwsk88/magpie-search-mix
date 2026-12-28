import { describe, expect, test } from "bun:test"
import { ConfigError, parseSources } from "../src/config.js"

describe("the key field", () => {
  test("reads sources in their order, joined by +", () => {
    const got = parseSources("deepseek=sk-1+you+tavily=tvly-a|tvly-b+searxng@https://searx.example.com/")
    expect(got.map((s) => s.vendor)).toEqual(["deepseek", "you", "tavily", "searxng"])
    expect(got[0].keys).toEqual(["sk-1"])
    expect(got[1].keys).toEqual([])
    expect(got[2].keys).toEqual(["tvly-a", "tvly-b"])
    expect(got[3].url).toBe("https://searx.example.com")
    expect(got[2].name).toBe("Tavily")
  })

  test("a key may hold '=' and an address may follow it", () => {
    const [s] = parseSources("tavily=abc==@https://relay.example/tavily")
    expect(s.keys).toEqual(["abc=="])
    expect(s.url).toBe("https://relay.example/tavily")
  })

  test("the same API twice is two sources, told apart", () => {
    const got = parseSources("searxng@https://a.example+searxng@https://b.example")
    expect(got.map((s) => s.label)).toEqual(["searxng", "searxng#2"])
  })

  test("API names are read in any case", () => {
    expect(parseSources("YOU")[0].vendor).toBe("you")
  })

  test("says what is wrong, by place, never a key", () => {
    let err
    try {
      parseSources("bing=k1+tavily+searxng+you@ftp://x.example+deepseek=sk-secret@https://x.example/?a=1")
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.status).toBeUndefined()
    expect(err.message).toContain("source 1: unknown search API (one of tavily, brave,")
    expect(err.message).not.toContain("bing")
    expect(err.message).toContain("source 2: tavily needs its key")
    expect(err.message).toContain("source 3: searxng needs its address")
    expect(err.message).toContain("source 4 (you): its address isn't an http:// or https:// URL")
    expect(err.message).toContain("source 5 (deepseek): give its base URL alone")
    expect(err.message).not.toContain("sk-secret")
    expect(err.message).not.toContain("k1")
  })

  test("an empty field says how to write one", () => {
    expect(() => parseSources("  ")).toThrow(/join sources with "\+"/)
  })

  test("only known API names can reach diagnostics, even after a split or a reversed assignment", () => {
    for (const [input, at] of [
      ["HiddenValue-42", 1],
      ["you+HiddenValue-42=tavily", 2],
      ["tavily=partOne+HiddenValue-42+you", 2],
      ["you+constructor=value", 2],
    ]) {
      let error
      try { parseSources(input) } catch (e) { error = e }
      expect(error).toBeInstanceOf(ConfigError)
      expect(error.message).toContain(`source ${at}: unknown search API`)
      expect(error.message.toLowerCase()).not.toMatch(/hiddenvalue|partone|constructor/)
      expect(error.status).toBeUndefined()
    }
  })

  test("empty + segments and separator-only input are configuration errors with positions", () => {
    for (const [input, at] of [["+", 1], [";,", 1], ["+you", 1], ["you+", 2], ["you+ +parallel", 2]]) {
      expect(() => parseSources(input)).toThrow(`source ${at}: empty source`)
    }
  })

  test("a legacy list keeps its order, key pools, duplicate gateways and optional keys", () => {
    const old = "You + TAVILY=first==|second@https://a.example/v1/ + tavily=third@https://b.example/ ; you, parallel"
    expect(parseSources(old).map(({ label, url, keys }) => [label, url, keys])).toEqual([
      ["you", "", []],
      ["tavily", "https://a.example/v1", ["first==", "second"]],
      ["tavily#2", "https://b.example", ["third"]],
      ["you#2", "", []],
      ["parallel", "", []],
    ])
  })

  test("spaces, semicolons and commas are read as + too (scripts/try.js); in magpie they never reach it", () => {
    expect(parseSources("you tavily=k;brave=b,exa=e").map((s) => s.vendor)).toEqual(["you", "tavily", "brave", "exa"])
  })
})

describe("the APIs that take their own request", () => {
  test("they are written by their plain ids: a hyphen kept, a key left out where it is optional", () => {
    const got = parseSources("anysearch+keenable+moonshot-cn=mk-1+zai=z-1+search1api=s1-1@https://relay.example")
    expect(got.map((s) => s.vendor)).toEqual(["anysearch", "keenable", "moonshot-cn", "zai", "search1api"])
    expect(got.map((s) => s.keys)).toEqual([[], [], ["mk-1"], ["z-1"], ["s1-1"]])
    expect(got[4].url).toBe("https://relay.example")
    expect(got[0].name).toBe("AnySearch")
    expect(got[2].name).toBe("Moonshot CN")
  })

  test("one that needs its key says so, by its plain id", () => {
    let err
    try {
      parseSources("bocha+search1api")
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.message).toContain("source 1: bocha needs its key")
    expect(err.message).toContain("source 2: search1api needs its key")
  })

  test("an address may follow several keys of one that takes its own request", () => {
    const [s] = parseSources("search1api=sk-1|sk-2@https://relay.example/s1")
    expect(s.keys).toEqual(["sk-1", "sk-2"])
    expect(s.url).toBe("https://relay.example/s1")
  })
})

describe("the MCP and mixed sources", () => {
  test("their ids are read as written, a hyphen kept, a key left out where it is optional", () => {
    const got = parseSources("parallel+tinyfish+zai-coding=zc-1|zc-2+zhipu-coding=zp-1@https://relay.example/mcp")
    expect(got.map((s) => s.vendor)).toEqual(["parallel", "tinyfish", "zai-coding", "zhipu-coding"])
    expect(got.map((s) => s.keys)).toEqual([[], [], ["zc-1", "zc-2"], ["zp-1"]])
    expect(got[3].url).toBe("https://relay.example/mcp")
    expect(got.map((s) => s.name)).toEqual(["Parallel", "TinyFish", "Z.ai Coding Plan", "Zhipu Coding Plan"])
  })

  test("the coding plans say they need their key, by their plain id", () => {
    let err
    try {
      parseSources("parallel+tinyfish+zai-coding+zhipu-coding")
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.message).toContain("source 3: zai-coding needs its key")
    expect(err.message).toContain("source 4: zhipu-coding needs its key")
    expect(err.message).not.toContain("source 1: parallel needs its key")
    expect(err.message).not.toContain("source 2: tinyfish needs its key")
  })

  test("an address may follow the coding plan's key", () => {
    const [s] = parseSources("zai-coding=zc-key-1234@https://relay.example/zai/mcp")
    expect(s.keys).toEqual(["zc-key-1234"])
    expect(s.url).toBe("https://relay.example/zai/mcp")
  })
})
