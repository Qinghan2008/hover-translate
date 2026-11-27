/**
 * 瞬时划词翻译 — 后台 Service Worker
 *
 * 职责：
 *   1. 读写配置
 *   2. 按「有道 → MyMemory → 必应」顺序取词/取句，结果进 LRU 缓存
 *   3. 相同请求 single-flight，绝不并发重复打
 *
 * 设计原则：一次只翻一个词，绝不做整页翻译，所以永远不会卡住页面。
 */

const DEFAULT_CONFIG = {
  enabled: true,
  trigger: 'hover',          // hover | selection
  delay: 180,
  hideDelay: 220,
  mode: 'word',
  minLen: 2,
  maxLen: 48,
  doubleClickSentence: true,
  showPhonetic: true,
  showExamples: true,
  autoSpeak: false,
  theme: 'auto',             // auto | light | dark
  size: 'md',                // sm | md | lg
  offset: 14,
  blacklist: ['mail.google.com', 'docs.google.com'],
};

const CACHE_MAX = 600;
const CACHE_TTL = 30 * 60 * 1000;
const HARD_TIMEOUT = 7000;

const cache = new Map();       // key -> { t, data }
const inflight = new Map();    // key -> Promise

/* ------------------------------------------------------------------ 配置 */

async function getConfig() {
  const { config } = await chrome.storage.local.get('config');
  return { ...DEFAULT_CONFIG, ...(config || {}) };
}

/* ------------------------------------------------------------------ 缓存 */

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.t > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);      // 触碰一下，维持 LRU 顺序
  cache.set(key, hit);
  return hit.data;
}

