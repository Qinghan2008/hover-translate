'use strict';

/**
 * 生词本 & 查词历史页。
 * 直接读写 chrome.storage.local（扩展页面权限足够），数据结构与 background.js 对齐：
 *   vocab   — [{ w, word, phon, defs, ex, ctx, src, t, n }]
 *   history — [{ w, k('w'|'s'), t }]
 */

const $ = (id) => document.getElementById(id);

const EXP = window.__HT_EXPORT;

let vocab = [];
let history = [];
let tab = 'vocab';          // vocab | history
let query = '';
let toastTimer = 0;

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; toastTimer = 0; }, 1600);
}

async function load() {
  const o = await chrome.storage.local.get(['vocab', 'history']);
  vocab = Array.isArray(o.vocab) ? o.vocab : [];
  history = Array.isArray(o.history) ? o.history : [];
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function matchQ(e) {
  if (!query) return true;
  const q = query.toLowerCase();
  return (e.w || '').includes(q)
    || (e.word || '').toLowerCase().includes(q)
    || EXP.fmtDefs(e.defs).toLowerCase().includes(q)
    || (e.ctx || '').toLowerCase().includes(q);
}

/** 历史按单词聚合成 { w, k, t(最后时间), n(次数) } */
function groupHistory() {
  const map = new Map();
  for (const h of history) {
    if (!h || !h.w) continue;
    const key = h.k + '|' + h.w;
    const cur = map.get(key);
    if (cur) {
      cur.n += 1;
      if (h.t > cur.t) cur.t = h.t;
    } else {
      map.set(key, { w: h.w, k: h.k || 'w', t: h.t, n: 1 });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.t - a.t);
}

function render() {
  const list = $('list');
  list.textContent = '';

  $('tabVocab').classList.toggle('on', tab === 'vocab');
  $('tabHistory').classList.toggle('on', tab === 'history');
  $('vocabActions').hidden = tab !== 'vocab';
  $('historyActions').hidden = tab !== 'history';
  $('vocabCount').textContent = vocab.length ? '(' + vocab.length + ')' : '';
  $('historyCount').textContent = history.length ? '(' + history.length + ')' : '';

  if (tab === 'vocab') {
    const rows = vocab.filter(matchQ);
    if (!rows.length) {
      list.appendChild(el('div', 'empty', query
        ? '没有匹配的生词'
        : '还没有生词。打开英文网页，悬停在单词上，点弹窗里的「收藏」。'));
      return;
    }
    for (const e of rows) {
      const item = el('div', 'item');
      const top = el('div', 'item-top');
      top.appendChild(el('span', 'word', e.word || e.w));
      if (e.phon) top.appendChild(el('span', 'phon', e.phon));
      top.appendChild(el('span', 'sp'));
      top.appendChild(el('span', 'meta',
        '查过 ' + (e.n || 1) + ' 次 · ' + EXP.fmtTime(e.t)));
      const del = el('button', 'del', '删除');
      del.addEventListener('click', () => removeVocab(e.w));
      top.appendChild(del);
      item.appendChild(top);
      const defs = EXP.fmtDefs(e.defs);
      if (defs) item.appendChild(el('div', 'defs', defs));
      if (e.ctx) item.appendChild(el('div', 'ctx', '“' + e.ctx + '”'));
      list.appendChild(item);
    }
    return;
  }

  // 历史
  const rows = groupHistory().filter(matchQ);
  if (!rows.length) {
    list.appendChild(el('div', 'empty', query
      ? '没有匹配的记录'
      : '还没有查词记录。历史只保留最近 500 条。'));
    return;
  }
  for (const h of rows) {
    const item = el('div', 'item');
    const top = el('div', 'item-top');
    top.appendChild(el('span', 'word', h.w));
    top.appendChild(el('span', 'tag', h.k === 's' ? '整句' : '单词'));
    top.appendChild(el('span', 'sp'));
    top.appendChild(el('span', 'meta',
      (h.n > 1 ? h.n + ' 次 · ' : '') + EXP.fmtTime(h.t)));
    const del = el('button', 'del', '删除');
    del.addEventListener('click', () => removeHistory(h.w));
    top.appendChild(del);
    item.appendChild(top);
    list.appendChild(item);
  }
}

/**
 * 写操作走后台的串行队列（background.js 里所有「读改写」排成一列），
 * 避免本页和后台的查询 / 收藏并发写入时互相覆盖。后台不可用（扩展刚重载）
 * 时降级为只更新本页内存，行为与旧版一致。
 */
function sendBg(msg) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || '扩展上下文失效'));
          return;
        }
        if (resp && resp.error) {
          reject(new Error(resp.error));
          return;
        }
        resolve(resp || {});
      });
    } catch (e) {
      reject(e);
    }
  });
}

async function removeVocab(w) {
  vocab = vocab.filter((e) => e && e.w !== w);
  await sendBg({ type: 'vocab:remove', w }).catch(() => { /* 仅更新本页 */ });
  render();
}

async function removeHistory(w) {
  history = history.filter((h) => h && h.w !== w);
  await sendBg({ type: 'history:remove', w }).catch(() => { /* 仅更新本页 */ });
  render();
}

function download(name, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function bind() {
  $('tabVocab').addEventListener('click', () => { tab = 'vocab'; render(); });
  $('tabHistory').addEventListener('click', () => { tab = 'history'; render(); });

  $('search').addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    render();
  });

  $('exportCsv').addEventListener('click', () => {
    if (!vocab.length) { toast('生词本是空的'); return; }
    download('hover-translate-vocab.csv', EXP.buildCsv(vocab), 'text/csv;charset=utf-8');
    toast('已导出 CSV（含表头，Excel 可直接打开）');
  });

  $('exportAnki').addEventListener('click', () => {
    if (!vocab.length) { toast('生词本是空的'); return; }
    download('hover-translate-anki.txt', EXP.buildAnki(vocab), 'text/plain;charset=utf-8');
    toast('已导出。Anki → 文件 → 导入，勾选「允许 HTML」');
  });

  $('clearVocab').addEventListener('click', async () => {
    if (!vocab.length) return;
    if (!confirm('确定清空全部 ' + vocab.length + ' 个生词？')) return;
    vocab = [];
    await sendBg({ type: 'vocab:clear' }).catch(() => { /* 仅更新本页 */ });
    render();
    toast('生词本已清空');
  });

  $('clearHistory').addEventListener('click', async () => {
    if (!history.length) return;
    if (!confirm('确定清空全部查词历史？')) return;
    history = [];
    await sendBg({ type: 'history:clear' }).catch(() => { /* 仅更新本页 */ });
    render();
    toast('历史已清空');
  });
}

async function init() {
  bind();
  await load();
  render();
}

init();
