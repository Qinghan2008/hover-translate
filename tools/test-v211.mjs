/**
 * v2.1.1 修复项离线自测（不需要网络，桩 fetch / 桩 storage）：
 *   - 缓存键包含首选引擎与英英释义开关（切换首选引擎后不得命中旧缓存）
 *   - 生词本 / 历史 / 配置写入串行化（并发读改写不丢更新）
 *   - AI 接口地址校验（URL 解析、协议白名单）与禁止重定向
 * 用法： node tools/test-v211.mjs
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
  code + '\n;return { DEFAULT_CONFIG, translate, aiExplain, toggleVocab, addHistory, bumpVocabCount, removeVocabEntry, clearVocab, loadArr, LOOKUP_MAX, AI_WORD_MAX, AI_SENTENCE_MAX };'
);
const api = factory(globalThis.chrome);

// ---------------------------------------------------------------- 用例

let pass = 0;
let fail = 0;

function t(name, cond, extra) {
  if (cond) { pass++; console.log('✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('✗ ' + name + (extra ? '  ' + extra : '')); }
}

// ---- 常量存在（与 content script 语义对齐）
t('LOOKUP_MAX = 400', api.LOOKUP_MAX === 400);
t('AI_WORD_MAX = 64', api.AI_WORD_MAX === 64);
t('AI_SENTENCE_MAX = 480', api.AI_SENTENCE_MAX === 480);

// ---------------------------------------------------- 缓存键包含配置

/** 有道 / 必应桩：返回可区分的结果，并记录调用轨迹 */
const calls = [];
globalThis.fetch = async (input) => {
  const u = String(input);
  calls.push(u);
  if (u.includes('dict.youdao.com')) {
    // 最小可用 jsonapi 形状：ec.word[0].trs[0].tr[0].l.i
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ec: { word: [{ trs: [{ tr: [{ l: { i: '来自有道' } }] }] }] },
      }),
    };
  }
  if (u.includes('cn.bing.com/translator')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        'IG:"a1b2c3d4"; var params_AbusePreventionHelper = [1700000000000,"fake-token"];',
    };
  }
  if (u.includes('ttranslatev3')) {
    return {
      ok: true,
      status: 200,
      json: async () => [{ translations: [{ text: '来自必应翻译' }] }],
    };
  }
  // MyMemory / Free Dictionary 等一律失败，简化链路
  return { ok: false, status: 503, json: async () => ({}) };
};

{
  store.config = { prefer: 'youdao', showEnDefs: false };
  calls.length = 0;

  const r1 = await api.translate('keytest');
  t('首选有道时结果来自有道', r1 && r1.source === 'youdao'
    && r1.defs[0].text === '来自有道', r1 && r1.source);

  const n1 = calls.length;
  const r2 = await api.translate('KEYTEST');   // 大小写不同，键相同
  t('同引擎重复查询命中缓存（不再发请求）',
    r2.source === 'youdao' && calls.length === n1);

  // 切换首选引擎：同义词必须重新查询，不能沿用旧引擎缓存
  store.config = { prefer: 'bing', showEnDefs: false };
  const r3 = await api.translate('keytest');
  t('切换首选引擎后重新查询', r3 && r3.source === 'bing', r3 && r3.source);
  t('切换引擎确实发出了新请求', calls.length > n1);

  // 切换英英释义开关同样要换缓存键
  calls.length = 0;
  store.config = { prefer: 'bing', showEnDefs: true };
  const r4 = await api.translate('keytest');
  t('英英释义开关改变缓存键（重新查询）', r4 && r4.source === 'bing'
    && calls.length > 0);
}

// ---------------------------------------------------- 写入串行化

{
  store.vocab = [{ w: 'serial', word: 'serial', phon: '', defs: [], ex: null, ctx: '', src: '', t: 0, n: 1 }];
  // 并发 20 次 +1：串行化后必须一次不少
  await Promise.all(
    Array.from({ length: 20 }, () => api.bumpVocabCount('serial'))
  );
  const arr = await api.loadArr('vocab');
  t('并发 20 次查询计数不丢更新', arr[0].n === 21, '实际 n=' + arr[0].n);
}

