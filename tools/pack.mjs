/**
 * 打包公用逻辑：Chrome / Firefox 共用同一份文件清单与同一套自检。
 *
 * 清单只有一处（下面的 ITEMS），两个目标都从这里取，避免「Chrome 有、Firefox 漏」
 * 这种只在浏览器里才暴露的偏差。v2.1.1 就是漏了 book/，还因为缺文件只 warn 不报错，
 * 一路绿着发到了 Release。
 *
 * 自检两层：
 *   1. 清单里引用的路径（background / popup / options / icons / content_scripts）必须都在包里
 *   2. 所有 JS 里 chrome.runtime.getURL('…') 打开的页面（如生词本）也必须都在包里
 * 任何一项缺失都直接失败，不产出半成品。
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const here = path.dirname(url.fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

/** 运行期必需项：两个浏览器包都必须齐全 */
const ITEMS = [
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

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const full = path.join(dir, d.name);
  return d.isDirectory() ? walk(full) : [full];
});

function fail(title, list) {
  console.error('✗ ' + title);
  for (const x of list) console.error('    - ' + x);
  process.exit(1);
}

/**
 * @param {{manifest: string, outDir: string[], label: string}} opts
 *   manifest — 仓库根的清单文件名；outDir — 产物目录（相对仓库根）
 */
export function pack({ manifest, outDir, label }) {
  const out = path.join(ROOT, ...outDir);

  const missing = ITEMS.filter((item) => !fs.existsSync(path.join(ROOT, item)));
  if (missing.length) fail('源码里缺少这些打包项，请确认是否改名或误删：', missing);

  if (!fs.existsSync(path.join(ROOT, manifest))) fail('找不到清单文件：', [manifest]);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  for (const item of ITEMS) {
    fs.cpSync(path.join(ROOT, item), path.join(out, item), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, manifest), path.join(out, 'manifest.json'));

  // ---- 自检 ----
  const mf = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  const referenced = new Set();
  const add = (p) => {
    if (typeof p === 'string' && p && !/^https?:|^\*/.test(p)) referenced.add(p);
  };

  add(mf.background && mf.background.service_worker);
  for (const s of (mf.background && mf.background.scripts) || []) add(s);
  add(mf.action && mf.action.default_popup);
  for (const v of Object.values((mf.action && mf.action.default_icon) || {})) add(v);
  add(mf.options_ui && mf.options_ui.page);
  for (const v of Object.values(mf.icons || {})) add(v);
  for (const cs of mf.content_scripts || []) {
    for (const s of cs.js || []) add(s);
    for (const s of cs.css || []) add(s);
  }
  for (const war of mf.web_accessible_resources || []) {
    for (const r of war.resources || []) add(r);
  }
  for (const file of walk(out).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(/chrome\.runtime\.getURL\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      add(m[1]);
    }
  }

  const broken = [...referenced].filter((p) => !fs.existsSync(path.join(out, p)));
  if (broken.length) fail('包内引用了不存在的文件（清单或 getURL）：', broken);

  return { out, refs: referenced.size, label };
}
