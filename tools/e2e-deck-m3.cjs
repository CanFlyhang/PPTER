/**
 * M3 E2E：变更预演 Diff + 整稿一致性体检 + 一键修复
 * ------------------------------------------------------------
 * 依赖本地静态服务与 Puppeteer：
 *   node tools/serve.js 5178
 *   CHROME_PATH=/opt/google/chrome/chrome node tools/e2e-deck-m3.cjs
 *
 * 模型仍由页面内 Mock 接管，零真实调用、零费用；图片层关闭。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('./node_modules/puppeteer-core');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean);
const EXE = CHROME_CANDIDATES.find(function (p) { return fs.existsSync(p); });
const URL = process.env.PPTER_URL || 'http://127.0.0.1:5178/work.html';
const SHOT_DIR = path.join(__dirname, '..', 'docs', 'design', 'shots-m3');

const results = [];
let failed = 0;

/**
 * 记录断言
 * @param {string} name 名称
 * @param {boolean} ok 是否通过
 * @param {*} [detail] 证据
 */
function check(name, ok, detail) {
  if (ok) {
    results.push('PASS ' + name);
    console.log('PASS ' + name);
  } else {
    failed += 1;
    const text = detail === undefined ? '' : ' -> ' + JSON.stringify(detail);
    results.push('FAIL ' + name + text);
    console.log('FAIL ' + name + text);
  }
}

/**
 * 合并页面内断言
 * @param {string} group 分组
 * @param {Array} list 断言
 */
function mergeGroup(group, list) {
  (list || []).forEach(function (item) {
    check('[' + group + '] ' + item.name, item.ok, item.detail);
  });
}