function cacheSet(key, data) {
  cache.set(key, { t: Date.now(), data });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/* ------------------------------------------------------------ 基础工具 */

function withTimeout(fn, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return Promise.resolve(fn(ctrl.signal)).finally(() => clearTimeout(timer));
}

async function fetchJSON(url, signal) {
  const res = await fetch(url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

const HAS_CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;

function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

function langPairOf(text) {
  return HAS_CJK.test(text) ? 'zh-CN|en' : 'en|zh-CN';
}

/**
 * 质量闸门：翻译结果必须真的发生了"语言转换"。
 * 用来挡掉 MyMemory 对生造词原样回显（如 asdfqwerzxcv → asdfqwerzxcv）。
 */
function looksTranslated(source, out) {
  const a = stripTags(source).toLowerCase();
  const b = stripTags(out).toLowerCase();
  if (!b) return false;
  if (a === b) return false;
  if (HAS_CJK.test(source)) {
    // 中译英：结果里不该有一大堆汉字
    return !new RegExp('^[\\u3400-\\u9fff\\u3000-\\u303f\\uff00-\\uffef\\s]+$').test(b);
  }
  // 英译中：结果里至少要有一个汉字
  return /[\u3400-\u9fff]/.test(b);
}

/* ------------------------------------------------- 有道（单词 / 词组 / 整句） */

/** 有道 l.i 可能是字符串、数组或富文本对象，统一拍平成文本行 */
function flattenTr(trs) {
  const lines = [];
  if (!Array.isArray(trs)) return lines;
  for (const item of trs) {
    const group = item && item.tr;
    if (!Array.isArray(group)) continue;
    for (const g of group) {
      const l = g && g.l;
      if (!l) continue;
      const raw = l.i;
      if (typeof raw === 'string') {
        lines.push(stripTags(raw));
      } else if (Array.isArray(raw)) {
        for (const piece of raw) {
          if (typeof piece === 'string') lines.push(stripTags(piece));
          else if (piece && typeof piece === 'object' && piece['#tran']) {
            lines.push(stripTags(piece['#tran']));
          }
        }
      }
    }
  }
  return lines.filter(Boolean);
}

/** "n. 运气，机缘巧合" → { pos: "n.", text: "运气，机缘巧合" } */
function toDefs(means) {
  const out = [];
  for (const m of means) {
    const hit = /^([a-zA-Z]{1,8}\.)\s*(.+)$/.exec(m);
    if (hit) out.push({ pos: hit[1], text: hit[2] });
    else out.push({ pos: '', text: m });
  }
  return out;
}

function youdaoExamples(data, limit) {
  const out = [];
  const pairs = data && data.blng_sents_part && data.blng_sents_part['sentence-pair'];
  if (!Array.isArray(pairs)) return out;
  for (const p of pairs) {
    if (out.length >= limit) break;
    if (p && p.sentence && p['sentence-translation']) {
      const en = stripTags(p.sentence);
      const zh = stripTags(p['sentence-translation']);
      if (en && zh) out.push({ en, zh });
    }
  }
  return out;
}

function youdaoPhones(ec, simple) {
  const pick = (k) => (ec && ec[k]) || (simple && simple[k]) || '';
  return {
    usphone: pick('usphone'),
    ukphone: pick('ukphone'),
  };
}

/** 整句：有道双语例句库里有现成译文，通常比 MyMemory 快好几倍 */
async function fromYoudaoSentence(text, signal) {
  const url = 'https://dict.youdao.com/jsonapi?q=' +
    encodeURIComponent(text) + '&dict=ec';
  const data = await fetchJSON(url, signal);

  const pairs = data && data.blng_sents_part && data.blng_sents_part['sentence-pair'];
  if (!Array.isArray(pairs)) return null;

  const want = stripTags(text).toLowerCase();
  for (const p of pairs) {
    if (!p) continue;
    const src = stripTags(p.sentence || p['sentence-eng'] || '');
    const zh = stripTags(p['sentence-translation'] || '');
    if (!zh) continue;
    // 命中源句（去掉首尾标点再比），或只有一条结果时直接采用
    const a = src.toLowerCase().replace(/[.!?。！？\s]+$/g, '');
    const b = want.replace(/[.!?。！？\s]+$/g, '');
    if (a === b || pairs.length === 1) {
      if (!looksTranslated(text, zh)) continue;
      return {
        text,
        kind: 'sentence',
        source: 'youdao',
        translation: zh,
        defs: [{ pos: '', text: zh }],
        phoneticText: '',
        usphone: '',
        ukphone: '',
        phonetic: '',
        examples: [],
        forms: {},
        isPhrase: false,
      };
    }
  }
  return null;
}

async function fromYoudao(text, signal) {
  const url = 'https://dict.youdao.com/jsonapi?q=' +
    encodeURIComponent(text) + '&dict=ec';
  const data = await fetchJSON(url, signal);

  const ec = data && data.ec && Array.isArray(data.ec.word) ? data.ec.word[0] : null;
  const simple = data && data.simple && Array.isArray(data.simple.word)
    ? data.simple.word[0] : null;

  let means = ec ? flattenTr(ec.trs) : [];

  // 中文查英文，走 ce 分支
  if (!means.length && data && data.ce && Array.isArray(data.ce.word)) {
    means = flattenTr(data.ce.word[0] && data.ce.word[0].trs);
  }

  // 词组 / 生僻词常常只在网络释义里
  if (!means.length && data && data.web_trans &&
      Array.isArray(data.web_trans['web-translation'])) {
    const first = data.web_trans['web-translation'][0];
    if (first && Array.isArray(first.trans)) {
      means = first.trans
        .map((t) => stripTags((t && t.value) || ''))
        .filter(Boolean)
        .slice(0, 4);
    }
  }

  if (!means.length) return null;

  const phones = youdaoPhones(ec, simple);

  const forms = {};
  if (ec && Array.isArray(ec.wfs)) {
    for (const w of ec.wfs) {
      const wf = w && w.wf;
      if (wf && wf.name && wf.value) forms[wf.name] = wf.value;
    }
  }

  return {
    text,
    kind: 'word',
    source: 'youdao',
    translation: '',
    defs: toDefs(means).slice(0, 6),
    phoneticText: text,
    usphone: phones.usphone,
    ukphone: phones.ukphone,
    phonetic: phones.ukphone || phones.usphone,
    examples: youdaoExamples(data, 2),
    forms,
    isPhrase: /\s/.test(text.trim()),
  };
}

/* ------------------------------------------------------- MyMemory（整句） */

async function fromMyMemory(text, signal) {
  const url = 'https://api.mymemory.translated.net/get?q=' +
    encodeURIComponent(text) + '&langpair=' + encodeURIComponent(langPairOf(text));
  const data = await fetchJSON(url, signal);

  const raw = data && data.responseData && data.responseData.translatedText;
  if (!raw || typeof raw !== 'string') return null;
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR/i.test(raw)) return null;

  const out = stripTags(raw);
  if (!looksTranslated(text, out)) return null;

  return {
    text,
    kind: 'sentence',
    source: 'mymemory',
    translation: out,
    defs: [{ pos: '', text: out }],
    phoneticText: '',
    usphone: '',
    ukphone: '',
    phonetic: '',
    examples: [],
    forms: {},
    isPhrase: false,
  };
}

/* ------------------------------------------------------ 必应（整句兜底） */

let bingToken = null;   // { ig, iid, key, token, at }

async function getBingToken(signal, force) {
  if (!force && bingToken && Date.now() - bingToken.at < 8 * 60 * 1000) {
    return bingToken;
  }
  const res = await fetch('https://cn.bing.com/translator', {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
  });
  const html = await res.text();

  const ig = /IG:"([0-9A-Fa-f]+)"/.exec(html);
  const iid = /data-iid="([^"]+)"/.exec(html);
  const tok = /params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"/.exec(html);
  if (!ig || !tok) throw new Error('bing token not found');

  bingToken = {
    ig: ig[1],
    iid: iid ? iid[1] : 'translator.5023',
    key: tok[1],
    token: tok[2],
    at: Date.now(),
  };
  return bingToken;
}

