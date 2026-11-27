/**
 * PPTER 单文件拆分器（v2）
 * ------------------------------------------------------------
 * 把 index.html 中的 <style> 与 <script> 拆成 styles/ 与 js/ 目录：
 *   1. CSS 按注释分区切分，保持层叠顺序；
 *   2. JS 按顶层声明切分成 ES Module，自动推导 import / export；
 *   3. 跨模块共享的 let/var 统一收敛到 js/core/shared.js（可变状态仓库），
 *      避免 ESM 对 import 绑定的只读限制；
 *   4. 重写 index.html 的引用方式。
 *
 * 用法：node tools/split.js [--from=.backup/index.original.html] [--dry]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const acorn = require('./node_modules/acorn');
const eslintScope = require('./node_modules/eslint-scope');

const ROOT = path.resolve(__dirname, '..');
const fromArg = process.argv.find(function (a) { return a.startsWith('--from='); });
const FROM = fromArg ? path.resolve(ROOT, fromArg.slice(7))
  : path.resolve(ROOT, '.backup/index.original.html');
const DRY = process.argv.includes('--dry');

/* ------------------------------------------------------------
 * 一、CSS 拆分表（原始行号，1 基、闭区间）
 * ---------------------------------------------------------- */
const CSS_MODULES = [
  { file: 'styles/tokens.css', start: 8, end: 65, desc: '设计令牌：颜色、圆角、阴影、尺寸、动效' },
  { file: 'styles/fonts.css', start: 66, end: 78, desc: '内嵌字体：Slogan 毛笔艺术字子集' },
  { file: 'styles/base.css', start: 79, end: 119, desc: '基础重置、滚动条、图标基样式' },
  { file: 'styles/dropdown.css', start: 120, end: 281, desc: '自定义下拉框（统一替代原生 select）' },
  { file: 'styles/shell.css', start: 282, end: 426, desc: '应用骨架：顶部工具栏与布局' },
  { file: 'styles/workspace.css', start: 427, end: 986, desc: '工作区：幻灯片列表、画布舞台、缩略图菜单' },
  { file: 'styles/settings.css', start: 987, end: 1573, desc: '设置页：模型管理、添加模型弹窗' },
  { file: 'styles/propsbar.css', start: 1574, end: 1748, desc: '顶部属性条与完整属性浮层' },
  { file: 'styles/ai-panel.css', start: 1749, end: 1994, desc: '右侧 AI 面板：头部、配置、消息' },
  { file: 'styles/agent-card.css', start: 1995, end: 2240, desc: 'Agent 编排任务卡与群链步骤' },
  { file: 'styles/ai-input.css', start: 2241, end: 2762, desc: 'AI 输入区、模型选择弹窗、状态栏' },
  { file: 'styles/presenter.css', start: 2763, end: 2824, desc: '演示模式' },
  { file: 'styles/toast.css', start: 2825, end: 2863, desc: 'Toast 提示与淡入动效' }
];

/* ------------------------------------------------------------
 * 二、JS 模块拆分表（从指定顶层声明开始，到下一个模块开始前结束）
 * ---------------------------------------------------------- */
