# 瞬时划词翻译 · Hover Translate

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-2f6fed)](https://developer.chrome.com/docs/extensions/develop/migrate)
[![Version](https://img.shields.io/badge/version-2.1.3-2f6fed)](https://github.com/Qinghan2008/hover-translate/releases)
[![CI](https://github.com/Qinghan2008/hover-translate/actions/workflows/ci.yml/badge.svg)](https://github.com/Qinghan2008/hover-translate/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Edge%20%7C%20Chrome%20%7C%20Firefox-lightgrey)](#安装)

鼠标划过英文单词，立刻弹出中文释义 + 英英释义。**只读光标下的那一个词**，不遍历页面、不改写网页、不做全页翻译。查过的词可以收藏进生词本，还能让 AI 结合上下文讲词——「快查 → 收藏 → 复习」一个闭环。

> A lightweight hover dictionary for Edge, Chrome and Firefox. It reads **exactly one word under the cursor** and never scans or rewrites the page — that's why it doesn't slow your browsing down.

![悬停查词效果](docs/images/hero.png)

---

## 为什么它比沉浸式翻译快

沉浸式翻译这类插件做的是**整页翻译**：扫描全部 DOM、逐段替换文本节点、还要监听页面变化持续重译。页面每复杂一点，它就要多花一份力气——所以慢，而且会明显拖慢网页本身。

这个插件走的是完全相反的路线：

| | 沉浸式翻译 | 本插件 |
|---|---|---|
| 读取范围 | 整页所有文本节点 | 光标下 1 个词 |
| 是否改写网页 | 是（替换文本节点） | **否**（只读） |
| 页面变化监听 | 需要持续监听重译 | 无 |
| 单词查询耗时 | 通常几百 ms 到数秒 | **60–250ms** |
| 对网页性能影响 | 复杂页面明显 | 实测无感 |

具体做法：

1. **只在鼠标停下时读一次**：用 `caretRangeFromPoint` / `caretPositionFromPoint` 取光标位置，复杂度 O(1)，不碰 DOM 其他地方。
2. **弹窗在 Shadow DOM 里**：样式与网页完全隔离，不会污染页面，也不会被页面样式搞乱。
3. **网络请求全在后台**：Chrome/Edge 里是 Service Worker，Firefox 里是事件页——页面线程只做一次消息往返，不占用页面主线程。
4. **600 条 LRU 缓存 + 30 分钟 TTL**：重复看到的词 0ms 出结果。
5. **相同请求合并**（single-flight）：鼠标一路扫过去连发多个请求时只打一次。

---

## 功能

- **悬停查词**：停在单词上约 180ms 弹出释义，带音标、词性、双语例句、词形变化
- **英英释义**：Free Dictionary API 并行提供英文释义和近义词，不拖慢中文释义的速度；就算中文接口全挂了，还能单独用英英兜底
- **生词本 & 查词历史**：弹窗点「收藏」存进生词本（自动记录释义、例句、当时的句子和查询次数），所有查询自动进历史（最近 500 条），独立页面管理
- **导出 Anki / CSV**：生词本一键导出 Anki 导入文件（TSV，含 `#separator:tab` 头部指令）或 Excel 可开的 CSV
- **AI 讲词**（可选）：把单词和它所在的句子发给你的 AI 接口，解释这个词**在这个语境里**的含义。支持任意 OpenAI 兼容接口（DeepSeek / 通义 / Kimi / 本地 Ollama），可自定义 Prompt，Key 只存本机
- **首选引擎**：中文释义可以指定有道 / MyMemory / 必应谁优先，失败自动降级
- **修饰键悬停**：可以设成按住 `Alt` / `Ctrl` / `Shift` 再悬停才弹出，彻底告别误弹
- **双击取整句**：双击段落任意位置，翻译整个句子
- **词组识别**：`state-of-the-art`、`take into account` 这类自动识别为词组
- **跨标签取词**：`<b>hel</b>lo`、`<em>dis</em><em>able</em>` 这种被标签切碎的词也能拼回完整的词
- **数字混排**：`H2O`、`COVID-19`、`v2` 都能查
- **iframe 支持**：网页内嵌的 iframe（文档站、评论区、编辑器）里同样能查
- **Firefox 支持**：`node tools/build-firefox.mjs` 一键产出 Firefox 包
- **朗读**：弹窗里点「朗读」用系统语音念出来
- **站点黑名单**：给某个网站加一行域名，该站就完全不弹窗（子域名同样生效）
- **深色模式**：跟随系统 / 手动指定
- **全局开关**：`Alt+T`，改完立刻生效，不用刷新页面

![完整设置页](docs/images/options.png)

<details>
<summary>深色模式</summary>

![深色模式](docs/images/popup-dark.png)

</details>

---

## 安装

> **已上架 Microsoft Edge 扩展商城**，不想折腾开发者模式的话，直接在商店里点「获取」就能用：[瞬时划词翻译 · Hover Translate](https://microsoftedge.microsoft.com/addons/detail/egnahllleojnblpaddjgdiiibhjnghhm)。商店版本更新需过审，会比本仓库晚几天，最新修复以 [Releases](https://github.com/Qinghan2008/hover-translate/releases/latest) 为准。

### 直接下载

不想折腾开发者模式的话，用 [Releases](https://github.com/Qinghan2008/hover-translate/releases/latest) 里打好的包（版本号以 Release 页为准）：

| 浏览器 | 选哪个文件 | 怎么装 |
|---|---|---|
| **Edge** | 不用下载 | 打开 [Edge 扩展商城页](https://microsoftedge.microsoft.com/addons/detail/egnahllleojnblpaddjgdiiibhjnghhm) → 「获取」 |
| Chrome / Edge | `hover-translate-v2.1.3.zip` | 解压 → `chrome://extensions` / `edge://extensions` → 开发者模式 → 加载已解压的扩展程序 |
| Firefox 140+ | `hover-translate-v2.1.3-firefox.zip` | 解压 → `about:debugging#/runtime/this-firefox` → 临时载入附加组件 → 选里面的 `manifest.json` |

> Firefox 版已提交 [addons.mozilla.org](https://addons.mozilla.org/) 审核，通过后这里会补上「添加到 Firefox」的直接安装链接。

### Edge

> 商店版最省事：[Edge 扩展商城页](https://microsoftedge.microsoft.com/addons/detail/egnahllleojnblpaddjgdiiibhjnghhm) → 「获取」。下面是从源码加载开发版的做法，改代码后调试用这个。

1. 打开 `edge://extensions/`
2. 打开左下角「开发人员模式」
3. 点「加载解压缩的扩展」，选择本仓库目录
4. 完成。打开任意英文网页，鼠标划到单词上试试。

### Chrome

1. 打开 `chrome://extensions/`
2. 打开右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择本仓库目录
4. 完成。

> 想装在其它电脑上，直接把文件夹拷过去重新加载即可。
> 打发布包用 `node tools/build-chrome.mjs`，产物在 `build/chrome/`（与 Firefox 包共用同一份文件清单和自检）。

### Firefox

Firefox 的 MV3 清单与 Chrome 不同（后台走事件页而不是 Service Worker），所以仓库里单独放了一份 `manifest.firefox.json`：

```bash
node tools/build-firefox.mjs
```

会生成 `build/firefox/` 目录。然后：

1. 打开 `about:debugging#/runtime/this-firefox`
2. 点「临时载入附加组件」，选择 `build/firefox/manifest.json`
3. 完成。想打正式包提交 [addons.mozilla.org](https://addons.mozilla.org/)，把 `build/firefox/` 压成 zip 即可

> Firefox 会把 `host_permissions` 当成可选权限：正式安装后需要在扩展详情里勾选「访问你的网站数据」，词典请求才能发出。临时载入时自动授予权限，不用手动开。

> **Firefox 140+**：`strict_min_version` 是 `140.0`。两个原因——自定义 AI 接口的按需授权依赖 `optional_host_permissions`（Firefox 128 起），而 AMO 自 2025-11-03 起要求新扩展声明 `data_collection_permissions`（Firefox 140 起）。扩展为此声明 `required: ["websiteContent"]`：光标下的单词/句子里会发给词典接口和（启用时）你配置的 AI 接口，仅此而已，不做行为追踪。详见 [PRIVACY.md](PRIVACY.md)。

**安装后确认**：工具栏出现蓝色「译」图标、扩展列表里显示「瞬时划词翻译 v2.1.3」、打开英文网页悬停能弹窗、点「生词本」能打开收藏页。

> 发版前建议按 [docs/FIREFOX-VERIFY.md](docs/FIREFOX-VERIFY.md) 的清单在真实 Firefox 里过一遍（临时载入与正式安装的权限行为有差异）。

---

## 使用

| 操作 | 效果 |
|---|---|
| 鼠标停在单词上 | 弹出释义（约 180ms 后） |
| 按住修饰键悬停 | 设置了「修饰键悬停」后，按住 `Alt` / `Ctrl` / `Shift` 再悬停才弹出 |
| 双击段落任意位置 | 翻译整句 |
| 弹窗里点「收藏」 | 存入生词本（再点一次取消） |
| 弹窗里点「AI 讲词」 | 让 AI 结合这句话解释这个词（需在设置里启用） |
| 弹窗里点「整句」 | 把当前词切换成整句翻译 |
| 弹窗里点「朗读」 | 用系统语音念出单词 |
| 鼠标移到弹窗上 | 暂停自动隐藏，方便复制 |
| `Esc` | 立刻关闭弹窗 |
| `Alt` + `T` | 全局开关（不用刷新页面） |

弹窗会在鼠标右下方弹出；靠边时自动翻到左侧或上方。滚动页面时立即收起。

---

## 设置

点浏览器工具栏的插件图标可以快速改：总开关、触发方式（悬停 / 选中文本）、修饰键、悬停延迟、主题、字号、显示音标 / 例句 / 英英释义 / 双击取整句，底部可进生词本。

点「更多设置」进入完整设置页，还能改：修饰键悬停（`Alt` / `Ctrl` / `Shift` + 悬停）、首选引擎、近义词开关、**AI 讲词**（接口地址 / API Key / 模型名 / 自定义 Prompt / 测试连接）、弹窗自动隐藏时间、弹窗与鼠标的距离、自动朗读、最短 / 最长词长、黑名单、清空缓存、恢复默认设置。

改任何设置都**立即生效，不需要刷新页面**。

---

## 翻译数据来源

**中文释义**按「首选引擎 → 其余引擎」的顺序自动降级，任意一个成功就返回。默认首选有道，可在设置里换成 MyMemory 或必应：

**单词 / 词组**

1. 有道词典 `dict.youdao.com/jsonapi` — 主接口，带音标、词形、双语例句，实测 100–250ms
2. 有道双语例句库 — 词组常在这里
3. MyMemory — 兜底
4. 微软必应翻译 — 最后兜底

**整句**

1. 有道双语例句库 — 命中时 **60ms** 就能出结果
2. MyMemory — 800–3200ms
3. 微软必应翻译 — 兜底

**英英释义**来自 Free Dictionary API（`api.dictionaryapi.dev`），和中文释义**并行**请求、互不等待，弹窗速度不受影响；它带英文定义、音标和近义词。中文主链全部失效时，还会单独用它兜底。

**AI 讲词**默认关闭。启用后把「单词 + 所在句子」发给你在设置里填的 OpenAI 兼容接口（`POST chat/completions`，30 秒超时），返回这个词在该语境下的中文解释。Prompt 可自定义（`{word}` / `{sentence}` 占位符），设置页可一键测试连接。

所有请求都有 7 秒硬超时（`AbortController`，AI 是 30 秒）。查不到时不显示任何东西，不会返回原样回显的假翻译。

## 生词本 & 导出

- 弹窗点「收藏」→ 存入生词本：单词、音标、词性释义、双语例句、**当时的句子**、来源、时间、查询次数
- 生词本页面（插件弹窗底部或设置页底部进入）：搜索、删除、清空，数据只存本机 `chrome.storage.local`（生词上限 2000，查词历史 500）
- **导出 CSV**：10 列含表头带 BOM，Excel / Numbers / Google Sheets 直接打开
- **导出 Anki 文件**：TSV 格式带 `#separator:tab` / `#html:true` 头部指令，Anki（2.1.55+）导入时自动识别；正面是单词，背面是音标 + 释义 + 例句 + 语境句子

---

## 不弹窗的情况

以下位置会主动跳过，避免干扰：

- 输入框、文本域、下拉框
- `contenteditable` 编辑区域
- 代码：`<code>` `<pre>` `<kbd>` `<samp>` `<var>` 及其内部
- 代码编辑器（Monaco / CodeMirror / ACE）
- 正在拖选文本时
- 黑名单里的网站
- 设置了「修饰键悬停」但没按住按键时
- 从单词中取出的字符里没有字母（纯数字、纯符号）
- 单词长度超出「最短 / 最长词长」设置

---

## 文件结构

```
hover-translate/
├── manifest.json            # MV3 清单（Chrome / Edge）
├── manifest.firefox.json    # MV3 清单（Firefox：事件页后台 + gecko id）
├── background.js            # 后台：查询链路、缓存、配置、串行写入队列（Chrome SW / Firefox 事件页共用）
├── content/
│   ├── word.js              # 取词（纯函数，无副作用）
│   └── content.js           # 悬停监听 + Shadow DOM 弹窗渲染
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js             # 快捷设置
├── book/
│   ├── book.html
│   ├── book.css
│   ├── book.js              # 生词本 & 查词历史页（写操作走后台串行队列）
│   └── export.js            # 导出构建器（纯函数，可单测）
├── options/
│   ├── options.html
│   ├── options.css
│   └── options.js           # 完整设置页
├── icons/                   # 16 / 32 / 48 / 128
├── docs/
│   ├── images/              # README 截图
│   └── FIREFOX-VERIFY.md    # Firefox 真机验证清单
├── .github/workflows/ci.yml # CI：离线自测 + 双包构建
├── build/chrome/            # build-chrome.mjs 的产物，可直接加载到 Chrome / Edge
├── build/firefox/           # build-firefox.mjs 的产物，可直接载入 Firefox
└── tools/                   # 开发与打包脚本，不影响运行
    ├── make_icons.py        # 生成图标
    ├── pack.mjs             # 打包公用逻辑：文件清单 + 引用自检（两个包共用）
    ├── build-chrome.mjs     # 生成 Chrome / Edge 扩展包
    ├── build-firefox.mjs    # 生成 Firefox 扩展包
    ├── test-background.mjs  # 查询链路自测（真实网络）
    ├── test-v2.mjs          # v2.0 新逻辑自测（离线，桩数据）
    ├── test-v21.mjs         # v2.1 新逻辑自测：生词本 / AI / 导出（离线，桩数据）
    ├── test-v211.mjs        # v2.1.1 修复项自测：缓存键 / 写入串行化 / AI 校验（离线）
    ├── test-word.mjs        # 取词逻辑自测（模拟 DOM）
    ├── cdp-verify.mjs       # 真实浏览器端到端验证（CDP）
    ├── standalone-test.html # 自包含测试页（桩数据）
    └── test-page.html       # 手工测试页
```

`tools/` 和 `build/` 目录可以删掉，不影响插件运行。

---

## 自测

需要 Node 18+：

```bash
# 取词逻辑（不需要网络）—— 31 项断言
node tools/test-word.mjs

# v2.0 新逻辑：查询链优先级 + Free Dictionary 解析（不需要网络）—— 26 项断言
node tools/test-v2.mjs

# v2.1 新逻辑：生词本 / AI 讲词 / 导出构建器（不需要网络）—— 39 项断言
node tools/test-v21.mjs

# v2.1.1 修复项：缓存键 / 写入串行化 / AI 接口校验（不需要网络）—— 23 项断言
node tools/test-v211.mjs

# 翻译链路（需要网络）
node tools/test-background.mjs
```

前三套 + v2.1.1 修复项由 GitHub Actions 在每次 push / PR 时自动运行（[.github/workflows/ci.yml](.github/workflows/ci.yml)）；真实网络测试依赖外部词典服务，只在手动触发时运行，避免外部服务抖动误报。

`tools/test-page.html` 是手工测试页，加载插件后用浏览器打开它，里面覆盖了被标签切碎的词、连字符、撇号、表格、代码块、输入框、深色模式等场景。

`tools/standalone-test.html` 是自包含测试页：内置 `chrome.*` 桩与假词数据，加载真实的 `content/word.js` 和 `content/content.js`，不用装扩展也能在浏览器里看效果。

---

## 版本记录

| 版本 | 要点 |
|---|---|
| **2.1.3** | 补 AMO 必需的 `data_collection_permissions`（`websiteContent`）；Firefox 最低版本提到 140 |
| 2.1.2 | Firefox 包补打 `book/` 生词本目录；Chrome / Firefox 打包脚本化并按清单与 `getURL` 引用自检 |
| 2.1.1 | 缓存键含首选引擎、存储写入串行化、AI 接口地址校验加强；新增 CI 与离线测试 |
| 2.1.0 | 生词本、AI 语境讲词、Anki / CSV 导出、修饰键悬停、英英释义、iframe 支持、Firefox 支持 |
| 1.0.0 | 首个版本：悬停查词、中文释义 + 音标 + 双语例句 |

每个版本的改动与安装包见 [Releases](https://github.com/Qinghan2008/hover-translate/releases)。

---

## 权限说明

只有两个权限，都很克制：

- `storage` — 存你的设置、生词本和查词历史（全部只存本机）
- `activeTab` — 读取当前标签页地址（判断是否在黑名单里）

网络访问仅限四个固定域名：`dict.youdao.com`、`api.mymemory.translated.net`、`cn.bing.com`、`api.dictionaryapi.dev`（英英释义）。

启用「AI 讲词」时，会为**你自己填写的接口域名**申请一条可选权限（浏览器会弹窗让你确认，弹窗里就是那个域名），不启用就永远不会申请，也不会有任何额外网络请求。AI 请求禁止重定向（`redirect: 'error'`），授权的域名不会经 30x 跳转到别处。

不收集任何数据，不上报任何统计，查询内容只发给你选定的翻译接口。API Key 只存在本机浏览器里，只随你的 AI 请求发给你自己填写的地址。

> 对应 Firefox 商店的声明：清单里写的是 `data_collection_permissions: { required: ["websiteContent"] }`，指的就是「被查的那个词会离开设备去查词典」这一件事，Firefox 安装时会把它展示给用户。除此之外没有别的采集项。

**完整的隐私与安全说明（哪些数据会离开浏览器、哪些不会、如何自行验证）见 [SECURITY.md](SECURITY.md)。**

---

## 常见问题

**Q：弹不出来？**
先按 `Alt+T` 看看是不是关掉了；再确认设置里没开「修饰键悬停」（开了就要按住 `Alt` / `Ctrl` / `Shift`）；再看是否在黑名单里（插件图标弹窗底部会提示）；最后确认网页没有屏蔽 `content script`（`edge://extensions` 或 `chrome://extensions` 里点「重新加载」可以修复）。

**Q：某个词查不到？**
生僻词、专业新词可能所有源都没有。这时弹窗显示「没查到这个词」，不会显示错误翻译。Free Dictionary API 收录的是常见英文单词，生造词、专有名词查不到属正常。

**Q：AI 讲词测试失败？**
按顺序检查：接口地址是不是完整的 `chat/completions` 地址（不是官网首页）；Key 是否有效；模型名是否拼对。设置页点「测试连接」会返回具体错误（HTTP 401 通常是 Key 错，404 通常是地址错）。本地 Ollama 注意接口要允许跨域（启动时加 `OLLAMA_ORIGINS=*`），地址填 `http://localhost:11434/v1/chat/completions`。

**Q：生词本数据会丢吗？**
存在浏览器的 `chrome.storage.local` 里，重装浏览器或清空扩展数据会丢，重要生词请定期导出 CSV / Anki。

**Q：能翻译整段吗？**
本插件的设计目标就是「快、轻、不卡页面」，所以不提供整段翻译。整段翻译请继续用沉浸式翻译——两者可以同时装，互不冲突。

**Q：为什么有道的整句这么快？**
有道有一个双语对照例句库，整句经常直接命中现成译文，省掉了机器翻译的时间。命中时 60ms 出结果，这是它比同类插件快的最大原因。

**Q：支持 PDF 阅读器吗？**
浏览器内置 PDF 阅读器里的文字在独立进程里，`content script` 注入不进去，所以不支持。

---

## 已知限制

- 只支持 `http://` 和 `https://` 页面，`file://` 本地文件不注入
- 不支持浏览器内置 PDF 阅读器
- Firefox 正式安装后需手动授予「访问你的网站数据」权限（MV3 的 `host_permissions` 在 Firefox 里默认可选）
- Free Dictionary API 只收录英文单词，且偶尔限流，被限流时英英释义会缺席但不影响中文释义
- 依赖有道 / MyMemory / 必应 / Free Dictionary 的公开接口，接口变动可能需要适配

---

## License

[MIT](LICENSE) © 2026 Qinghan2008
