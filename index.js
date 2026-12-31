// magpie-search-mix: a web search API for magpie that asks two (or more) search APIs
// at once and merges their pages. Its sources and their keys are set on its
// page in magpie's sidebar (src/chosen.js), or written in its key field in
// Settings › Models › Web search (src/config.js). See README.md.
//
// Only the plugin function is exported: magpie calls every function an
// entry file exports as a plugin.

import { chosenSources, fieldKeys, savedKeys, withKeys } from "./src/chosen.js"
import { ConfigError, HOW, PAGE, parseSources } from "./src/config.js"
import { makeLog } from "./src/log.js"
import { isTest, mixSearch, testEach } from "./src/mix.js"

export const SearchMix = async (_input, options = {}) => {
  const width = Math.max(1, Math.trunc(Number(options?.width)) || 2)
  const order = options?.order === "random" ? "random" : "listed"
  const perSourceMs = Math.max(1, Number(options?.perSourceSeconds) || 10) * 1000
  const log = typeof options?.logDir === "string" && options.logDir ? makeLog(options.logDir) : undefined
  const search = (request, ctx, sources, startedAt) =>
    (isTest(request) ? testEach : mixSearch)({ ...request, sources, width, order, perSourceMs, signal: ctx?.abort, log, startedAt })

  const chosen = chosenSources(options)
  const saved = savedKeys(options)
  const sourcesOf = (key) => {
    if (chosen) {
      if (chosen.error) throw chosen.error
      return withKeys(chosen.sources, saved, fieldKeys(key))
    }
    if (!String(key ?? "").trim()) throw new ConfigError(`no sources yet: pick two or more on ${PAGE} in magpie's sidebar, then save`)
    const sources = parseSources(key)
    // one source is what magpie hands over when the sources were split
    // by spaces or commas: magpie takes those as several keys, one a search
    if (sources.length < 2) throw new ConfigError(`magpie-search-mix needs at least two sources: ${HOW}`)
    return sources
  }

  const mix = {
    name: "magpie-search-mix",
    // Its keys are typed on its page, so it is added with nothing typed, before
    // the page is set up or after: magpie asks for none (0.1.8089), and one
    // that doesn't know "key" takes it as optional. What a key field holds from
    // before is still handed over.
    key: false,
    keyOptional: true,
    execute: async ({ query, count, key }, ctx) => {
      const startedAt = performance.now()
      return search({ query, count }, ctx, sourcesOf(key), startedAt)
    },
  }
  return { search: { mix } }
}
