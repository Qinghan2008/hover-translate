# 瞬时划词翻译 · Hover Translate

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-2f6fed)](https://developer.chrome.com/docs/extensions/develop/migrate)
[![Version](https://img.shields.io/badge/version-1.0.0-2f6fed)](https://github.com/Qinghan2008/hover-translate/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Edge%20%7C%20Chrome-lightgrey)](#安装)

鼠标划过英文单词，立刻弹出中文释义。**只读光标下的那一个词**，不遍历页面、不改写网页、不做全页翻译。

> A lightweight hover dictionary for Edge and Chrome. It reads **exactly one word under the cursor** and never scans or rewrites the page — that's why it doesn't slow your browsing down.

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
3. **网络请求全在后台 Service Worker**：页面线程只做一次消息往返，不占用页面主线程。
4. **600 条 LRU 缓存 + 30 分钟 TTL**：重复看到的词 0ms 出结果。
5. **相同请求合并**（single-flight）：鼠标一路扫过去连发多个请求时只打一次。

---

## 功能

- **悬停查词**：停在单词上约 180ms 弹出释义，带音标、词性、双语例句、词形变化
- **双击取整句**：双击段落任意位置，翻译整个句子
- **词组识别**：`state-of-the-art`、`take into account` 这类自动识别为词组
- **跨标签取词**：`<b>hel</b>lo`、`<em>dis</em><em>able</em>` 这种被标签切碎的词也能拼回完整的词
- **数字混排**：`H2O`、`COVID-19`、`v2` 都能查
- **朗读**：弹窗里点「朗读」用系统语音念出来
- **站点黑名单**：给某个网站加一行域名，该站就完全不弹窗（子域名同样生效）
- **深色模式**：跟随系统 / 手动指定
- **全局开关**：`Alt+T`，改完立刻生效，不用刷新页面

| 快捷设置 | 完整设置页 |
|---|---|
| ![工具栏弹窗](docs/images/popup.png) | ![设置页](docs/images/options.png) |

<details>
<summary>深色模式</summary>

![深色模式](docs/images/popup-dark.png)

</details>

---

## 安装

### Edge

1. 打开 `edge://extensions/`
2. 打开左下角「开发人员模式」
3. 点「加载解压缩的扩展」，选择本仓库目录
4. 完成。打开任意英文网页，鼠标划到单词上试试。

### Chrome

1. 打开 `chrome://extensions/`
2. 打开右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择本仓库目录
4. 完成。

> 也可以用 [Releases](https://github.com/Qinghan2008/hover-translate/releases) 里打包好的 zip：解压后按上面步骤加载。
> 想装在其它电脑上，直接把文件夹拷过去重新加载即可。

**安装后确认**：工具栏出现蓝色「译」图标、扩展列表里显示「瞬时划词翻译 v1.0.0」、打开英文网页悬停能弹窗。

---

## 使用

| 操作 | 效果 |
|---|---|
| 鼠标停在单词上 | 弹出释义（约 180ms 后） |
| 双击段落任意位置 | 翻译整句 |
| 弹窗里点「整句」 | 把当前词切换成整句翻译 |
| 弹窗里点「朗读」 | 用系统语音念出单词 |
| 鼠标移到弹窗上 | 暂停自动隐藏，方便复制 |
| `Esc` | 立刻关闭弹窗 |
| `Alt` + `T` | 全局开关（不用刷新页面） |

弹窗会在鼠标右下方弹出；靠边时自动翻到左侧或上方。滚动页面时立即收起。

---

## 设置

点浏览器工具栏的插件图标可以快速改：总开关、触发方式（悬停 / 选中文本）、悬停延迟、主题、字号、显示音标 / 例句 / 双击取整句。

点「更多设置」进入完整设置页，还能改：弹窗自动隐藏时间、弹窗与鼠标的距离、自动朗读、最短 / 最长词长、黑名单、清空缓存、恢复默认设置。

改任何设置都**立即生效，不需要刷新页面**。

---

## 翻译数据来源

按这个顺序自动降级，任意一个成功就返回：

**单词 / 词组**

1. 有道词典 `dict.youdao.com/jsonapi` — 主接口，带音标、词形、双语例句，实测 100–250ms
2. 有道双语例句库 — 词组常在这里
3. MyMemory — 兜底
4. 微软必应翻译 — 最后兜底

**整句**

1. 有道双语例句库 — 命中时 **60ms** 就能出结果
2. MyMemory — 800–3200ms
3. 微软必应翻译 — 兜底

所有请求都有 7 秒硬超时（`AbortController`）。查不到时不显示任何东西，不会返回原样回显的假翻译。

---

## 不弹窗的情况

以下位置会主动跳过，避免干扰：

- 输入框、文本域、下拉框
- `contenteditable` 编辑区域
- 代码：`<code>` `<pre>` `<kbd>` `<samp>` `<var>` 及其内部
- 代码编辑器（Monaco / CodeMirror / ACE）
- 正在拖选文本时
- 黑名单里的网站
- 从单词中取出的字符里没有字母（纯数字、纯符号）
- 单词长度超出「最短 / 最长词长」设置

---

## 文件结构

```
hover-translate/
├── manifest.json            # MV3 清单
├── background.js            # Service Worker：查询链路、缓存、配置
├── content/
│   ├── word.js              # 取词（纯函数，无副作用）
│   └── content.js           # 悬停监听 + Shadow DOM 弹窗渲染
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js             # 快捷设置
├── options/
│   ├── options.html
│   ├── options.css
│   └── options.js           # 完整设置页
├── icons/                   # 16 / 32 / 48 / 128
├── docs/images/             # README 截图
└── tools/                   # 开发自测脚本，不影响运行
    ├── make_icons.py        # 生成图标
    ├── test-background.mjs  # 查询链路自测（真实网络）
    ├── test-word.mjs        # 取词逻辑自测（模拟 DOM）
    ├── cdp-verify.mjs       # 真实浏览器端到端验证（CDP）
    ├── standalone-test.html # 自包含测试页（桩数据）
    └── test-page.html       # 手工测试页
```

`tools/` 目录可以删掉，不影响插件运行。

---

## 自测

需要 Node 18+：

```bash
# 取词逻辑（不需要网络）—— 21 项断言
node tools/test-word.mjs

# 翻译链路（需要网络）—— 17 项断言
node tools/test-background.mjs
```

`tools/test-page.html` 是手工测试页，加载插件后用浏览器打开它，里面覆盖了被标签切碎的词、连字符、撇号、表格、代码块、输入框、深色模式等场景。

`tools/standalone-test.html` 是自包含测试页：内置 `chrome.*` 桩与假词数据，加载真实的 `content/word.js` 和 `content/content.js`，不用装扩展也能在浏览器里看效果。

---

## 权限说明

只有两个权限，都很克制：

- `storage` — 存你的设置
- `activeTab` — 读取当前标签页地址（判断是否在黑名单里）

网络访问仅限三个域名：`dict.youdao.com`、`api.mymemory.translated.net`、`cn.bing.com`。

不收集任何数据，不上报任何统计，查询内容只发给你选定的翻译接口。

---

## 常见问题

**Q：弹不出来？**
先按 `Alt+T` 看看是不是关掉了；再看是否在黑名单里（插件图标弹窗底部会提示）；最后确认网页没有屏蔽 `content script`（`edge://extensions` 或 `chrome://extensions` 里点「重新加载」可以修复）。

**Q：某个词查不到？**
生僻词、专业新词可能三个源都没有。这时弹窗显示「没查到这个词」，不会显示错误翻译。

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
- 不支持 iframe 内的内容（`all_frames: false`）
- 依赖有道 / MyMemory / 必应的公开接口，接口变动可能需要适配

---

## License

[MIT](LICENSE) © 2026 Qinghan2008
