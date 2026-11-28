'use strict';

const DEFAULTS = {
  enabled: true,
  trigger: 'hover',
  hoverModifier: 'none',
  delay: 180,
  hideDelay: 220,
  mode: 'word',
  minLen: 2,
  maxLen: 48,
  doubleClickSentence: true,
  showPhonetic: true,
  showExamples: true,
  showEnDefs: true,
  showSynonyms: true,
  prefer: 'youdao',
  autoSpeak: false,
  theme: 'auto',
  size: 'md',
  offset: 14,
  blacklist: [],
};

const $ = (id) => document.getElementById(id);

let config = Object.assign({}, DEFAULTS);
let currentHost = '';

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      void chrome.runtime.lastError;
      resolve(resp);
    });
  });
}

function hostFrom(list) {
  return Array.isArray(list) ? list : [];
}

function isBlocked(host) {
  if (!host) return false;
  const h = host.toLowerCase();
  return hostFrom(config.blacklist).some((raw) => {
    const item = String(raw || '').trim().toLowerCase();
    if (!item) return false;
    return h === item || h.endsWith('.' + item);
  });
}

function paint() {
  $('enabled').checked = !!config.enabled;
  $('status').textContent = config.enabled ? '已开启 · 悬停取词' : '已关闭';

  $('trigger').value = config.trigger;
  $('hoverModifier').value = config.hoverModifier || 'none';
  $('theme').value = config.theme;

  $('delay').value = String(config.delay);
  $('delayOut').textContent = config.delay + 'ms';

  for (const btn of $('sizeSeg').querySelectorAll('button')) {
    btn.classList.toggle('on', btn.dataset.v === config.size);
  }

  $('showPhonetic').checked = !!config.showPhonetic;
  $('showExamples').checked = !!config.showExamples;
  $('showEnDefs').checked = !!config.showEnDefs;
  $('doubleClickSentence').checked = !!config.doubleClickSentence;

  const blocked = isBlocked(currentHost);
  $('blocked').hidden = !blocked;
  $('hostHint').textContent = blocked ? '本站已屏蔽' : '';
}

async function save(patch) {
  const resp = await send({ type: 'config:set', patch });
  if (resp && resp.config) config = Object.assign({}, DEFAULTS, resp.config);
  paint();
}

function bind() {
  $('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));

  $('trigger').addEventListener('change', (e) => save({ trigger: e.target.value }));
  $('hoverModifier').addEventListener('change', (e) => save({ hoverModifier: e.target.value }));
  $('theme').addEventListener('change', (e) => save({ theme: e.target.value }));

  $('delay').addEventListener('input', (e) => {
    $('delayOut').textContent = e.target.value + 'ms';
  });
  $('delay').addEventListener('change', (e) => save({ delay: Number(e.target.value) }));

  for (const btn of $('sizeSeg').querySelectorAll('button')) {
    btn.addEventListener('click', () => save({ size: btn.dataset.v }));
  }

  $('showPhonetic').addEventListener('change', (e) => save({ showPhonetic: e.target.checked }));
  $('showExamples').addEventListener('change', (e) => save({ showExamples: e.target.checked }));
  $('showEnDefs').addEventListener('change', (e) => save({ showEnDefs: e.target.checked }));
  $('doubleClickSentence').addEventListener('change', (e) => save({ doubleClickSentence: e.target.checked }));

  $('openOptions').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  $('openBook').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('book/book.html') });
    window.close();
  });

  $('unblock').addEventListener('click', async () => {
    const list = hostFrom(config.blacklist).filter((raw) => {
      const item = String(raw || '').trim().toLowerCase();
      if (!item) return false;
      return !(currentHost === item || currentHost.endsWith('.' + item));
    });
    await save({ blacklist: list });
  });
}

async function init() {
  const resp = await send({ type: 'config:get' });
  if (resp && resp.config) config = Object.assign({}, DEFAULTS, resp.config);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
      const u = new URL(tab.url);
      currentHost = u.hostname.toLowerCase();
    }
  } catch (_) { /* 忽略 */ }

  bind();
  paint();
}

init();
