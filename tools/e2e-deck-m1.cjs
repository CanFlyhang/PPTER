/**
 * M1 专用 E2E：大纲 / 主题 / 骨架 / 失败隔离 / 一次撤销 / 进度 / 作用域
 * ------------------------------------------------------------
 * 依赖本地静态服务与 Puppeteer：
 *   node tools/serve.js 5178
 *   CHROME_PATH=/opt/google/chrome/chrome node tools/e2e-deck-m1.cjs
 *
 * 浏览器路径可用 CHROME_PATH / EDGE_PATH 覆盖；模型调用全部由页面内 Mock 接管。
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
const FAKE_KEY = 'sk-M1-TEST-DO-NOT-LEAK';

const results = [];
let failed = 0;

/**
 * 记录一条断言
 * @param {string} name 断言名
 * @param {boolean} ok 是否通过
 * @param {*} [detail] 失败证据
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
 * @param {Array} list 断言列表
 */
function mergeGroup(group, list) {
  (list || []).forEach(function (item) {
    check('[' + group + '] ' + item.name, item.ok, item.detail);
  });
}

/** 页面内：纯逻辑断言（主题 / 骨架 / 规划 / 隐私 / 记忆） */
async function moduleChecks() {
  const out = [];
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const themes = await import('/js/deck/themes.js');
  const skeletons = await import('/js/deck/skeletons.js');
  const planner = await import('/js/ai/deck-planner.js');
  const privacy = await import('/js/ai/privacy.js');
  const memory = await import('/js/ai/deck-memory.js');
  const schema = await import('/js/core/schema.js');
  const transport = await import('/js/ai/transport.js');
  const pageActions = await import('/js/ai/page-actions.js');

  add('总控工具仍为 14 个', Object.keys(transport.AI_AGENT_TOOLS).length === 14,
    Object.keys(transport.AI_AGENT_TOOLS));
  add('页级动作仍为 7 个且错误码不变',
    pageActions.AI_PAGE_OPS.length === 7 && pageActions.PAGE_ACTION_ERRORS.LAST_SLIDE === 'E_LAST_SLIDE' &&
    pageActions.PAGE_ACTION_ERRORS.PERMISSION_DENIED === 'E_PERMISSION_DENIED',
    pageActions.AI_PAGE_OPS);
  add('SCHEMA_VERSION 仍为 2', schema.SCHEMA_VERSION === 2, schema.SCHEMA_VERSION);

  const css = getComputedStyle(document.documentElement);
  const token = function (name) { return String(css.getPropertyValue(name)).trim(); };
  add('对比度令牌已按评审修正',
    token('--text-3') === '#71717a' && token('--text-4') === '#8b8b94' && token('--success') === '#15803d',
    { text3: token('--text-3'), text4: token('--text-4'), success: token('--success') });
  add('字号 / 间距 / 胶囊令牌已补齐',
    token('--fs-sm') === '12px' && token('--sp-3') === '12px' && token('--r-pill') === '999px' &&
    token('--dur') === '0.16s' && token('--z-panel') === '30',
    { fs: token('--fs-sm'), sp: token('--sp-3'), pill: token('--r-pill') });

  // 任务卡整体进度与停止入口
  const log = document.querySelector('#aiMessages');
  if (log) log.innerHTML = '';
  const cardMod = await import('/js/ai/card.js');
  const summaryCard = cardMod.createAgentCard();
  summaryCard.beginPage(1, 12, '封面');
  summaryCard.endPage('done');
  summaryCard.beginPage(2, 12, '目录');
  summaryCard.endPage('done');
  summaryCard.beginPage(3, 12, '内容');
  let stopFired = false;
  window.addEventListener('ppter:deck-stop', function () { stopFired = true; }, { once: true });
  const stopBtn = document.querySelector('.pipe-stop');
  if (stopBtn) stopBtn.click();
  const summaryText = document.querySelector('.pipe-summary-text') ? document.querySelector('.pipe-summary-text').textContent : '';
  add('任务卡汇总已完成 / 失败 / 进行中并带停止入口',
    summaryText.indexOf('已完成 2 / 12') >= 0 && summaryText.indexOf('失败 0') >= 0 &&
    summaryText.indexOf('进行中 1') >= 0 && !!stopBtn && stopFired, summaryText);

  const list = themes.listThemes();
  add('内置主题 8 套', list.length === 8, list.length);
  add('主题 id 唯一且预览齐全', new Set(list.map(function (t) { return t.id; })).size === 8 &&
    list.every(function (t) { return t.preview && t.preview.bg && t.preview.primary && t.preview.accent && t.preview.fontFamily; }), list);

  const onePage = [{ id: 's1', role: 'cover', background: { type: 'color', value: '#ffffff' }, elements: [], notes: '', title: null }];
  let themeOk = true;
  let themeDetail = '';
  list.forEach(function (item) {
    const theme = themes.getTheme(item.id);
    const report = schema.validateDeck({ schemaVersion: 2, slides: onePage, current: 0, theme: theme });
    if (!report.ok) { themeOk = false; themeDetail = item.id + ':' + JSON.stringify(report.errors); }
    ['numeral', 'display', 'section', 'title', 'subtitle', 'body', 'caption', 'micro'].forEach(function (key) {
      if (!(theme.typeScale[key] > 0)) { themeOk = false; themeDetail = item.id + ' 缺少字阶 ' + key; }
    });
  });
  add('8 套主题全部通过 schema 校验且 8 档字阶完整', themeOk, themeDetail);
  const normalized = themes.normalizeTheme({ id: 'x', palette: { primary: 'not-a-color' }, typeScale: { body: 999 } });
  add('normalizeTheme 修复非法颜色与字阶',
    schema.isHexColor(normalized.palette.primary) && normalized.typeScale.body <= 200 &&
    Array.isArray(normalized.palette.neutrals) && normalized.palette.neutrals.length === 5, normalized);

  const roles = ['cover', 'agenda', 'section', 'content', 'data', 'end'];
  const roleQuota = { cover: 2, agenda: 2, section: 2, content: 3, data: 2, end: 1 };
  let skeletonOk = true;
  let skeletonDetail = '';
  roles.forEach(function (role) {
    const list2 = skeletons.skeletonsForRole(role);
    if (list2.length !== roleQuota[role]) { skeletonOk = false; skeletonDetail = role + ' 版式数 ' + list2.length; }
    const a = skeletons.pickSkeleton(role, 3);
    const b = skeletons.pickSkeleton(role, 3);
    if (a.id !== b.id || a.title.x !== b.title.x || a.title.y !== b.title.y) {
      skeletonOk = false;
      skeletonDetail = role + ' 同种子锚点不一致';
    }
    list2.forEach(function (sk) {
      const boxes = [sk.title, sk.subtitle, sk.body].filter(Boolean);
      boxes.forEach(function (box) {
        if (box.x < sk.margin - 0.01 || box.y < sk.margin - 0.01 ||
          box.x + box.w > 1280 - sk.margin + 0.01 || box.y + box.h > 720 - sk.margin + 0.01) {
          skeletonOk = false;
          skeletonDetail = sk.id + ' 文字区越出安全边距 ' + JSON.stringify(box);
        }
      });
    });
  });
  const families = skeletons.listSkeletons();
  add('12 种版式族 L01–L12 覆盖 6 类角色且锚点在安全边距内',
    skeletonOk && families.length === 12 &&
    families.map(function (sk) { return sk.layoutId; }).join(',') === 'L01,L02,L03,L04,L05,L06,L07,L08,L09,L10,L11,L12',
    skeletonDetail || families.map(function (sk) { return sk.layoutId; }));

  const layoutItems = planner.allocateRoles(12).map(function (role) {
    return { role: role, points: ['判断句：至少二十六字的证据与口径', '判断句：至少二十六字的证据与口径', '判断句：至少二十六字的证据与口径'] };
  });
  const assigned = skeletons.assignLayouts(layoutItems).map(function (layout) { return layout.layoutId; });
  const layoutCounts = {};
  assigned.forEach(function (id) { layoutCounts[id] = (layoutCounts[id] || 0) + 1; });
  const noAdjacent = assigned.every(function (id, index) { return index === 0 || id !== assigned[index - 1]; });
  const contentLayouts = assigned.filter(function (id, index) {
    return layoutItems[index].role === 'content';
  });
  add('D9 选族：同族 ≤2、不连续、内容页至少三种构图',
    noAdjacent && Object.keys(layoutCounts).every(function (key) { return layoutCounts[key] <= 2; }) &&
    new Set(contentLayouts).size >= 3,
    { assigned: assigned, counts: layoutCounts, content: contentLayouts });

  const request = planner.extractDeckRequest('做一套 12 页的校园创赛路演，科技感');
  add('提取页数 / 场景 / 风格',
    request.pageCount === 12 && request.scenario === '校园创赛路演' && request.style === '科技感', request);
  const allocated = planner.allocateRoles(12);
  add('12 页角色覆盖至少 5 类',
    new Set(allocated).size >= 5 && allocated[0] === 'cover' && allocated[11] === 'end', allocated);
  add('estimateDeckCalls(12)=26（含意图与大纲各 1 次）', planner.estimateDeckCalls(12) === 26, planner.estimateDeckCalls(12));
  add('estimateDeckCalls(30) 不超过 70', planner.estimateDeckCalls(30) <= 70, planner.estimateDeckCalls(30));

  const normalizedOutline = planner.normalizeOutline({
    scenario: '测试', items: [
      { role: 'cover' },
      { role: 'agenda', title: '目录', points: [] },
      { role: 'section', title: '章节' },
      { role: 'content', title: '内容一' },
      { role: 'content', title: '内容二' },
      { role: 'end', title: '结尾' }
    ]
  }, { pageCount: 6, scenario: '测试' });
  add('大纲缺字段本地补齐且页数一致',
    normalizedOutline.outline.items.length === 6 &&
    normalizedOutline.outline.pageCount === 6 &&
    normalizedOutline.outline.items.every(function (item) { return item.title && item.points.length; }) &&
    normalizedOutline.warnings.length > 0,
    normalizedOutline);

  const outline = planner.normalizeOutline({
    items: [
      { role: 'cover', title: 'A' },
      { role: 'agenda', title: 'B' },
      { role: 'section', title: 'C' },
      { role: 'content', title: 'D' },
      { role: 'content', title: 'E' },
      { role: 'data', title: 'F' },
      { role: 'content', title: 'G' },
      { role: 'end', title: 'H' }
    ]
  }, { pageCount: 8 }).outline;
  outline.items.splice(3, 1);
  const swapped = outline.items.splice(1, 1)[0];
  outline.items.splice(3, 0, swapped);
  const tasks = planner.buildPageTasks(outline, themes.getTheme('neutral'));
  add('删页 / 换序后 buildPageTasks 与大一致',
    tasks.length === outline.items.length &&
    tasks.every(function (task, index) { return task.title === outline.items[index].title; }),
    { tasks: tasks.map(function (t) { return t.title; }), items: outline.items.map(function (i) { return i.title; }) });

  // 版式合成：模型给的坐标不再生效，按 L03 槽位重排
  const neutral = themes.getTheme('neutral');
  const agendaSkeleton = skeletons.getSkeleton('L03');
  const badLayout = planner.normalizeDeckPage({
    mode: 'full',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 't1', type: 'text', text: '目录标题', x: 100, y: 640, w: 800, h: 72, fontSize: 41, color: '#111111', fontFamily: 'Arial' },
      { id: 't2', type: 'text', text: '正文要点', x: 100, y: 80, w: 900, h: 60, fontSize: 17, color: '#222222', fontFamily: 'Arial' },
      { id: 'r1', type: 'shape', shape: 'rect', x: 0, y: 400, w: 1280, h: 6, fill: '#333333', fillOpacity: 1, strokeWidth: 0 }
    ]
  }, agendaSkeleton, neutral, { pageNumber: 2, role: 'agenda', title: '目录', roleLabel: '目录', task: { title: '目录', keyMessage: '先看全局', points: ['背景与问题', '核心方案', '数据与验证', '下一步计划'] } });
  const agendaTitle = badLayout.elements.find(function (el) { return el.id === 'title'; });
  const agendaRows = badLayout.elements.filter(function (el) { return /^rowTitle/.test(String(el.id)); });
  add('[M2-1] 规范化按 L03 槽位重排，模型坐标不生效',
    !!agendaTitle && agendaTitle.x === 64 && agendaTitle.y === 92 &&
    agendaRows.length >= 4 && agendaRows[0].y === 260,
    { title: agendaTitle && { x: agendaTitle.x, y: agendaTitle.y }, rows: agendaRows.length });

  const fitBad = planner.checkSkeletonFit({
    elements: [
      { type: 'text', text: '标题', x: 64, y: 120, w: 1000, h: 80, fontSize: 52 },
      { type: 'text', text: '正文', x: 80, y: 140, w: 900, h: 80, fontSize: 19 }
    ]
  }, skeletons.getSkeleton('L07'));
  add('正文压标题会被骨架校验拒稿',
    fitBad.ok === false && fitBad.errors.indexOf('正文文本互相重叠') >= 0, fitBad);

  // 文本颜色硬性收敛到 ≤3
  const colorPages = [{
    elements: [
      { type: 'text', color: '#111111', text: 'a' },
      { type: 'text', color: '#222222', text: 'b' },
      { type: 'text', color: '#333333', text: 'c' },
      { type: 'text', color: '#444444', text: 'd' },
      { type: 'text', color: '#555555', text: 'e' },
      { type: 'text', color: '#666666', text: 'f' }
    ]
  }];
  planner.capDeckTextColors(colorPages, themes.getTheme('tech-dark'));
  const cappedColors = new Set(colorPages[0].elements.map(function (el) { return String(el.color).toLowerCase(); }));
  add('[P2] 文本颜色硬性收敛到 ≤3 种', cappedColors.size <= 3, Array.from(cappedColors));

  // 数字层：176px + 按实际行高抬框高
  const numPage = planner.normalizeDeckPage({
    mode: 'full',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 't1', type: 'text', text: '关键数据', x: 64, y: 64, w: 800, h: 72, fontSize: 52, color: '#111111' },
      { id: 't2', type: 'text', text: '10', x: 64, y: 200, w: 200, h: 80, fontSize: 40, color: '#111111' }
    ]
  }, skeletons.getSkeleton('L10'), neutral, {
    pageNumber: 3, role: 'data', title: '关键数据',
    task: { title: '关键数据', keyMessage: '用数字说明规模', points: ['覆盖高校：10 所'] }
  });
  const numEl = numPage.elements.find(function (el) { return el.type === 'text' && Number(el.fontSize) === 176; });
  add('[M2-1] 数字层取 176px 且框高不低于实际行高',
    !!numEl && numEl.h >= Math.ceil(176 * Number(numEl.lineHeight)),
    numEl && { text: numEl.text, fontSize: numEl.fontSize, h: numEl.h });

  // 封面：96px 双行标题，不溢出
  const coverPage = planner.normalizeDeckPage({
    mode: 'full',
    background: { type: 'color', value: '#000000' },
    elements: [
      { id: 't1', type: 'text', text: '校园创赛路演全流程方案', x: 100, y: 100, w: 900, h: 80, fontSize: 52, color: '#ffffff' }
    ]
  }, skeletons.getSkeleton('L01'), neutral, {
    pageNumber: 1, role: 'cover', title: '校园创赛路演全流程方案',
    task: { title: '校园创赛路演全流程方案', keyMessage: '从创意到路演的一体化方案', points: ['痛点与机会', '方案与差异', '数据与验证'] }
  });
  const coverTitles = coverPage.elements.filter(function (el) { return /^title[12]$/.test(String(el.id)); });
  add('[M2-1] 封面 96px 双行标题且骨架校验通过',
    coverTitles.length === 2 && coverTitles.every(function (el) { return Number(el.fontSize) === 96; }) &&
    planner.checkSkeletonFit(coverPage, skeletons.getSkeleton('L01')).ok,
    coverTitles.map(function (el) { return { id: el.id, y: el.y, text: el.text }; }));

  // 遮挡与底衬：形状后绘制且相交=遮挡；形状先绘制且完整包住=底衬
  const covering = planner.checkSkeletonFit({
    elements: [
      { type: 'text', text: '页面标题', x: 64, y: 120, w: 1000, h: 90, fontSize: 52 },
      { type: 'text', text: '正文被压住', x: 200, y: 300, w: 400, h: 120, fontSize: 19 },
      { type: 'shape', shape: 'rect', x: 150, y: 260, w: 600, h: 260, fill: '#222222', fillOpacity: 1 }
    ]
  }, skeletons.getSkeleton('L07'));
  const backing = planner.checkSkeletonFit({
    elements: [
      { type: 'text', text: '页面标题', x: 64, y: 120, w: 1000, h: 90, fontSize: 52 },
      { type: 'shape', shape: 'rect', x: 150, y: 260, w: 600, h: 260, fill: '#222222', fillOpacity: 1 },
      { type: 'text', text: '卡片上的正文', x: 200, y: 300, w: 400, h: 120, fontSize: 19 }
    ]
  }, skeletons.getSkeleton('L07'));
  add('[P2] 形状遮挡正文被拒稿、底衬不误判',
    covering.ok === false && covering.errors.indexOf('正文被形状遮挡') >= 0 &&
    backing.errors.indexOf('正文被形状遮挡') < 0, { covering: covering, backing: backing });

  // 装饰系统：1px 发丝线 / 2px 强调条；4px 短条与压字发丝线拒稿
  const ruleHit = planner.checkSkeletonFit({
    elements: [
      { type: 'text', text: '页面标题', x: 64, y: 120, w: 1000, h: 90, fontSize: 52 },
      { type: 'text', text: '正文一行', x: 64, y: 380, w: 600, h: 40, fontSize: 19 },
      { type: 'shape', shape: 'rect', x: 64, y: 390, w: 240, h: 8, fill: '#222222', fillOpacity: 1 }
    ]
  }, skeletons.getSkeleton('L07'));
  const shortBar = planner.checkSkeletonFit({
    elements: [
      { type: 'text', text: '页面标题', x: 64, y: 120, w: 1000, h: 90, fontSize: 52 },
      { type: 'shape', shape: 'rect', x: 64, y: 300, w: 40, h: 4, fill: '#222222', fillOpacity: 1 }
    ]
  }, skeletons.getSkeleton('L07'));
  add('[M2-1] 发丝线压字与 4px 短装饰条均被拒稿',
    ruleHit.errors.indexOf('文字与装饰条重叠') >= 0 && shortBar.errors.indexOf('禁止 4px 短装饰条') >= 0,
    { rule: ruleHit.errors, short: shortBar.errors });

  // 版式合成后的正文框互不重叠
  const overlapPage = planner.normalizeDeckPage({
    mode: 'full',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 't1', type: 'text', text: '页面标题', x: 100, y: 100, w: 900, h: 80, fontSize: 52, color: '#111111' },
      { id: 't2', type: 'text', text: '第一行正文', x: 96, y: 300, w: 520, h: 40, fontSize: 24, color: '#333333' },
      { id: 't3', type: 'text', text: '第二行正文压在同一位置', x: 120, y: 300, w: 520, h: 40, fontSize: 24, color: '#333333' }
    ]
  }, skeletons.getSkeleton('L07'), neutral, {
    pageNumber: 5, role: 'content', title: '正文',
    task: { title: '正文', keyMessage: '这一页只讲一个判断', points: ['第一处证据', '第二处证据', '第三处证据'] }
  });
  const overlapFit2 = planner.checkSkeletonFit(overlapPage, skeletons.getSkeleton('L07'));
  add('[P2] 版式合成后正文框不重叠',
    overlapFit2.ok === true && overlapFit2.errors.indexOf('正文文本互相重叠') < 0, overlapFit2);

  // 模型自写页码应被忽略，只留生成的一个页码
  const dupPage = planner.normalizeDeckPage({
    mode: 'full',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 't1', type: 'text', text: '页面标题', x: 64, y: 120, w: 900, h: 80, fontSize: 52, color: '#111111' },
      { id: 't2', type: 'text', text: '正文一行', x: 64, y: 300, w: 600, h: 40, fontSize: 19, color: '#333333' },
      { id: 'pn1', type: 'text', text: '04 / 12', x: 660, y: 640, w: 80, h: 20, fontSize: 12, color: '#777777' },
      { id: 'pn2', type: 'text', text: '第 4 页', x: 64, y: 664, w: 80, h: 20, fontSize: 12, color: '#777777' }
    ]
  }, skeletons.getSkeleton('L03'), neutral, {
    pageNumber: 4, role: 'agenda', title: '目录',
    task: { title: '目录', keyMessage: '先看全局', points: ['背景与问题', '核心方案', '数据与验证', '下一步计划'] }
  });
  const pnKeep = dupPage.elements.filter(function (el) {
    return el.type === 'text' && /^pagenum_/.test(String(el.id || ''));
  });
  const dupLeft = dupPage.elements.filter(function (el) {
    return el.type === 'text' && (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(String(el.text || '').trim()) ||
      /^第\s*\d{1,3}\s*页$/.test(String(el.text || '').trim()));
  });
  add('[P2] 模型自写页码被剔除，每页只剩一个页码',
    dupLeft.length === 0 && pnKeep.length === 1 && pnKeep[0].id === 'pagenum_4',
    { keep: pnKeep.map(function (el) { return el.id + ':' + el.text; }), dupLeft: dupLeft.map(function (el) { return el.text; }) });

  // 密度硬校验 D1 / D2 / D8 / D10
  const emptyCardPage = {
    elements: [
      { type: 'text', text: '标题', x: 64, y: 92, w: 700, h: 62, fontSize: 52, color: '#fafafa' },
      { type: 'shape', shape: 'rect', x: 64, y: 216, w: 564, h: 164, radius: 8, strokeWidth: 1, fill: '#121216', fillOpacity: 1 },
      { type: 'text', text: '一个短标签', x: 96, y: 242, w: 300, h: 20, fontSize: 14, color: '#a1a1aa' }
    ]
  };
  const emptyCheck = planner.validateDensity(emptyCardPage, {
    role: 'agenda', layout: skeletons.getSkeleton('L04'), layoutId: 'L04', accent: '#2f6bff', bodySize: 19
  });
  const noLabelPage = {
    elements: [
      { type: 'text', text: '标题', x: 64, y: 92, w: 700, h: 62, fontSize: 52, color: '#fafafa' },
      { type: 'text', text: '32%', x: 64, y: 420, w: 200, h: 40, fontSize: 26, color: '#fafafa' }
    ]
  };
  const noLabelCheck = planner.validateDensity(noLabelPage, {
    role: 'data', layout: skeletons.getSkeleton('L10'), layoutId: 'L10', accent: '#2f6bff', bodySize: 19
  });
  add('[M2-1] D1 空卡、D2 单行短标签卡、D10 无口径数字均被拒稿',
    emptyCheck.errors.indexOf('D1 空卡：卡内文本面积不足卡片 25%') >= 0 &&
    emptyCheck.errors.indexOf('D2 单行短标签卡') >= 0 &&
    noLabelCheck.errors.indexOf('D10 无口径数字') >= 0,
    { empty: emptyCheck.errors, noLabel: noLabelCheck.errors });

  const contentTask = {
    index: 0, role: 'content', layoutId: 'L07', title: '为什么现在必须改版',
    keyMessage: '内容没问题，版式把信息压成了一列',
    intent: '证明版式是主因',
    points: [
      '页眉复用：12 页里 9 页用同一条标题、副标题、正文节奏，读者每页都读成章节标题。',
      '骨架单一：6 个内容页只用了 2 套骨架，所有元素被夹进同一个 1152×380 的正文区。',
      '密度不足：每页只有 52–75 字，卡片里一行 16px 文本，留白超过 65%。'
    ]
  };
  const contentPage = planner.normalizeDeckPage({ mode: 'full', elements: [] }, skeletons.getSkeleton('L07'), neutral, {
    pageNumber: 3, role: 'content', title: contentTask.title, task: contentTask
  });
  const contentDensity = planner.validateDensity(contentPage, {
    role: 'content', layout: skeletons.getSkeleton('L07'), layoutId: 'L07',
    accent: neutral.palette.accent, bodySize: neutral.typeScale.body
  });
  add('[M2-1] 内容页密度达标：≥3 单元、≥120 字、≥3 档字号',
    contentDensity.ok && contentDensity.metrics.units >= 3 && contentDensity.metrics.chars >= 120 &&
    contentDensity.metrics.tiers >= 3 && contentDensity.metrics.emptyCards === 0,
    contentDensity.metrics);
  add('[M2-1] 强调色触点 ≤3、无 4px 短条',
    contentDensity.metrics.accentTouches <= 3 &&
    contentPage.elements.filter(function (el) {
      return el.type === 'shape' && Number(el.h) >= 3 && Number(el.h) <= 8 && Number(el.w) > Number(el.h);
    }).length === 0,
    { accent: contentDensity.metrics.accentTouches });

  const accentPage = {
    elements: [
      { type: 'text', text: '标题', x: 64, y: 92, w: 700, h: 62, fontSize: 52, color: '#fafafa' },
      { type: 'shape', shape: 'rect', x: 64, y: 200, w: 24, h: 2, fill: '#2f6bff', fillOpacity: 1 },
      { type: 'shape', shape: 'rect', x: 100, y: 200, w: 24, h: 2, fill: '#2f6bff', fillOpacity: 1 },
      { type: 'shape', shape: 'rect', x: 140, y: 200, w: 24, h: 2, fill: '#2f6bff', fillOpacity: 1 },
      { type: 'shape', shape: 'rect', x: 180, y: 200, w: 24, h: 2, fill: '#2f6bff', fillOpacity: 1 }
    ]
  };
  const accentCheck = planner.validateDensity(accentPage, {
    role: 'data', layout: skeletons.getSkeleton('L10'), layoutId: 'L10', accent: '#2f6bff', bodySize: 19
  });
  add('[M2-1] D8 强调色超过 3 个触点被拒稿',
    accentCheck.errors.indexOf('D8 强调色触点超过 3 处') >= 0, accentCheck.errors);

  // 删页 / 换序后，整稿 D9 仍然通过
  add('[M2-1] 整稿 D9 在 12 页大纲上通过',
    planner.validateDeckLayouts(planner.buildPageTasks(
      planner.localOutline(planner.extractDeckRequest('做一套 12 页的校园创赛路演')),
      neutral
    )).ok === true,
    planner.validateDeckLayouts(planner.buildPageTasks(
      planner.localOutline(planner.extractDeckRequest('做一套 12 页的校园创赛路演')),
      neutral
    )).errors);

  const content = planner.outlineToContent({
    title: '增长数据', keyMessage: '用数字说明', points: ['转化率 32%', '留存 48%', '成本下降 21%']
  });
  add('大纲要点转内容块并提取数据点',
    content.title === '增长数据' && content.sections[0].items.length === 3 && content.dataPoints.length >= 2,
    content);

  const bad = await planner.planDeckOutline({ promptText: '做一套 31 页的课程汇报' }, {});
  add('31 页被拒并提示拆分',
    bad.ok === false && bad.error && bad.error.message.indexOf('6–30') >= 0 && bad.error.message.indexOf('拆分') >= 0,
    bad.error);

  const theme = themes.getTheme('tech-dark');
  const scale = planner.themeScale(theme);
  add('snapFontSize 只返回主题字阶', [41, 17, 99].every(function (size) {
    return scale.indexOf(planner.snapFontSize(size, scale)) >= 0;
  }), scale);
  const neutralScale = planner.themeScale(themes.getTheme('neutral'));
  add('[M2-1] 字阶 8 档：176/96/72/52/26/19/14/11',
    neutralScale.join(',') === '176,96,72,52,26,19,14,11', neutralScale);
  add('[M2-1] snapFontSize 保留中间层（28→26、20→19、53→52）',
    planner.snapFontSize(28, neutralScale) === 26 &&
    planner.snapFontSize(20, neutralScale) === 19 &&
    planner.snapFontSize(53, neutralScale) === 52 &&
    planner.snapFontSize(60, neutralScale) === 52,
    [28, 20, 53, 60].map(function (size) { return size + '→' + planner.snapFontSize(size, neutralScale); }));

  const fakeCompiled = {
    mode: 'full',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 't1', type: 'text', text: '标题', x: 300, y: 300, w: 700, h: 80, fontSize: 41, color: '#123456', fontFamily: 'Arial' },
      { id: 't2', type: 'text', text: '正文', x: 300, y: 420, w: 700, h: 60, fontSize: 17, color: '#abcdef', fontFamily: 'Arial' },
      { id: 's1', type: 'shape', shape: 'rect', x: 300, y: 380, w: 100, h: 4, fill: '#654321' }
    ]
  };
  const sk = skeletons.pickSkeleton('content', 1);
  const page = planner.normalizeDeckPage(fakeCompiled, sk, theme, { pageNumber: 2, role: 'content' });
  const titleEl = page.elements.filter(function (el) { return el.type === 'text'; })
    .sort(function (a, b) { return b.fontSize - a.fontSize; })[0];
  add('生成页标题锚点对齐骨架', titleEl && titleEl.x === sk.title.x && titleEl.y === sk.title.y,
    { title: titleEl && { x: titleEl.x, y: titleEl.y }, skeleton: sk.title });
  add('生成页字号全部来自主题字阶',
    page.elements.filter(function (el) { return el.type === 'text'; })
      .every(function (el) { return planner.themeScale(theme).indexOf(el.fontSize) >= 0; }),
    page.elements.filter(function (el) { return el.type === 'text'; }).map(function (el) { return el.fontSize; }));
  add('生成页元素不少于 3 个', page.elements.length >= 3, page.elements.length);

  const deckSummary = privacy.describeAiPayload({
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    scope: 'deck',
    context: {
      slides: [{ elements: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }],
      outline: outline
    }
  });
  add('隐私摘要整稿口径含页数 / 大纲字数',
    deckSummary.line.indexOf('整稿 ' + outline.items.length + ' 页') >= 0 &&
    deckSummary.line.indexOf('大纲 ') >= 0 && deckSummary.line.indexOf('不含图片像素') >= 0,
    deckSummary.line);
  add('隐私摘要仍不含密钥', JSON.stringify(deckSummary).indexOf('sk-') < 0, deckSummary);

  memory.saveDeckMemory('deck_m1_probe', { themeId: 'tech-dark', themeName: '科技深色', terms: ['创赛'], outline: { titles: ['A', 'B'] } });
  const loaded = memory.loadDeckMemory('deck_m1_probe');
  const prompt = memory.buildMemoryPrompt(loaded);
  add('deck 记忆可写入 / 读取 / 生成提示词',
    loaded.themeId === 'tech-dark' && loaded.terms[0] === '创赛' &&
    prompt.indexOf('术语表：创赛') >= 0 && prompt.indexOf('科技深色') >= 0, { loaded: loaded, prompt: prompt });
  add('deck 记忆容量上限声明为 40KB', memory.DECK_MEMORY_LIMIT === 40 * 1024, memory.DECK_MEMORY_LIMIT);

  return out;
}

