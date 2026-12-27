import { test, expect } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { createHash } from "node:crypto"
import { SearchMix } from "../index.js"
import { parseSources } from "../src/config.js"
import { resetState } from "../src/mix.js"
import { VENDORS, baseOf } from "../src/vendors.js"
import { catalogScript, standalone } from "../scripts/build-page.js"

const read = (path) => readFileSync(join(import.meta.dir, "..", path), "utf8")
const pkg = JSON.parse(read("package.json"))

test("the shipped search plugin also opens a sandboxed setup page", () => {
  expect(pkg.magpie.page?.file).toBe("page/index.html")
  expect(pkg.main).toBe("index.js")
  expect(pkg.files).toContain("page/")
  expect(pkg.magpie.permissions).toBeUndefined()
  expect(pkg.magpie.page.service).toBeUndefined()
  expect(pkg.magpie.page.keepAlive).toBeUndefined()
  const doc = read(pkg.magpie.page.file)
  expect(doc).toContain('<script src="_magpie/bridge.js"></script>')
  expect(doc).toContain('href="style.css"')
  expect(doc).not.toMatch(/type="module"|<form\b|https?:\/\//)
  for (const [, src] of doc.matchAll(/<script src="([^"]+)"/g)) {
    if (src === "_magpie/bridge.js") continue
    expect(src).toMatch(/^[a-z-]+\.js$/)
    expect(read("page/" + src)).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|sendBeacon|postMessage|console|innerHTML|outerHTML|insertAdjacentHTML|eval)\b|\.options\.(get|set)|\.clipboard\.read|document\.cookie/)
  }
})

function uiModel() {
  const context = { URL }
  runInNewContext(read("page/catalog.js") + "\n" + read("page/model.js"), context)
  return context.mixForm
}

