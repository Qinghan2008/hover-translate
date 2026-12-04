# Firefox 真机验证清单

Firefox 的 MV3 实现与 Chrome 有差异（后台是事件页、`host_permissions` 默认可选、
可选权限授权 UI 不同）。这份清单供每次发版前在真实 Firefox 里过一遍。
「临时载入」和正式安装的行为可能不一样，两种方式都要验。

验证环境：Firefox 140+（`manifest.firefox.json` 的 `strict_min_version`）。
下限 140 与两个清单键有关：自定义 AI 接口的按需授权依赖 `optional_host_permissions`（Firefox 128 起）；
AMO 自 2025-11-03 起要求新扩展在 `browser_specific_settings.gecko.data_collection_permissions` 里声明数据用途，
该键 Firefox 140 起才支持。本扩展声明 `required: ["websiteContent"]`（光标下的词/句子会发给词典与 AI 接口）。

## 1. 安装与权限

- [ ] `node tools/build-firefox.mjs` 产出的包在 about:debugging 临时载入成功，无清单告警
- [ ] 词典域名权限：临时载入后悬停查词能发出请求；正式安装（AMO 或 zip）后在
  扩展详情 → 「权限」里能看到四个词典域名（`dict.youdao.com` 等），
  未授权时查词失败但插件不崩溃，授权后恢复
- [ ] AI 讲词权限：设置页启用 AI 并保存接口地址后，Firefox 弹出
  「访问（你填的域名）」授权框；拒绝后 AI 讲词失败、其余功能不受影响；
  授权后正常
- [ ] `optional_host_permissions: ["https://*/*"]` 在 about:addons 权限页的表现：
  只应显示为未勾选的可选权限，不应默认授予（这是自定义 AI 接口所必需的声明，
  运行时只会按单个域名申请，见 SECURITY.md 第三节）

## 2. 后台事件页

- [ ] 悬停查词出结果（Service Worker 换成事件页后查询链 / 缓存 / single-flight 正常）
- [ ] 首选引擎切换立即生效（v2.1.1 起缓存键含首选引擎，无需手动清缓存）
- [ ] 事件页休眠后再查词能自动唤醒（Firefox 事件页空闲会被卸载）

## 3. 内容脚本

- [ ] 普通页面悬停取词、双击取整句、`Alt+T` 开关、黑名单立即生效
- [ ] iframe 里同样能取词（`all_frames: true`）
- [ ] 弹窗深色模式跟随系统

## 4. 生词本

- [ ] 收藏 / 取消收藏 / 查询计数正常（写入走后台串行队列）
- [ ] 生词本页面打开、删除、清空、导出 CSV / Anki 正常
  （book 页面删除走消息进后台队列；后台不可用时降级为仅更新本页）

## 5. 已知差异记录

- Firefox 109–125 不认识 `optional_host_permissions`（会忽略该键），自定义 AI 接口
  在这些版本可能无法通过运行时授权，属预期行为
- Chrome / Edge 的 `optional_host_permissions` 机制不变，两份清单保持同一版本号
