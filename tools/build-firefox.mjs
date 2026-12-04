/**
 * 生成 Firefox 扩展包：把运行所需文件复制到 build/firefox/，
 * 并用 manifest.firefox.json 顶替 manifest.json。
 *
 * Firefox 与 Chrome 的差异只有清单文件：
 *   - Firefox 的 MV3 不支持 service_worker，background 走 scripts（事件页）
 *   - Firefox 需要 browser_specific_settings.gecko.id
 *   - Firefox 128 起才支持 optional_host_permissions（AI 自定义接口按需授权要用）
 * 其余代码（background / content / popup / options / book）完全共用，无需改动。
 *
 * 文件清单与自检都在 tools/pack.mjs 里，和 Chrome 包共用一份。
 *
 * 用法： node tools/build-firefox.mjs
 */

import { pack } from './pack.mjs';

const { refs } = pack({
  manifest: 'manifest.firefox.json',
  outDir: ['build', 'firefox'],
  label: 'Firefox',
});

console.log('✓ Firefox 扩展包已生成：build/firefox/（' + refs + ' 个引用全部就位）');
console.log('  调试：about:debugging → 「此 Firefox」→「临时载入附加组件」选 build/firefox/manifest.json');
console.log('  打包：把 build/firefox/ 目录压成 zip 即可提交 addons.mozilla.org');