const JS_MODULES = [
  { file: 'js/core/constants.js', start: 'SLIDE_W', desc: '常量：画布尺寸、存储键、字体、渐变、形状、手柄' },
  { file: 'js/core/state.js', start: 'state', desc: '全局状态树（可变字段收敛到 shared.js）' },
  { file: 'js/core/dom.js', start: '$', desc: 'DOM 引用与选择器快捷方法' },
  { file: 'js/core/utils.js', start: 'uid', desc: '通用工具：id、数值、文本、颜色、提示条' },
  { file: 'js/core/history.js', start: 'snapshot', desc: '快照式撤销 / 重做' },
  { file: 'js/render/dom.js', start: 'shapePathD', desc: '渲染引擎：元素节点、画布、选区、缩略图' },
  { file: 'js/render/elements.js', start: 'centerBox', desc: '元素创建、复制、删除、层级与对齐' },
  { file: 'js/render/interaction.js', start: 'drag', desc: '画布交互：拖动、缩放、旋转、框选、吸附' },
  { file: 'js/render/text-edit.js', start: 'enterTextEdit', desc: '文本就地编辑' },
  { file: 'js/slides/slides.js', start: 'addSlide', desc: '幻灯片增删改与切换' },
  { file: 'js/ui/dropdown.js', start: 'ddState', desc: '自定义下拉框组件' },
  { file: 'js/ui/inspector.js', start: 'renderInspector', desc: '属性面板与属性条的构建' },
  { file: 'js/ui/inspector-events.js', start: 'onInspectorInput', desc: '属性面板事件处理' },
  { file: 'js/present/present.js', start: 'presentScale', desc: '演示模式渲染与翻页' },
  { file: 'js/storage/io.js', start: 'saveToStorage', desc: '本地存档、JSON 导入导出、PNG 导出' },
  { file: 'js/deck/starter.js', start: 'createStarterDeck', desc: '示例演示文稿' },
  { file: 'js/ai/chat.js', start: 'AI_CONFIG_KEY', desc: 'AI 面板：配置、记忆、消息、附件、发送入口' },
  { file: 'js/ai/legacy-actions.js', start: 'AI_ACTION_OPS', desc: '单轮动作协议：解析、规范化、应用' },
  { file: 'js/ai/transport.js', start: 'AI_AGENT_TOOLS', desc: 'Agent 工具表、模型传输（SSE / JSON）、输出预算' },
  { file: 'js/ai/card.js', start: 'createAgentCard', desc: 'Agent 群链任务卡 UI' },
  { file: 'js/ai/plan.js', start: 'normalizePipelineIntent', desc: '意图、目标解析、方案规范化与编译' },
  { file: 'js/ai/validate.js', start: 'aiColorLuminance', desc: '编译结果校验：边界、重叠、对比度' },
  { file: 'js/ai/repair.js', start: 'AI_FONT_HINTS', desc: '本地修复、方案兜底与应用' },
  { file: 'js/ai/orchestrator.js', start: 'buildAgentStateSummary', desc: '总控 Agent：状态摘要、决策与本地策略' },
  { file: 'js/ai/tools.js', start: 'agentIntentStep', desc: '各阶段 Agent 工具实现' },
  { file: 'js/ai/loop.js', start: 'runAgentLoop', desc: '群链主循环与任务入口' },
  { file: 'js/ai/panel.js', start: 'bindAiPanel', desc: 'AI 面板事件绑定与初始化' },
  { file: 'js/settings/prefs.js', start: 'PREFS_KEY', desc: '界面偏好与画布 / 设置页切换' },
  { file: 'js/settings/panel.js', start: 'syncConfigInputs', desc: '设置页同步与账号用量信息' },
  { file: 'js/models/models.js', start: 'MODELS_KEY', desc: '模型列表、配置导入导出与连通性测试' },
  { file: 'js/models/model-form.js', start: 'openModelModal', desc: '添加 / 编辑模型弹窗' },
  { file: 'js/models/providers.js', start: 'renderProviderGrid', desc: '服务商网格、模型管理事件、分页标签' },
  { file: 'js/ui/context-menu.js', start: 'thumbMenuState', desc: '缩略图与元素右键菜单' },
  { file: 'js/app/toolbar.js', start: 'buildShapeMenu', desc: '工具栏与形状菜单' },
  { file: 'js/app/bindings.js', start: 'bindCanvas', desc: '画布、列表、属性、演示、快捷键等事件绑定' },
  { file: 'js/app/main.js', start: 'init', desc: '应用初始化与启动（入口模块）' }
];

/** 共享可变状态仓库模块 */
const SHARED_MODULE = 'js/core/shared.js';

