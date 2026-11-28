/**
 * 生词本导出构建器（纯函数，无 DOM，可单独测试）
 *
 * buildCsv  — 通用 CSV（Excel 可开，带 BOM）
 * buildAnki — Anki 导入文件（TSV + Anki 头部指令，字段内换行转 <br>）
 */

(function (global) {
  'use strict';

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtTime(t) {
    const d = new Date(t || 0);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtDefs(defs) {
    return (Array.isArray(defs) ? defs : [])
      .map((d) => (d && d.text ? (d.pos ? d.pos + ' ' : '') + d.text : ''))
      .filter(Boolean)
      .join('；');
  }

  /** CSV 转义：含逗号 / 引号 / 换行就整体加引号，内部引号翻倍 */
  function csvEscape(v) {
    const s = String(v == null ? '' : v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function firstLine(s) {
    return String(s == null ? '' : s).replace(/[\t\r\n]+/g, ' ').trim();
  }

  /**
   * 生词本 → CSV 文本。
   * 表头：单词,音标,词性,释义,例句,例句译文,语境句子,来源,收藏时间,查询次数
   */
  function buildCsv(vocab) {
    const rows = [['单词', '音标', '词性', '释义', '例句', '例句译文', '语境句子', '来源', '收藏时间', '查询次数']];
    for (const e of Array.isArray(vocab) ? vocab : []) {
      if (!e || !e.word) continue;
      rows.push([
        e.word,
        e.phon || '',
        (Array.isArray(e.defs) ? e.defs : []).map((d) => (d && d.pos) || '').filter(Boolean).join('；'),
        fmtDefs(e.defs),
        (e.ex && e.ex.en) || '',
        (e.ex && e.ex.zh) || '',
        e.ctx || '',
        e.src || '',
        fmtTime(e.t),
        e.n || 1,
      ]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  /**
   * 生词本 → Anki 导入文本（TSV）。
   * 头部指令让 Anki（2.1.55+）自动识别分隔符与 HTML；
   * 正面 = 单词，背面 = 音标 / 释义 / 例句 / 语境句子。
   */
  function buildAnki(vocab) {
    const lines = ['#separator:tab', '#html:true'];
    for (const e of Array.isArray(vocab) ? vocab : []) {
      if (!e || !e.word) continue;
      const front = firstLine(e.word);
      const backParts = [];
      if (e.phon) backParts.push(firstLine(e.phon));
      const defs = fmtDefs(e.defs);
      if (defs) backParts.push(defs);
      if (e.ex && e.ex.en) {
        backParts.push(e.ex.zh ? firstLine(e.ex.en) + '<br>' + firstLine(e.ex.zh) : firstLine(e.ex.en));
      }
      if (e.ctx) backParts.push('语境：' + firstLine(e.ctx));
      lines.push(front + '\t' + backParts.join('<br>'));
    }
    return lines.join('\n');
  }

  global.__HT_EXPORT = { csvEscape, buildCsv, buildAnki, fmtTime, fmtDefs };
})(typeof window !== 'undefined' ? window : globalThis);
