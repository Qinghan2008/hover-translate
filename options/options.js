'use strict';

const DEFAULTS = {
  enabled: true,
  trigger: 'hover',
  delay: 180,
  hideDelay: 220,
  mode: 'word',
  minLen: 2,
  maxLen: 48,
  doubleClickSentence: true,
  showPhonetic: true,
  showExamples: true,
  autoSpeak: false,
  theme: 'auto',
  size: 'md',
  offset: 14,
  blacklist: ['mail.google.com', 'docs.google.com'],
};

const $ = (id) => document.getElementById(id);

let config = Object.assign({}, DEFAULTS);
let toastTimer = 0;

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      void chrome.runtime.lastError;
      resolve(resp);
    });
  });
}

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; toastTimer = 0; }, 1600);
}

function currentTheme() {
  if (config.theme === 'auto') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return config.theme;
}

function paint() {
  $('enabled').checked = !!config.enabled;

  $('trigger').value = config.trigger;
  $('theme').value = config.theme;

  $('delay').value = String(config.delay);
  $('delayOut').textContent = config.delay + 'ms';

  $('hideDelay').value = String(config.hideDelay);
  $('hideDelayOut').textContent = config.hideDelay + 'ms';

  $('offset').value = String(config.offset);
  $('offsetOut').textContent = config.offset + 'px';

  for (const btn of $('sizeSeg').querySelectorAll('button')) {
    btn.classList.toggle('on', btn.dataset.v === config.size);
  }

  $('showPhonetic').checked = !!config.showPhonetic;
  $('showExamples').checked = !!config.showExamples;
  $('doubleClickSentence').checked = !!config.doubleClickSentence;
  $('autoSpeak').checked = !!config.autoSpeak;

  $('minLen').value = String(config.minLen);
  $('maxLen').value = String(config.maxLen);

  if (document.activeElement !== $('blacklist')) {
    $('blacklist').value = (config.blacklist || []).join('\n');
  }

  const demo = $('demo');
  demo.dataset.theme = currentTheme();
  demo.dataset.size = config.size;
  demo.querySelector('.demo-phon').style.display = config.showPhonetic ? '' : 'none';
}

async function save(patch, quiet) {
  const resp = await send({ type: 'config:set', patch });
  if (resp && resp.config) config = Object.assign({}, DEFAULTS, resp.config);
  paint();
  if (!quiet) toast('已保存');
}

function clampInt(value, min, max, fallback) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bind() {
  // ---- 布尔开关：一个循环搞定
  const bools = ['enabled', 'showPhonetic', 'showExamples', 'doubleClickSentence', 'autoSpeak'];
  for (const id of bools) {
    $(id).addEventListener('change', (e) => save({ [id]: e.target.checked }, true));
  }

  // ---- 下拉
  $('trigger').addEventListener('change', (e) => save({ trigger: e.target.value }, true));
  $('theme').addEventListener('change', (e) => save({ theme: e.target.value }, true));

  // ---- 滑块：拖动时只更新显示，松手才存
  const sliders = [
    ['delay', 'delayOut', (v) => v + 'ms'],
    ['hideDelay', 'hideDelayOut', (v) => v + 'ms'],
    ['offset', 'offsetOut', (v) => v + 'px'],
  ];
  for (const [id, outId, fmt] of sliders) {
    $(id).addEventListener('input', (e) => { $(outId).textContent = fmt(e.target.value); });
    $(id).addEventListener('change', (e) => save({ [id]: Number(e.target.value) }, true));
  }

  // ---- 字号分段
  for (const btn of $('sizeSeg').querySelectorAll('button')) {
    btn.addEventListener('click', () => save({ size: btn.dataset.v }, true));
  }

  // ---- 词长
  $('minLen').addEventListener('change', (e) => {
    const min = clampInt(e.target.value, 1, 10, DEFAULTS.minLen);
    const max = Math.max(min + 1, config.maxLen);
    save({ minLen: min, maxLen: max }, true);
  });
  $('maxLen').addEventListener('change', (e) => {
    const max = clampInt(e.target.value, 10, 120, DEFAULTS.maxLen);
    const min = Math.min(max - 1, config.minLen);
    save({ minLen: Math.max(1, min), maxLen: max }, true);
  });

  // ---- 黑名单
  $('saveBlacklist').addEventListener('click', async () => {
    const list = $('blacklist').value
      .split('\n')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    await save({ blacklist: list }, true);
    toast('黑名单已保存');
  });

  $('addCurrent').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.url) { toast('拿不到当前标签页'); return; }
      const host = new URL(tab.url).hostname.toLowerCase();
      if (!host) { toast('当前页面没有域名'); return; }
      const list = new Set((config.blacklist || []).map((s) => s.toLowerCase()));
      list.add(host);
      await save({ blacklist: Array.from(list) }, true);
      $('blacklist').value = Array.from(list).join('\n');
      toast('已加入 ' + host);
    } catch (_) {
      toast('当前页面不支持');
    }
  });

  // ---- 维护
  $('clearCache').addEventListener('click', async () => {
    await send({ type: 'cache:clear' });
    toast('缓存已清空');
  });

  $('resetAll').addEventListener('click', async () => {
    if (!confirm('确定把所有设置恢复为默认值？')) return;
    await save(Object.assign({}, DEFAULTS), true);
    $('blacklist').value = DEFAULTS.blacklist.join('\n');
    toast('已恢复默认设置');
  });

  // 系统主题变化时刷新预览
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (config.theme === 'auto') paint();
    });
  } catch (_) { /* ignore */ }
}

async function init() {
  const resp = await send({ type: 'config:get' });
  if (resp && resp.config) config = Object.assign({}, DEFAULTS, resp.config);
  bind();
  paint();
}

init();
