// magpie-search-mix: a web search API for magpie that asks two (or more) search APIs
// at once and merges their pages. Its sources are chosen on its page, their
// keys typed in magpie's sign-in (src/chosen.js); or both are written in its
// key field in Settings › Models › Web search. See README.md.
//
// Only the plugin function is exported: magpie calls every function an
// entry file exports as a plugin.

import { PROVIDER, chosenSources, keysSignIn, readKeys, withKeys } from "./src/chosen.js"
import { ConfigError, HOW, parseSources } from "./src/config.js"
import { makeLog } from "./src/log.js"
import { isTest, mixSearch, testEach } from "./src/mix.js"

export const SearchMix = async (_input, options = {}) => {
  const width = Math.max(1, Math.trunc(Number(options?.width)) || 2)
  const order = options?.order === "random" ? "random" : "listed"
  const perSourceMs = Math.max(1, Number(options?.perSourceSeconds) || 10) * 1000
  const log = typeof options?.logDir === "string" && options.logDir ? makeLog(options.logDir) : undefined
  const search = (request, ctx, sources, startedAt) =>
    (isTest(request) ? testEach : mixSearch)({ ...request, sources, width, order, perSourceMs, signal: ctx?.abort, log, startedAt })
  const mix = {
    name: "magpie-search-mix",
    keysURL: "https://github.com/mdwsk88/magpie-search-mix#set-it-up",
  }

  const chosen = chosenSources(options)
  if (!chosen) {
    mix.keyOptional = false
    mix.execute = async ({ query, count, key }, ctx) => {
      const startedAt = performance.now()
      const sources = parseSources(key)
      // one source is what magpie hands over when the sources were split
      // by spaces or commas: magpie takes those as several keys, one a search
      if (sources.length < 2) throw new ConfigError(`magpie-search-mix needs at least two sources: ${HOW}`)
      return search({ query, count }, ctx, sources, startedAt)
    }
    return { search: { mix }, ...keysSignIn() }
  }

  // magpie asks an API with "auth" only once it is signed in to, so a mix that
  // needs no key goes without
  const keyed = chosen.sources.some((s) => s.needsKey)
  if (keyed) mix.auth = PROVIDER
  else mix.keyOptional = true
  mix.execute = async ({ query, count }, ctx) => {
    const startedAt = performance.now()
    if (chosen.error) throw chosen.error
    if (keyed && typeof ctx?.getAuth !== "function") {
      throw new ConfigError("this magpie is too old for keys typed in its sign-in. Update it, or remove every source on the plugin's page and use the key field")
    }
    const saved = keyed ? readKeys((await ctx.getAuth())?.key) : {}
    return search({ query, count }, ctx, withKeys(chosen.sources, saved), startedAt)
  }
  return { search: { mix }, ...keysSignIn(chosen.sources) }
}