/** 页面内：Mock 模型（与 M1 相同，不开启图片 Mock） */
function installMock() {
  window.__m3log = [];
  const enc = new TextEncoder();

  function sse(text) {
    const parts = String(text || '').match(/[\s\S]{1,48}/g) || [''];
    const stream = new ReadableStream({
      start: function (controller) {
        parts.forEach(function (part) {
          controller.enqueue(enc.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n'));
        });
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  function json(obj) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function buildOutline(count) {
    const labels = { cover: '封面', agenda: '目录', section: '章节', content: '内容', data: '数据', end: '结尾' };
    const items = [];
    for (let i = 0; i < count; i++) {
      let role = 'content';
      if (i === 0) role = 'cover';
      else if (i === 1) role = 'agenda';
      else if (i === count - 1) role = 'end';
      else if (i === Math.max(2, Math.round(count * 0.3))) role = 'section';
      else if (i === Math.min(count - 2, Math.round(count * 0.7))) role = 'data';
      else if (i === Math.min(count - 2, Math.round(count * 0.5))) role = 'section';
      items.push({
        role: role,
        title: '第 ' + (i + 1) + ' 页' + labels[role] + '主题',
        keyMessage: '第 ' + (i + 1) + ' 页核心信息',
        points: ['要点A' + (i + 1), '要点B' + (i + 1), '要点C' + (i + 1)]
      });
    }
    return { scenario: '校园创赛路演', audience: '评委与投资人', goal: '说明项目价值', style: '科技感', pageCount: count, items: items };
  }

  window.fetch = async function (url, options) {
    const body = JSON.parse(options.body);
    const system = String(body.messages[0].content || '');
    const user = String(body.messages[1].content || '');
    let type = 'other';
    if (system.indexOf('整稿大纲策划') >= 0) type = 'outline';
    else if (system.indexOf('PPT 排版 Agent') >= 0) type = 'layout';
    else if (system.indexOf('视觉评审 Agent') >= 0) type = 'review';
    else if (system.indexOf('需求分析师') >= 0) type = 'intent';
    else if (system.indexOf('总控 Agent') >= 0) type = 'orchestrator';
    window.__m3log.push({ type: type });

    if (type === 'intent') {
      return sse(JSON.stringify({
        task: 'gen_deck', scope: 'deck', topic: '校园创赛路演', goal: '生成整套演示', style: '科技感',
        audience: '评委与投资人', targets: [], pageTargets: [], constraints: [], mustInclude: [], summary: '整稿生成'
      }));
    }
    if (type === 'outline') {
      const match = /页数要求：(\d+) 页/.exec(user);
      return sse(JSON.stringify(buildOutline(match ? Number(match[1]) : 12)));
    }
    if (type === 'layout') {
      let context = {};
      let content = {};
      try {
        const at = user.lastIndexOf('当前页（JSON）：');
        context = JSON.parse(user.slice(at + '当前页（JSON）：'.length).trim());
        const start = user.indexOf('内容块（JSON）：');
        const end = user.indexOf('素材（JSON）：');
        content = JSON.parse(user.slice(start + '内容块（JSON）：'.length, end).trim());
      } catch (err) {
        context = {};
        content = {};
      }
      if (window.__ppterFailPage && Number(context.page) === Number(window.__ppterFailPage)) {
        return sse('这不是 JSON，模拟第 ' + context.page + ' 页生成失败');
      }
      const points = content && content.sections && content.sections[0] && Array.isArray(content.sections[0].items)
        ? content.sections[0].items : [];
      return sse(JSON.stringify({
        mode: 'full',
        summary: '按大纲生成第 ' + (context.page || 1) + ' 页',
        background: { type: 'color', value: '#0a0a0d' },
        elements: [
          { kind: 'text', text: content.title || ('第 ' + (context.page || 1) + ' 页'), x: 180, y: 300, w: 900, h: 90, fontSize: 41, color: '#fafafa', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.3 },
          { kind: 'text', text: content.subtitle || '核心信息', x: 200, y: 420, w: 800, h: 40, fontSize: 19, color: '#a1a1aa', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.4 },
          { kind: 'text', text: points.join(' · '), x: 200, y: 470, w: 800, h: 110, fontSize: 17, color: '#d4d4d8', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.5 },
          { kind: 'shape', shape: 'rect', x: 180, y: 400, w: 120, h: 4, fill: '#2f6bff', fillOpacity: 1, stroke: '#2f6bff', strokeWidth: 0 }
        ]
      }));
    }
    if (type === 'review') return sse(JSON.stringify({ ok: true, score: 92, issues: [], suggestions: [], summary: '满足大纲' }));
    if (type === 'orchestrator') return json({ next: 'answer', reason: '直接回答' });
    return json({ ok: true });
  };
}

/** 等待最后一张任务卡结束 */
async function waitCardDone(page, timeout) {
  await page.waitForFunction(function () {
    const cards = document.querySelectorAll('.pipe-card');
    if (!cards.length) return false;
    const badge = cards[cards.length - 1].querySelector('.pipe-badge');
    return badge && ['已完成', '未完成', '已回答'].indexOf(badge.textContent) >= 0;
  }, { timeout: timeout || 60000 });
}

/** 发送对话指令 */
async function sendPrompt(page, text, timeout) {
  await page.evaluate(function (value) {
    const input = document.querySelector('#aiInput');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#btnAiSend').click();
  }, text);
  await waitCardDone(page, timeout);
}

/** 切到整稿作用域 */
async function useDeckScope(page) {
  await page.evaluate(function () {
    const btn = document.querySelector('#aiScope .ai-scope-btn[data-scope="deck"]');
    if (btn) btn.click();
  });
}

/** 重置为 1 页 v2 文档、开启预演并安装 Mock */
async function resetDeck(page) {
  await page.evaluate(async function () {
    const io = await import('/js/storage/io.js');
    const idb = await import('/js/storage/idb.js');
    io.flushAutoSave();
    localStorage.clear();
    await idb.idbClearAll();
    localStorage.setItem('ppter.onboarding.v1', '1');
    localStorage.setItem('ppter.prefs', JSON.stringify({ diffPreview: true }));
    localStorage.setItem('ppter.image.config', JSON.stringify({ enabled: false, key: '', endpoint: '' }));
    localStorage.setItem('ppter.deck.v1', JSON.stringify({
      schemaVersion: 2,
      id: 'deck_m3',
      title: 'M3 测试文稿',
      createdAt: 1,
      updatedAt: Date.now() + 60000,
      theme: null,
      outline: null,
      slides: [{
        id: 'seed_1',
        role: 'cover',
        title: null,
        notes: '',
        background: { type: 'color', value: '#0a0a0d' },
        elements: []
      }],
      current: 0
    }));
    localStorage.setItem('ppter.ai.config', JSON.stringify({
      baseUrl: 'http://127.0.0.1:9/v1',
      key: 'sk-M3-TEST-DO-NOT-LEAK',
      model: 'deepseek-flash',
      mode: 'api',
      webSearch: false
    }));
    localStorage.removeItem('ppter.ai.chat.v1');
    localStorage.removeItem('ppter.ai.deck-memory.v1');
  });
  await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForFunction(function () { return window.__PPTER_READY__ === true; }, { timeout: 15000 });
  await page.evaluate(installMock);
}

/** 文档快照 */
async function docSnapshot(page) {
  return page.evaluate(async function () {
    const stateMod = await import('/js/core/state.js');
    return JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current });
  });
}

/** 触发一次整稿生成（替换模式） */
async function startGenerate(page) {
  await page.evaluate(function () {
    const open = document.querySelector('#btnOutlineGenerate');
    if (open && !open.hidden) open.click();
    const replace = document.querySelector('input[name="deckMode"][value="replace"]');
    if (replace) replace.click();
    document.querySelector('#btnDeckGenerate').click();
  });
}

/** 等待预演面板出现 */
async function waitDiff(page, timeout) {
  await page.waitForSelector('.deck-diff', { visible: true, timeout: timeout || 120000 });
}

/** 等待预演面板消失 */
async function waitDiffGone(page) {
  await page.waitForFunction(function () { return !document.querySelector('.deck-diff'); }, { timeout: 30000 });
}

/** 页面内：构造体检样本（覆盖 8 类规则） */
async function seedAuditFixture() {
  const themes = await import('/js/deck/themes.js');
  const history = await import('/js/core/history.js');
  const stateMod = await import('/js/core/state.js');
  const dom = await import('/js/render/dom.js');
  const theme = themes.normalizeTheme(null);
  const titleSize = theme.typeScale.title;
  const bg = { type: 'color', value: '#ffffff' };
  const text = function (id, value, rect, size, color) {
    return {
      id: id, type: 'text', text: value, x: rect.x, y: rect.y, w: rect.w, h: rect.h,
      rotation: 0, fontSize: size, fontFamily: theme.fontFamily, fontWeight: 400,
      italic: false, underline: false, color: color, align: 'left', valign: 'top',
      lineHeight: 1.4, letterSpacing: 0, opacity: 1
    };
  };
  const shape = function (id, rect, style) {
    return Object.assign({
      id: id, type: 'shape', shape: 'rect', rotation: 0,
      fill: '#eeeeee', fillOpacity: 1, stroke: '#cccccc', strokeWidth: 1,
      strokeOpacity: 1, radius: 0, opacity: 1
    }, rect, style || {});
  };
  const longText = '这是一段用来触发正文溢出的长文本，'.repeat(10);
  const slides = [
    {
      id: 'audit_a', role: 'content', title: '体检样本一', notes: '', layout: 'L07', background: bg,
      elements: [
        text('title', '体检样本一', { x: 64, y: 120, w: 1080, h: 140 }, 37, '#ff0000'),
        text('overflow', longText, { x: 64, y: 378, w: 100, h: 20 }, 19, '#00ff00'),
        shape('emptyCard', { x: 456, y: 378, w: 344, h: 214 }, { radius: 8, strokeWidth: 1 })
      ]
    },
    {
      id: 'audit_b', role: 'content', title: '体检样本二', notes: '', layout: 'L07', background: bg,
      elements: [
        text('title', '体检样本二', { x: 64, y: 120, w: 1080, h: 140 }, titleSize, '#00ff00'),
        text('body', '正文', { x: 64, y: 378, w: 344, h: 120 }, 19, '#0000ff'),
        text('extra', '补充', { x: 456, y: 378, w: 344, h: 120 }, 19, '#800080'),
        text('pagenum_2', '02', { x: 1156, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b'),
        text('pagenum_dup', '02', { x: 1040, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b')
      ]
    },
    {
      id: 'audit_c', role: 'data', title: '体检样本三', notes: '', layout: 'L10',
      background: { type: 'image', value: 'data:image/png;base64,AAAA', fit: 'cover' },
      elements: [
        text('title', '体检样本三', { x: 64, y: 92, w: 1000, h: 62 }, titleSize, '#fafafa'),
        text('pagenum_3', '03', { x: 1156, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b'),
        shape('badge', { x: -10, y: 600, w: 100, h: 4 }, { fill: '#2f6bff', strokeWidth: 0 })
      ]
    }
  ];
  stateMod.state.slides = slides;
  stateMod.state.current = 0;
  history.commit();
  dom.renderAll();
  return {
    titleSize: titleSize,
    beforeJson: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current }),
    historyPast: stateMod.state.history.past.length
  };
}

/** 页面内：纯模块断言 */
async function moduleChecks() {
  const out = [];
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const audit = await import('/js/deck/audit.js');
  const repair = await import('/js/ai/deck-repair.js');
  const diff = await import('/js/deck/deck-diff.js');
  const themes = await import('/js/deck/themes.js');
  const schema = await import('/js/core/schema.js');
  const transport = await import('/js/ai/transport.js');
  const pageActions = await import('/js/ai/page-actions.js');

  add('契约不变：schemaVersion 2 / 14 工具 / 7 页动作',
    schema.SCHEMA_VERSION === 2 && Object.keys(transport.AI_AGENT_TOOLS).length === 14 &&
    pageActions.AI_PAGE_OPS.length === 7);

  // ---- 差异预演：新增 / 修改 / 删除 + 子集动作 ----
  const before = [
    { id: 'old_a', role: 'cover', title: '旧封面', layout: 'L01', background: { type: 'color', value: '#000000' }, elements: [{ type: 'text', text: '旧封面' }] },
    { id: 'old_b', role: 'content', title: '旧内容', layout: 'L07', background: { type: 'color', value: '#ffffff' }, elements: [{ type: 'text', text: '旧内容' }] }
  ];
  const gen = [
    { index: 0, role: 'cover', title: '新封面', layoutId: 'L01', background: { type: 'color', value: '#000000' }, elements: [{ type: 'text', text: '新封面' }] },
    { index: 1, role: 'content', title: '新内容', layoutId: 'L07', background: { type: 'color', value: '#ffffff' }, elements: [{ type: 'text', text: '新内容' }] }
  ];
  const outline = [{ slideId: 'old_a' }, { slideId: null }];
  const staged = diff.buildStagedDiff(before, gen, outline, 'replace');
  add('差异清单覆盖新增 / 修改 / 删除',
    staged.stats.add === 1 && staged.stats.modify === 1 && staged.stats.delete === 1 &&
    staged.items.map(function (i) { return i.op; }).sort().join(',') === 'add,delete,modify', staged.stats);
  const sub = diff.buildStagedActions(staged, ['p0']);
  add('按页接受只生成该页动作（修改 = 新增 + 删除旧页）',
    sub.actions.length === 2 && sub.actions[0].op === 'addSlide' && sub.actions[1].op === 'deleteSlide' &&
    sub.actions[1].slideId === 'old_a', sub.actions);
  const allActions = diff.buildStagedActions(staged, null);
  add('整稿接受先新增后删除', allActions.actions.length === 4 &&
    allActions.actions.filter(function (a) { return a.op === 'deleteSlide'; }).length === 2, allActions.actions);

  // ---- 体检：8 类规则 ----
  const theme = themes.normalizeTheme(null);
  const titleSize = theme.typeScale.title;
  const text = function (id, value, rect, size, color) {
    return {
      id: id, type: 'text', text: value, x: rect.x, y: rect.y, w: rect.w, h: rect.h, rotation: 0,
      fontSize: size, fontFamily: theme.fontFamily, fontWeight: 400, italic: false, underline: false,
      color: color, align: 'left', valign: 'top', lineHeight: 1.4, letterSpacing: 0, opacity: 1
    };
  };
  const shape = function (id, rect, style) {
    return Object.assign({
      id: id, type: 'shape', shape: 'rect', rotation: 0, fill: '#eeeeee', fillOpacity: 1,
      stroke: '#cccccc', strokeWidth: 1, strokeOpacity: 1, radius: 0, opacity: 1
    }, rect, style || {});
  };
  const fixture = [
    {
      id: 'a', role: 'content', title: '样本一', notes: '', layout: 'L07', background: { type: 'color', value: '#ffffff' },
      elements: [
        text('title', '样本一', { x: 64, y: 120, w: 1080, h: 140 }, 37, '#ff0000'),
        text('overflow', '长文本'.repeat(60), { x: 64, y: 378, w: 100, h: 20 }, 19, '#00ff00'),
        shape('emptyCard', { x: 456, y: 378, w: 344, h: 214 }, { radius: 8, strokeWidth: 1 })
      ]
    },
    {
      id: 'b', role: 'content', title: '样本二', notes: '', layout: 'L07', background: { type: 'color', value: '#ffffff' },
      elements: [
        text('title', '样本二', { x: 64, y: 120, w: 1080, h: 140 }, titleSize, '#00ff00'),
        text('body', '正文', { x: 64, y: 378, w: 344, h: 120 }, 19, '#0000ff'),
        text('extra', '补充', { x: 456, y: 378, w: 344, h: 120 }, 19, '#800080'),
        text('pagenum_2', '02', { x: 1156, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b'),
        text('pagenum_dup', '02', { x: 1040, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b')
      ]
    },
    {
      id: 'c', role: 'data', title: '样本三', notes: '', layout: 'L10',
      background: { type: 'image', value: 'data:image/png;base64,AAAA', fit: 'cover' },
      elements: [
        text('title', '样本三', { x: 64, y: 92, w: 1000, h: 62 }, titleSize, '#fafafa'),
        text('pagenum_3', '03', { x: 1156, y: 664, w: 60, h: 20 }, theme.typeScale.caption, '#52525b'),
        shape('badge', { x: -10, y: 600, w: 100, h: 4 }, { fill: '#2f6bff', strokeWidth: 0 })
      ]
    }
  ];
  const report = audit.auditDeck({ slides: fixture, deck: { title: '体检样本', theme: theme }, theme: theme });
  const need = ['font-scale', 'color-limit', 'title-drift', 'text-overflow', 'empty-card', 'page-number', 'image-slot', 'decoration'];
  const missing = need.filter(function (rule) { return (report.counts[rule] || 0) < 1; });
  add('体检覆盖 8 类规则', missing.length === 0, { counts: report.counts, missing: missing });
  add('问题带页码 / 元素定位与修复方式',
    report.findings.every(function (item) {
      return item.slideIndex >= 0 && item.ruleLabel && item.message &&
        typeof item.autoFixable === 'boolean';
    }), report.findings.slice(0, 3));
  add('正文溢出与图片位违规标记为需人工',
    report.findings.filter(function (item) { return item.rule === 'text-overflow'; }).every(function (item) { return !item.autoFixable; }) &&
    report.findings.filter(function (item) { return item.rule === 'image-slot'; }).every(function (item) { return !item.autoFixable; }),
    report.counts);
  const txt = audit.auditToText(report);
  const jsonText = audit.auditToJson(report);
  add('体检结果可导出为文本与 JSON',
    txt.indexOf('整稿一致性体检') >= 0 && txt.indexOf('按规则统计') >= 0 &&
    txt.indexOf('字号越界') >= 0 && JSON.parse(jsonText).total === report.total,
    { text: txt.slice(0, 60), total: report.total });

  // ---- 一键修复：只修可自动项，幂等 ----
  const fixed = repair.repairDeck(fixture, { theme: theme }, theme);
  const after = audit.auditDeck({ slides: fixed.slides, deck: { title: '体检样本', theme: theme }, theme: theme });
  add('一键修复后自动项归零', fixed.changed === true && after.fixable === 0,
    { fixed: fixed.fixed, fixable: after.fixable });
  add('不可自动修的问题保留并说明需人工',
    after.manual > 0 && after.findings.filter(function (item) { return !item.autoFixable; }).length === after.manual,
    { manual: after.manual, counts: after.counts });
  add('修复后字号 / 颜色 / 页码 / 空卡 / 装饰均达标',
    (after.counts['font-scale'] || 0) === 0 && (after.counts['color-limit'] || 0) === 0 &&
    (after.counts['page-number'] || 0) === 0 && (after.counts['empty-card'] || 0) === 0 &&
    (after.counts.decoration || 0) === 0, after.counts);
  const second = repair.repairDeck(fixed.slides, { theme: theme }, theme);
  add('一键修复幂等：第二次不再产生修改', second.changed === false, second.summary);

  return out;
}

(async function main() {
  let browser = null;
  if (!EXE) {
    console.log('ERROR 未找到可用的 Chrome/Edge，请设置 CHROME_PATH');
    process.exitCode = 1;
    return;
  }
  try {
    if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
    browser = await puppeteer.launch({
      executablePath: EXE,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    page.on('dialog', function (dialog) { dialog.accept(); });
    const pageErrors = [];
    page.on('pageerror', function (e) { pageErrors.push(e.message); });
    await page.setViewport({ width: 1440, height: 980 });
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });

    // A. 纯模块
    mergeGroup('modules', await page.evaluate(moduleChecks));

    // B. 整稿生成 -> 变更预演 -> 拒绝
    await resetDeck(page);
    await useDeckScope(page);
    await sendPrompt(page, '做一套 12 页的校园创赛路演，科技感', 90000);
    const baseline = await docSnapshot(page);
    const historyBefore = await page.evaluate(async function () {
      return (await import('/js/core/state.js')).state.history.past.length;
    });
    await startGenerate(page);
    await waitDiff(page);
    await page.screenshot({ path: path.join(SHOT_DIR, 'm3-diff.png') });
    const stagedInfo = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const stageMod = await import('/js/ai/deck-stage.js');
      const stage = stageMod.getStagedChange();
      const panel = document.querySelector('.deck-diff');
      return {
        slides: stateMod.state.slides.length,
        historyPast: stateMod.state.history.past.length,
        items: stage && stage.diff ? stage.diff.items.length : 0,
        stats: stage && stage.diff ? stage.diff.stats : null,
        panelText: panel ? panel.textContent.replace(/\s+/g, ' ') : '',
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    check('[diff] 生成结果先预演，不写入文档', stagedInfo.slides === 1 && stagedInfo.doc === baseline, {
      slides: stagedInfo.slides, same: stagedInfo.doc === baseline
    });
    check('[diff] 预演列出新增 12 / 删除 1', stagedInfo.items === 13 &&
      stagedInfo.stats.add === 12 && stagedInfo.stats.delete === 1, stagedInfo.stats);
    check('[diff] 面板展示新增/修改/删除清单与前后对比',
      stagedInfo.panelText.indexOf('变更预演') >= 0 && stagedInfo.panelText.indexOf('新增') >= 0 &&
      stagedInfo.panelText.indexOf('修改前') >= 0 && stagedInfo.panelText.indexOf('修改后') >= 0,
      stagedInfo.panelText.slice(0, 160));

    await page.evaluate(function () {
      document.querySelector('[data-diff-act="reject"]').click();
    });
    await waitDiffGone(page);
    const rejected = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        slides: stateMod.state.slides.length,
        historyPast: stateMod.state.history.past.length,
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    check('[diff] 拒绝后文档 JSON 与生成前完全一致',
      rejected.doc === baseline && rejected.slides === 1, { same: rejected.doc === baseline, slides: rejected.slides });
    check('[diff] 拒绝不产生撤销节点', rejected.historyPast === historyBefore,
      { before: historyBefore, after: rejected.historyPast });

    // C. 再次生成 -> 整稿接受 -> 一步回滚
    await startGenerate(page);
    await waitDiff(page);
    await page.evaluate(function () {
      document.querySelector('[data-diff-act="accept"]').click();
    });
    await waitDiffGone(page);
    const accepted = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const outline = stateMod.state.deck.outline;
      return {
        slides: stateMod.state.slides.length,
        historyPast: stateMod.state.history.past.length,
        generated: outline.items.filter(function (i) { return i.status === 'generated'; }).length,
        linked: outline.items.every(function (i) { return !!i.slideId; }),
        rollbackVisible: !!document.querySelector('[data-diff-act="rollback"]'),
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    check('[diff] 整稿接受后写入 12 页并回填大纲', accepted.slides === 12 &&
      accepted.generated === 12 && accepted.linked === true, accepted);
    check('[diff] 整稿接受只新增 1 个撤销节点', accepted.historyPast - historyBefore === 1,
      { before: historyBefore, after: accepted.historyPast });
    check('[diff] 提供整稿一步回滚入口', accepted.rollbackVisible === true);
    await page.evaluate(function () {
      document.querySelector('[data-diff-act="rollback"]').click();
    });
    const rolled = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        slides: stateMod.state.slides.length,
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    check('[diff] 回滚后与生成前完全一致', rolled.doc === baseline && rolled.slides === 1,
      { same: rolled.doc === baseline, slides: rolled.slides });

    // D. 按页接受 / 拒绝：取消 1 页后应用选中
    await startGenerate(page);
    await waitDiff(page);
    const pageAccept = await page.evaluate(async function () {
      const stageMod = await import('/js/ai/deck-stage.js');
      const stage = stageMod.getStagedChange();
      const target = stage.diff.items.filter(function (item) { return item.op === 'add'; })[4];
      const toggle = document.querySelector('[data-diff-toggle="' + target.key + '"]');
      if (toggle) toggle.click();
      const countText = (document.querySelector('[data-diff-count]') || {}).textContent || '';
      document.querySelector('[data-diff-act="accept-selected"]').click();
      return { key: target.key, countText: countText };
    });
    await waitDiffGone(page);
    const partial = await page.evaluate(async function (key) {
      const stateMod = await import('/js/core/state.js');
      const outline = stateMod.state.deck.outline;
      const idx = Number(key.replace('p', ''));
      return {
        slides: stateMod.state.slides.length,
        rejectedStatus: outline.items[idx].status,
        rejectedLinked: !!outline.items[idx].slideId
      };
    }, pageAccept.key);
    check('[diff] 按页接受：取消 1 页后应用 11 页', partial.slides === 11, partial);
    check('[diff] 被拒绝的页面回到待生成且不进入文档',
      partial.rejectedStatus === 'planned' && partial.rejectedLinked === false, partial);
    await page.evaluate(async function () {
      const stageMod = await import('/js/ai/deck-stage.js');
      stageMod.rollbackLastApplied();
    });

    // D2. 有失败页时拒绝，也必须与生成前完全一致
    await page.evaluate(function () { window.__ppterFailPage = 5; });
    await startGenerate(page);
    await waitDiff(page);
    const failedStaged = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const stageMod = await import('/js/ai/deck-stage.js');
      const stage = stageMod.getStagedChange();
      return {
        failures: stage.failures.length,
        items: stage.diff.items.length,
        slides: stateMod.state.slides.length
      };
    });
    check('[diff] 失败页进入预演但不写入文档',
      failedStaged.failures === 1 && failedStaged.slides === 1, failedStaged);
    await page.evaluate(function () {
      document.querySelector('[data-diff-act="reject"]').click();
    });
    await waitDiffGone(page);
    const failedRejected = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current }),
        statuses: stateMod.state.deck.outline.items.map(function (i) { return i.status; })
      };
    });
    check('[diff] 有失败页时拒绝仍与生成前 JSON 完全一致',
      failedRejected.doc === baseline && failedRejected.statuses.every(function (s) { return s === 'planned'; }),
      { same: failedRejected.doc === baseline, statuses: failedRejected.statuses.slice(0, 3) });
    await page.evaluate(function () { window.__ppterFailPage = 0; });

    // E. 体检入口 / 一键修复 / 单撤销节点
    const fixture = await page.evaluate(seedAuditFixture);
    await page.evaluate(function () {
      const btn = document.querySelector('#btnDeckAudit');
      if (btn) btn.click();
    });
    await page.waitForSelector('.deck-audit', { visible: true, timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'm3-audit.png') });
    const auditUi = await page.evaluate(function () {
      const panel = document.querySelector('.deck-audit');
      return {
        text: panel ? panel.textContent.replace(/\s+/g, ' ') : '',
        items: document.querySelectorAll('.audit-item').length,
        fixableTags: document.querySelectorAll('.audit-item.is-fixable').length,
        manualTags: document.querySelectorAll('.audit-item.is-manual').length,
        repairBtn: (document.querySelector('[data-audit-act="repair"]') || {}).textContent || '',
        hasTxt: !!document.querySelector('[data-audit-act="export-txt"]'),
        hasJson: !!document.querySelector('[data-audit-act="export-json"]')
      };
    });
    check('[audit] 工作台可见体检入口与问题清单', auditUi.items > 0 &&
      auditUi.text.indexOf('整稿一致性体检') >= 0 && auditUi.fixableTags > 0 && auditUi.manualTags > 0,
      auditUi);
    check('[audit] 一键修复按钮与 TXT/JSON 导出入口齐全',
      auditUi.repairBtn.indexOf('一键修复') >= 0 && auditUi.hasTxt && auditUi.hasJson, auditUi);

    const repaired = await page.evaluate(async function (before) {
      const stateMod = await import('/js/core/state.js');
      const audit = await import('/js/deck/audit.js');
      const beforeCount = audit.auditDeck({ slides: stateMod.state.slides, deck: stateMod.state.deck }).fixable;
      document.querySelector('[data-audit-act="repair"]').click();
      const afterReport = audit.auditDeck({ slides: stateMod.state.slides, deck: stateMod.state.deck });
      return {
        beforeFixable: beforeCount,
        afterFixable: afterReport.fixable,
        afterTotal: afterReport.total,
        historyDelta: stateMod.state.history.past.length - before.historyPast,
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    }, fixture);
    await page.screenshot({ path: path.join(SHOT_DIR, 'm3-audit-after-repair.png') });
    check('[repair] 一键修复清空可自动项并保留人工项',
      repaired.beforeFixable > 0 && repaired.afterFixable === 0 && repaired.afterTotal > 0, repaired);
    check('[repair] 一键修复只产生 1 个撤销节点', repaired.historyDelta === 1,
      { delta: repaired.historyDelta, beforeFixable: repaired.beforeFixable });

    const afterRepairUi = await page.evaluate(function () {
      const btn = document.querySelector('[data-audit-act="repair"]');
      return {
        disabled: !!(btn && btn.disabled),
        text: (document.querySelector('.deck-audit') || {}).textContent.replace(/\s+/g, ' ') || ''
      };
    });
    check('[repair] 修复后复检：无可修复项时按钮禁用',
      afterRepairUi.disabled === true && afterRepairUi.text.indexOf('可自动修复 0') >= 0, afterRepairUi);

    const undoRepair = await page.evaluate(async function (before) {
      const history = await import('/js/core/history.js');
      const stateMod = await import('/js/core/state.js');
      history.undo();
      return {
        restored: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current }) === before
      };
    }, fixture.beforeJson);
    check('[repair] 一次撤销回到修复前', undoRepair.restored === true, undoRepair);

    check('[errors] 全流程无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 4));

    console.log('\n---- 汇总 ----');
    console.log('PASS ' + (results.length - failed) + ' / ' + results.length + '，FAIL ' + failed);
    console.log('截图目录：' + SHOT_DIR);
    if (failed) process.exitCode = 1;
  } catch (err) {
    console.error('FATAL', err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
