// magpie-search-mix: a web search API for magpie that asks two (or more) search APIs
// at once and merges their pages. Its sources and their keys are set on its
// page in magpie's sidebar (src/chosen.js), or written in its key field in
// Settings › Models › Web search (src/config.js). See README.md.
//
// Only the plugin function is exported: magpie calls every function an
// entry file exports as a plugin.

import { chosenSources, fieldKeys, savedKeys, withKeys } from "./src/chosen.js"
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
    return { search: { mix } }
  }

  // no key is needed in the field then, but one that is there is handed over
  const saved = savedKeys(options)
  mix.keyOptional = true
  mix.execute = async ({ query, count, key }, ctx) => {
    const startedAt = performance.now()
    if (chosen.error) throw chosen.error
    return search({ query, count }, ctx, withKeys(chosen.sources, saved, fieldKeys(key)), startedAt)
  }
  return { search: { mix } }
}
