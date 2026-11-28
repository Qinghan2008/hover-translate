/**
 * v2.0 新逻辑离线自测（不需要网络）：
 *   - 新配置项默认值
 *   - 查询链优先级构建（首选引擎 + 固定兜底顺序）
 *   - Free Dictionary API 解析（桩数据，含音标 / 词性 / 近义词 / 拒绝中文与词组）
 * 用法： node tools/test-v2.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- chrome 桩

const store = {};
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
      async set(obj) { Object.assign(store, obj); },
    },
    onChanged: { addListener: () => {} },
  },
  runtime: {
    lastError: null,
    onMessage: { addListener: () => {} },
    onInstalled: { addListener: () => {} },
    getURL: (p) => 'chrome-extension://test/' + p,
  },
  commands: { onCommand: { addListener: () => {} } },
};

// ---------------------------------------------------------------- 加载脚本

const code = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
const factory = new Function(
  'chrome',
  code + '\n;return { DEFAULT_CONFIG, chainIds, chainOf, toEnPos, fromFreeDict };'
);
const api = factory(globalThis.chrome);

// ---------------------------------------------------------------- 用例

let pass = 0;
let fail = 0;

function t(name, cond, extra) {
  if (cond) { pass++; console.log('✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('✗ ' + name + (extra ? '  ' + extra : '')); }
}

// ---- 新配置项
t('DEFAULT_CONFIG.hoverModifier 默认 none', api.DEFAULT_CONFIG.hoverModifier === 'none');
t('DEFAULT_CONFIG.prefer 默认 youdao', api.DEFAULT_CONFIG.prefer === 'youdao');
t('DEFAULT_CONFIG.showEnDefs 默认 true', api.DEFAULT_CONFIG.showEnDefs === true);
t('DEFAULT_CONFIG.showSynonyms 默认 true', api.DEFAULT_CONFIG.showSynonyms === true);

// ---- 查询链优先级
t('单词链 prefer=youdao',
  JSON.stringify(api.chainIds('word', 'youdao')) === JSON.stringify(['youdao', 'mymemory', 'bing']));
t('单词链 prefer=bing',
  JSON.stringify(api.chainIds('word', 'bing')) === JSON.stringify(['bing', 'youdao', 'mymemory']));
t('整句链 prefer=mymemory',
  JSON.stringify(api.chainIds('sentence', 'mymemory')) === JSON.stringify(['mymemory', 'youdao', 'bing']));
t('prefer 非法值回退 youdao',
  JSON.stringify(api.chainIds('word', 'oops')) === JSON.stringify(['youdao', 'mymemory', 'bing']));

const wordFns = api.chainOf('word', 'youdao');
t('单词链共 4 个环节（youdao 后跟词组例句兜底）', wordFns.length === 4,
  wordFns.map((f) => f.name).join(' → '));
t('单词链首位 fromYoudao', wordFns[0].name === 'fromYoudao');
t('单词链第二位 fromYoudaoSentence', wordFns[1].name === 'fromYoudaoSentence');
t('整句链共 3 个环节', api.chainOf('sentence', 'youdao').length === 3);
t('整句链 prefer=bing 首位 fromBing', api.chainOf('sentence', 'bing')[0].name === 'fromBing');

// ---- 词性缩写
t('noun → n.', api.toEnPos('noun') === 'n.');
t('adjective → adj.', api.toEnPos('adjective') === 'adj.');
t('未知词性原样加点', api.toEnPos('determiner') === 'determiner.');
t('空值 → 空串', api.toEnPos('') === '' && api.toEnPos(null) === '');

// ---- Free Dictionary 解析（桩数据）
const SAMPLE = [{
  word: 'hello',
  phonetic: '/həˈloʊ/',
  phonetics: [{ text: '/həˈloʊ/' }],
  meanings: [
    {
      partOfSpeech: 'noun',
      definitions: [{ definition: 'an expression of greeting', example: 'she gave me a hello' }],
      synonyms: ['hi', 'howdy', 'hiya'],
    },
    {
      partOfSpeech: 'verb',
      definitions: [{ definition: 'to say hello to someone' }],
      synonyms: ['greet'],
    },
    { partOfSpeech: 'adjective', definitions: [] },
    { partOfSpeech: 'adverb', definitions: [{ definition: 'used to greet someone' }] },
  ],
}];

globalThis.fetch = async () => ({ ok: true, json: async () => SAMPLE });
{
  const r = await api.fromFreeDict('hello', undefined);
  t('freedict：解析出 3 条释义', !!r && r.endef.length === 3,
    r ? r.endef.map((d) => d.pos).join(' / ') : 'null');
  t('freedict：音标去掉斜杠', !!r && r.phonetic === 'həˈloʊ', r ? r.phonetic : 'null');
  t('freedict：词性缩写 n. / v. / adv.', !!r && r.endef[0].pos === 'n.'
    && r.endef[1].pos === 'v.' && r.endef[2].pos === 'adv.');
  t('freedict：近义词收集（无释义的词性跳过）',
    !!r && r.syns.join(',') === 'hi,howdy,hiya,greet', r ? r.syns.join(',') : 'null');
  t('freedict：例句带出', !!r && r.endef[0].ex === 'she gave me a hello');
}

{
  const r2 = await api.fromFreeDict('hello world', undefined);
  t('freedict：词组不查（接口只收单词）', r2 === null);
  const r3 = await api.fromFreeDict('你好', undefined);
  t('freedict：中文不查', r3 === null);
}

globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ title: 'No Definitions Found', message: 'zigbung' }),
});
{
  const r = await api.fromFreeDict('zigbung', undefined);
  t('freedict：查不到返回 null', r === null);
}

globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
{
  let threw = false;
  try { await api.fromFreeDict('x', undefined); } catch (_) { threw = true; }
  t('freedict：HTTP 404 抛错（由上层 catch）', threw);
}

console.log(`\n===== 合计 ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
