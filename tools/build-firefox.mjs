/**
 * 生成 Firefox 扩展包：把运行所需文件复制到 build/firefox/，
 * 并用 manifest.firefox.json 顶替 manifest.json。
 *
 * Firefox 与 Chrome 的差异只有清单文件：
 *   - Firefox 的 MV3 不支持 service_worker，background 走 scripts（事件页）
 *   - Firefox 需要 browser_specific_settings.gecko.id
 * 其余代码（background / content / popup / options / book）完全共用，无需改动。
 *
 * 缺文件一律直接失败：v2.1.1 曾因为这里静默跳过了一整个 book/ 目录，
 * 包打得出来、CI 也是绿的，用户点「生词本」才发现是空白页。
 *
 * 用法： node tools/build-firefox.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'build', 'firefox');

/** 运行期必需的目录与文件，少一个就说明打包清单漏了东西 */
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

const missing = items.filter((item) => !fs.existsSync(path.join(root, item)));
if (missing.length) {
  console.error('✗ 源码里缺少这些打包项，请确认文件名是否改名或误删：');
  for (const m of missing) console.error('    - ' + m);
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const item of items) {
  fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
}

fs.cpSync(path.join(root, 'manifest.firefox.json'), path.join(out, 'manifest.json'));

/**
 * 打包后再按清单反查一遍：清单里引用的每个路径都必须真的落进包里。
 * 这类「清单写了、包里没有」的问题只有装进浏览器才会暴露，这里提前拦住。
 */
const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
const referenced = new Set();

const add = (p) => { if (typeof p === 'string' && p && !/^https?:|^\*/.test(p)) referenced.add(p); };

add(manifest.background && manifest.background.service_worker);
for (const s of (manifest.background && manifest.background.scripts) || []) add(s);
add(manifest.action && manifest.action.default_popup);
if (manifest.action && manifest.action.default_icon) {
  for (const v of Object.values(manifest.action.default_icon)) add(v);
}
add(manifest.options_ui && manifest.options_ui.page);
for (const v of Object.values(manifest.icons || {})) add(v);
for (const cs of manifest.content_scripts || []) {
  for (const s of cs.js || []) add(s);
  for (const s of cs.css || []) add(s);
}
for (const war of manifest.web_accessible_resources || []) {
  for (const r of war.resources || []) add(r);
}

/**
 * 有些页面不在清单里，而是运行时用 getURL() 打开（生词本 book/book.html 就是），
 * 清单反查找不到它们，所以再把所有 JS 里的 getURL('…') 也扫一遍。
 */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const full = path.join(dir, d.name);
  return d.isDirectory() ? walk(full) : [full];
});
for (const file of walk(out).filter((f) => f.endsWith('.js'))) {
  const code = fs.readFileSync(file, 'utf8');
  for (const m of code.matchAll(/chrome\.runtime\.getURL\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    add(m[1]);
  }
}

const broken = [...referenced].filter((p) => !fs.existsSync(path.join(out, p)));
if (broken.length) {
  console.error('✗ 包内引用了不存在的文件（清单或 getURL）：');
  for (const b of broken) console.error('    - ' + b);
  process.exit(1);
}

console.log('✓ Firefox 扩展包已生成：build/firefox/' + '（' + referenced.size + ' 个清单引用全部就位）');
console.log('  调试：about:debugging → 「此 Firefox」→「临时载入附加组件」选 build/firefox/manifest.json');
console.log('  打包：把 build/firefox/ 目录压成 zip 即可提交 addons.mozilla.org');
