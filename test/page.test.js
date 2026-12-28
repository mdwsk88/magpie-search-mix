// The plugin's page: what it reads and writes, its words, and that it stays
// inside magpie's sandbox and look. How it is used is tried in magpie itself.

import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { catalogScript } from "../scripts/build-page.js"
import { PROVIDER, chosenSources } from "../src/chosen.js"
import { VENDORS } from "../src/vendors.js"

const root = join(import.meta.dir, "..")
const read = (f) => readFileSync(join(root, "page", f), "utf8")
const page = {}
runInNewContext(["catalog.js", "logos.js", "strings.js", "model.js"].map(read).join("\n"), Object.assign(page, { URL }))
const { mixCatalog: catalog, mixLogos: logos, mixStrings: words, mixModel: model } = page
const plain = (x) => JSON.parse(JSON.stringify(x))
const row = (api, more = {}) => ({ api, url: "", key: !VENDORS[api].keyOptional, ...more })

describe("what it reads and writes", () => {
  test("its list of APIs is the plugin's", () => {
    expect(read("catalog.js")).toBe(catalogScript())
    expect(Object.keys(catalog)).toEqual(Object.keys(VENDORS))
  })

  test("the plugin reads every source as the page wrote it", () => {
    const rows = Object.keys(VENDORS).flatMap((api) => [
      ...(VENDORS[api].needsURL ? [] : [row(api)]),
      row(api, { url: `https://relay.example.com/${api}/`, key: true }),
    ])
    const options = plain(model.write({ rows, width: 3, order: "random", seconds: 15 }, {}))
    const { sources, error } = chosenSources(options)
    expect(error).toBeUndefined()
    expect(sources.map((s) => [s.vendor, s.url, s.needsKey])).toEqual(rows.map((r) => [r.api, r.url.replace(/\/$/, ""), r.key]))
    expect(options).toMatchObject({ width: 3, order: "random", perSourceSeconds: 15 })
  })

  test("saving keeps the options it doesn't show, and what was saved is read back", () => {
    const draft = { rows: [row("deepseek"), row("you"), row("you", { url: "https://a.example", key: true })], width: 2, order: "listed", seconds: 10 }
    const options = plain(model.write(draft, { logDir: "/logs", sources: ["tavily"], width: 9 }))
    expect(options).toEqual({ logDir: "/logs", sources: ["deepseek", "you", { api: "you", url: "https://a.example", key: true }], width: 2, order: "listed", perSourceSeconds: 10 })
    expect(plain(model.read(options))).toEqual({ ...draft, unknown: 0 })
  })

  test("no sources clears the option, so the key field is asked again", () => {
    const options = plain(model.write({ rows: [], width: 2, order: "listed", seconds: 10 }, { sources: ["you", "exa"], logDir: "/logs" }))
    expect(options).toEqual({ logDir: "/logs", width: 2, order: "listed", perSourceSeconds: 10 })
    expect(chosenSources(options)).toBeUndefined()
  })

  test("options written by hand are read, what it doesn't know counted", () => {
    const got = model.read({ sources: ["DeepSeek", "nosuch", null, 7, { api: "you", key: true }], width: 0, order: "?", perSourceSeconds: 300 })
    expect(plain(got)).toEqual({ rows: [row("deepseek"), row("you", { key: true })], unknown: 3, width: 2, order: "listed", seconds: 25 })
    for (const none of [undefined, null, {}, { sources: "you" }]) expect(plain(model.read(none))).toEqual({ rows: [], unknown: 0, width: 2, order: "listed", seconds: 10 })
  })

  test("an address it takes is one the plugin takes, as the same address", () => {
    for (const url of ["https://a.example/", "http://127.0.0.1:8080/x//", " https://A.example/Path "]) {
      const { sources, error } = chosenSources({ sources: ["you", { api: "tavily", url }] })
      expect(error).toBeUndefined()
      expect(model.address(url)).toBe(sources[1].url)
    }
    for (const url of ["a.example", "ftp://a.example", "https://a.example/?k=1", "https://a.example/#x", "https://user:pw@a.example", "https://"]) expect(model.address(url)).toBeNull()
  })

  test("what can't be saved is said by row", () => {
    const wrong = (rows) => plain(model.check(rows))
    expect(wrong([])).toEqual({ wrong: [], few: false, ok: true })
    expect(wrong([row("you")])).toEqual({ wrong: [""], few: true, ok: false })
    expect(wrong([row("you"), row("searxng"), row("exa", { url: "nope" }), row("you")])).toEqual({ wrong: ["", "needsURL", "badURL", "twice"], few: false, ok: false })
    expect(wrong([row("tavily"), row("tavily", { url: "https://a.example" })]).ok).toBe(true)
  })

  test("a source waits for its key until magpie has the sign-in, and one added or moved elsewhere waits anew", () => {
    const rows = [row("deepseek"), row("you"), row("you", { url: "https://a.example/", key: true })]
    const waiting = (typed, list = rows) => plain(model.waiting(list, typed).map(model.idOf))
    expect(waiting(undefined)).toEqual(["deepseek@", "you@https://a.example"])
    const typed = new Set(["deepseek@", "you@https://a.example"])
    expect(waiting(typed)).toEqual([])
    expect(waiting(typed, [...rows, row("tavily")])).toEqual(["tavily@"])
    expect(waiting(typed, [row("deepseek", { url: "https://b.example" }), rows[1]])).toEqual(["deepseek@https://b.example"])
  })

  test("who is asked first and who stands by", () => {
    const rows = ["deepseek", "you", "tavily"].map((api) => row(api))
    const apis = (width, order = "listed") => { const p = model.plan({ rows, width, order }); return [p.first.map((r) => r.api).join(), p.spare.map((r) => r.api).join(), p.random] }
    expect(apis(2)).toEqual(["deepseek,you", "tavily", false])
    expect(apis(9)).toEqual(["deepseek,you,tavily", "", false])
    expect(apis(1, "random")).toEqual(["deepseek", "you,tavily", true])
    expect(apis(3, "random")[2]).toBe(false)
  })
})

