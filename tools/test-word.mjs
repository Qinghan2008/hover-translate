/**
 * 用最小 DOM 桩测试 content/word.js 的取词逻辑。
 * 不依赖 jsdom，手写一个够用的 DOM 子集。
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- 迷你 DOM

class TextNode {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
}

class Element {
  constructor(tag) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.className = '';
  }
  append(...nodes) {
    for (const n of nodes) {
      n.parentNode = this;
      this.childNodes.push(n);
    }
    return this;
  }
  get firstChild() { return this.childNodes[0] || null; }
}

function text(s) { return new TextNode(s); }

/**
 * 构造一棵树，并返回一个 caretRangeFromPoint 桩。
 * caret 以「整行拼接后的字符偏移」表示，方便断言。
 * spec 支持：字符串、数组（每项是 string 或 {tag, text} 或 {tag, children:[...]}），
 * children 可以继续嵌套，用来构造表格 / 列表 / 多层 span 等复杂结构。
 */
function buildTree(spec) {
  const rootEl = new Element('div');

  function appendItem(parent, item) {
    if (typeof item === 'string') {
      parent.append(text(item));
    } else {
      const el = new Element(item.tag);
      const kids = item.children || (item.text != null ? [item.text] : []);
      for (const k of kids) appendItem(el, k);
      parent.append(el);
    }
  }

  if (typeof spec === 'string') {
    rootEl.append(text(spec));
  } else {
    for (const item of spec) appendItem(rootEl, item);
  }

  // 把所有文本节点拍平，记录每个字符属于哪个节点
  const flat = [];
  (function walk(el) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        for (let i = 0; i < c.data.length; i++) flat.push({ node: c, offset: i });
      } else walk(c);
    }
  })(rootEl);

  return { rootEl, flat };
}

function makeDocument(tree) {
  return {
    caretRangeFromPoint(/* x, y */) {
      // 由测试主动设定 caretAt
      const at = tree.caretAt;
      if (at == null || at < 0 || at >= tree.flat.length) return null;
      const { node, offset } = tree.flat[at];
      return { startContainer: node, startOffset: offset };
    },
    createTreeWalker() {
      throw new Error('not used in this path');
    },
  };
}

// ---------------------------------------------------------------- 加载 word.js

const code = fs.readFileSync(path.join(root, 'content', 'word.js'), 'utf8');

function loadWord(doc) {
  const sandbox = {
    window: {},
    document: doc,
    NodeFilter: { SHOW_TEXT: 4 },
    console,
  };
  sandbox.window.document = doc;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.window.__HT_WORD;
}

// ---------------------------------------------------------------- 测试

let pass = 0;
let fail = 0;

function check(name, got, want) {
  if (got === want) {
    pass++;
    console.log(`✓ ${name}  →  ${JSON.stringify(got)}`);
  } else {
    fail++;
    console.log(`✗ ${name}\n    期望 ${JSON.stringify(want)}\n    实际 ${JSON.stringify(got)}`);
  }
}

function pickAt(spec, caretIndex, opts) {
  const tree = buildTree(spec);
  // caretIndex 可以是数字，也可以是"在某个 substring 里的位置"
  if (typeof caretIndex === 'string') {
    const [needle, off] = caretIndex.split('@');
    const whole = flatText(tree.rootEl);
    const base = whole.indexOf(needle);
    tree.caretAt = base + Number(off || 0);
  } else {
    tree.caretAt = caretIndex;
  }
  const word = loadWord(makeDocument(tree));
  return word.pickToken(0, 0, opts || {});
}

function flatText(el) {
  let s = '';
  for (const c of el.childNodes) {
    if (c.nodeType === 3) s += c.data;
    else s += flatText(c);
  }
  return s;
}

console.log('===== 单词取词 =====\n');

// "Hello world" —— 光标落在 Hello 的 o 上
check('普通单词', pickAt('Hello world', 'Hello@4'), 'Hello');
check('光标在词首', pickAt('Hello world', 'Hello@0'), 'Hello');
// 光标正好落在空格上时，设计上优先取左边那个词
check('光标在空格上（取左词）', pickAt('Hello world', 'Hello@5'), 'Hello');
check('光标紧跟空格后（取右词）', pickAt('Hello world', 'world@0'), 'world');
check('光标在句尾标点前', pickAt('Hello world.', 'world@4'), 'world');
check('光标在最后位置', pickAt('Hello world.', 11), 'world');

console.log('\n===== 标点与边界 =====\n');
check('带逗号', pickAt('Yes, please.', 'Yes@1'), 'Yes');
check('括号内', pickAt('(hello) there', 'hello@2'), 'hello');
check('带连字符', pickAt('state-of-the-art', 'state@2'), 'state-of-the-art');
check('带撇号', pickAt("don't worry", "don't@3"), "don't");
check('弯撇号', pickAt('don’t worry', 'don’t@3'), 'don’t');

