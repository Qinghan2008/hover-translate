/**
 * 瞬时划词翻译 — content script
 *
 * 设计原则（用户核心要求：不影响网页进程）：
 * 1. 绝不遍历 DOM、绝不 MutationObserver 全量扫描、绝不改写网页节点。
 * 2. 只在鼠标停留时用 caretRangeFromPoint 读一次光标点位（O(1)）。
 * 3. 弹窗挂在自己的 Shadow DOM 容器里，样式完全隔离。
 * 4. 所有网络请求都在 background service worker 里做，页面线程只做一次消息往返。
 */

(function () {
  'use strict';

  if (window.__HT_BOOTED__) return;
  window.__HT_BOOTED__ = true;

  const WORD = window.__HT_WORD;
  if (!WORD) return;

  // ---------------------------------------------------------------- 配置

  const FALLBACK_CONFIG = {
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
    aiEnabled: false,
    autoSpeak: false,
    theme: 'auto',
    size: 'md',
    offset: 14,
    blacklist: [],
  };

  let config = Object.assign({}, FALLBACK_CONFIG);
  let hostDisabled = false;

  // 文本长度上限（background 端 LOOKUP_MAX=400 会再兜一道）
  const SENTENCE_MAX = 480;    // 双击 / 「整句」按钮取句上限
  const SELECTION_MAX = 120;   // 「选中文本」触发时截取上限

  function hostInList(list) {
    if (!Array.isArray(list) || !list.length) return false;
    const host = location.hostname.toLowerCase();
    return list.some((raw) => {
      const item = String(raw || '').trim().toLowerCase();
      if (!item) return false;
      return host === item || host.endsWith('.' + item);
    });
  }

  function isActive() {
    return config.enabled && !hostDisabled;
  }

  function refreshByBlacklist() {
    hostDisabled = hostInList(config.blacklist);
    if (hostDisabled) teardown();
  }

  // ---------------------------------------------------------------- 状态

  let lastX = -1;
  let lastY = -1;
  let hoverTimer = 0;
  let hideTimer = 0;
  let currentToken = '';
  let currentRequestId = 0;
  let lastSentence = '';    // 悬停点所在的整句，给 AI 讲词当语境
  let popup = null;         // { host, shadow, box, ... } 懒创建
  let visible = false;
  let suppressUntil = 0;    // 关闭后短暂抑制，避免自己盖住自己
  let pointerInsidePopup = false;

  const isMac = /^Mac/i.test(navigator.platform || '');

  /** 悬停时是否按住了要求的修饰键。Mac 上 Ctrl 用 ⌘ 代替，避免和右键冲突 */
  function modifierHeld(e) {
    switch (config.hoverModifier) {
      case 'alt': return !!e.altKey;
      case 'shift': return !!e.shiftKey;
      case 'ctrl': return isMac ? !!e.metaKey : !!e.ctrlKey;
      default: return true;   // 'none' 或未知值：不要求修饰键
    }
  }

  // ---------------------------------------------------------------- 弹窗 DOM

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .ht-box {
      position: fixed;
      z-index: 2147483647;
      max-width: 380px;
      min-width: 180px;
      padding: 12px 14px;
      border-radius: 12px;
      font: 13px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei",
            "PingFang SC", "Hiragino Sans GB", Roboto, sans-serif;
      color: #1b1b1f;
      background: rgba(255, 255, 255, 0.97);
      border: 1px solid rgba(0, 0, 0, 0.09);
      box-shadow: 0 10px 34px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06);
      backdrop-filter: blur(14px) saturate(1.4);
      -webkit-backdrop-filter: blur(14px) saturate(1.4);
      opacity: 0;
      transform: translateY(-3px) scale(0.985);
      transition: opacity 110ms ease, transform 110ms ease;
      pointer-events: auto;
      user-select: text;
      -webkit-user-select: text;
      overflow-wrap: anywhere;
    }
    .ht-box[data-show="1"] { opacity: 1; transform: translateY(0) scale(1); }
    .ht-box[data-size="sm"] { font-size: 12px; padding: 9px 11px; max-width: 320px; }
    .ht-box[data-size="lg"] { font-size: 14.5px; padding: 14px 17px; max-width: 460px; }

    .ht-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .ht-word {
      font-size: 1.18em; font-weight: 650; letter-spacing: -0.01em;
      color: #101014; word-break: break-word;
    }
    .ht-phon {
      font-size: 0.85em; color: #7a7a85; font-weight: 400;
      font-family: "SF Mono", "Cascadia Mono", Consolas, monospace;
      white-space: nowrap;
    }
    .ht-tag {
      font-size: 0.72em; padding: 1px 6px; border-radius: 999px;
      background: rgba(0, 0, 0, 0.055); color: #6c6c78; font-weight: 500;
    }

    .ht-body { margin-top: 7px; display: flex; flex-direction: column; gap: 4px; }
    .ht-def { display: flex; gap: 7px; align-items: baseline; }
    .ht-pos {
      flex: 0 0 auto; font-size: 0.78em; font-weight: 600;
      color: #8a8a96; font-style: italic; min-width: 2.1em;
    }
    .ht-txt { flex: 1 1 auto; color: #26262e; }

    .ht-sub {
      margin-top: 9px; padding-top: 8px;
      border-top: 1px solid rgba(0, 0, 0, 0.07);
    }
    .ht-label {
      font-size: 0.72em; font-weight: 600; letter-spacing: 0.04em;
      text-transform: uppercase; color: #9b9ba6; margin-bottom: 4px;
    }
    .ht-ex { color: #3d3d47; font-size: 0.93em; }
    .ht-ex + .ht-ex { margin-top: 5px; }
    .ht-ex b { font-weight: 650; color: #101014; }
    .ht-ex i { display: block; font-style: normal; color: #82828e; font-size: 0.94em; }

    .ht-syn { margin-top: 6px; font-size: 0.85em; color: #82828e; }

    .ht-foot {
      margin-top: 9px; display: flex; align-items: center; gap: 8px;
      font-size: 0.72em; color: #a0a0ab;
    }
    .ht-foot .ht-sp { flex: 1; }
    .ht-btn {
      font: inherit; font-size: 1em; color: #6f6f7c;
      background: rgba(0, 0, 0, 0.045); border: 0; border-radius: 6px;
      padding: 2px 7px; cursor: pointer; line-height: 1.5;
    }
    .ht-btn:hover { background: rgba(0, 0, 0, 0.085); color: #2b2b33; }
    .ht-btn.on { color: #2f6fed; font-weight: 600; }

    .ht-ai { display: block; }
    .ht-ai-text { white-space: pre-wrap; color: #26262e; font-size: 0.95em; }
    .ht-ai-text.ht-thinking { color: #8b8b97; }
    .ht-ai-err { margin-top: 4px; color: #b3413a; font-size: 0.9em; }

    .ht-loading { display: flex; align-items: center; gap: 7px; color: #8b8b97; }
    .ht-dot {
      width: 5px; height: 5px; border-radius: 50%; background: currentColor;
      animation: ht-b 900ms infinite ease-in-out;
    }
    .ht-dot:nth-child(2) { animation-delay: 140ms; }
    .ht-dot:nth-child(3) { animation-delay: 280ms; }
    @keyframes ht-b { 0%, 70%, 100% { opacity: 0.25; } 35% { opacity: 1; } }

    .ht-err { color: #b3413a; }
    .ht-empty { color: #8b8b97; }

    /* 深色主题 */
    .ht-box[data-theme="dark"] {
      color: #ececf1;
      background: rgba(28, 28, 34, 0.97);
      border-color: rgba(255, 255, 255, 0.1);
      box-shadow: 0 10px 34px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.3);
    }
    .ht-box[data-theme="dark"] .ht-word { color: #fff; }
    .ht-box[data-theme="dark"] .ht-phon { color: #9a9aa7; }
    .ht-box[data-theme="dark"] .ht-tag { background: rgba(255,255,255,0.09); color: #adadb8; }
    .ht-box[data-theme="dark"] .ht-txt { color: #dcdce3; }
    .ht-box[data-theme="dark"] .ht-pos { color: #91919e; }
    .ht-box[data-theme="dark"] .ht-sub { border-top-color: rgba(255, 255, 255, 0.09); }
    .ht-box[data-theme="dark"] .ht-label { color: #84848f; }
    .ht-box[data-theme="dark"] .ht-ex { color: #cfcfd8; }
    .ht-box[data-theme="dark"] .ht-ex b { color: #fff; }
    .ht-box[data-theme="dark"] .ht-ex i { color: #98989f; }
    .ht-box[data-theme="dark"] .ht-syn { color: #98989f; }
    .ht-box[data-theme="dark"] .ht-foot { color: #82828d; }
    .ht-box[data-theme="dark"] .ht-btn { background: rgba(255,255,255,0.09); color: #b8b8c3; }
    .ht-box[data-theme="dark"] .ht-btn:hover { background: rgba(255,255,255,0.15); color: #fff; }
    .ht-box[data-theme="dark"] .ht-btn.on { color: #6f9bff; }
    .ht-box[data-theme="dark"] .ht-ai-text { color: #dcdce3; }
    .ht-box[data-theme="dark"] .ht-ai-text.ht-thinking { color: #84848f; }
    .ht-box[data-theme="dark"] .ht-ai-err { color: #ff8078; }
    .ht-box[data-theme="dark"] .ht-err { color: #ff8078; }

    @media (prefers-reduced-motion: reduce) {
      .ht-box { transition: none; }
      .ht-dot { animation: none; opacity: 0.7; }
    }
  `;

  function buildPopup() {
    if (popup) return popup;

    const host = document.createElement('div');
    host.id = '__ht_host__';
    // 宿主元素本身不占位、不吃事件
    host.style.cssText =
      'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';

    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = CSS;

    const box = document.createElement('div');
    box.className = 'ht-box';
    box.setAttribute('role', 'tooltip');
    box.setAttribute('lang', 'zh-CN');

    shadow.appendChild(style);
    shadow.appendChild(box);

    // 指针进入弹窗时暂停自动隐藏，方便复制
    box.addEventListener('mouseenter', () => { pointerInsidePopup = true; });
    box.addEventListener('mouseleave', () => {
      pointerInsidePopup = false;
      scheduleHide(config.hideDelay);
    });

    (document.body || document.documentElement).appendChild(host);

    popup = { host, shadow, box };
    return popup;
  }

  function teardown() {
    if (!popup) return;
    try { popup.host.remove(); } catch (_) { /* ignore */ }
    popup = null;
    visible = false;
    currentToken = '';
  }

  // ---------------------------------------------------------------- 渲染

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function applyTheme(box) {
    const t = config.theme === 'auto'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : config.theme;
    box.dataset.theme = t === 'dark' ? 'dark' : 'light';
    box.dataset.size = config.size || 'md';
  }

  function showStatus(box, word, kind, text) {
    applyTheme(box);
    box.textContent = '';

    const head = el('div', 'ht-head');
    head.appendChild(el('span', 'ht-word', word));
    box.appendChild(head);

    const body = el('div', 'ht-body');
    if (kind === 'loading') {
      const row = el('div', 'ht-loading');
      row.appendChild(el('span', 'ht-dot'));
      row.appendChild(el('span', 'ht-dot'));
      row.appendChild(el('span', 'ht-dot'));
      body.appendChild(row);
    } else {
      body.appendChild(el('div', kind === 'error' ? 'ht-err' : 'ht-empty', text));
    }
    box.appendChild(body);
    position(box);
  }

  function render(box, data) {
    applyTheme(box);
    box.textContent = '';

    const isSentence = data.kind === 'sentence';

    // ---- 头部
    const head = el('div', 'ht-head');
    head.appendChild(el('span', 'ht-word', data.text));

    if (!isSentence) {
      const phon = pickPhonetic(data);
      if (phon && config.showPhonetic) head.appendChild(el('span', 'ht-phon', phon));
    }
    if (isSentence) head.appendChild(el('span', 'ht-tag', '整句'));
    else if (data.isPhrase) head.appendChild(el('span', 'ht-tag', '词组'));
    box.appendChild(head);

    // ---- 释义
    const body = el('div', 'ht-body');
    const defs = Array.isArray(data.defs) ? data.defs : [];

    if (defs.length) {
      for (const d of defs.slice(0, 6)) {
        const row = el('div', 'ht-def');
        if (d.pos) row.appendChild(el('span', 'ht-pos', d.pos));
        row.appendChild(el('span', 'ht-txt', d.text || ''));
        body.appendChild(row);
      }
    } else if (data.translation) {
      body.appendChild(el('div', 'ht-txt', data.translation));
    } else {
      body.appendChild(el('div', 'ht-empty', '没有查到释义'));
    }
    box.appendChild(body);

    // ---- 例句
    const exs = Array.isArray(data.examples) ? data.examples : [];
    if (config.showExamples && exs.length && !isSentence) {
      const sub = el('div', 'ht-sub');
      sub.appendChild(el('div', 'ht-label', '例句'));
      for (const ex of exs.slice(0, 2)) {
        const item = el('div', 'ht-ex');
        const en = el('span');
        en.appendChild(highlight(ex.en || '', data.text));
        item.appendChild(en);
        if (ex.zh) item.appendChild(el('i', null, ex.zh));
        sub.appendChild(item);
      }
      box.appendChild(sub);
    }

    // ---- 词形 / 其他释义
    if (data.forms && Object.keys(data.forms).length && !isSentence) {
      const sub = el('div', 'ht-sub');
      sub.appendChild(el('div', 'ht-label', '词形'));
      const line = Object.entries(data.forms)
        .slice(0, 4)
        .map(([k, v]) => `${k}: ${v}`)
        .join('   ');
      sub.appendChild(el('div', 'ht-txt', line));
      box.appendChild(sub);
    }

    // ---- 英英释义 / 近义词（Free Dictionary API，并行补充）
    if (config.showEnDefs && !isSentence && Array.isArray(data.endef) && data.endef.length) {
      const sub = el('div', 'ht-sub');
      sub.appendChild(el('div', 'ht-label', '英英'));
      for (const d of data.endef.slice(0, 3)) {
        const row = el('div', 'ht-def');
        if (d.pos) row.appendChild(el('span', 'ht-pos', d.pos));
        row.appendChild(el('span', 'ht-txt', d.text || ''));
        sub.appendChild(row);
      }
      if (config.showSynonyms && Array.isArray(data.syns) && data.syns.length) {
        sub.appendChild(el('div', 'ht-syn', '近义词: ' + data.syns.slice(0, 6).join(', ')));
      }
      box.appendChild(sub);
    }

    // ---- 页脚
    const foot = el('div', 'ht-foot');
    foot.appendChild(el('span', null, data.source || ''));
    foot.appendChild(el('span', 'ht-sp'));

    if (!isSentence) {
      const favBtn = el('button', 'ht-btn', '收藏');
      const wKey = String(data.text || '').toLowerCase();
      try {
        chrome.storage.local.get('vocab').then((o) => {
          const vocab = Array.isArray(o && o.vocab) ? o.vocab : [];
          if (vocab.some((x) => x && x.w === wKey)) markFav(favBtn, true);
        }).catch(() => { /* ignore */ });
      } catch (_) { /* ignore */ }
      favBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        markFav(favBtn, await toggleFavorite(data));
      });
      foot.appendChild(favBtn);
    }
    if (config.aiEnabled && !isSentence) {
      const aiBtn = el('button', 'ht-btn', 'AI 讲词');
      aiBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        aiAsk(data);
      });
      foot.appendChild(aiBtn);
    }
    if (data.phoneticText) {
      const btn = el('button', 'ht-btn', '朗读');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        speak(data.phoneticText);
      });
      foot.appendChild(btn);
    }
    const sentBtn = el('button', 'ht-btn', isSentence ? '单字' : '整句');
    sentBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMode();
    });
    foot.appendChild(sentBtn);
    box.appendChild(foot);

    position(box);
  }

  // ------------------------------------------------------ 收藏 / AI 讲词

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

  function markFav(btn, on) {
    btn.textContent = on ? '已收藏' : '收藏';
    btn.classList.toggle('on', !!on);
  }

  async function toggleFavorite(data) {
    const entry = {
      word: data.text,
      phon: pickPhonetic(data),
      defs: (Array.isArray(data.defs) ? data.defs : []).map((d) => ({ pos: d.pos, text: d.text })),
      ex: (Array.isArray(data.examples) && data.examples[0]) || null,
      ctx: lastSentence,
      src: data.source || '',
    };
    try {
      const resp = await sendBg({ type: 'vocab:toggle', entry });
      return !!resp.saved;
    } catch (_) {
      return false;
    }
  }

  function aiBlock(box) {
    let ai = box.querySelector('.ht-ai');
    if (!ai) {
      ai = el('div', 'ht-sub ht-ai');
      ai.appendChild(el('div', 'ht-label', 'AI 讲词'));
      ai.appendChild(el('p', 'ht-ai-text'));
      const foot = box.querySelector('.ht-foot');
      box.insertBefore(ai, foot);
    }
    return ai;
  }

  async function aiAsk(data) {
    const box = popup && popup.box;
    if (!box) return;
    const ai = aiBlock(box);
    const p = ai.querySelector('.ht-ai-text');
    const oldErr = ai.querySelector('.ht-ai-err');
    if (oldErr) oldErr.remove();
    p.hidden = false;
    p.textContent = '正在让 AI 读这句话里的这个词…';
    p.classList.add('ht-thinking');
    scheduleHide(Math.max(15000, config.hideDelay * 4));
    try {
      const resp = await sendBg({
        type: 'ai:explain',
        word: data.text,
        sentence: lastSentence,
      });
      p.classList.remove('ht-thinking');
      p.textContent = (resp && resp.text) || 'AI 没有返回内容';
      scheduleHide(Math.max(6000, config.hideDelay * 8));
    } catch (e) {
      p.classList.remove('ht-thinking');
      p.hidden = true;
      const err = el('div', 'ht-ai-err',
        'AI 讲词失败：' + ((e && e.message) || '未知错误'));
      ai.appendChild(err);
      scheduleHide(Math.max(3000, config.hideDelay * 4));
    }
  }

  function pickPhonetic(data) {
    if (data.usphone && data.ukphone && data.usphone !== data.ukphone) {
      return `US ${data.usphone}  UK ${data.ukphone}`;
    }
    return data.usphone || data.ukphone || data.phonetic || '';
  }

  function highlight(sentence, word) {
    const frag = document.createDocumentFragment();
    if (!word) {
      frag.appendChild(document.createTextNode(sentence));
      return frag;
    }
    const lower = sentence.toLowerCase();
    const target = word.toLowerCase();
    let i = 0;
    for (;;) {
      const at = lower.indexOf(target, i);
      if (at < 0) {
        frag.appendChild(document.createTextNode(sentence.slice(i)));
        break;
      }
      frag.appendChild(document.createTextNode(sentence.slice(i, at)));
      const b = document.createElement('b');
      b.textContent = sentence.slice(at, at + word.length);
      frag.appendChild(b);
      i = at + word.length;
    }
    return frag;
  }

  // ---------------------------------------------------------------- 定位

  function position(box) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    box.style.left = '0px';
    box.style.top = '0px';

    const rect = box.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const gap = config.offset || 14;

    let x = lastX + gap;
    let y = lastY + gap;

    // 右边放不下就往左挪
    if (x + w > vw - 8) x = lastX - w - gap;
    if (x < 8) x = Math.max(8, Math.min(vw - w - 8, lastX + gap));

    // 下边放不下就翻到上方
    if (y + h > vh - 8) {
      const above = lastY - h - gap;
      y = above >= 8 ? above : Math.max(8, vh - h - 8);
    }

    box.style.left = Math.round(x) + 'px';
    box.style.top = Math.round(y) + 'px';
  }

  // ---------------------------------------------------------------- 显示控制

  function showWith(box) {
    box.dataset.show = '1';
    visible = true;
  }

  function hide(immediate) {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    if (!visible || !popup) return;
    if (immediate) {
      popup.box.dataset.show = '0';
      visible = false;
      return;
    }
    popup.box.dataset.show = '0';
    visible = false;
  }

  function scheduleHide(delay) {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = 0;
      if (!pointerInsidePopup) hide(false);
    }, Math.max(60, delay | 0 || 220));
  }

  function scheduleShow(fn, delay) {
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = 0;
      fn();
    }, Math.max(0, delay | 0));
  }

  // ---------------------------------------------------------------- 查词

  function request(text, kind) {
    const reqId = ++currentRequestId;
    // 弹窗还没盖上去之前先把语境句子抓出来（AI 讲词用）
    lastSentence = (lastX >= 0 && lastY >= 0)
      ? (WORD.sentenceAt(lastX, lastY, SENTENCE_MAX) || '') : '';
    const p = buildPopup();
    currentToken = text;

    showStatus(p.box, text, 'loading', '');
    position(p.box);
    showWith(p.box);

    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      if (reqId !== currentRequestId) return;   // 已被更新的请求取代

      const errText = !data
        ? '查询失败，请稍后再试'
        : data.error === 'empty'
          ? '没有选中文字'
          : data.error === 'not found'
            ? '没查到这个词'
            : data.error === 'timeout'
              ? '网络超时，检查一下网络'
              : data.error
                ? '查询失败：' + data.error
                : '';

      if (errText) {
        showStatus(p.box, text, 'error', errText);
        position(p.box);
        scheduleHide(Math.max(1500, config.hideDelay));
        return;
      }

      render(p.box, data);
      showWith(p.box);
      if (config.autoSpeak && data.phoneticText) speak(data.phoneticText);
      scheduleHide(Math.max(1400, config.hideDelay * 4));
    };

    try {
      chrome.runtime.sendMessage({ type: 'lookup', text, kind }, (resp) => {
        if (chrome.runtime.lastError) {
          done(null);
          return;
        }
        done(resp);
      });
    } catch (_) {
      // 扩展被重载 / 上下文失效
      done(null);
    }
  }

  let mode = 'word';

  function toggleMode() {
    mode = mode === 'word' ? 'sentence' : 'word';
    if (lastX < 0) return;
    const text = mode === 'sentence'
      ? WORD.sentenceAt(lastX, lastY, SENTENCE_MAX)
      : WORD.pickToken(lastX, lastY, { minLen: config.minLen, maxLen: config.maxLen });
    if (!text) {
      mode = mode === 'word' ? 'sentence' : 'word';
      return;
    }
    request(text, mode);
  }

  // ---------------------------------------------------------------- 朗读

  let currentUtterance = null;

  function speak(text) {
    try {
      if (currentUtterance) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.95;
      currentUtterance = u;
      u.onend = () => { currentUtterance = null; };
      speechSynthesis.speak(u);
    } catch (_) { /* 不支持就算了 */ }
  }

  // ---------------------------------------------------------------- 事件

  // 这些地方不要弹窗
  function isEditable(target) {
    if (!target) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  // 代码相关标签：标识符不该被翻译
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'TT',
  ]);

  function shouldSkipTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    if (SKIP_TAGS.has(target.tagName)) return true;
    if (target.closest && target.closest('pre, code, kbd, samp, var')) return true;
    // CodeMirror / Monaco / ACE 等代码编辑器
    const cls = target.className;
    if (typeof cls === 'string' && /monaco|ace_editor|codemirror|cm-editor|CodeMirror/.test(cls)) return true;
    return false;
  }

  function onPointerMove(e) {
    if (!isActive()) return;

    const now = Date.now();
    if (now < suppressUntil) return;

    const x = e.clientX;
    const y = e.clientY;

    // 移动幅度太小就不重新取词
    if (Math.abs(x - lastX) < 4 && Math.abs(y - lastY) < 4 && visible) return;

    lastX = x;
    lastY = y;
    markDragging(e);

    const target = e.target;
    if (pointerInsidePopup || isEditable(target) || shouldSkipTarget(target)) {
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = 0; }
      if (visible) scheduleHide(config.hideDelay);
      return;
    }

    if (config.trigger !== 'hover') return;

    // 修饰键模式：没按住就当普通移动，取消排队中的弹窗并收起已有的
    if (!modifierHeld(e)) {
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = 0; }
      if (visible) scheduleHide(config.hideDelay);
      return;
    }

    // 只在「正在拖拽选中」时不弹；单纯存在一段旧选区（比如刚双击过）不能挡住后续取词
    if (dragging) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) {
        if (visible) hide(false);
        return;
      }
    }

    scheduleShow(() => {
      if (!isActive()) return;
      const token = WORD.pickToken(lastX, lastY, {
        minLen: config.minLen,
        maxLen: config.maxLen,
      });
      if (!token) {
        if (visible) hide(false);
        return;
      }
      if (token === currentToken && visible) return;   // 同一个词不重复查
      mode = 'word';
      request(token, 'word');
    }, config.delay);
  }

  function onPointerLeave(e) {
    if (!e.relatedTarget && !pointerInsidePopup && visible) {
      scheduleHide(config.hideDelay);
    }
  }

  function onScroll() {
    if (visible) hide(true);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && visible) {
      hide(true);
      suppressUntil = Date.now() + 260;
    }
  }

  let downX = 0;
  let downY = 0;
  let pressed = false;       // 鼠标主键是否按住
  let dragging = false;      // 按住并真的拖动过 —— 只在拖选时屏蔽悬停取词

  function onPointerDown(e) {
    downX = e.clientX;
    downY = e.clientY;
    pressed = true;
    dragging = false;
  }

  // 只有真的按住并拖动超过 6px 才算拖选。
  // 必须检查 pressed —— 否则单纯的移动也会因为 downX 初值 0 而误判成拖拽，
  // 一旦页面存在旧选区（比如刚双击过），悬停就再也不弹了。
  // 另外用 e.buttons 兜底：如果用户在窗口外松手，页面收不到 pointerup，
  // pressed 会一直挂着，下一次普通移动就又会被判成拖拽。
  function markDragging(e) {
    if (!e.buttons) {
      pressed = false;
      dragging = false;
      return;
    }
    if (dragging) return;
    if (!pressed) return;
    if (Math.abs(e.clientX - downX) >= 6 || Math.abs(e.clientY - downY) >= 6) dragging = true;
  }

  // 双击取整句
  function onDblClick(e) {
    if (!isActive() || !config.doubleClickSentence) return;
    if (isEditable(e.target) || shouldSkipTarget(e.target)) return;
    const text = WORD.sentenceAt(e.clientX, e.clientY, SENTENCE_MAX);
    if (!text) return;
    e.stopPropagation();
    lastX = e.clientX;
    lastY = e.clientY;
    mode = 'sentence';
    request(text, 'sentence');
  }

  // 选中文本后松开鼠标 —— 仅在 trigger = 'selection' 时生效
  function onPointerUp(e) {
    pressed = false;
    dragging = false;
    if (!isActive() || config.trigger !== 'selection') return;
    if (Math.abs(e.clientX - downX) < 6 && Math.abs(e.clientY - downY) < 6) return;
    if (isEditable(e.target) || shouldSkipTarget(e.target)) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length < 2) return;

    const sentence = text.length > SELECTION_MAX ? text.slice(0, SELECTION_MAX) : text;
    const kind = /[\s]/.test(sentence) || sentence.length > 32 ? 'sentence' : 'word';
    lastX = e.clientX;
    lastY = e.clientY;
    mode = kind;
    request(sentence, kind);
  }

  // ---------------------------------------------------------------- 启动

  let bound = false;

  function bind() {
    if (bound) return;
    bound = true;
    // 全部 passive，不阻塞页面滚动与交互
    window.addEventListener('pointermove', onPointerMove, { passive: true, capture: false });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('dblclick', onDblClick, { passive: true, capture: false });
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hide(true);
    });
  }

  function unbind() {
    if (!bound) return;
    bound = false;
    window.removeEventListener('pointermove', onPointerMove, false);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('dblclick', onDblClick, false);
    window.removeEventListener('keydown', onKeyDown, true);
  }

  function applyConfig(next) {
    const wasActive = isActive();
    config = Object.assign({}, FALLBACK_CONFIG, next || {});
    refreshByBlacklist();
    const nowActive = isActive();
    if (nowActive && !wasActive) bind();
    if (!nowActive) { unbind(); teardown(); }
  }

  function loadConfig() {
    try {
      chrome.runtime.sendMessage({ type: 'config:get' }, (resp) => {
        void chrome.runtime.lastError;
        applyConfig(resp && resp.config ? resp.config : FALLBACK_CONFIG);
      });
    } catch (_) {
      applyConfig(FALLBACK_CONFIG);
    }
  }

  // 配置变化由 storage.onChanged 推送，popup / options / 快捷键改完立即生效，无需刷新页面
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.config) return;
      applyConfig(changes.config.newValue || FALLBACK_CONFIG);
    });
  } catch (_) { /* ignore */ }

  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'config:changed') applyConfig(msg.config);
    });
  } catch (_) { /* ignore */ }

  document.addEventListener('DOMContentLoaded', () => bind(), { once: true });
  if (document.readyState !== 'loading') bind();

  loadConfig();
})();
