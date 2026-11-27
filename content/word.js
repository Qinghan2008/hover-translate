/**
 * 文本取词工具（纯函数，无副作用）
 *
 * 关键点：网页里的一个"词"经常被标签切碎，例如
 *   hello      → <b>hel</b>lo
 *   disable    → <em>dis</em><em>able</em>
 * 所以取词不能只看光标所在的单个文本节点，必须先把周围的文本还原成一段连续的上下文。
 * 这里先从光标节点"爬到"块级容器，再遍历该容器拼出文本与光标偏移。
 */

(function (global) {
  'use strict';

  // 组成"词"的字符：拉丁字母、扩展拉丁、西里尔、数字（H2O、COVID-19、v2 需要数字）
  const WORD_CHAR = /[0-9A-Za-z\u00C0-\u024F\u0400-\u04FF]/;
  const HAS_LETTER = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/;

  // 行内元素：光标落在这些元素里时要继续向外找容器
  const INLINE = new Set([
    'A', 'ABBR', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN',
    'EM', 'FONT', 'I', 'INS', 'KBD', 'LABEL', 'MARK', 'NOBR', 'Q', 'RP', 'RT',
    'RUBY', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP',
    'TIME', 'TT', 'U', 'VAR', 'WBR',
  ]);

  // 块级元素：遍历时前后补换行，避免两段文字被连成一句
  const BLOCK = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4',
    'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
    'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
  ]);

  function isWordChar(ch) {
    return !!ch && (WORD_CHAR.test(ch) || ch === "'" || ch === '\u2019' || ch === '-');
  }

  /** 取光标所在的文本节点与偏移；拿不到返回 null */
  function resolveCaret(x, y) {
    let node = null;
    let offset = 0;

    try {
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos && pos.offsetNode) {
          node = pos.offsetNode;
          offset = pos.offset;
        }
      } else if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(x, y);
        if (range) {
          node = range.startContainer;
          offset = range.startOffset;
        }
      }
    } catch (_) {
      return null;
    }

    if (!node) return null;

    // 落在元素上（空白处）时，取它内部第一个文本节点
    if (node.nodeType === 1) {
      try {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const first = walker.nextNode();
        if (!first) return null;
        node = first;
        offset = 0;
      } catch (_) {
        return null;
      }
    }

    if (node.nodeType !== 3) return null;
    if (!node.parentNode) return null;

    return { node, offset };
  }

  /** 从光标节点向外爬到块级容器（跳过 b / em / span 这类包装元素） */
  function containerOf(node) {
    let el = node.parentNode;
    let guard = 0;
    while (el && el.nodeType === 1 && el.parentNode && INLINE.has(el.tagName) && guard++ < 12) {
      el = el.parentNode;
    }
    return el && el.nodeType === 1 ? el : null;
  }

  /**
   * 把容器里的文本拼成一整段，同时算出光标在这段文本里的下标。
   * 块级子元素前后补 \n，保证句子不会跨界粘连。
   */
  function buildContext(node, offset, maxChars) {
    const container = containerOf(node);
    if (!container) return null;

    const limit = Math.max(120, maxChars | 0 || 480);
    let text = '';
    let caret = -1;
    let done = false;

    (function visit(n) {
      if (done) return;
      if (n.nodeType === 3) {
        if (n === node) caret = text.length + Math.min(offset, n.data.length);
        text += n.data;
        // 光标之后已经收够长度就可以停
        if (caret >= 0 && text.length > caret + limit) done = true;
        if (text.length > 200000) done = true;   // 兜底，防止超大容器
        return;
      }
      if (n.nodeType !== 1) return;

      const block = BLOCK.has(n.tagName);
      if (block) text += '\n';
      const kids = n.childNodes;
      for (let i = 0; i < kids.length && !done; i++) visit(kids[i]);
      if (block) text += '\n';
    })(container);

    if (caret < 0) return null;

    // 只保留光标附近的一段，保证 O(窗口大小)
    if (text.length > limit) {
      const from = Math.max(0, Math.min(caret - Math.floor(limit / 2), text.length - limit));
      text = text.slice(from, from + limit);
      caret -= from;
    }

    return { text, caret };
  }

  /** 取出光标所在的那个单词/词组 */
  function pickToken(x, y, opts) {
    const o = opts || {};
    // 词最长几十个字符，窗口给 200 足够
    const info = resolveCaret(x, y);
    if (!info) return null;

    const ctx = buildContext(info.node, info.offset, 200);
    if (!ctx) return null;
    const { text, caret } = ctx;

    let start = caret;
    let end = caret;
    while (start > 0 && isWordChar(text[start - 1])) start--;
    while (end < text.length && isWordChar(text[end])) end++;

    let token = text.slice(start, end).trim();
    token = token.replace(/^[-'\u2019.]+|[-'\u2019.]+$/g, '');

    if (!token) return null;
    if (!HAS_LETTER.test(token)) return null;                 // 纯数字/符号不算
    if (token.length < (o.minLen || 2)) return null;
    if (token.length > (o.maxLen || 48)) return null;

    return token;
  }

  /** 取光标所在的整句（双击或点"整句"按钮时用） */
  function sentenceAt(x, y, maxChars) {
    const limit = maxChars || 480;
    const info = resolveCaret(x, y);
    if (!info) return null;

    const ctx = buildContext(info.node, info.offset, limit * 2);
    if (!ctx) return null;
    const { text, caret } = ctx;

    const isStop = (ch) => ch === '.' || ch === '!' || ch === '?' ||
      ch === '\u3002' || ch === '\uFF01' || ch === '\uFF1F' || ch === '\n';

    let start = caret;
    let end = caret;
    while (start > 0 && !isStop(text[start - 1])) start--;
    while (end < text.length && !isStop(text[end])) end++;
    if (end < text.length) end++;   // 带上句末标点

    let out = text.slice(start, end).trim();
    if (out.length < 4) return null;
    if (out.length > limit) out = out.slice(0, limit);
    return out;
  }

  global.__HT_WORD = { pickToken, sentenceAt, resolveCaret };
})(window);