describe("its words", () => {
  const app = read("app.js")
  test("each is there in Chinese and English, with the same blanks", () => {
    for (const [key, both] of Object.entries(words)) {
      expect([key, both.length, both.every((w) => w.trim() || key === "and")]).toEqual([key, 2, true])
      const [zh, en] = both.map((w) => [...new Set(w.match(/\{\w+\}/g) ?? [])].sort().join())
      expect([key, zh]).toEqual([key, en])
    }
  })

  test("each one it asks for is there, and none is left over", () => {
    const quoted = new Set(app.match(/"\w+"/g).map((q) => q.slice(1, -1)))
    // put together where they are used: a note for each API, a row's hint, what check() says is wrong
    const made = Object.keys(words).filter((k) => k.startsWith("note_") || ["needsURL", "badURL", "twice"].includes(k) || (k.endsWith("Hint") && quoted.has(k.slice(0, -4))))
    expect(Object.keys(words).filter((k) => !quoted.has(k) && !made.includes(k))).toEqual([])
    for (const [, key] of app.matchAll(/\bt\("(\w+)"(?! \+)/g)) expect([key, key in words]).toEqual([key, true])
  })

  test("a source that needs no key says what it gives without one", () => {
    for (const [id, v] of Object.entries(VENDORS)) expect([id, `note_${id}` in words]).toEqual([id, Boolean(v.keyOptional)])
  })
})

describe("inside magpie", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  const html = read("index.html")

  test("the manifest's page and icon are shipped, and it asks to read only the providers' names", () => {
    expect(pkg.files).toContain("page/")
    for (const f of [pkg.magpie.page.file, pkg.magpie.page.icon]) expect(existsSync(join(root, f))).toBe(true)
    expect(pkg.magpie.permissions).toEqual(["providers:list"])
    expect(read("app.js")).toContain(`const PLUGIN = "${PROVIDER}"`)
  })

  test("it loads its own files alone, with no script or handler in the page, as its policy allows", () => {
    const srcs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    for (const f of srcs.filter((f) => f !== "_magpie/bridge.js")) expect(existsSync(join(root, "page", f))).toBe(true)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)|\son\w+=|https?:/)
    for (const f of ["app.js", "model.js", "style.css"]) expect(read(f)).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|@import|url\(/)
  })

  test("its colours are magpie's: none of its own but shadows and the thumb's light", () => {
    const own = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/var\(--magpie-[\w-]+, #[0-9a-f]{3,6}\)/g, "").match(/#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)/gi) ?? []
    for (const c of own) expect(c).toMatch(/^rgba\((?:0, 0, 0|20, 22, 30|255, 255, 255), \.\d+\)$/)
  })

  test("its logos are pictures alone", () => {
    for (const [id, svg] of Object.entries(logos)) {
      expect([id, id in catalog]).toEqual([id, true])
      expect(svg).not.toMatch(/<script|\son\w+=|href|https?:/i)
    }
  })
})