{
  store.history = [];
  await Promise.all(
    Array.from({ length: 15 }, (_, i) => api.addHistory('word' + i, 'word'))
  );
  const arr = await api.loadArr('history');
  t('并发 15 条历史不丢更新', arr.length === 15, '实际 ' + arr.length + ' 条');
}

{
  // 收藏与计数并发：收藏成功后计数不覆盖掉收藏本身
  store.vocab = [];
  store.history = [];
  await Promise.all([
    api.toggleVocab({ word: 'race' }),
    api.bumpVocabCount('race'),
    api.toggleVocab({ word: 'other' }),
    api.addHistory('race', 'word'),
  ]);
  const vocab = await api.loadArr('vocab');
  t('并发收藏 / 计数后词条齐全', vocab.length === 2);
  t('历史写入与生词本写入互不干扰', (await api.loadArr('history')).length === 1);
}

{
  // 生词本页面的删除 / 清空消息路径（走同一条队列）
  store.vocab = [{ w: 'a' }, { w: 'b' }];
  await api.removeVocabEntry('a');
  let arr = await api.loadArr('vocab');
  t('按词删除生词本条目', arr.length === 1 && arr[0].w === 'b');
  await api.clearVocab();
  arr = await api.loadArr('vocab');
  t('清空生词本', arr.length === 0);
}

// ---------------------------------------------------- AI 接口地址校验

const BASE_CFG = {
  aiEnabled: true,
  aiEndpoint: 'https://api.example.com/v1/chat/completions',
  aiKey: 'sk-test',
  aiModel: 'test-model',
  aiPrompt: '',
};

async function aiErr(cfg, word, sentence) {
  try {
    await api.aiExplain(word, sentence, cfg, undefined);
    return null;
  } catch (e) {
    return String((e && e.message) || e);
  }
}

t('完全不是 URL 的地址拒绝',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'api.example.com/chat' }, 'w', ''))
    === '接口地址格式不正确（要完整的 https:// 地址，本地允许 http://）');
t('ftp 协议拒绝',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'ftp://api.example.com/api' }, 'w', ''))
    === '接口地址格式不正确（要完整的 https:// 地址，本地允许 http://）');
t('javascript: 伪协议拒绝',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'javascript:alert(1)' }, 'w', ''))
    === '接口地址格式不正确（要完整的 https:// 地址，本地允许 http://）');
t('http 非本地拒绝（保持 v2.1 行为）',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://api.example.com' }, 'w', ''))
    === '接口地址要以 https:// 开头（本地地址允许 http://）');
t('内网 IP 的 http 拒绝',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://192.168.1.10:8000/v1' }, 'w', ''))
    === '接口地址要以 https:// 开头（本地地址允许 http://）');
t('localhost 的 http 放行（进入下一步校验）',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://localhost:11434/v1/chat/completions', aiKey: '' }, 'w', ''))
    === '未填写 API Key');
t('[::1] 的 http 放行（进入下一步校验）',
  (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://[::1]:11434/v1', aiKey: '' }, 'w', ''))
    === '未填写 API Key');

// fetch 必须带 redirect: 'error'（授权的是填写域名，不能被 30x 带走）
{
  let captured = null;
  globalThis.fetch = async (input, init) => {
    captured = { url: String(input), init: init || {} };
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '意为「测试」。' } }],
      }),
    };
  };
  await api.aiExplain('word', 'A sentence.', BASE_CFG, undefined);
  t('AI 请求禁止重定向（redirect: error）', captured && captured.init.redirect === 'error');
  t('AI 请求原样发往填写的地址',
    captured && captured.url === BASE_CFG.aiEndpoint);
}

console.log(`\n===== 合计 ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
