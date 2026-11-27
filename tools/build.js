/**
 * PPTER 单文件打包器
 * ------------------------------------------------------------
 * 把 styles/*.css 与 js/**\/*.js 重新内联成一个可双击打开的 dist/ppter.html。
 * 模块按原始声明顺序拼接（与原单文件顺序一致），ESM 语法被剥离后包进 IIFE。
 *
 *   node tools/build.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST = path.join(ROOT, 'js/_manifest.json');
const OUT = path.join(ROOT, 'dist');

/**
 * 去掉 import 语句与 export 语句
 * @param {string} code 模块源码
 * @returns {string} 处理后的代码
 */
function stripModuleSyntax(code) {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+'[^']*';\s*$/gm, '')
    .replace(/^\s*export\s*\{[^}]*\};\s*$/gm, '')
    .replace(/^\s*export\s+(?=(function|const|let|var|class)\b)/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * 主流程
 */
function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));

  const css = manifest.css.map(function (file) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8').trim();
    return '/* ---------- ' + file + ' ---------- */\n' + text;
  }).join('\n\n');

  const js = manifest.js.map(function (file) {
    const text = stripModuleSyntax(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    return '/* ---------- ' + file + ' ---------- */\n' + text.trim();
  }).join('\n\n');

  const html = fs.readFileSync(path.join(ROOT, 'work.html'), 'utf8');
  const head = html.slice(0, html.indexOf('<!-- 样式：'));
  const bodyStart = html.indexOf('</head>');
  const body = html.slice(bodyStart);

  const shell = head +
    '<style>\n' + css + '\n</style>\n' +
    body;

  const inlined = shell
    .replace(/<!-- 脚本：[\s\S]*?-->\s*<script type="module" src="js\/app\/main\.js"><\/script>/,
      '<script>\n(function () {\n  \'use strict\';\n' + js + '\n})();\n</script>');

  if (inlined === shell) throw new Error('未匹配到脚本引用，打包中止');

  fs.mkdirSync(OUT, { recursive: true });
  const target = path.join(OUT, 'ppter.html');
  fs.writeFileSync(target, inlined, 'utf8');
  const size = fs.statSync(target).size;
  console.log('已生成 dist/ppter.html（' + (size / 1024).toFixed(1) + ' KB，单文件离线可用）');
}

main();
