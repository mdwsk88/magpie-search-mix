// The plugin's page: what it reads and writes, its words, and that it stays
// inside magpie's sandbox and look. How it is used is tried in magpie itself.

import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { catalogScript } from "../scripts/build-page.js"
import { chosenSources, fieldKeys, savedKeys, withKeys } from "../src/chosen.js"
import { VENDORS } from "../src/vendors.js"

const root = join(import.meta.dir, "..")
const read = (f) => readFileSync(join(root, "page", f), "utf8")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const page = {}
runInNewContext(["catalog.js", "logos.js", "strings.js", "model.js"].map(read).join("\n"), Object.assign(page, { URL }))
const { mixCatalog: catalog, mixLogos: logos, mixStrings: words, mixModel: model } = page
const plain = (x) => JSON.parse(JSON.stringify(x))
const row = (api, more = {}) => ({ api, url: "", ...more })
const draftOf = (rows, more = {}) => ({ rows, keys: {}, width: 2, order: "listed", seconds: 10, ...more })

describe("what it reads and writes", () => {
  test("its list of APIs is the plugin's", () => {
    expect(read("catalog.js")).toBe(catalogScript())
    expect(Object.keys(catalog)).toEqual(Object.keys(VENDORS))
  })

  test("the plugin reads every source and its key as the page wrote them", () => {
    const rows = Object.keys(VENDORS).flatMap((api) => [
      ...(VENDORS[api].needsURL ? [] : [row(api, { typed: ` key-of-${api} ` })]),
      row(api, { url: `https://relay.example.com/${api}/`, typed: `relay-key-of-${api}` }),
    ])
    const options = plain(model.write(draftOf(rows, { width: 3, order: "random", seconds: 15 }), {}))
    const { sources, error } = chosenSources(options)
    expect(error).toBeUndefined()
    expect(withKeys(sources, savedKeys(options)).map((s) => [s.vendor, s.url, s.keys])).toEqual(rows.map((r) => [r.api, r.url.replace(/\/$/, ""), [r.typed.trim()]]))
    expect(options).toMatchObject({ width: 3, order: "random", perSourceSeconds: 15 })
  })

  test("saving keeps the options it doesn't show, and what was saved is read back", () => {
    const draft = draftOf([row("deepseek", { typed: "sk-1" }), row("you"), row("you", { url: "https://a.example", typed: "y-1" })])
    const options = plain(model.write(draft, { logDir: "/logs", sources: ["tavily"], keys: { tavily: "t-1" }, width: 9 }))
    expect(options).toEqual({ logDir: "/logs", sources: ["deepseek", "you", { api: "you", url: "https://a.example" }], keys: { deepseek: "sk-1", "you@https://a.example": "y-1" }, width: 2, order: "listed", perSourceSeconds: 10 })
    expect(plain(model.read(options))).toEqual({ ...draftOf([row("deepseek"), row("you"), row("you", { url: "https://a.example" })]), keys: options.keys, unknown: 0 })
  })

  test("no sources clears them and their keys, so the key field is asked again", () => {
    const options = plain(model.write(draftOf([], { keys: { you: "y-1" } }), { sources: ["you", "exa"], keys: { you: "y-1" }, logDir: "/logs" }))
    expect(options).toEqual({ logDir: "/logs", width: 2, order: "listed", perSourceSeconds: 10 })
    expect(chosenSources(options)).toBeUndefined()
  })

  test("Clear and Save leave no source and no key, only the options the page doesn't show", () => {
    const had = { sources: ["deepseek", { api: "you", url: "https://a.example" }], keys: { deepseek: "sk-1", "you@https://a.example": "y-1", tavily: "left over" }, width: 3, order: "random", perSourceSeconds: 20, logDir: "/logs" }
    const blank = model.blank()
    expect(plain(blank)).toEqual({ ...draftOf([]), unknown: 0 })
    expect(plain(model.write(blank, had))).toEqual({ logDir: "/logs", width: 2, order: "listed", perSourceSeconds: 10 })
    expect(model.same(model.read(had), blank)).toBe(false)
    expect(plain(model.check(blank.rows)).ok).toBe(true)
  })

  test("a key saved stays until another is typed or it is cleared, and goes with its source", () => {
    const keys = { deepseek: "sk-1", tavily: "t-1", exa: "e-1" }
    const kept = (rows) => plain(model.write(draftOf(rows, { keys }), {})).keys
    expect(kept([row("deepseek"), row("tavily", { typed: "t-2" })])).toEqual({ deepseek: "sk-1", tavily: "t-2" })
    expect(kept([row("deepseek", { typed: "" }), row("exa")])).toEqual({ exa: "e-1" })
  })

  test("a source moved to another address doesn't take its key along", () => {
    const moved = draftOf([row("deepseek", { url: "https://b.example" }), row("you")], { keys: { deepseek: "sk-1" } })
    expect(plain(model.write(moved, {})).keys).toBeUndefined()
    expect(plain(model.lacking(moved)).map((r) => r.api)).toEqual(["deepseek"])
  })

  test("only an API that needs a key lacks one", () => {
    const lacking = (rows, keys = {}) => plain(model.lacking(draftOf(rows, { keys }))).map((r) => r.api)
    expect(lacking([row("deepseek"), row("you"), row("tavily")])).toEqual(["deepseek", "tavily"])
    expect(lacking([row("deepseek"), row("tavily", { typed: "t-1" })], { deepseek: "sk-1" })).toEqual([])
    expect(lacking([row("deepseek", { typed: " " })], { deepseek: "sk-1" })).toEqual(["deepseek"])
  })

  test("a whole key field put where one key goes is taken apart, as it holds the keys of others", () => {
    const field = "deepseek=sk-1+you+tavily=t-1|t-2@https://relay.example.com/"
    expect(plain(model.pasted(field))).toEqual([{ api: "deepseek", url: "", key: "sk-1" }, { api: "you", url: "", key: "" }, { api: "tavily", url: "https://relay.example.com/", key: "t-1|t-2" }])
    const draft = draftOf(plain(model.pasted(field)).map(({ api, url, key }) => row(api, { url, typed: key })))
    expect(savedKeys(plain(model.write(draft, {})))).toEqual(fieldKeys(field))
    // one source alone, or one misspelt, is no key either
    expect(plain(model.pasted("tavily=t-1"))).toEqual([{ api: "tavily", url: "", key: "t-1" }])
    expect(plain(model.pasted("depseek=sk-1+tavily=t-1"))).toEqual([{ api: "tavily", url: "", key: "t-1" }])
    for (const key of ["sk-1", "a+b=c==", "tvly-dev-1", "you", "", "k1|k2"]) expect(model.pasted(key)).toBeNull()
  })

  test("options written by hand are read, what it doesn't know counted", () => {
    const got = model.read({ sources: ["DeepSeek", "nosuch", null, 7, { api: "you", key: true }], keys: { deepseek: "sk-1", you: 7, tavily: " " }, width: 0, order: "?", perSourceSeconds: 300 })
    expect(plain(got)).toEqual({ rows: [row("deepseek"), row("you")], keys: { deepseek: "sk-1" }, unknown: 3, width: 2, order: "listed", seconds: 25 })
    for (const none of [undefined, null, {}, { sources: "you", keys: "sk-1" }]) expect(plain(model.read(none))).toEqual({ ...draftOf([]), unknown: 0 })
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

  test("each mix it offers can be saved as it is, one of them with no key at all, and none asks You.com, whose free search is often refused", () => {
    const mixes = model.MIXES.map((ids) => draftOf(ids.map((api) => row(api))))
    for (const { rows } of mixes) expect([rows.map((r) => r.api), model.check(rows).ok]).toEqual([rows.map((r) => r.api), true])
    expect(mixes.filter((mix) => !model.lacking(mix).length).length).toBeGreaterThan(0)
    expect(model.MIXES.flat()).not.toContain("you")
    // what magpie's editor of the options starts from
    expect(pkg.magpie.options.sources).toEqual(plain(model.MIXES[0]))
  })

  test("in each of them a source that needs no key stands by for one out of quota", () => {
    for (const ids of model.MIXES) {
      const { spare } = model.plan(draftOf(ids.map((api) => row(api))))
      expect([ids.join(), spare.length > 0 && spare.every((r) => VENDORS[r.api].keyOptional && !VENDORS[r.api].needsURL)]).toEqual([ids.join(), true])
    }
  })

  test("with nobody standing by it offers two that need no key, those not there yet, and asks for them behind the rest", () => {
    const free = (ids, more) => plain(model.free(draftOf(ids.map((api) => row(api)), more)))
    expect(free(["deepseek", "tavily"])).toEqual(["keenable", "parallel"])
    expect(free(["deepseek", "parallel"])).toEqual(["keenable", "tinyfish"])
    expect(free(["keenable", "parallel", "tinyfish"], { width: 3 })).toEqual(["anysearch"])
    expect(free(["keenable", "parallel", "tinyfish", "anysearch"], { width: 4 })).toEqual([])
    // somebody stands by, one source can't be saved yet, and drawn at random nobody is behind another
    expect([free(["deepseek", "tavily", "exa"]), free(["deepseek"]), free([]), free(["deepseek", "tavily"], { order: "random" })]).toEqual([[], [], [], []])
    for (const width of [2, 9]) { // as many asked at once as before, whatever width says
      const draft = draftOf(["deepseek", "tavily"].map((api) => row(api)), { width })
      const added = model.standBy(draft, model.free(draft))
      const { first, spare } = model.plan(draft)
      expect([first.map((r) => r.api).join(), spare.map((r) => r.api).join()]).toEqual(["deepseek,tavily", "keenable,parallel"])
      expect([plain(added), plain(model.free(draft))]).toEqual([plain(spare), []])
    }
    for (const id of model.FREE) expect([id, VENDORS[id].keyOptional, VENDORS[id].needsURL, id === "you"]).toEqual([id, true, undefined, false])
  })

  test("a source's keys are counted as the plugin splits them, and one with only separators has none", () => {
    for (const typed of ["k1", "k1|k2", " k1 , k2;k3 |k1| ", "|", " | ", ""]) {
      const draft = draftOf([row("tavily", { typed })])
      expect([typed, plain(model.keysOf(draft.rows[0], {}))]).toEqual([typed, savedKeys(plain(model.write(draft, {}))).tavily ?? []])
    }
    expect(plain(model.lacking(draftOf([row("tavily", { typed: "|" })]))).length).toBe(1)
  })

  test("keys pasted one a line are kept apart, and so are lines that name their sources", () => {
    expect(model.lines("k1\nk2\r\n\n k3 \n")).toBe("k1|k2|k3")
    expect(model.lines("deepseek=sk-1\ntavily=t-1")).toBe("deepseek=sk-1+tavily=t-1")
    for (const one of ["k1", "k1\n", "\r\n k1", "k1|k2", ""]) expect(model.lines(one)).toBeNull()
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

  test("none sends anyone to a key field: keys are typed here and nowhere else", () => {
    for (const [key, [zh, en]] of Object.entries(words)) expect([key, /密钥栏|组合串/.test(zh), /key field/i.test(en)]).toEqual([key, false, false])
  })

  test("how to turn it on is said in the open, not folded away, by the name magpie lists the search API under", () => {
    const folded = app.match(/\bfold\("\w+".*/g).join("\n")
    expect(folded).toContain('"help"')
    for (const part of ['told("addOnce")', 'told("others", "asFirst", "asTogether")', 'told("twoSides")']) expect([part, app.includes(part), folded.includes(part)]).toEqual([part, true, false])
    for (const w of words.addOnceHint) expect(w).toContain(pkg.magpie.name)
  })

  test("what removing the plugin leaves is said, with the button that clears it by its own name", () => {
    expect(app).toContain('button("text quiet", clear, t("clear"))')
    expect(app).toContain('fold("removing", h("p", {}, t("removingHint")))')
    const [zh, en] = words.clear
    expect(words.removingHint[0]).toContain(`「${zh}」`)
    expect(words.removingHint[1]).toContain(`press ${en} `)
    for (const w of words.clearing) expect(w).toMatch(/密钥|key/)
  })

  test("a source that needs no key says what it gives without one", () => {
    for (const [id, v] of Object.entries(VENDORS)) expect([id, `note_${id}` in words]).toEqual([id, Boolean(v.keyOptional)])
  })
})

describe("inside magpie", () => {
  const html = read("index.html")

  test("the manifest's page and icon are shipped, and it asks to read nothing of magpie's", () => {
    expect(pkg.files).toContain("page/")
    for (const f of [pkg.magpie.page.file, pkg.magpie.page.icon]) expect(existsSync(join(root, f))).toBe(true)
    expect(pkg.magpie.permissions).toBeUndefined()
    expect(read("app.js")).not.toContain("magpie.read(")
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
