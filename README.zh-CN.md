# magpie 混合搜索插件（magpie-search-mix）

[English](README.md)

给 [magpie](https://github.com/yetone/magpie) 加一个联网搜索 API：一次同时问两家（或更多）搜索 API，把它们找到的网页一起交给智能体。各家结果交替排列，几家都找到的同一网页只留一条。

**[打开混合搜索配置台](#配置)**，从 31 个来源中勾选、排序，按提示填写密钥或地址。已有组合串也可以导入修改。

在[一次小规模个人测试](#最多给几条)里，DeepSeek 和 You.com 交替的得分比只用其中任何一家都高。实际效果取决于问题和来源。

这是 mdwsk88 写的非官方社区插件，不属于 magpie。

magpie v0.1.3199 及以后的版本自己也能混合搜索，两者的区别见 [magpie 自带的混合模式](#magpie-自带的混合模式)。

## 它做什么

magpie 调用插件时，默认按以下步骤搜索。即使把插件排在第一位，宿主也可能优先执行原生混搜。

1. 同时问它的前两个来源；
2. 时间允许时，某个来源失败、没找到、超过 10 秒没回，或者它的密钥被拒后都在暂停期，就由下一个还没问过的来源顶上。
3. 交替取结果：先取各家的第 1 条，再取各家的第 2 条，依此类推。同一网页（按网址判断）只留一条，最多取这次搜索要的条数。

只要有一家找到网页，插件就能返回结果。插件条目测试成功不能说明每家都正常。全部正常响应但都没找到时返回空列表。没有网页且至少一家出错时，插件返回汇总错误，不给整个组合附加 HTTP 状态码。magpie 还可以继续尝试下一条，后备条目应尽量避免同源。

## 能混合的搜索 API

宿主或其他插件中的同名来源，协议和鉴权方式可能有差别。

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

### 用配置台生成

1. 启用带页面的插件版本后，在 magpie 侧栏的 **插件 › 混合搜索配置** 打开配置台。初始的 `you+parallel` 是免密钥示例，页面不会读取当前配置。
2. 点 **选择搜索源**，取消不需要的示例，勾选所需来源。也可以点 **导入配置**，粘贴手头已有的完整组合串。导入失败会保留草稿，成功只替换来源。
3. 至少保留两个来源。拖动左侧手柄排序，或选中手柄后按上下方向键。展开一行可添加轮换密钥或另一个地址。同一来源、同一地址的密钥放在一行。复制前按提示修正重复项或缺失项。
4. 点 **复制组合串**。先核对[原生混搜](#magpie-自带的混合模式)，避免两边启用同一来源。首次设置时，在 **设置 › 模型 › 联网搜索** 选择 **magpie-search-mix**，粘贴到密钥栏，点 **添加**。由插件优先搜索时，将它排到第一位。已有组合请按下方的[替换步骤](#更新已有组合串)操作。
5. 只有需要更改已生效的策略时，才另行点 **复制策略参数**。在 **插件 › 已安装 › magpie-search-mix › 选项** 更新 `width`、`order`、`perSourceSeconds`，保留 `logDir` 等其余字段。先粘贴组合串再复制策略，避免覆盖剪贴板。**恢复默认**只重置草稿，组合串本身不会改变策略。

**格式正确**只代表本地校验通过。配置台不会测试密钥、余额或连通性，也不会保存草稿、写入宿主设置或请求搜索源。预览隐藏密钥和地址，复制会把完整内容放入系统剪贴板。若复制受限，可按提示手动复制。请留意剪贴板历史和跨设备同步，用完点 **清空**，另行清理剪贴板。

### 手动配置

没有页面入口时，也可在密钥栏按原格式填写。

```text
deepseek=sk-…+you+tavily=tvly-…
```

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

至少填写两个来源，整串连写。magpie 会按空格、逗号和分号拆分密钥，每次只交给插件一段。开头、结尾或连续出现的 `+` 现在会报来源为空。现有格式无法转义密钥本身的 `+`。配置错误会提示从 1 开始的来源序号和错误类型，来源名只显示已识别的 API，不回显未知片段、密钥或地址。

组合串只放在 magpie 的密钥栏，避免写入插件选项、命令行历史或诊断记录。插件不读 magpie 的文件。使用自定义地址前，请先确认该地址可以接收对应的密钥。

### 更新已有组合串

[magpie v0.1.6896 的添加操作](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gui/assets/plugins/search/settings.js#L110)会追加一条。先暂停插件的搜索条目，添加完整的新串并确认已启用，再停用旧串、恢复条目。新旧串同时启用可能轮流生效。回退时也先暂停，先启用旧串，再停用新串并恢复条目。必需密钥的条目要[至少保留一把启用的密钥](https://github.com/yetone/magpie/blob/v0.1.6896/internal/provider/search_api.go#L631-L685)。

## 选项

```sh
magpie plugin options magpie-search-mix '{"width": 3}'
```

| 选项 | 默认 | 含义 |
|---|---|---|
| `width` | `2` | 同时问几个来源 |
| `order` | `"listed"` | 问来源的顺序：`"listed"` 按密钥栏里写的顺序；`"random"` 每次搜索先随机打乱。`{"width": 1, "order": "random"}` 就是每次随机问一家，失败时由下一家顶上 |
| `perSourceSeconds` | `10` | 每个来源最多等几秒，同时受整次搜索剩余时间限制 |
| `logDir` | 无 | 写日志的文件夹（`search-mix.jsonl`）：每个来源的用时、条数或错误；不记查询词和密钥 |

**总时限。** 一次插件调用的所有并发来源、补位和密钥尝试共享 25 秒。例如 A 很快成功，B 和 C 先后各等 10 秒超时，D 就只剩约 5 秒。时间用尽时，插件发出取消信号，停止调度新搜索，合并已完成的结果。此时没有网页就返回普通错误。单纯超时不会让密钥进入冷却期。

这个固定值按 [magpie v0.1.6896 单次尝试的 30 秒](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search_api.go#L272-L281)（[两分钟的四分之一](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search.go#L64-L68)）预留约 5 秒开销。旧配置即使单源时限更长，也受总时限约束。宿主提前取消或事件循环阻塞时，结果仍可能来不及送达。无需新增配置，MCP 会话清理可能稍后完成。

每份 JSON 响应最多读取 10 MiB。MCP 事件流从开始读取到找到匹配事件，也受这个上限约束。HTTP 成功响应超限且还有时间时，插件会尝试下一个来源。上游明确拒绝密钥时，即使错误正文超限，该密钥仍会进入冷却期。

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

启用至少两个搜索 API 时，[magpie v0.1.6896](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gui/assets/plugins/search/settings.js#L249-L280) 在 **设置 › 模型 › 高级** 提供 **In order**（依次查询）和 **All at once**（全部并行）。指定部分来源或清除选择也可以用下列命令。

```sh
magpie search mix deepseek,you,tavily
magpie search mix off
```

| 对比项 | 原生混搜 | 本插件 |
|---|---|---|
| 配置 | 宿主逐源管理和测试 | 配置台逐源编辑，合成一条密钥，支持同一 API 的多个地址 |
| 调度 | 选中来源全部并行 | 最多同时问 `width` 家，可按顺序或随机 |
| A 有结果，B 失败或为空，C 备用 | [保留 A](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/search_api.go#L144-L207)，只有整组没有结果才问 C | 保留 A，让 C 补 B 的位置 |
| 条数上限 | 请求条数的两倍，最多 20 条 | 请求条数，最多 20 条 |

**让一方负责调度。** 用原生混搜时，先停用插件条目再选来源。用插件时，切到 **In order**，停用重复的独立来源。原生混搜组可能优先执行，排在首位的插件也可能被跳过。**All at once** 可能同时调用插件和独立同源。即使分在组外，原生组或插件失败后，后备条目也可能再次请求同源。即便按顺序查询，[Quick check](https://github.com/yetone/magpie/blob/v0.1.6896/internal/gateway/pipeline_check.go#L229-L252) 仍会逐个探测已启用条目。

## 费用

`width` 限制同时查询的来源数。补位、密钥轮换和重试可能增加请求次数，实际费用取决于各家的计费规则。

## 开发

`bun scripts/build-page.js` 从源码刷新 `page/catalog.js`。加上输出路径还会生成可离线打开的单文件配置台，功能与插件页一致，复制由浏览器处理。以下命令无需密钥。

```sh
bun scripts/build-page.js ../search-mix.html
bun test --no-install
```

如需单独实测，安全设置环境变量 `SEARCH_MIX_SOURCES` 后执行 `bun scripts/try.js "一个问题"`。它会请求真实接口，打印每个来源的情况和合并后的结果，不打印密钥。

要增加一个搜索 API，在 `src/vendors.js` 里加一项（怎么问、怎么读回复），并在 `test/vendors.test.js` 里补测试。自带整套请求的源写进 `src/vendors-rest.js`；走 MCP 的源写进 `src/vendors-mcp.js`，用的是 `src/mcp.js` 里的客户端。它们的测试分别是 `test/vendors-rest.test.js` 和 `test/vendors-mcp.test.js`。

## 许可证

MIT。`test/fixtures/` 里是 magpie 自己测试用的示例回复，按 magpie 的 MIT 许可证使用（见 `test/fixtures/NOTICE.md`）。