/** 浏览器 / 语言内置标识符（不参与模块导入） */
const BUILTINS = new Set([
  'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'history',
  'console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
  'cancelAnimationFrame', 'fetch', 'AbortController', 'AbortSignal', 'TextDecoder', 'TextEncoder',
  'Blob', 'File', 'FileReader', 'FormData', 'Headers', 'Request', 'Response', 'URL', 'URLSearchParams',
  'Image', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'DragEvent',
  'HTMLElement', 'Element', 'Node', 'NodeList', 'DOMParser', 'XMLSerializer', 'MutationObserver',
  'ResizeObserver', 'IntersectionObserver', 'getComputedStyle', 'performance', 'crypto', 'queueMicrotask',
  'structuredClone', 'btoa', 'atob', 'alert', 'confirm', 'prompt', 'matchMedia', 'devicePixelRatio',
  'JSON', 'Math', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Date', 'Promise', 'Map', 'Set',
  'WeakMap', 'WeakSet', 'RegExp', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'URIError',
  'EvalError', 'ReferenceError', 'AggregateError', 'Symbol', 'Proxy', 'Reflect', 'Intl', 'BigInt',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent',
  'encodeURI', 'decodeURI', 'Infinity', 'NaN', 'undefined', 'globalThis', 'self', 'top', 'parent',
  'frames', 'ArrayBuffer', 'Uint8Array', 'Uint32Array', 'Float32Array', 'DataView', 'OffscreenCanvas',
  'Path2D', 'CanvasRenderingContext2D', 'CSS', 'FontFace', 'Notification', 'requestIdleCallback',
  'cancelIdleCallback', 'FinalizationRegistry', 'WeakRef'
]);

/**
 * 定位样式 / 脚本块
 * @param {string} source HTML
 * @returns {{lines:string[], style:number[], script:number[]}} 定位结果（1 基线号）
 */
function locateBlocks(source) {
  const lines = source.split('\n');
  const idx = function (t) { return lines.findIndex(function (l) { return l.trim() === t; }); };
  const styleStart = idx('<style>');
  const styleEnd = idx('</style>');
  const scriptStart = idx('<script>');
  const scriptEnd = idx('</script>');
  if (styleStart < 0 || styleEnd < 0 || scriptStart < 0 || scriptEnd < 0) {
    throw new Error('未找到 <style> / <script> 块');
  }
  return { lines: lines, style: [styleStart + 1, styleEnd + 1], script: [scriptStart + 1, scriptEnd + 1] };
}

/**
 * 写文件
 * @param {string} file 相对路径
 * @param {string} text 内容
 */
function writeFile(file, text) {
  if (DRY) {
    console.log('[dry] ' + file + '（' + text.split('\n').length + ' 行）');
    return;
  }
  fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, file), text.replace(/\s+$/, '') + '\n', 'utf8');
}

/**
 * 去首尾空行
 * @param {string[]} lines 行
 * @returns {string[]} 结果
 */
function trimBlank(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a += 1;
  while (b > a && lines[b - 1].trim() === '') b -= 1;
  return lines.slice(a, b);
}

/**
 * 去掉公共缩进（原代码在 IIFE 内缩进 2 空格）
 * @param {string[]} lines 行
 * @returns {string[]} 结果
 */
function dedent(lines) {
  let min = Infinity;
  lines.forEach(function (line) {
    if (!line.trim()) return;
    const m = line.match(/^[ \t]*/)[0].length;
    if (m < min) min = m;
  });
  if (!Number.isFinite(min) || min === 0) return lines;
  return lines.map(function (line) { return line.slice(Math.min(min, line.length)); });
}

/**
 * 拆 CSS
 * @param {string[]} lines 原始行
 * @returns {Array} 报告
 */
function splitCss(lines) {
  return CSS_MODULES.map(function (mod) {
    const body = dedent(trimBlank(lines.slice(mod.start - 1, mod.end)));
    const head = [
      '/* ============================================================',
      ' * ' + mod.desc,
      ' * 来源：index.html 原第 ' + mod.start + '–' + mod.end + ' 行',
      ' * 说明：样式按层叠顺序拆分，调整顺序前请确认选择器权重。',
      ' * ============================================================ */'
    ];
    writeFile(mod.file, head.concat(body).join('\n'));
    return { file: mod.file, desc: mod.desc, lines: body.length };
  });
}

