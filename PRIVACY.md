# 隐私政策 · Privacy Policy

> 适用于浏览器扩展「瞬时划词翻译 · Hover Translate」（Microsoft Edge / Chrome / Firefox）
> 生效日期：2026-11-28 | 适用版本：v2.1.0 及以后

**English summary:** Hover Translate does not collect, store, or transmit any personal data to the developer. The only data that leaves your device is the single word (or selected sentence) you look up, which is sent to the dictionary services you query, and — only if you explicitly enable the optional AI feature — the word plus its sentence, sent to the AI endpoint you personally configured. All other data (settings, word book, history) stays locally in your browser. See the Chinese full text below for details.

---

## 一、总原则

本扩展**没有自己的服务器**，**不收集、不上传、不出售**你的任何个人数据给开发者或任何第三方数据中间商。没有账号系统，没有统计埋点，没有广告。

## 二、会离开你设备的数据（仅以下两项）

1. **你要查询的单词或句子**：悬停查词时，被查询的那一个单词（或你双击选中的整句，最长 400 字符）会被发送至词典/翻译服务接口，用于返回释义：

   | 发送内容 | 接收方 | 用途 |
   |---|---|---|
   | 被查询单词/句子 | `dict.youdao.com` | 中文释义、音标、词形、双语例句 |
   | 被查询单词/句子 | `api.mymemory.translated.net` | 降级/整句机器翻译 |
   | 被查询单词/句子 | `cn.bing.com` | 兜底机器翻译 |
   | 被查询单词（仅英文） | `api.dictionaryapi.dev` | 英英释义、近义词 |

   这些服务由第三方运营，它们对收到数据的处理适用**其各自的隐私政策**。除查询词本身外，本扩展不向它们发送网页内容、页面地址、Cookie 或任何身份信息（所有请求均为 `credentials: 'omit'` 且 `referrerPolicy: 'no-referrer'`）。

2. **AI 讲词（默认关闭、完全可选）**：只有当你主动在设置中启用并填写你自己的 OpenAI 兼容接口地址后，点击「AI 讲词」才会把**单词 + 它所在的句子**发送到**你自己填写的**那个地址。未启用时此功能不存在、相应权限保持未授权、不产生任何额外网络请求。

> 与 AMO 清单声明的对应关系：`manifest.firefox.json` 中
> `browser_specific_settings.gecko.data_collection_permissions.required = ["websiteContent"]`，
> 指的就是上面第 1 项（光标下那一个词/句会离开设备去查词典）。除此之外不收集任何数据，
> 因此没有 `optional` 项，也没有 `technicalAndInteraction`。

## 三、不会离开你设备的数据

以下数据仅保存在你本机浏览器的 `chrome.storage.local` 中，从不外发：

- 你的设置与偏好
- 生词本（上限 2000 条）与查词历史（最近 500 条）
- 你填写的 AI 接口地址、API Key、自定义 Prompt（Key 仅随你自己的 AI 请求发送给你自己填写的地址）
- 缓存（仅存内存，最多 600 条、30 分钟过期，浏览器关闭即清空）

本扩展不读取你的浏览记录、Cookie、剪贴板、书签、下载记录，不读取输入框中正在输入的内容，也不读取光标下单词之外的页面内容。

## 四、权限说明

| 权限 | 用途 |
|---|---|
| `storage` | 在本机保存设置、生词本、查词历史 |
| `activeTab` | 点击工具栏图标时读取当前标签页地址，判断是否在站点黑名单内 |
| `host_permissions`（四个词典域名） | 与上表四个词典服务通信 |
| `optional_host_permissions: https://*/*` | 仅当你启用「AI 讲词」并保存接口地址时，针对**该单个域名**弹出授权框；未启用时永不生效 |

本扩展**不申请** `tabs`、`cookies`、`history`、`bookmarks`、`downloads`、`webRequest` 等权限，不含远程代码。

## 五、数据安全

本扩展为纯本地软件，所有网络请求在浏览器后台进程完成，页面不注入除查词弹窗外的任何内容。你可以随时通过「清空缓存 / 恢复默认设置」或卸载扩展来删除全部本机数据。

## 六、未成年人

本扩展不面向特定年龄群体收集任何数据，不设年龄门槛。

## 七、政策变更

如隐私政策发生实质性变更，会在扩展更新说明与本页面标注更新日期。

## 八、联系方式

如有隐私方面的疑问，请通过 GitHub 提交 Issue：<https://github.com/Qinghan2008/hover-translate/issues>
