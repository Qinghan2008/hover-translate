/**
 * 离线自测：用 Node 模拟 chrome.* API，加载 background.js，跑真实网络请求。
 * 用法： node tools/test-background.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// 模拟 chrome.storage
const store = {};
const listeners = { storage: [], message: [], command: [], installed: [] };

globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return { ...store };
        if (typeof keys === 'string') return { [keys]: store[keys] };
        const out = {};
        for (const k of [].concat(keys)) out[k] = k in store ? store[k] : undefined;
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: store[k], newValue: v };
          store[k] = v;
        }
        store.__changes = changes;
      },
    },
    onChanged: { addListener: (f) => listeners.storage.push(f) },
  },
  runtime: {
    lastError: null,
    onMessage: { addListener: (f) => listeners.message.push(f) },
    onInstalled: { addListener: (f) => listeners.installed.push(f) },
    getURL: (p) => 'chrome-extension://test/' + p,
  },
  commands: { onCommand: { addListener: (f) => listeners.command.push(f) } },
  tabs: { query: async () => [], sendMessage: () => Promise.resolve() },
};

// ---------------------------------------------------------------- 加载脚本

const code = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
const factory = new Function(
  'chrome',
  code + '\n;return { translate, getConfig, DEFAULT_CONFIG, detectKind };'
);
const api = factory(globalThis.chrome);

// ---------------------------------------------------------------- 用例

const CASES = [
  { text: 'serendipity', want: 'word' },
  { text: 'hello', want: 'word' },
  { text: 'take into account', want: 'word' },
  { text: 'ubiquitous', want: 'word' },
  { text: 'run', want: 'word' },
  { text: 'The quick brown fox jumps over the lazy dog.', want: 'sentence' },
  { text: 'Artificial intelligence is transforming the way we work.', want: 'sentence' },
  { text: 'I would like to schedule a meeting for next Tuesday afternoon.', want: 'sentence' },
];

let pass = 0;
let fail = 0;

function ok(c, res, ms, extra) {
  pass++;
  const d = res.defs && res.defs[0];
  const brief = d ? `${d.pos || ''} ${String(d.text).slice(0, 52)}` : String(res.translation).slice(0, 60);
  console.log(`✓ [${c.want}] ${c.text}`);
  console.log(`    ${ms}ms  ${res.source}  → ${brief}${extra || ''}`);
}

function bad(c, res, ms) {
  fail++;
  console.log(`✗ [${c.want}] ${c.text}  (${ms}ms)  → ${JSON.stringify(res).slice(0, 220)}`);
}

console.log('===== 功能用例 =====\n');

for (const c of CASES) {
  const t0 = Date.now();
  let res;
  try {
    res = await api.translate(c.text, c.want);
  } catch (e) {
    res = { error: String((e && e.message) || e) };
  }
  const ms = Date.now() - t0;

  if (!res || res.error || !(res.defs && res.defs.length)) {
    bad(c, res, ms);
    continue;
  }

  let extra = '';
  if (res.usphone || res.ukphone) extra += `  音标 ${res.usphone || '-'} / ${res.ukphone || '-'}`;
  if (res.examples && res.examples.length) extra += `  例句×${res.examples.length}`;
  if (res.forms && Object.keys(res.forms).length) extra += `  词形 ${Object.keys(res.forms).length}`;
  ok(c, res, ms, extra);

  if (res.kind !== c.want) {
    console.log(`    ⚠ 类型判断为 ${res.kind}，期望 ${c.want}`);
  }
}

// ---------------------------------------------------------------- 应被拒绝

console.log('\n===== 质量闸门（应返回错误，不能原样回显） =====\n');
for (const junk of ['asdfqwerzxcv', 'zzqqxxjjvv']) {
  const t0 = Date.now();
  const res = await api.translate(junk, 'word');
  const ms = Date.now() - t0;
  if (res && (res.error || !(res.defs && res.defs.length))) {
    console.log(`✓ 正确拒绝 "${junk}"  (${ms}ms)  ${JSON.stringify(res).slice(0, 90)}`);
    pass++;
  } else {
    const shown = res && res.defs && res.defs[0] && res.defs[0].text;
    console.log(`✗ 原样回显 "${junk}" → ${shown}`);
    fail++;
  }
}

// ---------------------------------------------------------------- 缓存

console.log('\n===== 缓存 =====\n');
{
  const t0 = Date.now();
  await api.translate('hello', 'word');
  const ms = Date.now() - t0;
  if (ms < 20) { console.log(`✓ 缓存命中 hello：${ms}ms`); pass++; }
  else { console.log(`✗ 缓存未命中 hello：${ms}ms`); fail++; }
}

// ---------------------------------------------------------------- 并发去重

console.log('\n===== single-flight =====\n');
{
  const t0 = Date.now();
  const all = await Promise.all([
    api.translate('ephemeral', 'word'),
    api.translate('ephemeral', 'word'),
    api.translate('ephemeral', 'word'),
  ]);
  const ms = Date.now() - t0;
  const same = all[0] === all[1] && all[1] === all[2];
  const good = all.every((r) => r && r.defs && r.defs.length);
  if (good && same) { console.log(`✓ 3 个并发请求合并成 1 次，共用 ${ms}ms`); pass++; }
  else { console.log(`✗ 并发结果：same=${same} good=${good}`); fail++; }
}

// ---------------------------------------------------------------- 类型判断

console.log('\n===== 类型判断 =====\n');
const KIND_CASES = [
  ['hello', 'word'],
  ['take into account', 'word'],
  ['This is a full sentence.', 'sentence'],
  ['你好', 'sentence'],
  ['one two three four five six seven', 'sentence'],
];
for (const [t, want] of KIND_CASES) {
  const got = api.detectKind(t);
  if (got === want) { console.log(`✓ "${t}" → ${got}`); pass++; }
  else { console.log(`✗ "${t}" → ${got}，期望 ${want}`); fail++; }
}

console.log(`\n===== 合计 ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
