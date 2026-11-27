#!/usr/bin/env node
/**
 * 全场景验证：用 CDP 精确驱动鼠标 + 穿透 closed shadow DOM 读弹窗内容。
 *
 * 前置：外部已启动带 --remote-debugging-port=9333 的 Chrome
 * 用法：node tools/cdp-verify.mjs [url]
 */

import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';

const PORT = 9333;
const URL = process.argv[2] || 'http://127.0.0.1:8899/tools/standalone-test.html';
const OUT = join(process.cwd(), 'tools');

let ws;
let msgId = 0;
const pending = new Map();
const results = [];

function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(method + ' timeout')); }
    }, 15000);
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '   ' + detail : ''));
}

async function mouseMove(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
}

async function mouseClick(x, y, count = 1) {
  for (let i = 1; i <= count; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: i, buttons: 1 });
    await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: i, buttons: 0 });
    await sleep(60);
  }
}

async function mouseWheel(x, y, dy) {
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
}

async function key(keyName, code, windowsVirtualKeyCode) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode });
  await sleep(20);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode });
}

/**
 * 穿过 closed shadow DOM 读弹窗。CDP 的 DOM.getDocument(pierce:true)
 * 能拿到 closed shadow 里的节点。
 */
async function readPopup() {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
  const found = [];

  function walk(node, inHt) {
    const attrs = node.attributes || [];
    let isHt = inHt;
    for (let i = 0; i < attrs.length; i += 2) {
      if (attrs[i] === 'id' && attrs[i + 1] === '__ht_host__') isHt = true;
    }
    const isBox = attrs.some((a, i) => attrs[i - 1] === 'class' && String(a).includes('ht-box'));
    if (isBox) found.push(node);
    for (const c of [...(node.children || []), ...(node.shadowRoots || [])]) walk(c, isHt);
  }
  walk(doc.root, false);

  if (!found.length) return { exists: false };

  // 取到 ht-box 的 nodeId，再用 DOM.getOuterHTML 读文本
  const box = found[0];
  let html = '';
  try {
    const r = await send('DOM.getOuterHTML', { nodeId: box.nodeId });
    html = r.outerHTML || '';
  } catch (_) { /* ignore */ }

  const text = html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();

  const cls = (box.attributes || []).join(' ');
  return {
    exists: true,
    text,
    shown: /data-show="1"/.test(cls) || html.includes('data-show="1"'),
    dark: html.includes('data-theme="dark"'),
    size: (html.match(/data-size="(\w+)"/) || [])[1] || '',
    hasPhonetic: /ht-phon/.test(html),
    hasExample: /ht-ex/.test(html),
    hasForms: /词形|变形/.test(text),
    hasTag: /ht-tag/.test(html),
  };
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const p = join(OUT, name);
  writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
}

/** 等弹窗真正隐藏，避免上一步残留的 data-show="1" 干扰判断 */
async function waitHidden(maxMs = 2500) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const p = await readPopup();
    if (!p.shown) return true;
    await sleep(120);
  }
  return false;
}

async function pointOfWord(needle, word, scope) {
  return evaluate(`(() => {
    const needle = ${JSON.stringify(needle)}.toLowerCase();
    const wantRaw = ${JSON.stringify(word)};
    const want = wantRaw.toLowerCase();
    const scopeSel = ${JSON.stringify(scope || '')};
    const root = scopeSel ? document.querySelector(scopeSel) : document.body;
    if (!root) return { error: 'no scope: ' + scopeSel };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const s = node.nodeValue || '';
      const low = s.toLowerCase();
      const i = needle ? low.indexOf(needle) : 0;
      if (i < 0) continue;
      // 目标词必须出现在 needle 之后不远处（允许冒号、空格等分隔符）
      const j = low.indexOf(want, i);
      if (j < 0 || j > i + needle.length + 8) continue;
      const r = document.createRange();
      r.setStart(node, j); r.setEnd(node, j + want.length);
      const b = r.getBoundingClientRect();
      if (!b.width) continue;
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), hit: s.slice(j, j + want.length) };
    }
    return { error: 'not found: ' + (needle || want) };
  })()`);
}

/** 从外侧移入某词，等弹窗 */
async function hoverWord(needle, word, scope, wait = 800) {
  const p = await pointOfWord(needle, word, scope);
  if (p.error) throw new Error(p.error + ' / ' + needle);
  // 先移到远处，保证产生真正的 pointermove 变化
  await mouseMove(20, 20);
  await sleep(80);
  await mouseMove(p.x - 40, p.y - 30);
  await sleep(60);
  await mouseMove(p.x, p.y);
  await sleep(wait);
  return p;
}