console.log('\n===== 被标签切碎的词 =====\n');
check('粗体截断', pickAt(['hel', { tag: 'b', text: 'lo' }, ' world'], 'hello@3'), 'hello');
check('斜体包整词', pickAt(['a ', { tag: 'i', text: 'great' }, ' idea'], 'great@2'), 'great');
check(
  '多层行内',
  pickAt(['pre ', { tag: 'em', text: 'dis' }, { tag: 'em', text: 'able' }, ' end'], 'disable@2'),
  'disable'
);

console.log('\n===== 过滤规则 =====\n');
check('太短（minLen=2）', pickAt('I am here', 'I@0'), null);
check('数字串', pickAt('v2 here', 'v2@0'), 'v2');
check('纯数字', pickAt('123 here', '123@1'), null);

console.log('\n===== 整句取词 =====\n');
{
  const tree = buildTree('First sentence here. Second one follows! Third.');
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));

  const at = whole.indexOf('sentence') + 2;
  tree.caretAt = at;
  const got = word.sentenceAt(0, 0, 480);
  check('中间句', got, 'First sentence here.');

  tree.caretAt = whole.indexOf('Second') + 3;
  check('第二句', word.sentenceAt(0, 0, 480), 'Second one follows!');

  tree.caretAt = whole.indexOf('Third') + 1;
  check('末尾无标点', word.sentenceAt(0, 0, 480), 'Third.');
}

console.log('\n===== 跨段落不串句 =====\n');
{
  const tree = buildTree(['Line one ends here.\n', 'Line two starts.']);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('two') + 1;
  check('换行断句', word.sentenceAt(0, 0, 480), 'Line two starts.');
}

console.log('\n===== 复杂结构（表格 / 列表 / br / ruby / 链接 / 多层 span）=====\n');
{
  // 表格：相邻单元格的词不能被拼到一起（TD 是块级，前后补 \n）
  const tree = buildTree([{
    tag: 'TABLE',
    children: [
      { tag: 'TR', children: [
        { tag: 'TD', children: ['impact'] },
        { tag: 'TD', children: ['theory'] },
      ] },
    ],
  }]);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('theory') + 2;
  check('表格相邻单元格取词不粘连', word.pickToken(0, 0, {}), 'theory');
  check('表格单元格句子不跨格', word.sentenceAt(0, 0, 480), 'theory');
  tree.caretAt = whole.indexOf('impact') + 2;
  check('左边单元格的词完整', word.pickToken(0, 0, {}), 'impact');
}

{
  // 列表：不同 li 的词互不粘连
  const tree = buildTree([
    { tag: 'UL', children: [
      { tag: 'LI', children: ['apple'] },
      { tag: 'LI', children: [{ tag: 'SPAN', children: ['banana'] }] },
    ] },
  ]);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('banana') + 1;
  check('列表项之间不粘连', word.pickToken(0, 0, {}), 'banana');
}

{
  // <br>：换行处断词
  const tree = buildTree(['left', { tag: 'BR' }, 'right']);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('right') + 1;
  check('br 换行断词', word.pickToken(0, 0, {}), 'right');
  tree.caretAt = whole.indexOf('left') + 1;
  check('br 前面的词完整', word.pickToken(0, 0, {}), 'left');
}

{
  // 三层 span 包裹的词
  const tree = buildTree([
    'pre ',
    { tag: 'SPAN', children: [
      { tag: 'SPAN', children: [
        { tag: 'SPAN', children: ['nested'] },
      ] },
    ] },
    ' post',
  ]);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('nested') + 3;
  check('三层 span 包裹的词', word.pickToken(0, 0, {}), 'nested');
}

{
  // 链接与相邻文本：链接里的词照常取
  const tree = buildTree([
    'click ',
    { tag: 'A', children: ['release'] },
    ' notes',
  ]);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('release') + 2;
  check('链接里的词', word.pickToken(0, 0, {}), 'release');
  tree.caretAt = whole.indexOf('notes') + 1;
  check('链接后面的词不粘连', word.pickToken(0, 0, {}), 'notes');
}

{
  // ruby 注音（RUBY / RT / RP 都是行内，注音文本别混进词里）
  const tree = buildTree([
    { tag: 'RUBY', children: ['漢', { tag: 'RP', children: ['('] },
      { tag: 'RT', children: ['kan'] }, { tag: 'RP', children: [')'] }] },
    ' 字',
  ]);
  const whole = flatText(tree.rootEl);
  const word = loadWord(makeDocument(tree));
  tree.caretAt = whole.indexOf('kan') + 1;
  check('ruby 注音里不取词（纯拉丁也能取但这里是注音）',
    word.pickToken(0, 0, { maxLen: 2 }), null);
}

console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
