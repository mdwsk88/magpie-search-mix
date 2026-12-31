import { afterEach, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { chosenSources } from "../src/chosen.js"
import { ConfigError, parseSources } from "../src/config.js"
import { resetState } from "../src/mix.js"
import { VENDORS, VERSION } from "../src/vendors.js"

const root = join(import.meta.dir, "..")
const realFetch = globalThis.fetch
const realRandom = Math.random
afterEach(() => {
  globalThis.fetch = realFetch
  Math.random = realRandom
  resetState()
})

test("the entry exports one function, the plugin: magpie calls every function it exports", async () => {
  const mod = await import("../index.js")
  expect(Object.values(mod).filter((v) => typeof v === "function").length).toBe(1)
})

test("its search API is named magpie-search-mix and is added with nothing typed, set up or not: its keys are its page's", async () => {
  const { SearchMix } = await import("../index.js")
  for (const options of [undefined, {}, { width: 2 }, { sources: ["deepseek", "you"] }, { sources: ["nosuch"] }]) {
    const mix = (await SearchMix({}, options)).search.mix
    expect(mix.name).toBe("magpie-search-mix")
    // magpie shows no key box for it (0.1.8089); an older one reads keyOptional
    expect(mix.key).toBe(false)
    expect(mix.keyOptional).toBe(true)
    // magpie shows it as "Get a key"
    expect(mix.keysURL).toBeUndefined()
  }
})

test("added before anything is picked, it asks nobody and says where to pick", async () => {
  const { SearchMix } = await import("../index.js")
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("unexpected request") }
  for (const options of [{}, { sources: [] }, { keys: { you: "y-1" } }]) {
    const mix = (await SearchMix({}, options)).search.mix
    // a search, and the one magpie's Test sends
    for (const request of [{ query: "q", count: 6 }, { query: "q", count: 6, key: "" }, { query: "q", count: 6, key: "  " }, { query: "magpie", count: 1, key: "" }]) {
      const e = await mix.execute(request, {}).catch((reason) => reason)
      expect(e).toBeInstanceOf(ConfigError)
      expect(e.message).toBe("no sources yet: pick two or more on the Search Mix page (混合搜索) in magpie's sidebar, then save")
      expect(e.status).toBeUndefined()
    }
  }
  expect(calls).toBe(0)
  // by the names the page has in magpie's sidebar
  const { title, titles } = pkg.magpie.page
  expect([title, titles.zh]).toEqual(["Search Mix", "混合搜索"])
})

test("a search reads its sources from the key field it is handed", async () => {
  const { SearchMix } = await import("../index.js")
  const mix = (await SearchMix({}, { width: 2 })).search.mix
  const asked = []
  globalThis.fetch = async (url, init) => {
    asked.push(url)
    if (url.includes("deepseek")) return new Response(JSON.stringify({ results: [{ title: "D1", url: "https://d.example/1" }, { title: "D2", url: "https://d.example/2" }] }))
    return new Response(JSON.stringify({ results: { web: [{ title: "Y1", url: "https://y.example/1" }, { title: "Y2", url: "https://y.example/2" }] } }))
  }
  const got = await mix.execute({ query: "q", count: 6, key: "deepseek=sk-z+you", url: "" }, { abort: AbortSignal.timeout(5000) })
  expect(got.map((p) => p.title)).toEqual(["D1", "Y1", "D2", "Y2"])
  expect(asked.length).toBe(2)
})

test('{"width": 1, "order": "random"} asks one source at random for each search; without "order" they are asked as listed', async () => {
  const { SearchMix } = await import("../index.js")
  const asked = []
  globalThis.fetch = async (url) => {
    const d = url.includes("deepseek")
    asked.push(d ? "deepseek" : "you")
    return new Response(JSON.stringify(d ? { results: [{ title: "D1", url: "https://d.example/1" }] } : { results: { web: [{ title: "Y1", url: "https://y.example/1" }] } }))
  }
  const search = async (options) => (await SearchMix({}, options)).search.mix.execute({ query: "q", count: 6, key: "deepseek=sk-z+you" }, { abort: AbortSignal.timeout(5000) })
  // shuffled with 0, [deepseek, you] comes out [you, deepseek]; with 0.9 it stays
  Math.random = () => 0
  await search({ width: 1 })
  await search({ width: 1, order: "random" })
  Math.random = () => 0.9
  await search({ width: 1, order: "random" })
  expect(asked).toEqual(["deepseek", "you", "deepseek"])
})

test("a key field that can't be read is a plain error: magpie asks its next search API and doesn't rest the field", async () => {
  const { SearchMix } = await import("../index.js")
  const mix = (await SearchMix({}, {})).search.mix
  const err = await mix.execute({ query: "q", count: 6, key: "bing=k" }, { abort: AbortSignal.timeout(5000) }).catch((e) => e)
  expect(err).toBeInstanceOf(ConfigError)
  expect(err.status).toBeUndefined()
})