/** 页面内：安装确定性 Mock 模型 */
function installMock() {
  window.__m1log = [];
  window.__ppterFailPage = 0;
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
    const roles = ['cover', 'agenda', 'section', 'content', 'data', 'end'];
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
    window.__m1log.push({ type: type, user: user, system: system });

    if (type === 'intent') {
      const wantsDeck = /(做一套|整套|整套演示|多页|一整套)/.test(user);
      const wantsRestyle = /整稿/.test(user) && /(统一|美化|风格)/.test(user);
      const payload = wantsRestyle
        ? { task: 'restyle_deck', scope: 'deck', topic: '整稿风格', goal: '统一风格', style: '科技感', audience: '', targets: [], pageTargets: [], constraints: [], mustInclude: [], summary: '整稿美化' }
        : wantsDeck
          ? { task: 'gen_deck', scope: 'deck', topic: '校园创赛路演', goal: '生成整套演示', style: '科技感', audience: '评委与投资人', targets: [], pageTargets: [], constraints: [], mustInclude: [], summary: '整稿生成' }
          : { task: 'modify', scope: 'local', topic: '字体', goal: '放大标题', style: '', audience: '', targets: ['t1'], pageTargets: [], constraints: [], mustInclude: [], summary: '局部修改' };
      return sse(JSON.stringify(payload));
    }
    if (type === 'outline') {
      const match = /页数要求：(\d+) 页/.exec(user);
      const count = match ? Number(match[1]) : 12;
      return sse(JSON.stringify(buildOutline(count)));
    }
    if (type === 'layout') {
      let context = {};
      try {
        const at = user.lastIndexOf('当前页（JSON）：');
        context = JSON.parse(user.slice(at + '当前页（JSON）：'.length).trim());
      } catch (err) {
        context = {};
      }
      if (window.__ppterFailPage && Number(context.page) === Number(window.__ppterFailPage)) {
        return sse('这不是 JSON，模拟第 ' + context.page + ' 页生成失败');
      }
      if (window.__ppterEmptyPage && Number(context.page) === Number(window.__ppterEmptyPage)) {
        if (body.stream === false) return json({ choices: [{ message: { content: '' } }] });
        return sse('');
      }
      let content = {};
      try {
        const at = user.indexOf('内容块（JSON）：');
        const end = user.indexOf('素材（JSON）：');
        content = JSON.parse(user.slice(at + '内容块（JSON）：'.length, end).trim());
      } catch (err) {
        content = {};
      }
      const points = content && content.sections && content.sections[0] && Array.isArray(content.sections[0].items)
        ? content.sections[0].items : [];
      const plan = {
        mode: 'full',
        summary: '按大纲生成第 ' + (context.page || 1) + ' 页',
        background: { type: 'color', value: '#f7f9fc' },
        elements: [
          { kind: 'text', text: content.title || ('第 ' + (context.page || 1) + ' 页'), x: 180, y: 300, w: 900, h: 90, fontSize: 41, color: '#123456', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.3 },
          { kind: 'text', text: content.subtitle || '核心信息', x: 200, y: 420, w: 800, h: 40, fontSize: 19, color: '#abcdef', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.4 },
          { kind: 'text', text: points.join(' · '), x: 200, y: 470, w: 800, h: 110, fontSize: 17, color: '#0a0a0a', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.5 },
          { kind: 'shape', shape: 'rect', x: 180, y: 400, w: 120, h: 4, fill: '#654321', fillOpacity: 1, stroke: '#654321', strokeWidth: 0 }
        ]
      };
      return sse(JSON.stringify(plan));
    }
    if (type === 'review') {
      return sse(JSON.stringify({ ok: true, score: 92, issues: [], suggestions: [], summary: '满足大纲' }));
    }
    if (type === 'orchestrator') return json({ next: 'answer', reason: '直接回答' });
    return json({ ok: true });
  };
}

