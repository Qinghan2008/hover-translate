/**
 * 生成 Chrome / Edge 扩展包：把运行所需文件复制到 build/chrome/，清单用 manifest.json。
 *
 * 以前这一步是手工右键压缩，容易漏目录（Firefox 包就是这么少掉 book/ 的），
 * 现在和 Firefox 包共用 tools/pack.mjs 的同一份文件清单与自检。
 *
 * 用法： node tools/build-chrome.mjs
 */

import { pack } from './pack.mjs';

const { refs } = pack({
  manifest: 'manifest.json',
  outDir: ['build', 'chrome'],
  label: 'Chrome',
});

console.log('✓ Chrome / Edge 扩展包已生成：build/chrome/（' + refs + ' 个引用全部就位）');
console.log('  调试：chrome://extensions → 打开「开发者模式」→「加载已解压的扩展程序」选 build/chrome/');
console.log('  打包：把 build/chrome/ 目录压成 zip 即可提交 Chrome Web Store / Edge Add-ons');