// magpie's own split of a key field (provider.SearchAPI.Keys): each part is
// one key, handed to the plugin one per search
const magpieKeys = (field) => field.split(/[,; \t\n\r]+/).filter(Boolean)

test("sources split by a space reach it one at a time in magpie: it says so instead of searching with one", async () => {
  const { SearchMix } = await import("../index.js")
  const mix = (await SearchMix({}, {})).search.mix
  const parts = magpieKeys("you tavily=tvly-k")
  expect(parts).toEqual(["you", "tavily=tvly-k"])
  for (const key of parts) {
    const err = await mix.execute({ query: "q", count: 6, key }, { abort: AbortSignal.timeout(5000) }).catch((e) => e)
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.message).toContain('join sources with "+"')
    expect(err.message).not.toContain("tvly-k")
  }
  expect(magpieKeys("you+tavily=tvly-k")).toEqual(["you+tavily=tvly-k"])
})

test("it reads no file of magpie's: its sources and keys come only from its key field", () => {
  const files = ["index.js", ...readdirSync(join(root, "src")).map((f) => join("src", f))]
  for (const f of files) {
    const s = readFileSync(join(root, f), "utf8")
    expect(s).not.toContain("providers.json")
    expect(s).not.toContain("readFile")
    expect(s).not.toContain(".config/magpie")
  }
})

test("invalid fields stop before fetch and give safe guidance, including for a single source", async () => {
  const { SearchMix } = await import("../index.js")
  const mix = (await SearchMix({})).search.mix
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("unexpected request") }
  for (const key of [";;", "you", "you++parallel", "HiddenProbe", "you+HiddenProbe%2Fdata",
    "you+HiddenProbe=tavily", "tavily=HiddenProbe+HiddenTail", "you@ftp://HiddenProbe.invalid",
    "tavily=HiddenProbe@https://relay.invalid/?x=HiddenTail+you", "you+brave"]) {
    const e = await mix.execute({ query: "SyntheticProbe", key }).catch((reason) => reason)
    expect(e).toBeInstanceOf(ConfigError)
    expect(e.message).not.toMatch(/hidden|synthetic|%2f|relay\.invalid/i)
    expect(e.message).toContain('join sources with "+"')
    expect(e.message).toContain("commas")
    expect(e.status).toBeUndefined()
  }
  expect(calls).toBe(0)
})

test("its version is the package's", () => {
  expect(VERSION).toBe(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version)
})

// How wide a text is on its plugin card in magpie, in Chinese characters, as
// measured on the card in issue #3's screenshot: a line holds 25 Chinese
// characters; a small Latin letter is 0.5 of one, a space 0.3, a capital,
// digit or mark 0.65. The card shows two lines of the summary, then "…".
const cardWidth = (text) => [...text].reduce((w, c) => w + (c.codePointAt(0) >= 0x2e80 ? 1 : c === " " ? 0.3 : c >= "a" && c <= "z" ? 0.5 : 0.65), 0)
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

// The options a README's Options section lists in its table, by name.
const optionsListed = (readme, heading) => {
  const section = readFileSync(join(root, readme), "utf8").split(/^## /m).find((s) => s.startsWith(heading + "\n")) ?? ""
  return [...section.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1])
}

test("every option its READMEs list is one magpie shows in its options", () => {
  for (const [readme, heading] of [["README.md", "Options"], ["README.zh-CN.md", "选项"]]) {
    const listed = optionsListed(readme, heading)
    expect(listed.length).toBeGreaterThan(0)
    expect(Object.keys(pkg.magpie.options).sort()).toEqual([...listed].sort())
  }
})