async function fromBing(text, signal) {
  const zh = HAS_CJK.test(text);

  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await getBingToken(signal, attempt > 0);
    const res = await fetch(
      'https://cn.bing.com/ttranslatev3?isVertical=1&&IG=' + t.ig + '&IID=' + t.iid,
      {
        method: 'POST',
        signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          fromLang: zh ? 'zh-Hans' : 'en',
          to: zh ? 'en' : 'zh-Hans',
          text,
          token: t.token,
          key: t.key,
        }).toString(),
      }
    );

    if (res.status === 200) {
      const data = await res.json();
      const out = data && data[0] && data[0].translations && data[0].translations[0];
      if (!out || !out.text) return null;
      const clean = stripTags(out.text);
      if (!looksTranslated(text, clean)) return null;
      return {
        text,
        kind: 'sentence',
        source: 'bing',
        translation: clean,
        defs: [{ pos: '', text: clean }],
        phoneticText: '',
        usphone: '',
        ukphone: '',
        phonetic: (out.transliteration && out.transliteration.text) || '',
        examples: [],
        forms: {},
        isPhrase: false,
      };
    }

    bingToken = null;   // 令牌可能过期，重取一次
  }
  return null;
}

/* ---------------------------------------------------------------- 查询入口 */

function detectKind(text) {
  const t = text.trim();
  if (HAS_CJK.test(t)) return 'sentence';
  if (/[.!?。！？]$/.test(t)) return 'sentence';
  if (t.length > 48) return 'sentence';
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 5) return 'sentence';
  return 'word';
}

async function translate(text, kindHint) {
  const body = String(text || '').trim().slice(0, 400);
  if (!body) return { error: 'empty' };

  const kind = kindHint === 'sentence' || kindHint === 'word'
    ? kindHint
    : detectKind(body);
  const key = kind + '|' + body.toLowerCase();

  const hit = cacheGet(key);
  if (hit) return hit;
  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    const chain = kind === 'sentence'
      ? [fromYoudaoSentence, fromMyMemory, fromBing]
      : [fromYoudao, fromYoudaoSentence, fromMyMemory, fromBing];

    let lastErr = null;
    for (const fn of chain) {
      try {
        const r = await withTimeout((s) => fn(body, s), HARD_TIMEOUT);
        if (r && (r.defs && r.defs.length || r.translation)) {
          cacheSet(key, r);
          return r;
        }
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (!/abort|AbortError/i.test(msg)) lastErr = msg;
        else lastErr = 'timeout';
      }
    }
    return { error: lastErr || 'not found' };
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

/* ------------------------------------------------------------------ 消息 */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'lookup') {
    const text = String(msg.text || '').trim().slice(0, 400);
    if (!text) {
      sendResponse({ error: 'empty' });
      return;
    }
    translate(text, msg.kind)
      .then((data) => sendResponse(data))
      .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;   // 异步响应
  }

  if (msg.type === 'config:get') {
    getConfig().then((c) => sendResponse({ config: c }));
    return true;
  }

  if (msg.type === 'config:set') {
    (async () => {
      const cur = await getConfig();
      const next = { ...cur, ...(msg.patch || {}) };
      await chrome.storage.local.set({ config: next });
      // 页面端通过 chrome.storage.onChanged 自动收到更新，无需广播
      sendResponse({ config: next });
    })();
    return true;
  }

  if (msg.type === 'cache:clear') {
    cache.clear();
    sendResponse({ ok: true });
    return;
  }
});

/* ---------------------------------------------------------------- 快捷键 */

chrome.commands.onCommand.addListener(async (name) => {
  if (name !== 'toggle-enabled') return;
  const cur = await getConfig();
  await chrome.storage.local.set({ config: { ...cur, enabled: !cur.enabled } });
});

/* ------------------------------------------------------- 安装时写入默认值 */

chrome.runtime.onInstalled.addListener(async () => {
  const { config } = await chrome.storage.local.get('config');
  if (!config) await chrome.storage.local.set({ config: DEFAULT_CONFIG });
});