test("the sidebar and offline copy load the same scripts, with no outside assets", () => {
  expect(read("page/catalog.js")).toBe(catalogScript())
  const doc = standalone()
  expect(doc).toContain("connect-src 'none'")
  expect(doc).not.toMatch(/<script [^>]*src=|<link |<iframe|_magpie\/bridge|script-src 'unsafe-inline'/)
  const scripts = [...doc.matchAll(/<script>([\s\S]+?)<\/script>/g)]
  expect(scripts.length).toBe(5)
  for (const [, script] of scripts) {
    const digest = createHash("sha256").update(script).digest("base64")
    expect(doc).toContain("'sha256-" + digest + "'")
  }
  expect(read("page/style.css")).not.toMatch(/url\s*\(|@import/)
  expect(read(pkg.magpie.page.icon)).toContain("<svg")
})

test("every source round-trips through the editor, Magpie's split and the runtime parser", () => {
  const form = uiModel()
  for (const [id, spec] of Object.entries(VENDORS)) {
    const other = id === "you" ? "parallel" : "you"
    const url = spec.needsURL ? "@https://a.invalid" : ""
    const plain = id + (spec.keyOptional ? "" : "=fixture") + url
    const pool = id.toUpperCase() + "=fixture1==|fixture2@https://b.invalid/path/"
    for (const text of [plain + "+" + other, other + "+" + pool, plain + "+" + pool, pool + "+" + plain + "+" + other]) {
      const decoded = form.decode(text)
      expect(decoded.error).toBeUndefined()
      const result = form.encode(decoded.rows)
      expect(result.split(/[,;\s]+/)).toEqual([result])
      expect(parseSources(result)).toEqual(parseSources(text))
      expect(form.encode(form.decode(result).rows)).toBe(result)
      expect(form.preview(decoded.rows)).not.toMatch(/fixture|invalid|path/)
    }
    for (const tail of spec.paths) {
      const url = "https://relay.invalid/base" + tail
      expect(form.endpoint(id, url)).toBe(baseOf({ vendor: id, url }))
    }
  }
})

test("missing keys and required addresses block copy, optional keys can be empty", () => {
  const f = uiModel()
  for (const [id, spec] of Object.entries(VENDORS)) {
    const draft = [f.blank(id), f.blank(id === "you" ? "parallel" : "you")]
    expect(f.check(draft).ok).toBe(Boolean(spec.keyOptional && !spec.needsURL))
    if (!spec.keyOptional || spec.needsURL) expect(f.encode(draft)).toBeNull()
  }
  expect(f.encode([f.blank("you"), f.blank("parallel")])).toBe("you+parallel")
  expect(f.encode([])).toBeNull()
  expect(f.encode([f.blank("you")])).toBeNull()
})

test("bad imports fail without echoing unknown fragments, URLs or credentials", () => {
  const f = uiModel()
  for (const text of ["", "you", "++", "you+brave", "you+searxng", "you++parallel", "you+',hidden'",
    "hidden+you", "you+HIDDEN=tavily", "you+hidden%2Fvalue", "constructor=hidden+you", "you+__proto__",
    "tavily=hidden||two+you", "you+tavily=hidden|", "you+brave=|hidden", "you+brave=a|a", "tavily=hidden+hiddenTail+you",
    "you,parallel", "you;parallel", "you+parallel\nother", "you + parallel", "you+you@ftp://hidden.invalid",
    "you+searxng@https://hidden.invalid/?private", "you+searxng@https://hidden.invalid/#private",
    "you+searxng@https://x:hidden@hidden.invalid", "you+you@https://hidden.invalid,other", "you+you@https://@hidden.invalid"]) {
    const fail = f.decode(text)
    expect(fail.error).toBeTruthy()
    expect(fail.rows).toBeUndefined()
    expect(JSON.stringify(fail)).not.toMatch(/hidden|private|invalid|constructor|value|two/i)
  }
})

test("a key is one input, never another source, a gateway or a second key by accident", () => {
  const f = uiModel()
  for (const sep of ["+", "|", "@", " ", ";", ",", "\r", "\t", "\0", "\n", "\u3000"]) {
    const rows = [f.blank("you"), { ...f.blank("tavily"), keys: ["hidden" + sep + "parallel"] }]
    expect(f.check(rows).errors[1].keys[0]).toBe("badKey")
    expect(f.preview(rows)).toBe("you+tavily=••••")
    expect(f.encode(rows)).toBeNull()
  }
  const rows = [f.blank("you"), { ...f.blank("tavily"), keys: ["hidden", "hidden"], url: "https://private.invalid" }]
  expect(f.check(rows).errors[1].keys[1]).toBe("sameKey")
  expect(JSON.stringify(f.check(rows))).not.toMatch(/hidden|private/)
  expect(f.preview(rows)).toBe("you+tavily=••••|••••@••••")
})

test("repeated gateways are editable but blocked until distinct", () => {
  const f = uiModel()
  for (const text of ["you+you", "tavily=a+tavily=b@https://api.tavily.com/search/",
    "searxng@https://relay.invalid/+searxng@https://RELAY.invalid:443/search", "you+parallel+you"]) {
    const { rows } = f.decode(text)
    expect(f.check(rows).errors.at(-1).code).toBe("duplicate")
    expect(f.encode(rows)).toBeNull()
    rows.at(-1).url = "https://new.invalid"
    expect(f.encode(rows)).toContain("@https://new.invalid")
  }
})

test("keyless sources also recognize their public endpoints when supplied explicitly", () => {
  const f = uiModel()
  for (const [id, address] of [
    ["you", "https://api.you.com/v1/agents/search"],
    ["parallel", "https://mcp.parallel.ai/mcp"],
    ["tinyfish", "https://agent.tinyfish.ai/mcp"],
  ]) {
    const { rows } = f.decode(id + "+" + id + "@" + address)
    expect(f.check(rows).errors[1].code).toBe("duplicate")
    expect(f.encode(rows)).toBeNull()
    rows[1].url = "https://other.invalid"
    expect(f.check(rows).ok).toBe(true)
  }
})

test("a masked preview can't be imported as a real credential", () => {
  const f = uiModel()
  const { rows } = f.decode("you+tavily=fixture")
  expect(f.decode(f.preview(rows)).error).toBe("maskedKey")
  rows[1].keys[0] = "••••"
  expect(f.encode(rows)).toBeNull()
})

test("the host copy limit never truncates a key", () => {
  const f = uiModel()
  const prefix = "you+tavily="
  const exact = prefix + "x".repeat(65536 - prefix.length)
  const { rows } = f.decode(exact)
  expect(f.encode(rows)?.length).toBe(65536)
  rows[1].keys[0] += "x"
  expect(f.encode(rows)).toBeNull()
  expect(f.decode(exact + "x").error).toBe("tooLong")
})

test("strategy JSON is an allowlist that cannot include the draft or a log directory", () => {
  const f = uiModel()
  const { logDir, ...defaults } = pkg.magpie.options
  expect(JSON.parse(f.settings(pkg.magpie.options))).toEqual(defaults)
  const patch = { width: 1, order: "random", perSourceSeconds: 25 }
  expect(JSON.parse(f.settings({ ...patch, keys: ["hidden"], rows: ["hidden"], logDir: "private" }))).toEqual(patch)
  for (const bad of [{ width: 0 }, { width: 1.5 }, { perSourceSeconds: 26 }, { perSourceSeconds: -1 }, { order: "hidden" }]) {
    expect(f.settings({ ...patch, ...bad })).toBeNull()
  }
})

test("the editor's two copy actions drive one search with key rotation and one fallback", async () => {
  const f = uiModel()
  const { rows } = f.decode("tavily=first|second@https://a.invalid+deepseek=third@https://b.invalid+you")
  const key = f.encode(rows)
  const options = JSON.parse(f.settings({ width: 1, order: "listed", perSourceSeconds: 3 }))
  const mix = (await SearchMix({}, options)).search.mix
  const requested = []
  const original = globalThis.fetch
  resetState()
  try {
    globalThis.fetch = async (url, { headers }) => {
      const site = new URL(url).hostname
      requested.push([site, headers.Authorization])
      if (requested.length === 1) return new Response("{}", { status: 401 })
      if (site === "a.invalid") return Response.json({ results: [] })
      return Response.json({ results: [{ title: "Found", url: "https://example.invalid/page" }] })
    }
    const pages = await mix.execute({ query: "fixture", count: 2, key }, {})
    expect(pages.map(p => p.title)).toEqual(["Found"])
    expect(requested).toEqual([
      ["a.invalid", "Bearer first"], ["a.invalid", "Bearer second"], ["b.invalid", "Bearer third"],
    ])
  } finally {
    globalThis.fetch = original
    resetState()
  }
})
