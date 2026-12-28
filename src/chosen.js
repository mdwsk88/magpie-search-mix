// Sources chosen on the plugin's page, and their keys.
//
// The page saves which sources to ask in the plugin's option "sources", never
// a key:
//
//   ["deepseek", "you", { "api": "searxng", "url": "https://searx.example.com" }]
//
// An API that answers without a key is asked without one, unless its entry
// says "key": true. Keys are typed in magpie's own sign-in (Providers › Search
// Mix), one source at a time, and magpie keeps them as that sign-in's account.
// One account holds the keys of every source, since magpie hands a search one
// account. A key is kept for its source and address together, so a source moved
// to another address is asked for its key again.

import { ConfigError, baseURL, ids, parseSources } from "./config.js"
import { VENDORS } from "./vendors.js"

export const PROVIDER = "magpie-search-mix"

const idOf = ({ vendor, url }) => (url ? `${vendor}@${url}` : vendor)

// chosenSources reads the option "sources" into { sources, error }, undefined
// when it names none: the key field is read then, as before there was a page.
export function chosenSources(options) {
  const list = options?.sources
  if (!Array.isArray(list) || !list.length) return undefined
  const sources = []
  const errors = []
  const seen = new Map()
  list.forEach((entry, i) => {
    const at = `source ${i + 1}`
    const { api, url: address, key } = typeof entry === "string" ? { api: entry } : (entry ?? {})
    const vendor = String(api ?? "").trim().toLowerCase()
    if (!Object.hasOwn(VENDORS, vendor)) {
      errors.push(`${at}: unknown search API (one of ${ids()})`)
      return
    }
    const v = VENDORS[vendor]
    const { url, error } = baseURL(address)
    if (error) {
      errors.push(`${at} (${vendor}): ${error}`)
      return
    }
    if (!url && v.needsURL) {
      errors.push(`${at}: ${vendor} needs its address`)
      return
    }
    const source = { vendor, name: v.name, zh: v.zh ?? v.name, url, keys: [], needsKey: !v.keyOptional || key === true }
    source.id = idOf(source)
    if (sources.some((s) => s.id === source.id)) {
      errors.push(`${at}: ${vendor} is there twice`)
      return
    }
    const n = (seen.get(vendor) ?? 0) + 1
    seen.set(vendor, n)
    sources.push({ ...source, label: n > 1 ? `${vendor}#${n}` : vendor })
  })
  if (!errors.length && sources.length < 2) errors.push("choose at least two sources")
  return { sources, error: errors.length ? new ConfigError(`magpie-search-mix's sources: ${errors.join("; ")}`) : undefined }
}

// readKeys is an account's keys by source, {} for one it can't read.
export function readKeys(text) {
  let all
  try {
    all = JSON.parse(text)
  } catch {}
  if (!all || typeof all !== "object" || Array.isArray(all)) return {}
  return Object.fromEntries(Object.entries(all).filter(([, keys]) => Array.isArray(keys) && keys.length && keys.every((k) => k && typeof k === "string")))
}

// withKeys gives each source the keys saved for it. One without the key it
// needs is still listed, so its turn goes to the next source with a reason.
export function withKeys(sources, saved) {
  return sources.map((s) => {
    if (!s.needsKey) return s
    const keys = Object.hasOwn(saved, s.id) ? saved[s.id] : []
    return keys.length ? { ...s, keys } : { ...s, missingKey: true }
  })
}

// typedKeys are the keys in one answer: several split by "|", as in the key
// field, or by the spaces and commas they were pasted with.
const typedKeys = (text) => [...new Set(String(text ?? "").split(/[|\s,;]+/).filter(Boolean))]

// pastedMix is a whole key field ("deepseek=…+you+tavily=…") pasted as an
// answer: its keys by source, or undefined for an answer that is a key.
function pastedMix(answers) {
  for (const text of Object.values(answers ?? {})) {
    if (!/[+=]/.test(text)) continue
    let sources
    try {
      sources = parseSources(text)
    } catch {
      continue
    }
    if (sources.length < 2) continue
    const keys = {}
    for (const s of sources) if (s.keys.length) keys[idOf(s)] = [...new Set([...(keys[idOf(s)] ?? []), ...s.keys])]
    return keys
  }
}

const hostOf = (url) => (url ? ` (${new URL(url).host})` : "")

// keysSignIn is the sign-in that asks the keys of sources: magpie's auth and
// provider hooks for PROVIDER, which has no models. It is there before any
// source is chosen too: magpie's window learns what a plugin signs in to as it
// starts, and the plugin's sheet, opened from the page, offers only that.
export function keysSignIn(sources = []) {
  const asked = sources.filter((s) => s.needsKey)
  // magpie doesn't hand a sign-in the account it replaces, only the list of
  // models does; kept to fill in what is left empty. undefined until asked.
  let last
  return {
    config: async (config) => {
      config.provider = { ...config.provider, [PROVIDER]: { ...config.provider?.[PROVIDER], name: "Search Mix" } }
    },
    provider: {
      id: PROVIDER,
      localModels: true,
      models: async (_provider, ctx) => {
        last = { key: ctx?.auth?.key }
        return {}
      },
    },
    auth: {
      provider: PROVIDER,
      single: true,
      methods: [
        {
          type: "api",
          label: "Search Mix keys",
          labels: { zh: "Search Mix 的密钥" },
          // a question never asked, when there is none: magpie asks for a key of
          // its own where a way to sign in has no secret question
          prompts: !asked.length ? [{ type: "password", key: "none", message: "", condition: () => false }] : asked.map((s, i) => {
            const step = asked.length > 1 ? `${i + 1}/${asked.length} · ` : ""
            return {
              type: "password",
              key: s.id,
              message: `${step}${s.name}${hostOf(s.url)} key. Leave it empty to keep the one saved before`,
              messages: { zh: `${step}${s.zh}${hostOf(s.url)} 的密钥。以前填过的可以留空` },
              condition: (answers) => !pastedMix(answers),
            }
          }),
          async authorize(answers, ctx) {
            if (!sources.length) return failed("choose the sources on the Search Mix page first, then save", "请先在侧栏的「混合搜索」页面选好来源并保存")
            if (!asked.length) return failed("none of the sources needs a key", "选中的来源都不需要密钥")
            const before = ctx?.account ?? last
            const saved = readKeys(before?.key)
            const mix = pastedMix(answers)
            const keys = {}
            const empty = []
            for (const s of asked) {
              const typed = mix ? (mix[s.id] ?? []) : typedKeys(answers?.[s.id])
              const kept = typed.length ? typed : (saved[s.id] ?? [])
              if (kept.length) keys[s.id] = kept
              else empty.push(s)
            }
            // never drop a key that may be there unseen
            if (empty.length && !before) return failed(`magpie didn't say which keys are saved, so type them all: ${names(asked)}`, "没能读到已保存的密钥，请全部重新填写")
            if (!Object.keys(keys).length) return failed(`no key was typed for ${names(empty)}`, "没有填写密钥")
            return {
              type: "success",
              key: JSON.stringify(keys),
              // the account's name in magpie: whose keys it has, never a part of one
              metadata: { email: asked.map((s) => (keys[s.id] ? s.name : `✗ ${s.name}`)).join(" · ") },
            }
          },
        },
      ],
    },
  }
}

const names = (list) => list.map((s) => s.name).join(", ")
// magpie shows a failure as it is, whatever its window's language
const failed = (en, zh) => ({ type: "failed", error: `${en} · ${zh}` })
