/**
 * 生成 Firefox 扩展包：把运行所需文件复制到 build/firefox/，
 * 并用 manifest.firefox.json 顶替 manifest.json。
 *
 * Firefox 与 Chrome 的差异只有清单文件：
 *   - Firefox 的 MV3 不支持 service_worker，background 走 scripts（事件页）
 *   - Firefox 需要 browser_specific_settings.gecko.id
 * 其余代码（background / content / popup / options）完全共用，无需改动。
 *
 * 用法： node tools/build-firefox.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'build', 'firefox');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const items = [
  'background.js',
  'content',
  'popup',
  'options',
  'book',
  'icons',
  'LICENSE',
  'README.md',
  'PRIVACY.md',
  'SECURITY.md',
];
for (const item of items) {
  const src = path.join(root, item);
  if (!fs.existsSync(src)) {
    console.warn('跳过（不存在）：' + item);
    continue;
  }
  fs.cpSync(src, path.join(out, item), { recursive: true });
}

fs.cpSync(path.join(root, 'manifest.firefox.json'), path.join(out, 'manifest.json'));

console.log('✓ Firefox 扩展包已生成：build/firefox/');
console.log('  调试：about:debugging → 「此 Firefox」→「临时载入附加组件」选 build/firefox/manifest.json');
console.log('  打包：把 build/firefox/ 目录压成 zip 即可提交 addons.mozilla.org');