/**
 * 取顶层声明的绑定名
 * @param {object} st 语句节点
 * @returns {string[]} 名字
 */
function namesOf(st) {
  if (st.type === 'FunctionDeclaration') return [st.id.name];
  if (st.type === 'ClassDeclaration' && st.id) return [st.id.name];
  if (st.type !== 'VariableDeclaration') return [];
  const out = [];
  st.declarations.forEach(function (d) {
    if (d.id.type === 'Identifier') out.push(d.id.name);
  });
  return out;
}

/**
 * 拆 JS
 * @param {string[]} lines 原始行
 * @param {number[]} range 脚本块行区间
 * @returns {object} 结果
 */
function splitJs(lines, range) {
  const startIdx = range[0] - 1;
  const endIdx = range[1] - 1;
  const code = lines.slice(startIdx + 1, endIdx).join('\n');
  const baseLine = startIdx + 2;

  const ast = acorn.parse(code, { ecmaVersion: 2022, ranges: true });
  const iife = ast.body[0].expression.callee.body.body;
  const stmts = iife.filter(function (st) {
    return !(st.type === 'ExpressionStatement' && st.directive === 'use strict');
  });

  // 生成带前导注释的代码块
  const chunks = [];
  let prevEnd = (iife[0] && iife[0].directive) ? iife[0].end : 0;
  stmts.forEach(function (st) {
    const raw = code.slice(prevEnd, st.end);
    chunks.push({
      text: raw.replace(/^(\s*\n)+/, '').replace(/\s+$/, ''),
      names: namesOf(st),
      kind: st.type === 'VariableDeclaration' ? st.kind : '',
      node: st,
      line: baseLine + code.slice(0, st.start).split('\n').length - 1
    });
    prevEnd = st.end;
  });

  // 声明名 -> 模块
  const moduleOfName = new Map();
  const assigned = JS_MODULES.map(function (mod) { return { mod: mod, chunks: [] }; });
  let current = 0;
  chunks.forEach(function (chunk) {
    const hit = JS_MODULES.findIndex(function (mod, idx) {
      if (idx <= current) return false;
      return mod.start && chunk.names.indexOf(mod.start) >= 0;
    });
    if (hit > current) current = hit;
    assigned[current].chunks.push(chunk);
    chunk.names.forEach(function (n) { moduleOfName.set(n, JS_MODULES[current].file); });
  });

  // 找出「被别的模块依赖的可变声明」，收敛到 shared.js
  const sharedFields = [];
  const droppedChunks = new Set();
  assigned.forEach(function (entry) {
    entry.chunks.forEach(function (chunk) {
      if (chunk.kind !== 'let' && chunk.kind !== 'var') return;
      if (chunk.node.declarations.length !== 1) return;
      const d = chunk.node.declarations[0];
      if (!d.id || d.id.type !== 'Identifier') return;
      const name = d.id.name;
      const usedElsewhere = Array.from(moduleOfName.keys()).some(function () { return false; });
      // 只要有别的模块自由引用就会被 import，这里先全部收敛，后续由引用分析判断
      sharedFields.push({
        name: name,
        init: d.init ? code.slice(d.init.start, d.init.end) : 'undefined',
        owner: entry.mod.file,
        chunk: chunk
      });
      droppedChunks.add(chunk);
    });
  });

  const sharedNames = new Set(sharedFields.map(function (f) { return f.name; }));

  /**
   * 把模块源码中的共享名字引用替换为 shared.NAME
   * @param {string} body 源码
   * @param {string[]} alreadyDeclared 本模块自身声明的名字
   * @returns {{text:string, used:Set<string>}} 结果
   */
  function rewriteShared(body, alreadyDeclared) {
    const used = new Set();
    const modAst = acorn.parse(body, { ecmaVersion: 2022, sourceType: 'module', ranges: true });
    const manager = eslintScope.analyze(modAst, {
      ecmaVersion: 2022, sourceType: 'module', ignoreEval: true, impliedStrict: true
    });
    const edits = [];
    manager.scopes.forEach(function (scope) {
      scope.references.forEach(function (ref) {
        const name = ref.identifier.name;
        if (!sharedNames.has(name)) return;
        if (alreadyDeclared.indexOf(name) >= 0) return;
        edits.push({ start: ref.identifier.start, end: ref.identifier.end, name: name });
        used.add(name);
      });
    });
    // 从后往前替换，避免偏移变化
    edits.sort(function (a, b) { return b.start - a.start; });
    let text = body;
    edits.forEach(function (e) {
      text = text.slice(0, e.start) + 'shared.' + e.name + text.slice(e.end);
    });
    return { text: text, used: used };
  }

  const report = [];
  const problems = [];
  const outputs = [];
  const sharedUsers = new Set();

  assigned.forEach(function (entry) {
    if (!entry.chunks.length) {
      problems.push(entry.mod.file + ' 没有分到任何代码，请检查 start 声明名');
      return;
    }
    const kept = entry.chunks.filter(function (c) { return !droppedChunks.has(c); });
    if (!kept.length) {
      problems.push(entry.mod.file + ' 的全部声明都收敛到 shared.js，模块将为空');
      return;
    }
    const body = dedent(kept.map(function (c) { return c.text; }).join('\n\n').split('\n')).join('\n');
    const declared = [];
    kept.forEach(function (c) { c.names.forEach(function (n) { declared.push(n); }); });

    const rewritten = rewriteShared(body, declared);
    if (rewritten.used.size) sharedUsers.add(entry.mod.file);

    // 分析自由变量
    let free = [];
    try {
      const modAst = acorn.parse(rewritten.text, { ecmaVersion: 2022, sourceType: 'module', ranges: true });
      const manager = eslintScope.analyze(modAst, {
        ecmaVersion: 2022, sourceType: 'module', ignoreEval: true, impliedStrict: true
      });
      free = manager.globalScope.through.map(function (ref) { return ref.identifier.name; });
    } catch (err) {
      problems.push(entry.mod.file + ' 解析失败：' + err.message);
    }

    const byModule = new Map();
    const unknown = [];
    Array.from(new Set(free)).forEach(function (name) {
      if (declared.indexOf(name) >= 0) return;
      if (BUILTINS.has(name)) return;
      if (name === 'shared') return;
      const provider = moduleOfName.get(name);
      if (!provider) {
        unknown.push(name);
        return;
      }
      if (!byModule.has(provider)) byModule.set(provider, []);
      byModule.get(provider).push(name);
    });
    if (unknown.length) problems.push(entry.mod.file + ' 引用了未声明标识符：' + unknown.join(', '));

    const rel = function (target) {
      const r = path.relative(path.dirname(entry.mod.file), target).replace(/\\/g, '/');
      return r.startsWith('.') ? r : './' + r;
    };
    const importLines = [];
    if (rewritten.used.size) importLines.push('import { shared } from \'' + rel(SHARED_MODULE) + '\';');
    Array.from(byModule.keys()).sort().forEach(function (provider) {
      const names = Array.from(new Set(byModule.get(provider))).sort(function (a, b) {
        return a.localeCompare(b, 'en');
      });
      importLines.push('import { ' + names.join(', ') + ' } from \'' + rel(provider) + '\';');
    });

    const banner = [
      '/* ============================================================',
      ' * ' + entry.mod.desc,
      ' * 模块：' + entry.mod.file + '（拆分自 index.html，可继续迭代）',
      ' * ============================================================ */'
    ];
    const text = banner.concat(importLines).concat(['']).concat([rewritten.text]).concat([''])
      .concat(['export { ' + declared.join(', ') + ' };']).join('\n');
    outputs.push({ file: entry.mod.file, text: text, desc: entry.mod.desc });

    report.push({
      file: entry.mod.file,
      desc: entry.mod.desc,
      statements: kept.length,
      exports: declared.length,
      imports: importLines.length
    });
  });

  // 共享状态仓库
  const sharedBody = sharedFields.map(function (f) {
    return '  ' + f.name + ': ' + f.init.replace(/^let\s+/, '') + ',';
  });
  const sharedText = [
    '/* ============================================================',
    ' * 跨模块共享的可变状态',
    ' * 拆分时由 IIFE 内的 let 声明收敛而来：ESM 的 import 绑定是只读的，',
    ' * 因此把可写字段集中到单一对象上，保证「一处赋值、处处可见」。',
    ' * ============================================================ */',
    '',
    'export const shared = {',
    sharedBody.join('\n'),
    '};',
    ''
  ].join('\n');
  writeFile(SHARED_MODULE, sharedText);
  sharedUsers.add(SHARED_MODULE);

  return {
    report: report,
    problems: problems,
    outputs: outputs,
    sharedFields: sharedFields,
    stats: { statements: stmts.length }
  };
}

