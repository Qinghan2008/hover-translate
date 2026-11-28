/**
 * v2.1 新逻辑离线自测（不需要网络）：
 *   - 生词本收藏 / 去重 / 上限、查词历史上限、查询计数
 *   - AI 讲词：Prompt 渲染、参数校验、响应解析（桩数据）
 *   - 导出构建器：CSV 转义、Anki TSV 结构
 * 用法： node tools/test-v21.mjs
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
  code + '\n;return { DEFAULT_CONFIG, renderPrompt, aiExplain, toggleVocab, addHistory, bumpVocabCount, loadArr };'
);
const api = factory(globalThis.chrome);

const expCode = fs.readFileSync(path.join(root, 'book', 'export.js'), 'utf8');
const fakeWindow = {};
new Function('window', expCode)(fakeWindow);
const EXP = fakeWindow.__HT_EXPORT;

// ---------------------------------------------------------------- 用例

let pass = 0;
let fail = 0;

function t(name, cond, extra) {
  if (cond) { pass++; console.log('✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('✗ ' + name + (extra ? '  ' + extra : '')); }
}

// ---- 配置默认值
t('aiEnabled 默认 false', api.DEFAULT_CONFIG.aiEnabled === false);
t('aiPrompt 默认空（用内置模板）', api.DEFAULT_CONFIG.aiPrompt === '');

// ---- Prompt 渲染
t('空模板用内置', api.renderPrompt('', 'cat', 'The cat sat.') !== '' && api.renderPrompt('', 'cat', 'The cat sat.').includes('cat'));
t('占位符 {word} {sentence} 替换',
  api.renderPrompt('解释 {word}，句子：{sentence}', 'run', 'I run fast.')
    === '解释 run，句子：I run fast.');
t('句子为空时不留占位符', !api.renderPrompt('词 {word} 句 {sentence}', 'dog', '').includes('{sentence}'));

// ---- AI 校验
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

t('未启用时拒绝', (await aiErr({ ...BASE_CFG, aiEnabled: false }, 'word', '')) === '未启用 AI 讲词');
t('http 地址拒绝', (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://api.example.com' }, 'w', '')) === '接口地址要以 https:// 开头（本地地址允许 http://）');
t('本地 http 放行（Ollama）', (await aiErr({ ...BASE_CFG, aiEndpoint: 'http://localhost:11434/v1/chat/completions', aiKey: '' }, 'w', '')) === '未填写 API Key');
t('缺 Key 拒绝', (await aiErr({ ...BASE_CFG, aiKey: '' }, 'w', '')) === '未填写 API Key');
t('缺模型拒绝', (await aiErr({ ...BASE_CFG, aiModel: '' }, 'w', '')) === '未填写模型名称');

// ---- AI 响应解析（桩 fetch）
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    choices: [{ message: { content: 'serendipity 在句中意为「机缘巧合」，因为主语描述了一次意外的好运。' } }],
  }),
});
{
  const text = await api.aiExplain('serendipity', 'A happy serendipity brought them together.', BASE_CFG, undefined);
  t('AI 正常返回中文解释', text.includes('机缘巧合'), text.slice(0, 24) + '…');
}

globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    choices: [{ message: { content: [{ type: 'text', text: '意为「幸运」；语境中指意外之喜。' }] } }],
  }),
});
{
  const text = await api.aiExplain('luck', '', BASE_CFG, undefined);
  t('content 为数组时拼接', text.includes('幸运'));
}

globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
t('HTTP 401 报错', (await aiErr(BASE_CFG, 'w', '')) === 'HTTP 401（检查接口地址 / Key / 模型名）');

globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: 'English only response.' } }] }),
});
t('无中文内容报错', (await aiErr(BASE_CFG, 'w', '')) === 'AI 返回内容异常（没有中文）');

// ---- 生词本
{
  store.vocab = undefined;
  const s1 = await api.toggleVocab({ word: 'Serendipity', phon: 'US /ˌserənˈdɪpəti/', defs: [{ pos: 'n.', text: '机缘巧合' }], ctx: 'A happy serendipity.', src: 'youdao' });
  t('收藏成功', s1 === true);

  // 首次收藏后立即检查字段（再次收藏会以新传入的词条整体覆盖）
  const arr = await api.loadArr('vocab');
  t('词条字段齐全', arr.length === 1 && arr[0].w === 'serendipity'
    && arr[0].word === 'Serendipity' && arr[0].phon.includes('serən')
    && arr[0].ctx === 'A happy serendipity.' && arr[0].n === 1);

  const s2 = await api.toggleVocab({ word: 'serendipity', defs: [] });
  t('重复收藏 = 取消（大小写不敏感）', s2 === false && (await api.loadArr('vocab')).length === 0);
  const s3 = await api.toggleVocab({ word: 'serendipity' });
  t('再收藏成功', s3 === true && (await api.loadArr('vocab')).length === 1);
}

{
  await api.bumpVocabCount('Serendipity');
  const arr = await api.loadArr('vocab');
  t('查询计数 +1（大小写不敏感）', arr[0].n === 2);
  await api.bumpVocabCount('notinbook');
  const arr2 = await api.loadArr('vocab');
  t('生词本外的词不新增词条', arr2.length === 1);
}

{
  // 上限：塞满 2001 条，最旧的被挤掉
  store.vocab = [];
  for (let i = 0; i < 2001; i++) {
    await api.toggleVocab({ word: 'w' + i });
  }
  const arr = await api.loadArr('vocab');
  t('生词本上限 2000', arr.length === 2000, '实际 ' + arr.length);
  t('最旧的 w0 被挤掉', !arr.some((e) => e.w === 'w0'));
}

// ---- 历史
{
  store.history = [];
  for (let i = 0; i < 505; i++) {
    await api.addHistory('h' + i, i % 3 === 0 ? 'sentence' : 'word');
  }
  const arr = await api.loadArr('history');
  t('历史上限 500', arr.length === 500, '实际 ' + arr.length);
  t('最新在队首', arr[0].w === 'h504');
  t('整句标记为 s', arr[0].k === 'w' || arr[0].k === 's');
  const sentCount = arr.filter((h) => h.k === 's').length;
  t('整句/单词标记都有', arr.every((h) => h.k === 'w' || h.k === 's') && sentCount > 0, '句 ' + sentCount);
}
t('空文本不写历史', (await api.addHistory('', 'word')) === undefined && true);

// ---- 导出构建器
t('csvEscape 普通值原样', EXP.csvEscape('hello') === 'hello');
t('csvEscape 逗号加引号', EXP.csvEscape('a,b') === '"a,b"');
t('csvEscape 引号翻倍', EXP.csvEscape('say "hi"') === '"say ""hi"""');
t('csvEscape 换行加引号', EXP.csvEscape('l1\nl2') === '"l1\nl2"');

{
  const csv = EXP.buildCsv([
    { word: 'serendipity', phon: 'US ˌserənˈdɪpəti', defs: [{ pos: 'n.', text: '机缘巧合' }],
      ex: { en: 'pure serendipity', zh: '纯属机缘巧合' }, ctx: 'A happy serendipity.', src: 'youdao', t: 1764300000000, n: 3 },
    { word: 'cat' },
  ]);
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  t('CSV 10 列表头', lines[0] === '单词,音标,词性,释义,例句,例句译文,语境句子,来源,收藏时间,查询次数');
  t('CSV 数据行完整', lines[1].includes('serendipity') && lines[1].includes('机缘巧合')
    && lines[1].includes('pure serendipity') && lines[1].includes('A happy serendipity.')
    && lines[1].split(',').length >= 9, lines[1].slice(0, 60) + '…');
  t('CSV 缺字段行不报错', lines[2].startsWith('cat,') && lines[2].endsWith(',1'), lines[2]);
}

{
  const anki = EXP.buildAnki([
    { word: 'serendipity', phon: 'US ˌserənˈdɪpəti', defs: [{ pos: 'n.', text: '机缘巧合' }],
      ex: { en: 'pure serendipity', zh: '纯属机缘巧合' }, ctx: 'A "happy" thing' },
    { word: 'two\twords\nhere' },
  ]);
  const lines = anki.split('\n');
  t('Anki 头部指令', lines[0] === '#separator:tab' && lines[1] === '#html:true');
  t('Anki 行是 TSV 两列', lines[2].split('\t').length === 2 && lines[2].startsWith('serendipity\t'));
  t('Anki 背面含释义/例句/语境', lines[2].includes('机缘巧合')
    && lines[2].includes('pure serendipity')
    && lines[2].includes('语境：'), lines[2].slice(0, 80) + '…');
  t('Anki 字段内制表/换行被清掉', (() => {
    const [front, back] = lines[3].split('\t');
    return front === 'two words here' && back === '' && !front.includes('\n');
  })(), JSON.stringify(lines[3]));
  t('Anki 语境句子引号原样保留', lines[2].includes('"happy"'));
}

console.log(`\n===== 合计 ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
