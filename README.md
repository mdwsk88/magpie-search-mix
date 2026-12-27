# magpie-search-mix

[中文说明](README.zh-CN.md)

A web search API for [magpie](https://github.com/yetone/magpie) that asks two or more search APIs at once and gives the agent their pages together: taken in turn from each, a page they both found kept once.

**[Set up your mix visually](#set-it-up)**. Choose from 31 sources, arrange them and enter keys or addresses as prompted. You can also import an existing mix.

In [a small personal test](#how-many-pages), DeepSeek and You.com together scored higher than either alone. Results depend on the questions and the sources.

An unofficial community plugin by mdwsk88. It is not part of magpie.

magpie v0.1.3199 and later can also mix search APIs by itself. See [magpie's own mix mode](#magpies-own-mix-mode) for how the two differ.

## What it does

When magpie calls this plugin with the default options, it proceeds as follows. A native mix can take priority even when this entry is first.

1. It asks the first two of its sources at once.
2. While time remains, a source that fails, finds nothing, takes longer than 10 seconds, or has every key resting after a refusal gives its place to the next unused source.
3. It takes the pages in turn: each source's first, then each one's second, and so on. A page two sources found is kept once (by its address), up to the number of pages the search asked for.

One source with pages is enough to return results. A successful test of the plugin does not check every source. If all sources respond normally with no pages, the result is empty. If there are no pages and at least one failure, the plugin reports a combined error without an HTTP status for the whole key field. Magpie can then try another entry. Choose fallbacks that do not repeat the same sources.

## Search APIs it can mix

The same name in another plugin or in magpie may use a different protocol or require different credentials.

| Id | Search API | Key |
|---|---|---|
| `tavily` | Tavily | needed |
| `brave` | Brave Search | needed |
| `exa` | Exa | needed |
| `firecrawl` | Firecrawl | needed |
| `you` | You.com | optional: without one, its free search (100 a day for each address) |
| `deepseek` | DeepSeek search | needed |
| `volcengine` | Doubao Search (Volcengine) | needed |
| `wsa` | Yuanbao Search (Tencent Cloud) | needed |
| `searxng` | SearXNG | optional; needs its address |
| `anysearch` | AnySearch | optional: without one, its public search |
| `bocha` | Bocha | needed |
| `jina` | Jina | needed |
| `kagi` | Kagi | needed |
| `keenable` | Keenable | optional: without one, its public endpoint |
| `linkup` | Linkup | needed |
| `metaso` | Metaso | needed |
| `moonshot` | Moonshot | needed |
| `moonshot-cn` | Moonshot CN | needed |
| `ollama` | Ollama | needed |
| `parallel` | Parallel | optional: without one, its keyless MCP search; with one, its REST search |
| `perplexity` | Perplexity | needed |
| `querit` | Querit | needed |
| `serpapi` | SerpApi | needed |
| `serper` | Serper | needed |
| `stepfun` | StepFun | needed |
| `tinyfish` | TinyFish | optional: without one, its keyless MCP search; with one, its REST search |
| `zai` | Z.ai | needed |
| `zai-coding` | Z.ai Coding Plan | needed: a Coding Plan key, asked over MCP |
| `zhipu` | Zhipu | needed |
| `zhipu-coding` | Zhipu Coding Plan | needed: a Coding Plan key, asked over MCP |
| `search1api` | Search1API | needed: a static key from s1.dev, not magpie's own login |

## Install

```sh
magpie plugin add github:mdwsk88/magpie-search-mix
```

## Set it up

### Use the editor

1. Enable a version with the editor and open **Plugins › Search Mix** in magpie's sidebar. The initial `you+parallel` mix is a keyless example. The editor does not read your current settings.
2. Click **Choose sources**, uncheck any examples you don't want and select your sources. Or select **Import mix** and paste a complete key field you already have. A failed import keeps the draft. A successful one replaces only the sources.
3. Keep at least two sources. Drag the handle on the left, or focus it and use the up and down arrows. Expand a row to add rotating keys or another address. Group keys for the same source and address in one row. Resolve duplicate or missing entries before copying.
4. Click **Copy mix**. Check [magpie's own mix mode](#magpies-own-mix-mode) to avoid enabling the same source twice. For a new entry, select **magpie-search-mix** under **Settings › Models › Web search**, paste into the key field and click **Add**. Move it to the top if it should run first. For an existing entry follow [Replacing a saved combination](#replacing-a-saved-combination).
5. Only use **Copy strategy** to change the active strategy. Under **Plugins › Installed › magpie-search-mix › Options**, update `width`, `order` and `perSourceSeconds`, keeping `logDir` and other fields. Paste the mix first so the second copy won't overwrite it on the clipboard. **Reset defaults** affects only the draft. The key field leaves the strategy unchanged.

**Format valid** means the draft passed local checks. The editor does not test keys, quotas or connectivity, persist drafts, change magpie settings or contact search sources. The preview masks keys and addresses. Copy places the full mix on the system clipboard. If copying is blocked, follow the manual copy prompt. Consider clipboard history and device sync. Use **Clear** when done and clear the clipboard separately.

### Manual setup

If the editor is unavailable, you can still enter the original format in the key field.

```text
deepseek=sk-…+you+tavily=tvly-…
```

The key field holds the sources in the order they are asked (unless the `order` option is `"random"`), joined by `+`. Each source is:

```text
<id>[=<key>[|<key>…]][@<base url>]
```

| Example | Meaning |
|---|---|
| `you` | You.com's free search |
| `anysearch` | AnySearch's public search, no key |
| `parallel` | Parallel's keyless MCP search |
| `tavily=tvly-a\|tvly-b` | Tavily with two keys, taking turns; a refused one rests |
| `searxng@https://searx.example.com` | your SearXNG |
| `tavily=tvly-a@https://relay.example.com/tavily` | Tavily at an address of your own, as magpie's `url=` |
| `search1api=s1-…` | Search1API with its static key |

Use one unbroken string with at least two sources. Magpie splits on spaces, commas and semicolons and passes just one key field value per search. A leading, trailing or doubled `+` now reports an empty source. The format has no escape for a literal `+` in a key. Configuration errors identify the position (starting at 1) and may name a recognized API. They omit unknown input, keys and addresses.

Keep the combined value in magpie's key field. Keep it out of plugin options, shell history and diagnostics. The plugin reads no magpie files. Check any custom address before sending keys to it.

### Replacing a saved combination

In [magpie v0.1.6896](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gui/assets/plugins/search/settings.js#L110), Add appends a value. Pause the plugin's search entry, add the complete new combination, verify it is enabled, disable the old one, then resume the entry. Leaving both on can rotate them. To undo the change, pause again, enable the old combination first, then disable the new one and resume. A key-required entry must retain [at least one enabled key](https://github.com/yetone/magpie/blob/v0.1.6896/internal/provider/search_api.go#L631-L685).

## Options

```sh
magpie plugin options magpie-search-mix '{"width": 3}'
```

| Option | Default | Meaning |
|---|---|---|
| `width` | `2` | how many sources are asked at once |
| `order` | `"listed"` | the order the sources are asked in: `"listed"`, as written in the key field; `"random"`, shuffled anew for each search. `{"width": 1, "order": "random"}` asks one source at random each time, the next taking its place if it fails |
| `perSourceSeconds` | `10` | seconds per source, limited by the remaining search time |
| `logDir` | none | a folder to log each search to (`search-mix.jsonl`): each source's time, pages or error. Never the query or a key |

**Time limit.** All slots, replacements and key attempts in one plugin call share 25 seconds. For example, if A succeeds right away while B and C each time out after 10 seconds, D has about 5 seconds left. When time runs out, the plugin signals cancellation, stops scheduling searches and merges completed results. With no pages, a timeout is a plain error. A timeout alone does not put keys on cooldown.

The fixed limit leaves about 5 seconds for overhead in a [30-second attempt](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search_api.go#L272-L281) ([two minutes divided by four](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search.go#L64-L68)). It also applies to older configurations with a longer per-source limit. An earlier host cancellation or a blocked event loop can prevent delivery. There is no new setting. MCP session cleanup may finish separately.

Each JSON reply can be up to 10 MiB. For MCP event streams the same limit applies to the bytes read through the matching event. If a successful HTTP reply exceeds the limit, the plugin tries the next source while time remains. An HTTP refusal still rests the key even if its body is too large to read.

Diagnostics use local explanations and recognized error codes. They omit the upstream error message and raw response body.

## How many pages

magpie gives the agent a search API's pages up to the number the search asked for. Claude Code's WebSearch and Codex's web_search name no number, so magpie uses its **Results per search** setting: 6 by default, 1 to 20 (magpie v0.1.3199 and later; before that, always 6). magpie's web-search MCP server takes the number its caller names, 1 to 20. This plugin mixes within that number.

In a small personal test of 60 questions, each with a known answer and official site, 6 pages were scored on whether they held the official site and the answer (120 points in all):

| 6 pages from | Score |
|---|---|
| DeepSeek and You.com, in turn | 111 |
| You.com alone | 108 |
| DeepSeek, You.com and Tavily, in turn | 108 |
| Tavily alone | 101 |
| DeepSeek alone | 94 |

With only 6 pages, a third source mostly pushes out good pages of the first two, which is why `width` is 2. Which API was best alone changed with the questions: Tavily on an earlier set of 20, You.com on these 60. Which two you mix matters too: Tavily and DeepSeek in turn scored 106 here. Your results will depend on your questions.

## magpie's own mix mode

With at least two enabled search APIs, [magpie v0.1.6896](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gui/assets/plugins/search/settings.js#L249-L280) offers **In order** and **All at once** under **Settings › Models › Advanced**. To pick a subset or clear the selection, the CLI also supports these commands.

```sh
magpie search mix deepseek,you,tavily
magpie search mix off
```

| Choice | Native mix | This plugin |
|---|---|---|
| Setup | Manage and test individual entries in magpie | Edit each source visually and paste one combined field. Supports several addresses for the same API |
| Scheduling | All selected entries at once | Up to `width` at once, in listed or random order |
| A returns pages, B fails or finds nothing, C is spare | [Keep A](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search_api.go#L144-L207). Try C only if the group has no pages | Keep A and try C for B's slot |
| Page limit | Twice the requested count, capped at 20 | Requested count, capped at 20 |

**Use one scheduler.** For native mixing, disable the plugin entry before selecting sources. For plugin mixing, select **In order** and disable duplicate individual entries. A native group can run ahead of the plugin regardless of list order. **All at once** can call the plugin and individual entries together. Even outside the group, a fallback can ask the same API again after the group or the plugin fails. [Quick check](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/pipeline_check.go#L229-L252) checks enabled entries individually, even in ordered mode.

## Costs

`width` limits concurrent sources. Fallbacks, key rotation and retries can increase requests. Charges depend on each provider's terms.

## Development

`bun scripts/build-page.js` refreshes `page/catalog.js` from the sources. Supply an output path to also build an offline HTML editor with the same features and browser-based copying. These commands need no credentials.

```sh
bun scripts/build-page.js ../search-mix.html
bun test --no-install
```

For a separate live test, set `SEARCH_MIX_SOURCES` securely and run `bun scripts/try.js "a question"`. This contacts real APIs and prints what each source did and the merged pages, never a key.

To add a search API, add an entry to `src/vendors.js` (how to ask it and how to read its reply) and tests to `test/vendors.test.js`. One that takes its own request goes in `src/vendors-rest.js`; one that speaks MCP goes in `src/vendors-mcp.js`, over the client in `src/mcp.js`. Their tests are `test/vendors-rest.test.js` and `test/vendors-mcp.test.js`.

## License

MIT. `test/fixtures/` holds example replies from magpie's own tests, under magpie's MIT License (see `test/fixtures/NOTICE.md`).