test("every example is one it takes, the same in both READMEs, and none leans on You.com, whose free search is often refused", () => {
  const chosen = (list) => {
    const { sources, error } = chosenSources({ sources: list })
    expect(error).toBeUndefined()
    return sources.map((s) => s.vendor)
  }
  const [en, zh] = [["README.md", "Without the page"], ["README.zh-CN.md", "不用页面"]].map(([readme, heading]) => {
    const text = readFileSync(join(root, readme), "utf8")
    const section = text.split(/^##+ /m).find((s) => s.startsWith(heading + "\n"))
    const typed = [...text.matchAll(/(?:magpie-search-mix:mix |SEARCH_MIX_SOURCES=)'(.+?)'/g), ...section.matchAll(/^\| `(.+?)` \|/gm)].map((m) => m[1].replaceAll("\\|", "|"))
    const picked = [...text.matchAll(/`(\["\w+".+?\])`/g)].map((m) => JSON.parse(m[1]))
    expect([readme, typed.length, picked.length]).toEqual([readme, 9, 1])
    return [...typed.map((field) => parseSources(field).map((s) => s.vendor)), ...picked.map(chosen)]
  })
  expect(zh).toEqual(en)
  for (const vendors of [chosen(pkg.magpie.options.sources), ...en]) expect(vendors).not.toContain("you")
})

test("both READMEs say what each search API gives without a key, and send whoever wants only that to it", () => {
  const keyless = Object.values(VENDORS).filter((v) => v.keyOptional && !v.needsURL).map((v) => v.name).sort()
  for (const [readme, heading, anchor] of [["README.md", "When a quota runs out", "#when-a-quota-runs-out"], ["README.zh-CN.md", "额度用完自动换", "#额度用完自动换"]]) {
    const text = readFileSync(join(root, readme), "utf8")
    const section = text.split(/^## /m).find((s) => s.startsWith(heading + "\n"))
    const told = [...section.matchAll(/^\| ([A-Z][\w.]+) \|/gm)].map((m) => m[1]).filter((name) => Object.values(VENDORS).some((v) => v.name === name))
    expect([readme, told.sort()]).toEqual([readme, keyless])
    expect(text.split(`](${anchor})`).length - 1).toBe(2)
  }
})

test("its summary fits the two lines of its card in magpie, in each language, and so does its description", () => {
  const texts = { ...pkg.magpie.summary, description: pkg.description }
  // two lines of 25, less 5 for a word that wraps to the second line early
  const tooWide = Object.entries(texts).filter(([, t]) => cardWidth(t) > 45).map(([k, t]) => `${k}: ${cardWidth(t).toFixed(1)}`)
  expect(tooWide).toEqual([])
})

test("its summary names the same search APIs in each language", () => {
  const named = (text) => Object.values(VENDORS).map((v) => v.name.split(" ")[0]).filter((n) => text.includes(n))
  expect(named(pkg.magpie.summary.zh)).toEqual(named(pkg.magpie.summary.en))
})

const SOURCE_IDS = [
  "anysearch",
  "bocha",
  "brave",
  "deepseek",
  "exa",
  "firecrawl",
  "jina",
  "kagi",
  "keenable",
  "linkup",
  "metaso",
  "moonshot",
  "moonshot-cn",
  "ollama",
  "parallel",
  "perplexity",
  "qianfan",
  "querit",
  "search1api",
  "searxng",
  "serpapi",
  "serper",
  "stepfun",
  "tavily",
  "tinyfish",
  "volcengine",
  "wsa",
  "you",
  "zai",
  "zai-coding",
  "zhipu",
  "zhipu-coding",
]

const sourcesListed = (readme, heading) => {
  const section = readFileSync(join(root, readme), "utf8").split(/^## /m).find((s) => s.startsWith(heading + "\n")) ?? ""
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1])
}

test("it mixes 32 search APIs, and both READMEs list every one under its exact id", () => {
  expect(Object.keys(VENDORS).sort()).toEqual([...SOURCE_IDS].sort())
  for (const [readme, heading] of [["README.md", "Search APIs it can mix"], ["README.zh-CN.md", "能混合的搜索 API"]]) {
    const listed = sourcesListed(readme, heading)
    expect(new Set(listed).size).toBe(listed.length)
    expect([...listed].sort()).toEqual([...SOURCE_IDS].sort())
  }
})

test("a search mixes a REST source and a keyless MCP source end to end: taken in turn, a page once, its key only to its own API", async () => {
  const { SearchMix } = await import("../index.js")
  const mix = (await SearchMix({}, { width: 2 })).search.mix
  const key = "s1-secret-0123456789"
  const asked = []
  globalThis.fetch = async (url, init) => {
    asked.push({ url, headers: { ...init.headers }, body: String(init.body ?? "") })
    if (url.startsWith("https://api.search1api.com/search")) {
      return new Response(
        JSON.stringify({
          results: [
            { title: "S1 first", link: "https://s1.example/one", snippet: "from search1api" },
            { title: "S1 second", link: "https://shared.example/page", snippet: "second" },
          ],
        }),
      )
    }
    if (url === "https://mcp.parallel.ai/mcp") {
      const body = JSON.parse(String(init.body))
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            structuredContent: {
              results: [
                { title: "P first", url: "https://p.example/one", excerpts: ["from parallel"] },
                { title: "P second", url: "https://www.shared.example/page/", excerpts: ["duplicate"], publish_date: "2026-02-02" },
              ],
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    return new Response("unexpected address", { status: 500 })
  }
  const got = await mix.execute({ query: "q", count: 6, key: `search1api=${key}+parallel`, url: "" }, { abort: AbortSignal.timeout(5000) })
  expect(got.map((p) => p.title)).toEqual(["S1 first", "P first", "S1 second"])
  expect(got[2].text).toBe("second")
  expect(got[0].text).toBe("from search1api")
  expect(asked.filter((r) => r.url.includes("api.search1api.com")).length).toBe(1)
  expect(asked.filter((r) => r.url.includes("mcp.parallel.ai")).length).toBe(1)
  const leaked = asked.filter((r) => !r.url.includes("api.search1api.com")).filter((r) => `${r.url}\n${JSON.stringify(r.headers)}\n${r.body}`.includes(key))
  expect(leaked).toEqual([])
  expect(asked.find((r) => r.url.includes("api.search1api.com")).headers.Authorization).toBe(`Bearer ${key}`)
})
