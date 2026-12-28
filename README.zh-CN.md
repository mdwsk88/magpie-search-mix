# magpie 混合搜索插件（magpie-search-mix）

[English](README.md)

给 [magpie](https://github.com/yetone/magpie) 加一个联网搜索 API：一次同时问两家（或更多）搜索 API，把它们找到的网页一起交给智能体。各家结果交替排列，几家都找到的同一网页只留一条。

在 magpie 侧栏的页面里选来源、调顺序，密钥交给 magpie 保存，不用手写配置。

![混合搜索页面](https://raw.githubusercontent.com/mdwsk88/magpie-search-mix/main/docs/page.zh-CN.png)

两家混合往往比只用一家更准：比如 DeepSeek 找中文网页可能更好，Tavily 或 You.com 找其他网页可能更好。在[一次小规模测试](#最多给几条)里，DeepSeek 和 You.com 交替的得分比只用其中任何一家都高。

这是 mdwsk88 写的非官方社区插件，不属于 magpie。

magpie v0.1.3199 及以后的版本自己也能混合搜索，两者的区别见 [magpie 自带的混合模式](#magpie-自带的混合模式)。

## 它做什么

把 magpie-search-mix 排在 magpie「联网搜索」列表第一位后，智能体经 magpie 联网搜索时（Claude Code 的 WebSearch、Codex 的 web_search、magpie 的联网搜索 MCP 服务器）：

1. 同时问它的前两个来源；
2. 某个来源失败、没找到、超过 10 秒没回，或者它的密钥被拒后都在暂停期，就由下一个还没问过的来源顶上；
3. 交替取结果：先取各家的第 1 条，再取各家的第 2 条，依此类推。同一网页（按网址判断，不管 `utm_*`、`gclid`、`fbclid` 这类跟踪参数）只留一条，最多取这次搜索要的条数。

各家都没找到时返回空结果；各家都失败时报错。这两种情况 magpie 都会接着问列表里的下一个搜索 API，所以把你平时用的搜索 API 排在它后面做后备。

## 能混合的搜索 API

每家的调用和结果读取方式，都和 magpie 自己「联网搜索」列表里同一家的做法一致。

| 标识 | 搜索 API | 密钥 |
|---|---|---|
| `tavily` | Tavily | 需要 |
| `brave` | Brave Search | 需要 |
| `exa` | Exa | 需要 |
| `firecrawl` | Firecrawl | 需要 |
| `you` | You.com | 可选：不填用免费搜索（每个网络地址每天 100 次） |
| `deepseek` | DeepSeek 搜索 | 需要 |
| `volcengine` | 豆包搜索（火山引擎） | 需要 |
| `wsa` | 元宝搜索（腾讯云） | 需要 |
| `searxng` | SearXNG | 可选；需要它的地址 |
| `anysearch` | AnySearch | 可选：不填用它的公共搜索 |
| `bocha` | Bocha | 需要 |
| `jina` | Jina | 需要 |
| `kagi` | Kagi | 需要 |
| `keenable` | Keenable | 可选：不填用它的公共接口 |
| `linkup` | Linkup | 需要 |
| `metaso` | Metaso | 需要 |
| `moonshot` | Moonshot | 需要 |
| `moonshot-cn` | Moonshot 中国站 | 需要 |
| `ollama` | Ollama | 需要 |
| `parallel` | Parallel | 可选：不填走它的匿名 MCP 搜索；填了走 REST 搜索 |
| `perplexity` | Perplexity | 需要 |
| `querit` | Querit | 需要 |
| `serpapi` | SerpApi | 需要 |
| `serper` | Serper | 需要 |
| `stepfun` | StepFun | 需要 |
| `tinyfish` | TinyFish | 可选：不填走它的匿名 MCP 搜索；填了走 REST 搜索 |
| `zai` | Z.ai | 需要 |
| `zai-coding` | Z.ai 编程套餐 | 需要：编程套餐（Coding Plan）的密钥，走 MCP |
| `zhipu` | 智谱 | 需要 |
| `zhipu-coding` | 智谱编程套餐 | 需要：编程套餐（Coding Plan）的密钥，走 MCP |
| `search1api` | Search1API | 需要：从 s1.dev 申请的静态密钥，不用 magpie 自己的登录态 |

## 安装

```sh
magpie plugin add github:mdwsk88/magpie-search-mix
```

## 配置

### 1. 选来源

安装后，magpie 侧栏的 **插件** 分组里会多出 **混合搜索**（用顶部导航栏时，它在 **插件** 旁边）。

点一个常用组合，或者用 **添加来源** 自己挑，至少两家。拖动每行左边的手柄调整顺序，也可以选中手柄后按上下方向键。「候补」以上的来源每次都问；以下的只在前面有一家失败或没结果时顶上。改完点 **保存**。

每行右边的设置里，可以把地址换成你自己的中转或网关。You.com、Parallel 这类不用密钥的来源，也可以改用自己的密钥。

### 2. 填密钥

来源都不需要密钥时，跳过这一步。

在页面里保存来源后，打开 **供应商 › 添加供应商**，在 **来自插件** 里选 **Search Mix API keys**。magpie 会逐家询问密钥，并保存在它自己的登录文件里。magpie 把这一步叫「登录」，其实只是填密钥，不用注册账号。填好之前，magpie 会跳过 magpie-search-mix，用列表里的下一个搜索 API。

- 同一家有多把密钥时，用 `|` 分开填。它们轮流使用，被拒的先暂停。
- 以前在密钥栏里写过组合串的，把整串粘贴进第一个框，一次填完。要在页面里保存来源之前，先到 **设置 › 模型 › 联网搜索** 那一行复制它：保存后，那里就不显示密钥栏了。
- 要更换或补填时，点 **供应商 › Search Mix API keys › 重新登录**，只填要改的，其他留空就会保留。
- 账号名列出了各家来源，还没有密钥的前面标着 ✗。

### 3. 启用和测试

在 **设置 › 模型 › 联网搜索** 里添加 **magpie-search-mix**，拖到第一位。

点它那一行的 **测试**，插件会向每一家各搜一次。都正常时显示用时；有问题时写明是哪一家、什么原因，例如 `✗ You.com: 429 (rate limited) · ✓ DeepSeek · ✓ Tavily`。

### 写在密钥栏里

也可以不用页面，把来源和密钥写进 magpie-search-mix 的密钥栏，用 `+` 连接。在 magpie 里关闭了 **订阅账号** 时不能登录，需要密钥的来源只能用这种写法。

```text
deepseek=sk-…+you+tavily=tvly-…
```

也可以用命令行：

```sh
magpie search add magpie-search-mix:mix 'deepseek=sk-…+you+tavily=tvly-…'
magpie search move magpie-search-mix:mix 1
```

页面里保存过来源后，就以页面为准，密钥栏的内容留着不用。在页面里移除全部来源再保存，就改回密钥栏。

密钥栏按提问顺序写来源（`order` 选项设为 `"random"` 时除外），来源之间用 `+` 连接。每个来源的写法：

```text
<标识>[=<密钥>[|<密钥>…]][@<基础地址>]
```

| 例子 | 含义 |
|---|---|
| `you` | You.com 免费搜索 |
| `anysearch` | AnySearch 的公共搜索，不用密钥 |
| `parallel` | Parallel 的匿名 MCP 搜索 |
| `tavily=tvly-a\|tvly-b` | Tavily 两把密钥轮流用；被拒的那把先暂停 |
| `searxng@https://searx.example.com` | 你自己的 SearXNG |
| `tavily=tvly-a@https://relay.example.com/tavily` | 走你自己的地址访问 Tavily，同 magpie 的 `url=` |
| `search1api=s1-…` | 用静态密钥访问 Search1API |

来源之间要用 `+`，不要用空格、逗号或分号：magpie 会在这些地方把密钥栏拆成几把“密钥”，每次搜索只交给插件其中一段。插件如果只收到一个来源，会在 magpie 的请求日志里报错说明，而不会只用这一个来源去搜。

写错时，报错只说第几个来源错在哪里，不显示你填的内容，以免把密钥带进日志。开头、结尾或连续的 `+` 也算写错。

### 密钥去哪里

两种写法的密钥都由 magpie 保管。插件只把每把密钥发给它对应的搜索 API，或你为这个来源设置的地址，不读 magpie 的任何文件。页面看不到密钥，也不联网：它能读到的只有插件自己的选项，和供应商的名称（用来判断有没有登录）。

## 选项

前四项在页面里就能改。也可以用命令行，它会替换全部选项，所以要把想保留的一起写上：

```sh
magpie plugin options magpie-search-mix '{"sources": ["deepseek", "you", "tavily"], "width": 3}'
```

| 选项 | 默认 | 含义 |
|---|---|---|
| `sources` | 无 | 页面里选的来源，例如 `["deepseek", "you", {"api": "searxng", "url": "https://searx.example.com"}]`。不用密钥的来源加上 `"key": true`，就改用自己的密钥。选项是明文显示的，不要把密钥写在这里 |
| `width` | `2` | 同时问几个来源 |
| `order` | `"listed"` | 问来源的顺序：`"listed"` 按列出的顺序；`"random"` 每次搜索先随机打乱。`{"width": 1, "order": "random"}` 就是每次随机问一家，失败时由下一家顶上 |
| `perSourceSeconds` | `10` | 每个来源最多等几秒，超时由下一个顶上；整次搜索最多 25 秒 |
| `logDir` | 无 | 写日志的文件夹（`search-mix.jsonl`）：每个来源的用时、条数或错误；不记查询词和密钥 |

**整次搜索最多 25 秒。** 所有来源、补位和换密钥共用这段时间。到时不再问新的来源，先返回已经拿到的结果；一条都没有才报错。magpie 每次最多等 30 秒，留出的几秒用来合并和返回。单纯超时不会让密钥暂停。

每份 JSON 响应最多读取 10 MiB。MCP 事件流从开始读取到找到匹配事件，也受这个上限约束。HTTP 成功响应超限时，插件会尝试下一个来源。上游明确拒绝密钥时，即使错误正文超限，该密钥仍会进入冷却期。

查询太长时，插件按各家的上限截短再问：DeepSeek 128 字，豆包 100 字，智谱 70 字，You.com 免费搜索和 Brave 50 个词、400 个字符。

错误提示和日志使用本地说明和可识别的错误码，省略上游错误消息和原始响应正文。

## 最多给几条

magpie 交给智能体的搜索结果，不会超过这次搜索要的条数。Claude Code 的 WebSearch 和 Codex 的 web_search 不指定条数，magpie 就按设置里的 **每次搜索的结果条数** 给：默认 6 条，可设 1–20 条（magpie v0.1.3199 起；之前固定 6 条）。magpie 的联网搜索 MCP 服务器按调用方指定的条数给，1–20 条。这个插件只在这个条数内混合。

一次 60 题的小规模个人测试：每题都有已知答案和官方网站，看给出的 6 条结果里有没有官方网站、有没有答案（满分 120）：

| 6 条结果来自 | 得分 |
|---|---|
| DeepSeek 和 You.com 交替 | 111 |
| 只用 You.com | 108 |
| DeepSeek、You.com、Tavily 交替 | 108 |
| 只用 Tavily | 101 |
| 只用 DeepSeek | 94 |

只给 6 条时，加入第三家多半会把前两家的好结果挤掉，所以 `width` 默认是 2。单独用时哪家最好会随题目变化：之前一组 20 题是 Tavily，这 60 题是 You.com。混合哪两家也有影响：Tavily 和 DeepSeek 交替在这组题里只有 106 分。实际效果取决于你的问题。

## magpie 自带的混合模式

magpie v0.1.3199 起，可以把它自己「联网搜索」列表里配好的搜索 API 混合起来用，来自 [yetone/magpie#2845](https://github.com/yetone/magpie/issues/2845)。默认关闭。要混合全部已启用的搜索 API，在 **设置 › 模型 › 高级** 把 **搜索 API 的调用方式** 改成 **同时调用**。只混合其中几家，或者关掉，用命令行：

```sh
magpie search mix deepseek,you,tavily
magpie search mix off
```

它同时问所有参与混合的 API，最多给这次搜索条数的 2 倍，不超过 20 条。这个插件有三点不同：

- 同时只问 `width` 个来源（默认 2 个），其余的只在有来源失败时顶上。所以混合三家或更多时，它每次搜索问的 API 比 magpie 自带模式少（自带模式每次都问所有参与混合的 API）；
- 给出的结果不超过这次搜索要的条数；
- 来源在插件自己的页面里选，不用在 magpie 的列表里逐个配置。

如果你的 magpie 已经有自带的混合模式，又用不着这几点，建议先试自带的。

两种混合不要同时开。用这个插件时，把 **搜索 API 的调用方式** 留在 **按顺序**：选了 **同时调用**，magpie 会同时问插件和列表里的其他 API，插件里已有的来源就会被问两次。

## 费用

每次搜索会在每个被问到的来源各花一次：默认两家，某家失败由下一家顶上时会更多。点 **测试** 时每一家都会搜一次。请查看各家的价格和免费额度。

## 开发

```sh
bun test
SEARCH_MIX_SOURCES='you+tavily=tvly-…' bun scripts/try.js "一个问题"
```

`scripts/try.js` 用真实接口跑一次搜索，打印每个来源的情况和合并后的结果，不打印密钥。

要增加一个搜索 API，在 `src/vendors.js` 里加一项（怎么问、怎么读回复），并在 `test/vendors.test.js` 里补测试，再运行 `bun run page` 更新页面里的来源名单。自带整套请求的源写进 `src/vendors-rest.js`；走 MCP 的源写进 `src/vendors-mcp.js`，用的是 `src/mcp.js` 里的客户端。它们的测试分别是 `test/vendors-rest.test.js` 和 `test/vendors-mcp.test.js`。

## 许可证

MIT。`test/fixtures/` 里是 magpie 自己测试用的示例回复，按 magpie 的 MIT 许可证使用（见 `test/fixtures/NOTICE.md`）。页面里的图标来自 lobe-icons 和 simple-icons（见 `page/NOTICE.md`）。