async function connect() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('没有 page target');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  await send('Page.navigate', { url: URL });
  await sleep(1800);
  void list;
}

async function main() {
  await connect();

  const boot = await evaluate('({b:!!window.__HT_BOOTED__, w:!!window.__HT_WORD, c:!!(window.chrome&&window.chrome.runtime&&window.chrome.runtime.sendMessage)})');
  check('注入 content.js / word.js / chrome 桩', boot.b && boot.w && boot.c, JSON.stringify(boot));

  // ---------- 1. 普通单词
  let p = await hoverWord('The scientist made a serendipitous discovery', 'serendipitous');
  let pop = await readPopup();
  check('1 普通单词弹出', pop.exists && pop.shown, p.hit);
  check('1 含音标', !!pop.hasPhonetic);
  check('1 含例句', !!pop.hasExample);
  check('1 释义含中文', /意外发现|机缘巧合/.test(pop.text), pop.text.split('\n').slice(0, 6).join(' | '));
  await shot('shot-1-word.png');

  // ---------- 2. 标签切碎的词 <b>hel</b>lo  —— 鼠标只能落在 "hel" 片段上，
  //              取词逻辑应该把相邻文本节点拼回来，得到完整的 hello
  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord('', 'hel', undefined, 900);
  pop = await readPopup();
  check('2 跨标签取词：弹窗词头是完整 hello', pop.exists && /^hello$/m.test(pop.text.split('\n')[0] || '') || /hello/i.test(pop.text.split('\n')[0] || ''), '首行=' + (pop.text.split('\n')[0] || ''));
  check('2 未截断成 lo / he', pop.exists && !/^lo$/m.test(pop.text.split('\n')[0] || ''), 'hit=' + p.hit);
  check('2 含词形变化', !!pop.hasForms, pop.text.split('\n').slice(-5).join(' | '));

  // ---------- 3. <em>dis</em><em>able</em>
  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord('', 'dis', undefined, 900);
  pop = await readPopup();
  check('3 跨多个 em 拼回 disable', /disable/i.test(pop.text.split('\n')[0] || ''), '首行=' + (pop.text.split('\n')[0] || ''));

  // ---------- 4. 连字符词组
  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord('Well-known: state-of-the-art', 'state-of-the-art');
  pop = await readPopup();
  check('4 连字符词组', p.hit === 'state-of-the-art', 'hit=' + p.hit);
  check('4 标记为词组', pop.exists && /词组/.test(pop.text), pop.text.split('\n').slice(0, 4).join(' | '));

  // ---------- 5. 撇号
  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord("Well-known: state-of-the-art, don't", "don't");
  pop = await readPopup();
  check('5 弯/直撇号取词', /^don.t$/.test(p.hit), 'hit=' + p.hit);

  // ---------- 6. 数字混排 H2O / COVID-19
  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord('H2O, COVID-19', 'H2O');
  pop = await readPopup();
  check('6 数字混排 H2O', p.hit === 'H2O', 'hit=' + p.hit);
  check('6 H2O 有释义', pop.exists && /水/.test(pop.text));

  await mouseMove(20, 20); await sleep(300);
  p = await hoverWord('COVID-19', 'COVID-19');
  pop = await readPopup();
  check('6 数字混排 COVID-19', p.hit === 'COVID-19', 'hit=' + p.hit);

  // ---------- 7. 代码块不弹
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  const code = await evaluate(`(() => {
    const el = document.querySelector('code');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + 30), y: Math.round(r.top + r.height/2) };
  })()`);
  await mouseMove(code.x, code.y);
  await sleep(800);
  pop = await readPopup();
  check('7 代码块不弹窗', !pop.shown, 'shown=' + (pop.shown ?? 'no-host'));

  // ---------- 8. 双击整句
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  const s = await pointOfWord('Artificial intelligence is transforming', 'transforming');
  await mouseMove(s.x - 120, s.y - 20); await sleep(80);
  await mouseMove(s.x, s.y);
  await sleep(500);
  await mouseClick(s.x, s.y, 2);
  await sleep(1600);          // 整句查询 + 渲染留足时间
  pop = await readPopup();
  check('8 双击取整句', pop.exists && /整句/.test(pop.text) && /transforming the way/.test(pop.text),
    (pop.text.split('\n')[0] || '').slice(0, 60));
  await shot('shot-2-sentence.png');

  // ---------- 9. Esc 关闭
  await key('Escape', 'Escape', 27);
  await sleep(500);
  pop = await readPopup();
  check('9 Esc 关闭弹窗', !pop.shown);

  // ---------- 10. 滚动隐藏（测试页把 body 撑高，保证真的能滚）
  await evaluate(`document.body.style.paddingBottom = '2000px'; 1`);
  await sleep(200);
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  await hoverWord('The scientist made a serendipitous', 'serendipitous');
  pop = await readPopup();
  const beforeScroll = pop.shown;
  const scrollable = await evaluate('document.documentElement.scrollHeight > innerHeight + 50');
  await mouseWheel(400, 400, 200);
  await sleep(700);
  pop = await readPopup();
  check('10 滚动隐藏弹窗', beforeScroll && scrollable && !pop.shown,
    'before=' + beforeScroll + ' scrollable=' + scrollable + ' after=' + (pop.shown ?? 'no-host'));
  await evaluate(`window.scrollTo(0, 0); document.body.style.paddingBottom = ''; 1`);
  await sleep(300);

  // ---------- 11. 深色主题
  await evaluate(`window.scrollTo(0, 0); 1`);      // 上一步滚动过，必须先回顶部
  await sleep(300);
  await evaluate(`(() => {
    const cfg = { enabled:true, trigger:'hover', delay:120, hideDelay:220, mode:'word',
      minLen:2, maxLen:48, doubleClickSentence:true, showPhonetic:true, showExamples:true,
      autoSpeak:false, theme:'dark', size:'lg', offset:14, blacklist:[] };
    window.__htFireStorage && window.__htFireStorage(cfg);
  })()`);
  await sleep(300);
  await mouseMove(20, 20); await sleep(400);
  await waitHidden();
  await hoverWord('The scientist made a serendipitous', 'serendipitous');
  pop = await readPopup();
  const darkOk = pop.exists && pop.dark;
  check('11 深色主题生效', darkOk, 'dark=' + pop.dark + ' size=' + pop.size + ' shown=' + pop.shown);
  if (darkOk) await shot('shot-3-dark.png');

  // 恢复浅色
  await evaluate(`(() => {
    const cfg = { enabled:true, trigger:'hover', delay:120, hideDelay:220, mode:'word',
      minLen:2, maxLen:48, doubleClickSentence:true, showPhonetic:true, showExamples:true,
      autoSpeak:false, theme:'light', size:'md', offset:14, blacklist:[] };
    window.__htFireStorage && window.__htFireStorage(cfg);
  })()`);
  await sleep(300);

  // ---------- 12. 未知词
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  p = await hoverWord('生造词测试', 'zzqqxxjjvv', '#unknown', 900);
  pop = await readPopup();
  check('12 未知词提示没查到', pop.shown && /没查到|未找到|查询失败/.test(pop.text),
    pop.text.replace(/\n/g, ' | ').slice(0, 60));

  // ---------- 13. 短词过滤（minLen=2，孤立单字母 "c"）
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  const ePt = await pointOfWord('单字符测试', 'c', '#single');
  await mouseMove(ePt.x, ePt.y);
  await sleep(800);
  pop = await readPopup();
  check('13 单字符不弹（minLen=2）', !pop.shown, 'shown=' + (pop.shown ?? 'no-host') + ' hit=' + ePt.hit);

  // ---------- 14. 输入框 / textarea / contenteditable 都不弹
  await mouseMove(20, 20); await sleep(500);
  await waitHidden();
  for (const sel of ['input', 'textarea', '[contenteditable="true"]']) {
    const pt = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.35), y: Math.round(r.top + r.height/2) };
    })()`);
    await mouseMove(pt.x, pt.y);
    await sleep(700);
    pop = await readPopup();
    check('14 ' + sel + ' 不弹窗', !pop.shown, 'shown=' + (pop.shown ?? 'no-host'));
    await mouseMove(20, 20); await sleep(400);
    await waitHidden();
  }

  // ---------- 汇总
  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== ${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach((f) => console.log('  - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
  }
  ws.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL:', e.message);
  try { ws?.close(); } catch (_) { /* ignore */ }
  process.exit(1);
});
