# magpie-search-mix

[中文说明](README.zh-CN.md)

A web search API for [magpie](https://github.com/yetone/magpie) that asks two or more search APIs at once and gives the agent their pages together: taken in turn from each, a page they both found kept once.

Pick the sources and their order on a page in magpie's sidebar, and let magpie keep the keys. There is nothing to write by hand.

![The Search Mix page](https://raw.githubusercontent.com/mdwsk88/magpie-search-mix/main/docs/page.png)

Two mixed are often more accurate than one alone: DeepSeek, for example, may do better on Chinese pages, and Tavily or You.com on the rest. In [a small test](#how-many-pages), DeepSeek and You.com in turn scored higher than either alone.

An unofficial community plugin by mdwsk88. It is not part of magpie.

magpie v0.1.3199 and later can also mix search APIs by itself. See [magpie's own mix mode](#magpies-own-mix-mode) for how the two differ.

## What it does

When an agent searches through magpie (Claude Code's WebSearch, Codex's web_search, or magpie's web-search MCP server) and magpie-search-mix is first in magpie's Web search list:

1. It asks the first two of its sources at once.
2. A source that fails, finds nothing, takes longer than 10 seconds, or has every key resting after a refusal gives its place to the next source that hasn't been asked yet.
3. It takes the pages in turn: each source's first, then each one's second, and so on. A page two sources found is kept once (by its address, tracking parts such as `utm_*`, `gclid` and `fbclid` aside), up to the number of pages the search asked for.

If every source finds nothing, it returns no pages. If every source fails, it fails. Either way magpie goes on to the next search API in its list, so keep your usual APIs below it as a fallback.

## Search APIs it can mix

Each one is asked, and its reply read, the way magpie asks the same API in its own Web search list.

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

### 1. Pick the sources

Once installed, magpie's sidebar has **Search Mix** under **Plugins** (with the navigation at the top, it is next to **Plugins**).

Start from a common mix, or pick your own with **Add a source**: two at least. Drag the handle at the left of a row to move it, or focus the handle and press the up and down arrows. The sources above **Standby** are asked in every search. Those below take the place of one that fails or finds nothing. Then press **Save**.

The settings at the right of a row take an address of your own, such as a relay or gateway. A source that needs no key, such as You.com or Parallel, can be given yours there.

### 2. Type the keys

Skip this when none of the sources needs a key.

Once the sources are saved on the page, open **Providers › Add a provider** and pick **Search Mix API keys** under **From plugins**. magpie asks for one key after another and keeps them in its own sign-in file. It calls this signing in, but there is no account to make: only keys are typed. Until then it passes magpie-search-mix by and asks the next search API in its list.

- Several keys for one source are split by `|`. They are used in turn, and one that is refused rests.
- A key field you wrote before can be pasted whole into the first box, which answers for every source. Copy it from its row in **Settings › Models › Web search** before you save sources on the page: the row doesn't show it afterwards.
- To change or add a key, press **Providers › Search Mix API keys › Sign in again**, type that one and leave the others empty to keep them.
- The account is named for its sources. One still without a key has ✗ before its name.

### 3. Turn it on and test it

In **Settings › Models › Web search**, add **magpie-search-mix** and drag it to the top.

Press **Test** on its row and every source is searched once. When all answer, it shows the time they took. When one doesn't, it says which and why: `✗ You.com: 429 (rate limited) · ✓ DeepSeek · ✓ Tavily`.

### In the key field instead

The page is optional. Sources and keys can be written in magpie-search-mix's key field, joined by `+`. With **Subscription accounts** turned off in magpie there is no signing in, and this is the only way for a source that needs a key.

```text
deepseek=sk-…+you+tavily=tvly-…
```

From a terminal:

```sh
magpie search add magpie-search-mix:mix 'deepseek=sk-…+you+tavily=tvly-…'
magpie search move magpie-search-mix:mix 1
```

Once sources are saved on the page, the page decides, and the key field is left as it is, unused. To go back to it, remove every source on the page and save.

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

Use `+` between sources, not spaces, commas or semicolons: magpie splits a key field at those into several keys and hands a search API one of them per search. If the plugin is handed a single source, it says so in magpie's request log rather than search with it.

An error about the key field names the source by its position and says what is wrong, never what was typed there, so a misplaced key stays out of the logs. A leading, trailing or doubled `+` is an error too.

### Where the keys go

Either way magpie keeps the keys. The plugin sends each one only to its own API, or to the address you set for that source, and reads no file of magpie's. The page never sees a key and has no network: all it can read is the plugin's own options and the names of your providers, which tell it whether you are signed in.

## Options

The first four are on the page. A terminal can set them too. It replaces all of them, so write the ones you want to keep as well:

```sh
magpie plugin options magpie-search-mix '{"sources": ["deepseek", "you", "tavily"], "width": 3}'
```

| Option | Default | Meaning |
|---|---|---|
| `sources` | none | the sources picked on the page, such as `["deepseek", "you", {"api": "searxng", "url": "https://searx.example.com"}]`. With `"key": true`, one that needs no key is asked with yours. Options are shown as they are, so never write a key here |
| `width` | `2` | how many sources are asked at once |
| `order` | `"listed"` | the order the sources are asked in: `"listed"`, as they are listed; `"random"`, shuffled anew for each search. `{"width": 1, "order": "random"}` asks one source at random each time, the next taking its place if it fails |
| `perSourceSeconds` | `10` | how long a source is waited for before the next one takes its place; a whole search takes 25 seconds at most |
| `logDir` | none | a folder to log each search to (`search-mix.jsonl`): each source's time, pages or error. Never the query or a key |

**A search takes 25 seconds at most.** All the sources, stand-ins and further keys share that time. When it is up, no other source is asked and the pages found so far are returned; only a search with none fails. magpie waits 30 seconds for an attempt, which leaves a few to merge and return. A timeout alone doesn't rest a key.

Each JSON reply can be up to 10 MiB. For MCP event streams the same limit applies to the bytes read through the matching event. If a successful HTTP reply exceeds the limit, the plugin tries the next source. An HTTP refusal still rests the key even if its body is too large to read.

A query longer than an API takes is cut to its limit: DeepSeek 128 characters, Doubao 100, Zhipu 70, You.com's free search and Brave 50 words and 400 characters.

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

magpie v0.1.3199 and later can mix the search APIs set up in its own Web search list, from [yetone/magpie#2845](https://github.com/yetone/magpie/issues/2845). It is off by default. To mix every enabled search API, set **Ask the search APIs** to **All at once** in **Settings › Models › Advanced**. To mix only some of them, or to turn it off, use a terminal:

```sh
magpie search mix deepseek,you,tavily
magpie search mix off
```

It asks all the APIs it mixes at once and gives the agent up to twice the search's number of pages, at most 20. This plugin differs in three ways:

- It asks `width` sources at once, 2 by default; the others only stand in for one that fails. So when you mix three or more APIs, a search asks fewer of them than magpie's mode, which asks every mixed API each time.
- Its pages stay within the search's number.
- Its sources are picked on its own page, not set up one by one in magpie's list.

If your magpie has its own mix mode and you don't need these, try that first.

Don't run both. With this plugin, leave **Ask the search APIs** on **In order**: **All at once** asks the plugin and the other APIs in the list together, so an API that is also one of the plugin's sources is asked twice.

## Costs

Each search costs one search on every source asked: two by default, more when one gives its place to the next. **Test** searches every source once. Check each API's own pricing and free allowance.

## Development

```sh
bun test
SEARCH_MIX_SOURCES='you+tavily=tvly-…' bun scripts/try.js "a question"
```

`scripts/try.js` runs one search with real APIs and prints what each source did and the merged pages, never a key.

To add a search API, add an entry to `src/vendors.js` (how to ask it and how to read its reply) and tests to `test/vendors.test.js`, then run `bun run page` to update the page's list. One that takes its own request goes in `src/vendors-rest.js`; one that speaks MCP goes in `src/vendors-mcp.js`, over the client in `src/mcp.js`. Their tests are `test/vendors-rest.test.js` and `test/vendors-mcp.test.js`.

## License

MIT. `test/fixtures/` holds example replies from magpie's own tests, under magpie's MIT License (see `test/fixtures/NOTICE.md`). The logos on the page are from lobe-icons and simple-icons (see `page/NOTICE.md`).