/**
 * 重写 index.html
 * @param {string[]} lines 原始行
 * @param {object} blocks 块位置
 * @returns {string} 新 HTML
 */
function rewriteHtml(lines, blocks) {
  const head = lines.slice(0, blocks.style[0] - 1);
  const between = lines.slice(blocks.style[1], blocks.script[0] - 1);
  const tail = lines.slice(blocks.script[1]);

  const links = CSS_MODULES.map(function (mod) {
    return '<link rel="stylesheet" href="' + mod.file + '" />';
  });
  const headExtra = ['<!-- 样式：styles/ 目录按层叠顺序拆分，顺序不可随意调整 -->']
    .concat(links)
    .concat([
      '<!-- 脚本：ES Module 入口；请通过本地服务器打开（node tools/serve.js） -->',
      '<script type="module" src="js/app/main.js"></script>'
    ]);

  const bodyBetween = (between.length && between[0].trim() === '') ? between : [''].concat(between);
  return head.concat(headExtra).concat(bodyBetween).concat(tail).join('\n');
}

/**
 * 主流程
 */
function main() {
  if (!fs.existsSync(FROM)) throw new Error('找不到源文件：' + FROM);
  const source = fs.readFileSync(FROM, 'utf8');
  const blocks = locateBlocks(source);
  console.log('源文件：' + path.relative(ROOT, FROM));
  console.log('样式块 ' + blocks.style.join('–') + '　脚本块 ' + blocks.script.join('–'));

  const cssReport = splitCss(blocks.lines);
  console.log('\nCSS 模块（' + cssReport.length + '）：');
  cssReport.forEach(function (r) {
    console.log('  ' + r.file.padEnd(26) + String(r.lines).padStart(4) + ' 行  ' + r.desc);
  });

  const js = splitJs(blocks.lines, blocks.script);
  console.log('\nJS 模块（' + js.report.length + '）：');
  js.report.forEach(function (r) {
    console.log('  ' + r.file.padEnd(30) + String(r.statements).padStart(3) + ' 块  导出 ' +
      String(r.exports).padStart(2) + '  导入 ' + r.imports);
  });
  console.log('\n共享可变字段（js/core/shared.js）：');
  js.sharedFields.forEach(function (f) {
    console.log('  ' + f.name.padEnd(16) + '← ' + f.owner);
  });
  if (js.problems.length) {
    console.log('\n存在问题：');
    js.problems.forEach(function (p) { console.log('  ! ' + p); });
  }

  js.outputs.forEach(function (out) { writeFile(out.file, out.text); });
  writeFile('index.html', rewriteHtml(blocks.lines, blocks));

  writeFile('js/_manifest.json', JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: path.relative(ROOT, FROM).replace(/\\/g, '/'),
    shared: SHARED_MODULE,
    css: CSS_MODULES.map(function (m) { return m.file; }),
    js: js.outputs.map(function (o) { return o.file; })
  }, null, 2));

  console.log('\n共 ' + js.stats.statements + ' 个顶层声明 → ' + js.outputs.length + ' 个 JS 模块。');
  if (js.problems.length) process.exitCode = 1;
}

main();