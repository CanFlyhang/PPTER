/**
 * PPTER 模块图校验
 * ------------------------------------------------------------
 * 校验 js/ 下所有模块的 import / export 是否闭合，且不存在循环依赖。
 *
 *   node tools/check-modules.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const acorn = require('./node_modules/acorn');

const ROOT = path.resolve(__dirname, '..');
/** 非 ES Module 的普通脚本（介绍页），不参与模块图 */
const PLAIN_SCRIPTS = ['js/landing.js'];

/**
 * 递归收集指定目录下的 js 文件
 * @param {string} dir 目录
 * @returns {string[]} 相对路径列表
 */
function walk(dir) {
  const out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push.apply(out, walk(full));
    } else if (entry.name.endsWith('.js')) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      if (PLAIN_SCRIPTS.indexOf(rel) < 0) out.push(full);
    }
  });
  return out;
}

/**
 * 主流程
 */
function main() {
  const files = walk(path.join(ROOT, 'js')).sort();
  const graph = new Map();
  const exportsMap = new Map();
  const problems = [];

  files.forEach(function (file) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const code = fs.readFileSync(file, 'utf8');
    let ast;
    try {
      ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'module', ranges: false });
    } catch (err) {
      problems.push(rel + ' 语法错误：' + err.message);
      return;
    }
    const imports = [];
    const exported = new Set();
    ast.body.forEach(function (node) {
      if (node.type === 'ImportDeclaration') {
        imports.push({ from: node.source.value, names: node.specifiers.map(function (s) { return s.local.name; }) });
      } else if (node.type === 'ExportNamedDeclaration') {
        if (node.declaration) {
          const d = node.declaration;
          if (d.type === 'FunctionDeclaration') exported.add(d.id.name);
          if (d.type === 'VariableDeclaration') {
            d.declarations.forEach(function (item) {
              if (item.id.type === 'Identifier') exported.add(item.id.name);
            });
          }
          if (d.type === 'ClassDeclaration') exported.add(d.id.name);
        }
        (node.specifiers || []).forEach(function (s) { exported.add(s.exported.name); });
      }
    });
    exportsMap.set(rel, exported);
    graph.set(rel, imports.map(function (i) {
      return path.relative(ROOT, path.resolve(path.dirname(file), i.from)).replace(/\\/g, '/');
    }));
    graph.get(rel).importsDetail = imports;
    graph.get(rel).file = rel;
  });

  // 校验每个 import 的名字是否存在
  const detail = new Map();
  graph.forEach(function (deps, rel) {
    const detailList = [];
    const imports = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    let ast;
    try { ast = acorn.parse(imports, { ecmaVersion: 2022, sourceType: 'module' }); } catch (e) { return; }
    ast.body.forEach(function (node) {
      if (node.type !== 'ImportDeclaration') return;
      const target = path.relative(ROOT, path.resolve(path.dirname(path.join(ROOT, rel)), node.source.value))
        .replace(/\\/g, '/');
      const targetExports = exportsMap.get(target);
      if (!targetExports) {
        problems.push(rel + ' 无法解析依赖 ' + node.source.value);
        return;
      }
      node.specifiers.forEach(function (s) {
        detailList.push(target + '#' + s.imported.name);
        if (!targetExports.has(s.imported.name)) {
          problems.push(rel + ' 导入的 ' + s.imported.name + ' 在 ' + target + ' 中未导出');
        }
      });
    });
    detail.set(rel, detailList);
  });

  // DFS 查环
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const cycles = [];
  const stack = [];
  /**
   * 深度优先遍历
   * @param {string} node 节点
   */
  function dfs(node) {
    color.set(node, GRAY);
    stack.push(node);
    (graph.get(node) || []).forEach(function (next) {
      if (!graph.has(next)) return;
      const c = color.get(next) || WHITE;
      if (c === GRAY) {
        const at = stack.indexOf(next);
        cycles.push(stack.slice(at).concat([next]).join(' → '));
      } else if (c === WHITE) {
        dfs(next);
      }
    });
    stack.pop();
    color.set(node, BLACK);
  }
  Array.from(graph.keys()).forEach(function (n) {
    if ((color.get(n) || WHITE) === WHITE) dfs(n);
  });

  console.log('模块数：' + files.length);
  console.log('依赖边数：' + Array.from(graph.values()).reduce(function (a, b) { return a + b.length; }, 0));
  const roots = Array.from(graph.keys()).filter(function (k) {
    return !Array.from(graph.values()).some(function (deps) { return deps.indexOf(k) >= 0; });
  });
  console.log('入口模块（无被依赖）：' + roots.join(', '));

  if (cycles.length) {
    console.log('\n循环依赖（' + cycles.length + '）：');
    Array.from(new Set(cycles)).forEach(function (c) { console.log('  ! ' + c); });
  }
  if (problems.length) {
    console.log('\n问题（' + problems.length + '）：');
    Array.from(new Set(problems)).forEach(function (p) { console.log('  ! ' + p); });
  }
  if (!cycles.length && !problems.length) console.log('\n模块图闭合，无循环依赖。');
  process.exitCode = problems.length || cycles.length ? 1 : 0;
}

main();