/** 等待最后一张任务卡结束 */
async function waitCardDone(page) {
  await page.waitForFunction(function () {
    const cards = document.querySelectorAll('.pipe-card');
    if (!cards.length) return false;
    const badge = cards[cards.length - 1].querySelector('.pipe-badge');
    return badge && ['已完成', '未完成', '已回答'].indexOf(badge.textContent) >= 0;
  }, { timeout: 45000 });
}

/** 发送一条指令 */
async function sendPrompt(page, text) {
  await page.evaluate(function (value) {
    const input = document.querySelector('#aiInput');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#btnAiSend').click();
  }, text);
  await waitCardDone(page);
}

/** 当前文档快照 */
async function docSnapshot(page) {
  return page.evaluate(async function () {
    const stateMod = await import('/js/core/state.js');
    return JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current });
  });
}

/** 重置为 1 页 v2 文档并安装 Mock */
async function resetDeck(page, pages) {
  await page.evaluate(async function (count) {
    // 先落盘旧状态并清掉待保存标记，避免刷新兜底把刚写入的种子存档覆盖
    const io = await import('/js/storage/io.js');
    const idb = await import('/js/storage/idb.js');
    io.flushAutoSave();
    localStorage.clear();
    await idb.idbClearAll();
    localStorage.setItem('ppter.onboarding.v1', '1');
    // M3 起默认开启应用前预演；M1 用例验证的是应用后的文档，这里关闭预演保持原有流程
    localStorage.setItem('ppter.prefs', JSON.stringify({ diffPreview: false }));
    const slides = [];
    for (let i = 0; i < count; i++) {
      slides.push({
        id: 'seed_' + i,
        role: i === 0 ? 'cover' : i === count - 1 ? 'end' : 'content',
        title: null,
        notes: '',
        background: { type: 'color', value: '#ffffff' },
        elements: [{
          id: 'seed_t' + i,
          type: 'text',
          text: '种子页 ' + (i + 1),
          x: 100,
          y: 100,
          w: 600,
          h: 80,
          rotation: 0,
          fontSize: 40,
          fontFamily: '"Microsoft YaHei", sans-serif',
          fontWeight: 700,
          italic: false,
          underline: false,
          color: '#18181b',
          align: 'left',
          valign: 'top',
          lineHeight: 1.3,
          letterSpacing: 0,
          opacity: 1
        }]
      });
    }
    localStorage.setItem('ppter.deck.v1', JSON.stringify({
      schemaVersion: 2,
      id: 'deck_m1',
      title: 'M1 测试文稿',
      createdAt: 1,
      updatedAt: Date.now() + 60000,
      theme: null,
      outline: null,
      slides: slides,
      current: 0
    }));
    localStorage.setItem('ppter.ai.config', JSON.stringify({
      baseUrl: 'http://127.0.0.1:9/v1',
      key: 'sk-M1-TEST-DO-NOT-LEAK',
      model: 'deepseek-flash',
      mode: 'api',
      webSearch: false
    }));
    localStorage.removeItem('ppter.ai.deck-memory.v1');
    localStorage.removeItem('ppter.ai.chat.v1');
  }, pages || 1);
  await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForFunction(function () { return window.__PPTER_READY__ === true; }, { timeout: 15000 });
  await page.evaluate(installMock);
}

/** 切到整稿作用域 */
async function useDeckScope(page) {
  await page.evaluate(function () {
    const btn = document.querySelector('#aiScope .ai-scope-btn[data-scope="deck"]');
    if (btn) btn.click();
  });
}

/** 读取大纲 */
async function readOutline(page) {
  return page.evaluate(async function () {
    const stateMod = await import('/js/core/state.js');
    return stateMod.state.deck ? stateMod.state.deck.outline : null;
  });
}

/** 读取页面数据 */
async function readSlides(page) {
  return page.evaluate(async function () {
    const stateMod = await import('/js/core/state.js');
    return stateMod.state.slides.map(function (slide) {
      return {
        id: slide.id,
        role: slide.role,
        title: slide.title,
        elements: slide.elements.map(function (el) {
          return { id: el.id, type: el.type, text: el.text || '', x: el.x, y: el.y, w: el.w, h: el.h, fontSize: el.fontSize, color: el.color };
        })
      };
    });
  });
}

(async function main() {
  let browser = null;
  if (!EXE) {
    console.log('ERROR 未找到可用的 Chrome/Edge，请设置 CHROME_PATH');
    process.exitCode = 1;
    return;
  }
  try {
    browser = await puppeteer.launch({
      executablePath: EXE,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    page.on('dialog', function (dialog) { dialog.accept(); });
    const pageErrors = [];
    page.on('pageerror', function (e) { pageErrors.push(e.message); });

    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });

    // A. 纯模块
    mergeGroup('modules', await page.evaluate(moduleChecks));

    // B. 界面基础
    await resetDeck(page, 1);
    const uiBase = await page.evaluate(async function () {
      const deck = await import('/js/ui/deck-view.js');
      const pack = await import('/js/ui/outline-panel.js');
      const themePanel = await import('/js/ui/theme-panel.js');
      const stateMod = await import('/js/core/state.js');
      deck.setViewMode('deck');
      const view = document.querySelector('#deckView');
      const stage = document.querySelector('#stage');
      const grid = document.querySelector('#deckGrid');
      const cards = grid ? grid.querySelectorAll('.deck-card').length : -1;
      const overflow = grid ? grid.scrollWidth - grid.clientWidth : -1;
      const themeBefore = JSON.stringify(stateMod.state.deck.theme);
      document.querySelector('#btnTheme').click();
      const themeCards = document.querySelectorAll('#themeGrid .theme-card').length;
      const techCard = document.querySelector('#themeGrid .theme-card[data-theme-id="tech-dark"]');
      if (techCard) techCard.click();
      const themeAfter = stateMod.state.deck.theme.id;
      const snap = {
        visible: view ? !view.hidden : false,
        stageHidden: stage ? stage.style.display === 'none' : false,
        viewMode: stateMod.state.viewMode
      };
      deck.setViewMode('canvas');
      return {
        visible: snap.visible,
        stageHidden: snap.stageHidden,
        cards: cards,
        overflow: overflow,
        themeCards: themeCards,
        themeAA: document.querySelectorAll('#themeGrid .theme-aa').length,
        themeRadius: document.querySelectorAll('#themeGrid .theme-radius').length,
        themeAAVariants: (function () {
          const list = Array.prototype.map.call(document.querySelectorAll('#themeGrid .theme-aa'), function (node) {
            const cs = getComputedStyle(node);
            return cs.fontFamily + '|' + cs.fontSize + '|' + cs.color;
          });
          return new Set(list).size;
        })(),
        themeRadiusVariants: (function () {
          const list = Array.prototype.map.call(document.querySelectorAll('#themeGrid .theme-radius'), function (node) {
            const cs = getComputedStyle(node);
            return cs.borderRadius + '|' + cs.width + '|' + cs.backgroundColor;
          });
          return new Set(list).size;
        })(),
        themeOnBadge: document.querySelectorAll('#themeGrid .theme-card.on .theme-on-badge').length,
        themeHintVisible: (function () {
          const hint = document.querySelector('.theme-hint');
          const panel = document.querySelector('#themePanel');
          if (!hint || !panel) return false;
          const h = hint.getBoundingClientRect();
          const p = panel.getBoundingClientRect();
          return h.top >= p.top && h.bottom <= p.bottom && h.height > 0;
        })(),
        themeBodyOverflow: (function () {
          const body = document.querySelector('.theme-panel-body');
          return body ? body.scrollHeight - body.clientHeight : -1;
        })(),
        themeAfter: themeAfter,
        themeChanged: themeBefore !== JSON.stringify(stateMod.state.deck.theme),
        hasScope: !!document.querySelector('#aiScope .ai-scope-btn[data-scope="deck"]'),
        viewMode: snap.viewMode,
        pack: !!pack.renderOutlinePanel,
        themeHint: (document.querySelector('.theme-hint') || {}).textContent || ''
      };
    });
    check('[ui] 视图切换到整套后 Deck 容器可见', uiBase.visible && uiBase.stageHidden, uiBase);
    check('[ui] 单页 deck 渲染 1 张卡片且无横向溢出', uiBase.cards === 1 && uiBase.overflow <= 0, uiBase);
    check('[ui] 主题面板 8 张卡', uiBase.themeCards === 8, uiBase.themeCards);
    check('[ui] 主题卡含色带 / Aa / 圆角三要素并标记选中',
      uiBase.themeAA === 8 && uiBase.themeRadius === 8 && uiBase.themeOnBadge === 1, uiBase);
    check('[P1-5] 主题卡 Aa 与圆角块随主题变化',
      uiBase.themeAAVariants >= 6 && uiBase.themeRadiusVariants >= 6, uiBase);
    check('[ui] 主题提示首屏可见且参数区无滚动',
      uiBase.themeHintVisible && uiBase.themeBodyOverflow <= 0, uiBase);
    check('[ui] 点选主题写回 deck.theme', uiBase.themeAfter === 'tech-dark' && uiBase.themeChanged, uiBase);
    check('[ui] 主题提示仅作用于新页面', uiBase.themeHint.indexOf('新生成页面') >= 0, uiBase.themeHint);
    const crumb = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const deckNode = document.querySelector('#crumbDeck');
      const roleNode = document.querySelector('#crumbRole');
      const title = deckNode ? deckNode.textContent : '';
      if (roleNode) {
        roleNode.value = 'data';
        roleNode.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return {
        title: title,
        role: stateMod.state.slides[0].role,
        past: stateMod.state.history.past.length
      };
    });
    check('[ui] 单页视图显示 deck 标题且角色可改',
      crumb.title === 'M1 测试文稿' && crumb.role === 'data' && crumb.past >= 1, crumb);

    // P1-7 删除可撤销
    await resetDeck(page, 3);
    const undoDelete = await page.evaluate(async function () {
      const deck = await import('/js/ui/deck-view.js');
      const stateMod = await import('/js/core/state.js');
      deck.setViewMode('deck');
      const card = document.querySelector('#deckGrid .deck-card[data-index="1"]');
      const del = card ? card.querySelector('[data-deck-act="del"]') : null;
      if (del) del.click();
      const afterDelete = stateMod.state.slides.length;
      const toastNode = document.querySelector('.deck-undo');
      const hasUndo = !!toastNode && toastNode.textContent.indexOf('已删除第 2 页') >= 0;
      const undoBtn = toastNode ? toastNode.querySelector('button') : null;
      const btnRect = undoBtn ? undoBtn.getBoundingClientRect() : { width: 0, height: 0 };
      const btnStyle = undoBtn ? getComputedStyle(undoBtn) : { borderTopWidth: '0px', paddingLeft: '0px' };
      if (toastNode) toastNode.querySelector('button').click();
      await new Promise(function (resolve) { setTimeout(resolve, 120); });
      return {
        afterDelete: afterDelete,
        hasUndo: hasUndo,
        afterUndo: stateMod.state.slides.length,
        undoHit: Math.round(btnRect.width) + 'x' + Math.round(btnRect.height),
        undoBorder: btnStyle.borderTopWidth,
        undoPad: btnStyle.paddingLeft
      };
    });
    check('[P1-7] 删除整页后提供 5 秒撤销并可恢复',
      undoDelete.afterDelete === 2 && undoDelete.hasUndo && undoDelete.afterUndo === 3, undoDelete);
    check('[P1-7] 撤销按钮有真实点击区',
      parseInt(undoDelete.undoHit.split('x')[1], 10) >= 24 && parseFloat(undoDelete.undoBorder) >= 1 &&
      parseFloat(undoDelete.undoPad) >= 4, undoDelete);

    // C. 作用域胶囊
    const scopeState = await page.evaluate(function () {
      const btn = document.querySelector('#aiScope .ai-scope-btn[data-scope="deck"]');
      btn.click();
      return {
        checked: btn.getAttribute('aria-checked'),
        placeholder: document.querySelector('#aiInput').placeholder,
        sendText: document.querySelector('#btnAiSend').title
      };
    });
    check('[scope] 整稿胶囊可达且选中', scopeState.checked === 'true', scopeState);
    check('[scope] 整稿 placeholder 切换', scopeState.placeholder.indexOf('整套') >= 0 || scopeState.placeholder.indexOf('整套演示') >= 0, scopeState.placeholder);

    // D. 大纲生成 → 编辑 → 确认替换生成
    await resetDeck(page, 1);
    await page.evaluate(function () { window.scrollTo(0, 0); });
    await useDeckScope(page);
    await sendPrompt(page, '做一套 12 页的校园创赛路演，科技感');
    const outlineStage = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const card = document.querySelectorAll('.pipe-card');
      const last = card[card.length - 1];
      return {
        slides: stateMod.state.slides.length,
        items: stateMod.state.deck.outline ? stateMod.state.deck.outline.items.length : 0,
        pageCount: stateMod.state.deck.outline ? stateMod.state.deck.outline.pageCount : 0,
        roles: stateMod.state.deck.outline ? stateMod.state.deck.outline.items.map(function (i) { return i.role; }) : [],
        statuses: stateMod.state.deck.outline ? stateMod.state.deck.outline.items.map(function (i) { return i.status; }) : [],
        confirmVisible: !document.querySelector('#deckConfirm').hidden,
        confirmLine: document.querySelector('#deckConfirmLine').textContent,
        confirmCalls: document.querySelector('#deckConfirmCalls').textContent,
        confirmButton: document.querySelector('#btnDeckGenerate').textContent,
        outlineCount: document.querySelector('#outlineCount').textContent,
        badge: last ? last.querySelector('.pipe-badge').textContent : '',
        privacy: last && last.querySelector('.pipe-privacy') ? last.querySelector('.pipe-privacy').textContent : '',
        tab: document.querySelector('#aiTabs .ai-tab.on').dataset.aiTab,
        outlineCards: document.querySelectorAll('.outline-card').length,
        log: (window.__m1log || []).map(function (i) { return i.type; })
      };
    });
    check('[outline] 生成 12 页大纲且未改文稿', outlineStage.items === 12 && outlineStage.slides === 1, outlineStage);
    check('[outline] pageCount 与 items 一致', outlineStage.pageCount === 12, outlineStage.pageCount);
    check('[outline] 角色覆盖至少 5 类', new Set(outlineStage.roles).size >= 5, outlineStage.roles);
    check('[outline] 生成后状态均为 planned', outlineStage.statuses.every(function (s) { return s === 'planned'; }), outlineStage.statuses);
    check('[outline] 自动切到大纲标签并渲染卡片',
      outlineStage.tab === 'outline' && outlineStage.outlineCards === 12, outlineStage);
    check('[outline] 确认条写明结果页数与调用数',
      outlineStage.confirmVisible && outlineStage.confirmLine.indexOf('将生成 12 页') >= 0 &&
      outlineStage.confirmLine.indexOf('共 13 页') >= 0 && outlineStage.confirmCalls.indexOf('26 次') >= 0 &&
      outlineStage.confirmCalls.indexOf('意图') >= 0,
      { line: outlineStage.confirmLine, calls: outlineStage.confirmCalls });
    check('[outline] 大纲头统一为「大纲 N 页」', outlineStage.outlineCount.indexOf('大纲 12 页') >= 0, outlineStage.outlineCount);
    const replaced = await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="replace"]').click();
      return {
        line: document.querySelector('#deckConfirmLine').textContent,
        hint: document.querySelector('#deckReplaceHint').textContent,
        button: document.querySelector('#btnDeckGenerate').textContent
      };
    });
    check('[outline] 替换写明删除页数且主按钮改文案',
      replaced.line.indexOf('替换现有 1 页') >= 0 && replaced.hint.indexOf('删除现有 1 页') >= 0 &&
      replaced.button === '替换并生成', replaced);
    await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="append"]').click();
    });
    check('[outline] 预算是 1 次大纲 + 2×12 页', outlineStage.log.filter(function (t) { return t === 'outline'; }).length === 1 &&
      outlineStage.log.filter(function (t) { return t === 'layout'; }).length === 0, outlineStage.log);
    check('[outline] 发送范围摘要刷新为整稿 12 页',
      outlineStage.privacy.indexOf('整稿 12 页') >= 0 && outlineStage.privacy.indexOf('不含图片像素') >= 0,
      outlineStage.privacy);

    // 编辑：删除第 7 页、首张后新增、改标题、改要点、换序
    const edited = await page.evaluate(async function () {
      const pack = await import('/js/ui/outline-panel.js');
      const stateMod = await import('/js/core/state.js');
      const cards = document.querySelectorAll('.outline-card');
      cards[6].querySelector('[data-outline-act="del"]').click();
      const afterDelete = document.querySelectorAll('.outline-card');
      afterDelete[0].querySelector('[data-outline-act="add"]').click();
      const titleInput = document.querySelectorAll('.outline-card')[1].querySelector('.outline-card-title');
      titleInput.value = '改过的标题：路演亮点';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      // 第 2 页给足真实内容：D4 会拒稿只有「待补充」的占位页
      const page2Points = document.querySelectorAll('.outline-card')[1].querySelector('.outline-points');
      page2Points.value = '空转严重：试点校夜间设备空转率高达 87%，单间实验室日均浪费 11.3 小时。\n' +
        '成本可控：自研采集终端单价 380 元，较进口方案下降约八成，安装无需断电改造。\n' +
        '验证有效：两校试点电费下降 23.6%，设备在线率 99.2%，已签 3 份采购意向。';
      page2Points.dispatchEvent(new Event('input', { bubbles: true }));
      const points = document.querySelectorAll('.outline-card')[2].querySelector('.outline-points');
      points.value = '改过的要点一\n改过的要点二\n改过的要点三';
      points.dispatchEvent(new Event('input', { bubbles: true }));
      titleInput.value = '超长标题用于验证字数计数位置与警示配色'.repeat(3).slice(0, 56);
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      const counter = document.querySelectorAll('.outline-card')[1].querySelector('.outline-title-count');
      const counterStyle = getComputedStyle(counter);
      const counterBox = counter.getBoundingClientRect();
      const titleBox = titleInput.getBoundingClientRect();
      const counterInfo = {
        warn: counter.classList.contains('is-warn'),
        position: counterStyle.position,
        color: counterStyle.color,
        inside: counterBox.right <= titleBox.right + 1 && counterBox.bottom <= titleBox.bottom + 1
      };
      titleInput.value = '改过的标题：路演亮点';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(function (resolve) { setTimeout(resolve, 700); });
      pack.moveOutlineItem(3, 4);
      const items = stateMod.state.deck.outline.items;
      return {
        length: items.length,
        titles: items.map(function (i) { return i.title; }),
        points: items[2].points,
        pageCount: stateMod.state.deck.outline.pageCount,
        ids: items.map(function (i) { return i.id; }),
        counter: counterInfo
      };
    });
    check('[outline] 删页 + 加页后仍为 12 页', edited.length === 12 && edited.pageCount === 12, edited);
    check('[outline] 改标题 / 改要点写回大纲',
      edited.titles[1] === '改过的标题：路演亮点' &&
      edited.points.join('|') === '改过的要点一|改过的要点二|改过的要点三', edited);
    check('[outline] 换序后 id 重新编号',
      edited.ids.join(',') === edited.ids.map(function (v, i) { return 'oi_' + (i + 1); }).join(','), edited.ids);
    check('[P1-6] 字数计数在标题内右下角，超长时警示',
      edited.counter.position === 'absolute' && edited.counter.warn && edited.counter.inside &&
      edited.counter.color === 'rgb(185, 28, 28)', edited.counter);

    const outlineLayout = await page.evaluate(async function () {
      const card = document.querySelectorAll('.outline-card')[2];
      const title = card.querySelector('.outline-card-title');
      const points = card.querySelector('.outline-points');
      title.value = '面向校园创赛路演的全流程内容生成与视觉统一方案说明页用于验证两行标题与字数提示的完整展示';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      points.value = ['要点一', '要点二', '要点三', '要点四', '要点五'].join('\n');
      points.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(function (resolve) { setTimeout(resolve, 80); });
      return {
        headerTag: document.querySelector('.outline-head .outline-title').tagName,
        headerHeight: document.querySelector('.outline-head .outline-title').getBoundingClientRect().height,
        titleTag: title.tagName,
        titleCount: card.querySelector('.outline-title-count').textContent,
        titleClient: title.clientHeight,
        titleScroll: title.scrollHeight,
        pointsClient: points.clientHeight,
        pointsScroll: points.scrollHeight
      };
    });
    check('[P0-1] 大纲表头不再被渲染成输入框',
      outlineLayout.headerTag === 'SPAN' && outlineLayout.headerHeight < 24 &&
      outlineLayout.titleTag === 'TEXTAREA', outlineLayout);
    check('[P0-2] 5 条要点完整可见无半行裁切',
      outlineLayout.pointsClient >= outlineLayout.pointsScroll - 1, outlineLayout);
    check('[P1-6] 长标题为 2 行自适应并显示字数',
      outlineLayout.titleCount === '44/60' && outlineLayout.titleClient > 30 && outlineLayout.titleClient <= 50,
      outlineLayout);

    // 预置 deck 记忆，并在生成前切到科技深色主题
    await page.evaluate(function () {
      document.querySelector('#btnTheme').click();
      const card = document.querySelector('#themeGrid .theme-card[data-theme-id="tech-dark"]');
      if (card) card.click();
      const close = document.querySelector('#themeClose');
      if (close) close.click();
    });
    const preSnapshot = await docSnapshot(page);
    const historyBefore = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const memory = await import('/js/ai/deck-memory.js');
      memory.saveDeckMemory('deck_m1', { terms: ['创赛'], rejectedStyles: ['卡通'] });
      return stateMod.state.history.past.length;
    });
    await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="replace"]').click();
      document.querySelector('#btnDeckGenerate').click();
    });
    await waitCardDone(page);
    const genResult = await page.evaluate(async function () {      const stateMod = await import('/js/core/state.js');
      const planner = await import('/js/ai/deck-planner.js');
      const themes = await import('/js/deck/themes.js');
      const state = stateMod.state;
      const deckView = await import('/js/ui/deck-view.js');
      deckView.renderDeckView();
      const outline = state.deck.outline;
      const theme = themes.normalizeTheme(state.deck.theme);
      const tasks = planner.buildPageTasks(outline, theme);
      const scale = planner.themeScale(theme);
      const pages = state.slides.map(function (slide, index) {
        const texts = slide.elements.filter(function (el) { return el.type === 'text'; });
        const title = texts.slice().sort(function (a, b) { return b.fontSize - a.fontSize; })[0];
        return {
          index: index,
          id: slide.id,
          role: slide.role,
          text: texts.map(function (el) { return el.text; }).join('\n'),
          elements: slide.elements.length,
          fullImage: slide.elements.some(function (el) { return el.type === 'image' && el.w >= 0.9 * 1280 && el.h >= 0.9 * 720; }),
          titleAnchor: title ? { x: title.x, y: title.y } : null,
          fontSizes: texts.map(function (el) { return el.fontSize; }),
          fonts: texts.map(function (el) { return el.fontFamily; }),
          skeleton: tasks[index] ? tasks[index].skeleton.id : ''
        };
      });
      return {
        count: state.slides.length,
        pages: pages,
        roles: state.slides.map(function (s) { return s.role; }),
        scale: scale,
        themeFont: theme.fontFamily,
        items: outline.items.map(function (i) { return { title: i.title, points: i.points, status: i.status, slideId: i.slideId }; }),
        historyPast: state.history.past.length,
        cardText: (function () {
          const cards = document.querySelectorAll('.pipe-card');
          return cards[cards.length - 1] ? cards[cards.length - 1].textContent : '';
        })(),
        okMarks: document.querySelectorAll('#deckGrid .deck-ok').length,
        appliedLabels: (document.querySelector('#deckGrid').textContent.match(/已应用/g) || []).length,
        segments: (function () {
          const bar = document.querySelectorAll('.pipe-summary-bar');
          const last = bar[bar.length - 1];
          if (!last) return { total: 0, done: 0, failed: 0 };
          return {
            total: last.querySelectorAll('.pipe-seg').length,
            done: last.querySelectorAll('.pipe-seg.is-done').length,
            failed: last.querySelectorAll('.pipe-seg.is-failed').length
          };
        })(),
        summaryText: (function () {
          const nodes = document.querySelectorAll('.pipe-summary-text');
          return nodes.length ? nodes[nodes.length - 1].textContent : '';
        })(),
        stopHidden: (function () {
          const nodes = document.querySelectorAll('.pipe-stop');
          return nodes.length ? nodes[nodes.length - 1].hidden : false;
        })(),
        log: (window.__m1log || []),
        memory: await (await import('/js/ai/deck-memory.js')).loadDeckMemory(state.deck.id)
      };
    });
    check('[gen] 替换模式生成 12 页', genResult.count === 12, genResult.count);
    check('[gen] 角色覆盖 cover/agenda/section/content/end',
      ['cover', 'agenda', 'section', 'content', 'end'].every(function (role) { return genResult.roles.indexOf(role) >= 0; }),
      genResult.roles);
    check('[gen] 每页元素 ≥3 且无整页图片',
      genResult.pages.every(function (p) { return p.elements >= 3 && !p.fullImage; }),
      genResult.pages.map(function (p) { return { i: p.index, n: p.elements, img: p.fullImage }; }));
    check('[gen] 页面顺序与大纲一致',
      genResult.items.every(function (item, index) {
        // 版式族按页序落位：大纲项回填的 slideId 必须与对应页 id 一致
        return genResult.pages[index] && genResult.pages[index].id === item.slideId;
      }), genResult.items.map(function (i) { return i.slideId; }));
    check('[gen] 修改后的要点进入对应页',
      genResult.items[2].points.every(function (point) { return genResult.pages[2].text.indexOf(point) >= 0; }),
      { points: genResult.items[2].points, text: genResult.pages[2].text });
    check('[gen] 删掉的大纲页不出现',
      genResult.items.every(function (item) { return item.title.indexOf('第 7 页') !== 0; }) &&
      genResult.pages.every(function (p) { return p.text.indexOf('第 7 页数据主题') < 0; }),
      genResult.pages.map(function (p) { return p.text.slice(0, 30); }));
    check('[gen] 字号 100% 来自主题 8 档字阶',
      genResult.pages.every(function (p) {
        return p.fontSizes.every(function (size) { return genResult.scale.indexOf(size) >= 0; });
      }), genResult.pages.map(function (p) { return p.fontSizes; }));
    check('[gen] 每页至少 3 档字号（跨度 ≥2.5）',
      genResult.pages.every(function (p) {
        const sizes = Array.from(new Set(p.fontSizes)).sort(function (a, b) { return b - a; });
        return sizes.length >= 3 && sizes[0] / sizes[sizes.length - 1] >= 2.5;
      }), genResult.pages.map(function (p) { return Array.from(new Set(p.fontSizes)); }));
    check('[gen] 版式族同族 ≤2 且不连续',
      (function () {
        const list = genResult.pages.map(function (p) { return p.skeleton; });
        const contentCount = genResult.pages.filter(function (p) { return p.role === 'content'; }).length;
        const cap = Math.max(2, Math.ceil(contentCount / 3));
        const counts = {};
        list.forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
        return list.every(function (id, index) { return index === 0 || id !== list[index - 1]; }) &&
          Object.keys(counts).every(function (key) {
            return counts[key] <= (['L07', 'L08', 'L09'].indexOf(key) >= 0 ? cap : 2);
          });
      })(), genResult.pages.map(function (p) { return p.skeleton; }));
    check('[gen] 内容页至少三种构图',
      new Set(genResult.pages.filter(function (p) { return p.role === 'content'; })
        .map(function (p) { return p.skeleton; })).size >= 3,
      genResult.pages.filter(function (p) { return p.role === 'content'; }).map(function (p) { return p.skeleton; }));
    check('[gen] 字体全部来自主题白名单',
      genResult.pages.every(function (p) {
        return p.fonts.every(function (font) { return font === genResult.themeFont; });
      }), genResult.pages.map(function (p) { return p.fonts; }));
    check('[gen] 同角色同骨架标题锚点一致', (function () {
      const map = {};
      let ok = true;
      genResult.pages.forEach(function (p) {
        if (!p.titleAnchor) { ok = false; return; }
        const key = p.role + '|' + p.skeleton;
        if (!map[key]) map[key] = p.titleAnchor;
        else if (Math.abs(map[key].x - p.titleAnchor.x) > 2 || Math.abs(map[key].y - p.titleAnchor.y) > 2) ok = false;
      });
      return ok;
    })(), genResult.pages.map(function (p) { return { role: p.role, sk: p.skeleton, a: p.titleAnchor }; }));
    check('[gen] 大纲回填 slideId 与状态',
      genResult.items.every(function (item) { return item.status === 'generated' && !!item.slideId; }), genResult.items);
    check('[gen] 生成只增加 1 个撤销节点', genResult.historyPast - historyBefore === 1,
      { before: historyBefore, after: genResult.historyPast });
    check('[gen] deck 记忆注入到排版提示词',
      genResult.log.some(function (item) { return item.type === 'layout' && item.system.indexOf('术语表：创赛') >= 0; }),
      genResult.log.filter(function (i) { return i.type === 'layout'; }).length);
    check('[gen] 任务卡按页分组并显示 N/12',
      genResult.cardText.indexOf('第 12/12 页') >= 0 && genResult.cardText.indexOf('已生成') >= 0,
      genResult.cardText.slice(0, 200));
    check('[gen] 任务卡不含假 Key', genResult.cardText.indexOf(FAKE_KEY) < 0);
    check('[P1-3] 分段进度条 12 段且全部完成',
      genResult.segments.total === 12 && genResult.segments.done === 12 && genResult.segments.failed === 0,
      genResult.segments);
    check('[P1-1] 成功页只显示对勾不显示绿色状态字',
      genResult.okMarks === 12 && genResult.appliedLabels === 0, { ok: genResult.okMarks, labels: genResult.appliedLabels });
    check('[P1-3] 生成结束汇总为已完成 12/12 且停止入口收起',
      genResult.summaryText.indexOf('已完成 12 / 12') >= 0 && genResult.stopHidden === true,
      { summary: genResult.summaryText, stopHidden: genResult.stopHidden });

    // E. 一次撤销 / 重做
    const undoCheck = await page.evaluate(async function (before) {
      const history = await import('/js/core/history.js');
      const stateMod = await import('/js/core/state.js');
      history.undo();
      const afterUndo = JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current });
      history.redo();
      return {
        equal: afterUndo === before,
        pagesAfterRedo: stateMod.state.slides.length,
        past: stateMod.state.history.past.length
      };
    }, preSnapshot);
    check('[undo] 一次撤销回到生成前（含 deck 元数据）', undoCheck.equal, undoCheck);
    check('[undo] 重做恢复 12 页', undoCheck.pagesAfterRedo === 12, undoCheck);

    // F. 持久化
    const persisted = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      io.saveToStorage(true);
      const raw = JSON.parse(localStorage.getItem('ppter.deck.v1'));
      return {
        schemaVersion: raw.schemaVersion,
        items: raw.outline ? raw.outline.items.length : 0,
        theme: raw.theme ? raw.theme.id : '',
        generated: raw.outline ? raw.outline.items.filter(function (i) { return i.status === 'generated'; }).length : 0
      };
    });
    check('[persist] 保存后 schemaVersion 仍为 2', persisted.schemaVersion === 2, persisted);
    check('[persist] 保存后大纲 12 项全部 generated', persisted.items === 12 && persisted.generated === 12, persisted);
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    const restored = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        items: stateMod.state.deck && stateMod.state.deck.outline ? stateMod.state.deck.outline.items.length : 0,
        theme: stateMod.state.deck ? stateMod.state.deck.theme.id : '',
        slides: stateMod.state.slides.length,
        schemaVersion: stateMod.state.deck ? stateMod.state.deck.schemaVersion : 0
      };
    });
    check('[persist] 刷新后恢复大纲与主题',
      restored.items === 12 && restored.theme === 'tech-dark' && restored.slides === 12 && restored.schemaVersion === 2,
      restored);

    // F2. D11：防抖窗口内（<900ms）刷新也要保住刚改的大纲
    await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const history = await import('/js/core/history.js');
      stateMod.state.deck.outline = {
        pageCount: 6,
        items: [1, 2, 3, 4, 5, 6].map(function (n) {
          return { id: 'draft_' + n, role: n === 1 ? 'cover' : (n === 6 ? 'end' : 'content'), title: '草稿页 ' + n, points: ['要点'], status: 'planned' };
        })
      };
      history.commit();
    });
    // 不等待 900ms 防抖，立即刷新
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    const draftRestored = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const outline = stateMod.state.deck ? stateMod.state.deck.outline : null;
      return {
        items: outline && outline.items ? outline.items.length : 0,
        titles: outline && outline.items ? outline.items.map(function (i) { return i.title; }) : []
      };
    });
    check('[persist] 防抖窗口内刷新不丢大纲（D11）',
      draftRestored.items === 6 && draftRestored.titles[0] === '草稿页 1', draftRestored);

    // G. 失败隔离与单页重试
    await resetDeck(page, 1);
    await page.evaluate(function () { window.__ppterFailPage = 5; });
    await useDeckScope(page);
    await sendPrompt(page, '做一套 12 页的校园创赛路演');
    await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="append"]').click();
      document.querySelector('#btnDeckGenerate').click();
    });
    await waitCardDone(page);
    const failResult = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const state = stateMod.state;
      const items = state.deck.outline.items;
      const cards = document.querySelectorAll('.pipe-card');
      const last = cards[cards.length - 1];
      const failedCard = document.querySelector('.deck-card.is-failed');
      const normalCard = document.querySelector('.deck-card:not(.is-failed)');
      const bar = document.querySelectorAll('.pipe-summary-bar');
      const lastBar = bar[bar.length - 1];
      return {
        slides: state.slides.length,
        statuses: items.map(function (i) { return i.status; }),
        failedTitle: items[4].title,
        hasFailedText: state.slides.some(function (slide) {
          return slide.elements.some(function (el) { return el.type === 'text' && String(el.text).indexOf(items[4].title) >= 0; });
        }),
        summary: last ? last.textContent : '',
        failedCards: document.querySelectorAll('.deck-card.is-failed').length,
        retryButtons: document.querySelectorAll('.deck-card.is-failed [data-deck-act="retry"]').length,
        reason: (document.querySelector('.deck-card.is-failed .deck-reason') || {}).textContent || '',
        itemError: items[4].error || '',
        failedReasons: Array.prototype.map.call(document.querySelectorAll('.deck-card.is-failed .deck-reason'), function (node) {
          return node.textContent;
        }),
        failedItemErrors: items.filter(function (item) { return item.status === 'failed'; }).map(function (item) {
          return item.error;
        }),
        reasonColor: failedCard ? getComputedStyle(failedCard.querySelector('.deck-reason')).color : '',
        failedHeight: failedCard ? Math.round(failedCard.getBoundingClientRect().height) : 0,
        normalHeight: normalCard ? Math.round(normalCard.getBoundingClientRect().height) : 0,
        deckCount: (document.querySelector('#deckCount') || {}).textContent || '',
        thumbFailed: document.querySelectorAll('.thumb-item.is-failed').length,
        thumbFailedText: (document.querySelector('.thumb-item.is-failed') || {}).textContent || '',
        failedTag: (document.querySelector('.deck-card.is-failed .deck-fail-tag') || {}).textContent || '',
        failedPageNo: (document.querySelector('.deck-card.is-failed .deck-no') || {}).textContent || '',
        failedRole: (document.querySelector('.deck-card.is-failed .role-badge') || {}).textContent || '',
        failedName: (document.querySelector('.deck-card.is-failed .deck-name') || {}).textContent || '',
        failInsideThumb: !!document.querySelector('.deck-card.is-failed .deck-thumb .deck-fail'),
        metaClear: (function () {
          const card = document.querySelector('.deck-card.is-failed');
          if (!card) return false;
          const meta = card.querySelector('.deck-meta');
          const bar = card.querySelector('.deck-fail');
          if (!meta || !bar) return false;
          return meta.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom - 1;
        })(),
        failedGridIndex: (function () {
          const grid = document.querySelector('#deckGrid');
          const card = grid ? grid.querySelector('.deck-card.is-failed') : null;
          return card ? Array.prototype.indexOf.call(grid.children, card) : -1;
        })(),
        railFailedIndex: (function () {
          const list = document.querySelector('#slideList');
          const item = list ? list.querySelector('.thumb-item.is-failed') : null;
          return item ? Array.prototype.indexOf.call(list.children, item) : -1;
        })(),
        runningSteps: document.querySelectorAll('.pipe-page.error .pipe-step.running').length,
        segments: lastBar ? {
          total: lastBar.querySelectorAll('.pipe-seg').length,
          done: lastBar.querySelectorAll('.pipe-seg.is-done').length,
          failed: lastBar.querySelectorAll('.pipe-seg.is-failed').length
        } : { total: 0, done: 0, failed: 0 },
        deckStatus: state.deckRun.statuses
      };
    });
    check('[fail] 11 页成功、1 页失败且失败页不进入文档',
      failResult.slides === 12 && failResult.statuses.filter(function (s) { return s === 'failed'; }).length === 1 && !failResult.hasFailedText,
      { slides: failResult.slides, statuses: failResult.statuses });
    check('[fail] 汇总列出失败数量', failResult.summary.indexOf('失败 1 页') >= 0, failResult.summary.slice(-200));
    check('[fail] Deck 视图标记失败并给重试入口',
      failResult.failedCards >= 1 && failResult.retryButtons >= 1, failResult);
    check('[P1-2] 失败卡含原因与常驻重试',
      failResult.reason.length > 0 && failResult.reason !== '生成失败' &&
      failResult.reason.indexOf(failResult.itemError) >= 0 && failResult.retryButtons >= 1,
      { reason: failResult.reason, itemError: failResult.itemError, reasons: failResult.failedReasons, errors: failResult.failedItemErrors });
    check('[P1-8] Deck 头口径为「计划 12 页 · 1 页失败」',
      failResult.deckCount.indexOf('12 页') >= 0 && failResult.deckCount.indexOf('1 页失败') >= 0, failResult.deckCount);
    check('[P1-8] 左栏出现失败页占位标识',
      failResult.thumbFailed === 1 && failResult.thumbFailedText.indexOf('第 5 页失败') >= 0,
      { count: failResult.thumbFailed, text: failResult.thumbFailedText });
    check('[P1-2] 失败原因对比度配色为 #b91c1c',
      failResult.reasonColor === 'rgb(185, 28, 28)', failResult.reasonColor);
    check('[N-8] 失败占位卡标注页码与状态',
      failResult.failedTag.indexOf('第 5 页 · 失败') >= 0 && failResult.failedPageNo === '05',
      { tag: failResult.failedTag, pageNo: failResult.failedPageNo });
    check('[N-8] 失败卡保留角色徽章与标题且不被原因条遮挡',
      failResult.failedRole.length > 0 && failResult.failedName.length > 0 &&
      failResult.failInsideThumb && failResult.metaClear,
      { role: failResult.failedRole, name: failResult.failedName, inThumb: failResult.failInsideThumb, clear: failResult.metaClear });
    check('[N-8] 网格与左栏失败页位置一致',
      failResult.failedGridIndex >= 0 && failResult.failedGridIndex === failResult.railFailedIndex,
      { grid: failResult.failedGridIndex, rail: failResult.railFailedIndex });
    check('[P3] 失败页不残留「进行中」步骤', failResult.runningSteps === 0, failResult.runningSteps);
    check('[P1-2] 失败卡不再撑高整行（与普通卡等高）',
      Math.abs(failResult.failedHeight - failResult.normalHeight) <= 2,
      { failed: failResult.failedHeight, normal: failResult.normalHeight });
    check('[P1-3] 失败任务分段条 11 完成 / 1 失败',
      failResult.segments.total === 12 && failResult.segments.done === 11 && failResult.segments.failed === 1,
      failResult.segments);

    await page.evaluate(function () { window.__ppterFailPage = 0; });
    await page.evaluate(function () {
      const btn = document.querySelector('.deck-card.is-failed [data-deck-act="retry"]');
      if (btn) btn.click();
    });
    await waitCardDone(page);
    const retryResult = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const items = stateMod.state.deck.outline.items;
      return {
        slides: stateMod.state.slides.length,
        status: items[4].status,
        slideId: items[4].slideId,
        hasText: stateMod.state.slides.some(function (slide) {
          return slide.elements.some(function (el) { return el.type === 'text' && String(el.text).indexOf(items[4].title) >= 0; });
        }),
        failedCards: document.querySelectorAll('.deck-card.is-failed').length,
        thumbFailed: document.querySelectorAll('.thumb-item.is-failed').length
      };
    });
    check('[retry] 单页重试只新增 1 页', retryResult.slides === 13, retryResult);
    check('[retry] 失败页回填 slideId 且进入文档',
      retryResult.status === 'generated' && !!retryResult.slideId && retryResult.hasText, retryResult);
    check('[retry] 重试后失败卡片与左栏占位同步清除',
      retryResult.failedCards === 0 && retryResult.thumbFailed === 0, retryResult);

    // G2. 连续空响应：3 次后触发兜底，仍失败则隔离并写清原因
    await resetDeck(page, 1);
    await page.evaluate(function () { window.__ppterEmptyPage = 4; });
    await useDeckScope(page);
    await sendPrompt(page, '做一套 6 页的课程汇报');
    await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="append"]').click();
      document.querySelector('#btnDeckGenerate').click();
    });
    await waitCardDone(page);
    const emptyResult = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const state = stateMod.state;
      const item = state.deck.outline.items[3];
      const cards = document.querySelectorAll('.pipe-card');
      const last = cards[cards.length - 1];
      const layouts = (window.__m1log || []).filter(function (entry) {
        if (entry.type !== 'layout') return false;
        try {
          const at = entry.user.lastIndexOf('当前页（JSON）：');
          const ctx = JSON.parse(entry.user.slice(at + '当前页（JSON）：'.length).trim());
          return Number(ctx.page) === 4;
        } catch (err) {
          return false;
        }
      }).length;
      return {
        status: item.status,
        error: item.error || '',
        badge: last ? last.querySelector('.pipe-badge').textContent.trim() : '',
        cardText: last ? last.textContent.replace(/\s+/g, ' ') : '',
        layouts: layouts,
        slides: state.slides.length
      };
    });
    check('[fallback] 连续 3 次空响应后触发兜底重试并写清失败原因',
      emptyResult.status === 'failed' &&
      emptyResult.cardText.indexOf('空响应兜底') >= 0 &&
      emptyResult.error.indexOf('连续 3 次空响应') >= 0 &&
      emptyResult.error.indexOf('兜底重试仍失败') >= 0 &&
      emptyResult.layouts === 4, emptyResult);
    await page.evaluate(function () { window.__ppterEmptyPage = 0; });

    // H. 作用域安全
    await resetDeck(page, 1);
    await page.evaluate(function () {
      document.querySelector('#aiScope .ai-scope-btn[data-scope="page"]').click();
    });
    const beforeScope = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return stateMod.state.slides.length + ':' + JSON.stringify(stateMod.state.deck.outline);
    });
    await sendPrompt(page, '把这一页标题放大');
    const pageScope = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return { slides: stateMod.state.slides.length, outline: JSON.stringify(stateMod.state.deck.outline) };
    });
    check('[scope] 本页作用域不新增 / 删除页', pageScope.slides === 1, pageScope);

    await useDeckScope(page);
    const beforeRestyle = await docSnapshot(page);
    await sendPrompt(page, '把整稿统一成科技感');
    const restyle = await page.evaluate(async function () {
      const cards = document.querySelectorAll('.pipe-card');
      const last = cards[cards.length - 1];
      const stateMod = await import('/js/core/state.js');
      return {
        text: last ? last.textContent : '',
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    check('[scope] 整稿美化提示 M2 且文档不变',
      restyle.text.indexOf('2.0-M2') >= 0 && restyle.doc === beforeRestyle, restyle.text.slice(0, 200));

    // I. 30 卡 Deck 视图与宽度
    const dense = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const deckView = await import('/js/ui/deck-view.js');
      const base = stateMod.state.slides[0];
      const list = [];
      for (let i = 0; i < 30; i++) {
        list.push({
          id: 'dense_' + i,
          role: ['cover', 'agenda', 'section', 'content', 'data', 'end'][i % 6],
          title: '第 ' + (i + 1) + ' 页',
          notes: '',
          background: { type: 'color', value: '#ffffff' },
          elements: JSON.parse(JSON.stringify(base.elements))
        });
      }
      stateMod.state.slides = list;
      stateMod.state.current = 0;
      stateMod.state.deck.outline = null;
      deckView.setViewMode('deck');
      const start = performance.now();
      deckView.renderDeckView();
      const cost = performance.now() - start;
      const grid = document.querySelector('#deckGrid');
      const cards = grid.querySelectorAll('.deck-card');
      let firstScreen = 0;
      cards.forEach(function (card) {
        if (card.getBoundingClientRect().top < window.innerHeight) firstScreen += 1;
      });
      const overflow = grid.scrollWidth - grid.clientWidth;
      cards[1].click();
      await new Promise(function (resolve) { setTimeout(resolve, 60); });
      return {
        cards: cards.length,
        cost: cost,
        firstScreen: firstScreen,
        overflow: overflow,
        viewMode: stateMod.state.viewMode,
        current: stateMod.state.current,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth
      };
    });
    check('[dense] 30 张卡片全部渲染且首屏 ≥8 张', dense.cards === 30 && dense.firstScreen >= 8, dense);
    check('[dense] 渲染耗时 ≤300ms', dense.cost <= 300, dense.cost);
    check('[dense] 网格与页面均无横向溢出', dense.overflow <= 0 && dense.docOverflow <= 0, dense);
    check('[dense] 点击卡片进入单页并定位', dense.viewMode === 'canvas' && dense.current === 1, dense);

    await page.setViewport({ width: 1440, height: 900 });
    const wide = await page.evaluate(async function () {
      const deckView = await import('/js/ui/deck-view.js');
      deckView.setViewMode('deck');
      return {
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        gridOverflow: (function () {
          const grid = document.querySelector('#deckGrid');
          return grid ? grid.scrollWidth - grid.clientWidth : -1;
        })()
      };
    });
    check('[wide] 1440 宽无横向滚动', wide.docOverflow <= 0 && wide.gridOverflow <= 0, wide);
    await page.setViewport({ width: 1280, height: 800 });

    // J. 6 页边界
    await resetDeck(page, 1);
    await useDeckScope(page);
    await sendPrompt(page, '做一套 6 页的课程汇报');
    await page.evaluate(function () {
      document.querySelector('input[name="deckMode"][value="replace"]').click();
      document.querySelector('#btnDeckGenerate').click();
    });
    await waitCardDone(page);
    const six = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return { slides: stateMod.state.slides.length, items: stateMod.state.deck.outline.items.length };
    });
    check('[boundary] 6 页可生成', six.slides === 6 && six.items === 6, six);

    // K. P1-3 长任务滚动到底部时，当前生成页页头仍可见且进度条分段
    const sticky = await page.evaluate(async function () {
      const cardMod = await import('/js/ai/card.js');
      const log = document.querySelector('#aiScroll');
      const messages = document.querySelector('#aiMessages');
      messages.innerHTML = '';
      const card = cardMod.createAgentCard();
      for (let i = 1; i <= 8; i++) {
        card.beginPage(i, 12, '内容');
        const st = card.beginStep('排版 Agent', '填充第 ' + i + ' 页');
        st.done('第 ' + i + ' 页完成');
        card.endPage('done');
      }
      card.beginPage(9, 12, '数据');
      for (let k = 0; k < 6; k++) {
        const st = card.beginStep('排版 Agent', '第 9 页步骤 ' + k);
        st.run('正在生成第 9 页要点 ' + k + '：' + new Array(24).join('内容占位 '));
      }
      log.scrollTop = log.scrollHeight;
      await new Promise(function (resolve) { setTimeout(resolve, 90); });
      const head = document.querySelector('.pipe-page.on .pipe-page-head');
      const logRect = log.getBoundingClientRect();
      const headRect = head ? head.getBoundingClientRect() : null;
      return {
        position: head ? getComputedStyle(head).position : '',
        headTop: headRect ? Math.round(headRect.top) : -1,
        headBottom: headRect ? Math.round(headRect.bottom) : -1,
        logTop: Math.round(logRect.top),
        logBottom: Math.round(logRect.bottom),
        scrollTop: Math.round(log.scrollTop),
        visible: !!headRect && headRect.top >= logRect.top - 1 && headRect.bottom <= logRect.bottom,
        howManyVisible: document.querySelectorAll('.pipe-page.on .pipe-page-head').length,
        segments: document.querySelectorAll('.pipe-summary-bar .pipe-seg').length,
        text: head ? head.textContent.replace(/\s+/g, ' ').trim() : ''
      };
    });
    check('[P1-3] 滚动到底部时当前页头仍可见',
      sticky.position === 'sticky' && sticky.visible && sticky.howManyVisible === 1 &&
      sticky.text.indexOf('第 9/12 页') >= 0, sticky);
    check('[P1-3] 进度条按页数分段（12 段）', sticky.segments === 12, sticky);

    // L. P2 数据可靠性：图片体积、自动保存失败、重复页 id
    const imgGuard = await page.evaluate(async function () {
      const els = await import('/js/render/elements.js');
      const stateMod = await import('/js/core/state.js');
      const before = stateMod.state.slides[0].elements.length;
      const big = new File([new Uint8Array(2 * 1024 * 1024 + 16)], 'big.png', { type: 'image/png' });
      els.insertImageFile(big);
      await new Promise(function (resolve) { setTimeout(resolve, 120); });
      const toastText = Array.prototype.map.call(document.querySelectorAll('.toast'), function (n) { return n.textContent; }).join('|');
      return { before: before, after: stateMod.state.slides[0].elements.length, toastText: toastText };
    });
    check('[P2] 超限图片被拒绝并提示上限',
      imgGuard.after === imgGuard.before && imgGuard.toastText.indexOf('上限') >= 0, imgGuard);

    const saveGuard = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const stateMod = await import('/js/core/state.js');
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
      window.__PPTER_FORCE_IDB_FAIL__ = true;
      const ok = io.saveToStorage(true);
      window.__PPTER_FORCE_IDB_FAIL__ = false;
      Storage.prototype.setItem = original;
      const status = document.querySelector('#statusSave');
      const notice = document.querySelector('.toast.is-persist');
      const snapshot = {
        ok: ok,
        statusText: status ? status.textContent : '',
        errorClass: status ? status.classList.contains('is-error') : false,
        hasRetry: !!(notice && notice.querySelector('[data-save-act="retry"]')),
        hasExport: !!(notice && notice.querySelector('[data-save-act="export"]')),
        memoryKept: stateMod.state.slides.length > 0
      };
      if (notice) {
        const retry = notice.querySelector('[data-save-act="retry"]');
        if (retry) retry.click();
      }
      await new Promise(function (resolve) { setTimeout(resolve, 80); });
      snapshot.retrySaved = !document.querySelector('.toast.is-persist') &&
        !!(status && !status.classList.contains('is-error'));
      return snapshot;
    });
    check('[P2] 自动保存失败可见且可重试、内存数据保留',
      saveGuard.ok === false && saveGuard.statusText.indexOf('保存失败') >= 0 && saveGuard.errorClass &&
      saveGuard.hasRetry && saveGuard.hasExport && saveGuard.memoryKept && saveGuard.retrySaved, saveGuard);

    await page.evaluate(function () {
      localStorage.setItem('ppter.deck.v1', JSON.stringify({
        schemaVersion: 2, id: 'dup', title: '重复页', current: 0,
        slides: [
          { id: 'same', role: 'cover', title: null, notes: '', background: { type: 'color', value: '#ffffff' }, elements: [] },
          { id: 'same', role: 'content', title: null, notes: '', background: { type: 'color', value: '#ffffff' }, elements: [] }
        ]
      }));
      localStorage.removeItem('ppter.deck.v1.corrupt');
    });
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    const dupLoad = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const toastText = Array.prototype.map.call(document.querySelectorAll('.toast'), function (n) { return n.textContent; }).join('|');
      return {
        slides: stateMod.state.slides.length,
        backup: !!localStorage.getItem('ppter.deck.v1.corrupt'),
        toastText: toastText
      };
    });
    check('[P2] 重复页 id 的本地存档被拦截并备份原文',
      dupLoad.slides !== 2 && dupLoad.backup && dupLoad.toastText.indexOf('重复') >= 0, dupLoad);

    const dupImport = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const stateMod = await import('/js/core/state.js');
      const before = stateMod.state.slides.length;
      const payload = {
        schemaVersion: 2, id: 'x', title: '重复导入', current: 0,
        slides: [
          { id: 'a', role: 'cover', title: null, notes: '', background: { type: 'color', value: '#ffffff' }, elements: [] },
          { id: 'a', role: 'content', title: null, notes: '', background: { type: 'color', value: '#ffffff' }, elements: [] }
        ]
      };
      io.importJson(new File([JSON.stringify(payload)], 'dup.json', { type: 'application/json' }));
      await new Promise(function (resolve) { setTimeout(resolve, 240); });
      const toastText = Array.prototype.map.call(document.querySelectorAll('.toast'), function (n) { return n.textContent; }).join('|');
      return { before: before, after: stateMod.state.slides.length, toastText: toastText };
    });
    check('[P2] 重复页 id 的导入被拒并给出页号提示',
      dupImport.after === dupImport.before && dupImport.toastText.indexOf('重复') >= 0, dupImport);

    check('[regression] 全流程无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 5));

    console.log(failed ? 'RESULT FAIL ' + failed : 'RESULT PASS ' + results.length);
    process.exitCode = failed ? 1 : 0;
  } catch (err) {
    console.log('ERROR ' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
