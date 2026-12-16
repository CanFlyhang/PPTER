/**
 * M0 专用 E2E：schema / 迁移 / 页级动作 / 意图拦截 / 隐私摘要
 * ------------------------------------------------------------
 * 依赖本地静态服务与 Puppeteer：
 *   node tools/serve.js 5178
 *   node tools/e2e-deck.cjs
 *
 * 浏览器路径可用 CHROME_PATH / EDGE_PATH 覆盖。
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
const FIXTURE_DIR = path.join(__dirname, 'fixtures');
const FIXTURES = ['deck-v1-minimal.json', 'deck-v1-typical.json', 'deck-v1-complex.json'].map(function (name) {
  return { name: name, data: JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8')) };
});

/** 单页 v1 文档，用于意图与隐私场景 */
const ONE_PAGE_V1 = {
  version: 1,
  current: 0,
  slides: [{
    id: 's1',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 's1bg', type: 'shape', shape: 'rect', x: 0, y: 0, w: 1280, h: 720, rotation: 0, fill: '#ffffff', fillOpacity: 1, stroke: '#ffffff', strokeWidth: 0, strokeOpacity: 1, radius: 0, opacity: 1 },
      { id: 't2', type: 'text', x: 100, y: 80, w: 900, h: 90, rotation: 0, text: 'AI 提效工具', fontSize: 60, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 800, italic: false, underline: false, color: '#18181b', align: 'left', valign: 'top', lineHeight: 1.2, letterSpacing: 1, opacity: 1 },
      { id: 't1', type: 'text', x: 100, y: 320, w: 900, h: 60, rotation: 0, text: '模型 · Agent Harness · 插件', fontSize: 12, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 400, italic: false, underline: false, color: '#18181b', align: 'left', valign: 'top', lineHeight: 1.6, letterSpacing: 0.2, opacity: 1 },
      { id: 't3', type: 'text', x: 100, y: 420, w: 900, h: 80, rotation: 0, text: '三层能力相乘，而不是简单叠加', fontSize: 16, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 400, italic: false, underline: false, color: '#52525b', align: 'left', valign: 'top', lineHeight: 1.7, letterSpacing: 0, opacity: 1 }
    ]
  }]
};

const FAKE_KEY = 'sk-TEST-DO-NOT-LEAK';

const results = [];
let failed = 0;

/**
 * 记录一条断言
 * @param {string} name 断言名
 * @param {boolean} ok 是否通过
 * @param {*} [detail] 失败时的证据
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
 * 合并页面内脚本返回的断言
 * @param {string} group 分组名
 * @param {Array} list 页面内断言
 */
function mergeGroup(group, list) {
  (list || []).forEach(function (item) {
    check('[' + group + '] ' + item.name, item.ok, item.detail);
  });
}

/** 页面内：schema 与迁移断言 */
async function schemaChecks(fixtures) {
  const schema = await import('/js/core/schema.js');
  const out = [];
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const KNOWN_ELEMENT_KEYS = ['id', 'type', 'shape', 'text', 'fontSize', 'fontFamily', 'fontWeight',
    'italic', 'underline', 'color', 'align', 'valign', 'lineHeight', 'letterSpacing', 'src', 'fit',
    'radius', 'brightness', 'contrast', 'saturation', 'grayscale', 'blur', 'fill', 'fillOpacity',
    'stroke', 'strokeWidth', 'strokeOpacity', 'x', 'y', 'w', 'h', 'rotation', 'opacity'];

  add('SCHEMA_VERSION 为 2', schema.SCHEMA_VERSION === 2, schema.SCHEMA_VERSION);
  add('页角色枚举完整', schema.SLIDE_ROLES.join(',') === 'cover,agenda,section,content,data,end,blank', schema.SLIDE_ROLES);
  add('页数上限为 30', schema.MAX_SLIDES === 30, schema.MAX_SLIDES);
  add('默认主题字阶 body=19（v2 字阶）', schema.createDefaultTheme().typeScale.body === 19, schema.createDefaultTheme().typeScale);

  fixtures.forEach(function (fixture) {
    const raw = JSON.parse(JSON.stringify(fixture.data));
    const migrated = schema.migrateDeckV1ToV2(raw);
    add('迁移成功 ' + fixture.name, migrated.ok === true, migrated.error);
    if (!migrated.ok) return;
    const doc = migrated.deck;
    add('写入 schemaVersion=2 ' + fixture.name, doc.schemaVersion === 2, doc.schemaVersion);
    add('页数不变 ' + fixture.name, doc.slides.length === raw.slides.length, [doc.slides.length, raw.slides.length]);
    add('当前页保留 ' + fixture.name, doc.current === (typeof raw.current === 'number' ? raw.current : 0), doc.current);

    let lossless = true;
    let reason = '';
    raw.slides.forEach(function (src, i) {
      const dst = doc.slides[i];
      if (!dst) { lossless = false; reason = '缺少第 ' + (i + 1) + ' 页'; return; }
      if (dst.id !== src.id) { lossless = false; reason = '页 id 变化 @' + i; }
      if (JSON.stringify(dst.background) !== JSON.stringify(src.background)) { lossless = false; reason = '背景变化 @' + i; }
      Object.keys(src).forEach(function (key) {
        if (['id', 'background', 'elements'].indexOf(key) >= 0) return;
        if (JSON.stringify(dst[key]) !== JSON.stringify(src[key])) { lossless = false; reason = '页字段丢失 ' + key + ' @' + i; }
      });
      const srcEls = src.elements || [];
      if (!Array.isArray(dst.elements) || dst.elements.length !== srcEls.length) {
        lossless = false;
        reason = '元素数量变化 @' + i;
        return;
      }
      srcEls.forEach(function (se, j) {
        const de = dst.elements[j];
        ['id', 'type', 'x', 'y', 'w', 'h'].forEach(function (key) {
          if (de[key] !== se[key]) { lossless = false; reason = key + ' 变化 @' + i + '#' + j; }
        });
        if (se.text != null && de.text !== se.text) { lossless = false; reason = '文本变化 @' + i + '#' + j; }
        Object.keys(se).forEach(function (key) {
          if (KNOWN_ELEMENT_KEYS.indexOf(key) >= 0) return;
          if (JSON.stringify(de[key]) !== JSON.stringify(se[key])) {
            lossless = false;
            reason = '未知元素字段丢失 ' + key + ' @' + i + '#' + j;
          }
        });
      });
    });
    add('元素与未知字段零丢失 ' + fixture.name, lossless, reason);

    const again = schema.migrateDeckV1ToV2(doc);
    add('二次迁移幂等 ' + fixture.name,
      again.ok && JSON.stringify(again.deck) === JSON.stringify(doc),
      again.ok ? 'diff' : again.error);

    const expectedLast = doc.slides.length > 1 ? 'end' : 'cover';
    add('角色推断仅 cover/end ' + fixture.name,
      doc.slides[0].role === 'cover' && doc.slides[doc.slides.length - 1].role === expectedLast,
      doc.slides.map(function (s) { return s.role; }));

    add('备注与标题补齐 ' + fixture.name,
      doc.slides.every(function (s) { return s.notes === '' && s.title === null; }),
      doc.slides.map(function (s) { return { notes: s.notes, title: s.title }; }));

    add('迁移标记 migrated=true ' + fixture.name, migrated.migrated === true, migrated.migrated);
    add('返回扁平状态 ' + fixture.name,
      Array.isArray(migrated.slides) && typeof migrated.current === 'number',
      { slides: !!migrated.slides, current: migrated.current });
  });

  // 水合：v2 输入不再标记为迁移
  const hydrated = schema.hydrateDeck(schema.serializeDeck({ deck: null, slides: [], current: 0 }));
  add('hydrateDeck 拒绝 0 页输入', hydrated.ok === false && hydrated.error.code === 'E_NO_SLIDES', hydrated.error);

  // 裸数组与非法输入
  const bare = schema.migrateDeckV1ToV2([{ id: 'b1', background: { type: 'color', value: '#ffffff' }, elements: [] }]);
  add('裸数组包装为 deck', bare.ok === true && bare.deck.slides.length === 1, bare.error);
  const bad = schema.migrateDeckV1ToV2({ foo: 1 });
  add('缺 slides 返回 E_DECK_SHAPE', bad.ok === false && bad.error.code === 'E_DECK_SHAPE', bad.error);

  // 校验器错误码
  const page = function (id, role) {
    return { id: id, role: role || 'content', notes: '', background: { type: 'color', value: '#ffffff' }, elements: [] };
  };
  const many = [];
  for (let i = 0; i < 31; i++) many.push(page('p' + i));
  const cases = [
    ['0 页', { schemaVersion: 2, slides: [], current: 0 }, 'E_NO_SLIDES'],
    ['31 页', { schemaVersion: 2, slides: many, current: 0 }, 'E_SLIDE_LIMIT'],
    ['重复页 id', { schemaVersion: 2, slides: [page('dup'), page('dup')], current: 0 }, 'E_DUPLICATE_SLIDE_ID'],
    ['非法 role', { schemaVersion: 2, slides: [page('a', 'hero')], current: 0 }, 'E_ROLE_INVALID'],
    ['非法背景渐变', { schemaVersion: 2, slides: [{ id: 'a', role: 'content', background: { type: 'gradient', value: 'oops' }, elements: [] }], current: 0 }, 'E_BACKGROUND_INVALID'],
    ['current 越界', { schemaVersion: 2, slides: [page('a')], current: 5 }, 'E_CURRENT_RANGE'],
    ['非对象输入', 'not-a-deck', 'E_DECK_SHAPE']
  ];
  cases.forEach(function (item) {
    let report = null;
    let threw = false;
    try {
      report = schema.validateDeck(item[1]);
    } catch (err) {
      threw = true;
    }
    const hit = !threw && report && report.ok === false && report.errors.some(function (e) {
      return e.code === item[2] && typeof e.path === 'string' && typeof e.message === 'string';
    });
    add('校验器 ' + item[0] + ' → ' + item[2], hit, threw ? 'threw' : report);
  });

  return out;
}

/** 页面内：页级动作断言 */
async function actionChecks() {
  const pa = await import('/js/ai/page-actions.js');
  const schema = await import('/js/core/schema.js');
  const repair = await import('/js/ai/repair.js');
  const stateMod = await import('/js/core/state.js');
  const out = [];
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const ALLOW = { allowAddPages: true, allowDeletePages: true, allowReorderPages: true };

  const makeDraft = function (count) {
    const slides = [];
    const total = count || 3;
    for (let i = 0; i < total; i++) {
      slides.push({
        id: 'p' + (i + 1),
        role: i === 0 ? 'cover' : (i === total - 1 ? 'end' : 'content'),
        title: null,
        notes: '',
        background: { type: 'color', value: '#ffffff' },
        elements: [{ id: 'e' + (i + 1), type: 'text', text: '文本' + (i + 1), x: 0, y: 0, w: 100, h: 40 }]
      });
    }
    return { deck: { id: 'deck_t' }, slides: slides, current: 1 };
  };

  const depth = function (value) { return JSON.parse(JSON.stringify(value)); };

  // 1 addSlide
  const d1 = makeDraft();
  const r1 = pa.applyPageActions(d1, [{ op: 'addSlide', index: 1, role: 'section' }], ALLOW);
  add('addSlide 成功', r1.ok === true, r1.error);
  if (r1.ok) {
    add('addSlide 插入位置正确', r1.draft.slides.length === 4 && r1.draft.slides[1].role === 'section' && r1.draft.slides[1].id !== undefined, r1.draft.slides.map(function (s) { return s.role; }));
    add('addSlide 修正当前页', r1.draft.current === 2, r1.draft.current);
    add('addSlide 统计 added=1', r1.stats.added === 1, r1.stats);
  }

  // 2 duplicateSlide
  const d2 = makeDraft();
  const r2 = pa.applyPageActions(d2, [{ op: 'duplicateSlide', slideId: 'p2' }], ALLOW);
  add('duplicateSlide 成功', r2.ok === true, r2.error);
  if (r2.ok) {
    const copy = r2.draft.slides[2];
    add('duplicateSlide 新页 id 与元素 id 重生成',
      copy.id !== 'p2' && copy.elements[0].id !== 'e2',
      { id: copy.id, elementId: copy.elements[0].id });
    add('duplicateSlide 内容深拷贝', copy.elements[0].text === '文本2', copy.elements[0].text);
  }

  // 3 deleteSlide
  const d3 = makeDraft();
  const r3 = pa.applyPageActions(d3, [{ op: 'deleteSlide', slideId: 'p1' }], ALLOW);
  add('deleteSlide 成功', r3.ok === true && r3.draft.slides.length === 2, r3.error);
  add('deleteSlide 修正 current', r3.ok && r3.draft.current === 0, r3.ok ? r3.draft.current : null);

  // 4 moveSlide
  const d4 = makeDraft();
  const r4 = pa.applyPageActions(d4, [{ op: 'moveSlide', slideId: 'p3', toIndex: 0 }], ALLOW);
  add('moveSlide 成功', r4.ok === true && r4.draft.slides[0].id === 'p3', r4.error);

  // 5 setSlideRole
  const d5 = makeDraft();
  const r5 = pa.applyPageActions(d5, [{ op: 'setSlideRole', slideId: 'p2', role: 'data' }], ALLOW);
  add('setSlideRole 成功', r5.ok === true && r5.draft.slides[1].role === 'data', r5.error);

  // 6 setSlideNotes
  const d6 = makeDraft();
  const r6 = pa.applyPageActions(d6, [{ op: 'setSlideNotes', slideId: 'p2', text: '讲稿备注' }], ALLOW);
  add('setSlideNotes 成功', r6.ok === true && r6.draft.slides[1].notes === '讲稿备注', r6.error);

  // 7 setSlideBackground
  const d7 = makeDraft();
  const r7 = pa.applyPageActions(d7, [{ op: 'setSlideBackground', slideId: 'p2', background: { type: 'gradient', value: 'fog' } }], ALLOW);
  add('setSlideBackground 成功', r7.ok === true && r7.draft.slides[1].background.value === 'fog', r7.error);

  // 拒绝：删到 0 页
  const single = makeDraft(1);
  const rLast = pa.applyPageActions(single, [{ op: 'deleteSlide', slideId: 'p1' }], ALLOW);
  add('删除最后一页 → E_LAST_SLIDE', rLast.ok === false && rLast.error.code === 'E_LAST_SLIDE', rLast.error);

  // 拒绝：31 页
  const full = makeDraft(30);
  const rLimit = pa.applyPageActions(full, [{ op: 'addSlide' }], ALLOW);
  add('加到 31 页 → E_SLIDE_LIMIT', rLimit.ok === false && rLimit.error.code === 'E_SLIDE_LIMIT', rLimit.error);

  // 拒绝：未授权
  const d8 = makeDraft();
  const denyAdd = pa.applyPageActions(d8, [{ op: 'addSlide' }], {});
  const denyDelete = pa.applyPageActions(d8, [{ op: 'deleteSlide', slideId: 'p1' }], {});
  const denyMove = pa.applyPageActions(d8, [{ op: 'moveSlide', slideId: 'p1', toIndex: 0 }], {});
  add('未授权新增 → E_PERMISSION_DENIED', denyAdd.ok === false && denyAdd.error.code === 'E_PERMISSION_DENIED', denyAdd.error);
  add('未授权删除 → E_PERMISSION_DENIED', denyDelete.ok === false && denyDelete.error.code === 'E_PERMISSION_DENIED', denyDelete.error);
  add('未授权排序 → E_PERMISSION_DENIED', denyMove.ok === false && denyMove.error.code === 'E_PERMISSION_DENIED', denyMove.error);

  // 原子性：第 2 条失败，第 1 条不生效
  const d9 = makeDraft();
  const before = JSON.stringify(d9);
  const atomic = pa.applyPageActions(d9, [
    { op: 'setSlideRole', slideId: 'p1', role: 'section' },
    { op: 'deleteSlide', slideId: 'missing' }
  ], ALLOW);
  add('失败动作返回错误码与下标',
    atomic.ok === false && atomic.error.code === 'E_PAGE_NOT_FOUND' && atomic.error.index === 1,
    atomic.error);
  add('原子性：草稿被丢弃', atomic.draft === null, atomic.draft);
  add('原子性：原文档零改动', JSON.stringify(d9) === before, { before: before.length });
  add('validatePageActions 预演不写入',
    (function () {
      const probe = makeDraft();
      const json = JSON.stringify(probe);
      const report = pa.validatePageActions(probe, [{ op: 'setSlideRole', slideId: 'p1', role: 'data' }], ALLOW);
      return report.ok === true && JSON.stringify(probe) === json;
    })(), null);

  // 其他错误码
  const d10 = makeDraft();
  add('非法角色 → E_ROLE_INVALID',
    pa.applyPageActions(d10, [{ op: 'setSlideRole', slideId: 'p1', role: 'hero' }], ALLOW).error.code === 'E_ROLE_INVALID');
  add('非法背景 → E_BACKGROUND_INVALID',
    pa.applyPageActions(d10, [{ op: 'setSlideBackground', slideId: 'p1', background: { type: 'gradient', value: 'oops' } }], ALLOW).error.code === 'E_BACKGROUND_INVALID');
  add('目标页不存在 → E_PAGE_NOT_FOUND',
    pa.applyPageActions(d10, [{ op: 'setSlideNotes', slideId: 'nope', text: 'x' }], ALLOW).error.code === 'E_PAGE_NOT_FOUND');
  add('插入位置越界 → E_INDEX_RANGE',
    pa.applyPageActions(d10, [{ op: 'addSlide', index: 99 }], ALLOW).error.code === 'E_INDEX_RANGE');

  // 备注截断与严格模式
  const longText = new Array(2201).join('a');
  const trunc = pa.applyPageActions(makeDraft(), [{ op: 'setSlideNotes', slideId: 'p2', text: longText }], ALLOW);
  add('超长备注截断到 2000',
    trunc.ok === true && trunc.draft.slides[1].notes.length === schema.MAX_NOTES_LENGTH && trunc.stats.warnings.length === 1,
    trunc.ok ? trunc.draft.slides[1].notes.length : trunc.error);
  const strict = pa.applyPageActions(makeDraft(), [{ op: 'setSlideNotes', slideId: 'p2', text: longText }],
    { allowAddPages: true, allowDeletePages: true, allowReorderPages: true, strictNotes: true });
  add('严格模式 → E_NOTES_TOO_LONG', strict.ok === false && strict.error.code === 'E_NOTES_TOO_LONG', strict.error);

  // compileDeckPlan
  const compiled = pa.compileDeckPlan({
    deckId: 'deck_t',
    actions: [
      { op: 'addSlide', index: 1, role: 'section' },
      { op: 'setSlideNotes', slideId: 'p2', text: 'x' }
    ]
  });
  add('compileDeckPlan 输出 mode=deck',
    compiled.mode === 'deck' && compiled.deckId === 'deck_t' && compiled.actions.length === 2 && !!compiled.summary,
    compiled);
  add('compileDeckPlan 丢弃非法动作',
    pa.compileDeckPlan({ actions: [{ op: 'nope' }] }).actions.length === 0);

  // 整稿应用只产生 1 个历史节点
  const targetId = stateMod.state.slides[0].id;
  const pastBefore = stateMod.state.history.past.length;
  const applied = repair.applyPipelineCompiled({
    mode: 'deck',
    summary: '设备注',
    actions: [{ op: 'setSlideNotes', slideId: targetId, text: 'M0 备注' }]
  }, {});
  const pastAfter = stateMod.state.history.past.length;
  add('整稿应用成功', applied.ok === true, applied);
  add('整稿应用只产生 1 个历史节点', pastAfter - pastBefore === 1, { pastBefore: pastBefore, pastAfter: pastAfter });
  add('整稿备注已写入状态', stateMod.state.slides[0].notes === 'M0 备注', stateMod.state.slides[0].notes);
  add('整稿应用失败不改状态', (function () {
    const json = JSON.stringify(stateMod.state.slides);
    const failedApply = repair.applyPipelineCompiled({
      mode: 'deck',
      actions: [{ op: 'deleteSlide', slideId: 'missing' }]
    }, { allowDeletePages: true });
    return failedApply.ok === false && JSON.stringify(stateMod.state.slides) === json;
  })(), null);

  // 整稿应用只占一个撤销节点：撤销一次即可整体回到应用前
  const historyMod = await import('/js/core/history.js');
  historyMod.undo();
  add('整稿应用可一次撤销', stateMod.state.slides[0].notes === '' && stateMod.state.history.past.length === 0,
    { notes: stateMod.state.slides[0].notes, past: stateMod.state.history.past.length });

  // 取消 commit 触发的自动保存，避免覆盖后续用例写入的存档
  const sharedMod = await import('/js/core/shared.js');
  clearTimeout(sharedMod.shared.autosaveTimer);

  return out;
}

/** 页面内：隐私摘要纯函数断言 */
async function privacyChecks() {
  const privacy = await import('/js/ai/privacy.js');
  const out = [];
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const context = {
    elements: [
      { id: 't1', type: 'text', text: '一二三四五' },
      { id: 't2', type: 'text', text: '六七八' },
      { id: 's1', type: 'shape' }
    ],
    attachments: [{ id: 'att_1', name: 'a.png', width: 100, height: 100 }]
  };
  const summary = privacy.describeAiPayload({
    baseUrl: 'https://api.deepseek.com/v1?trace=secret',
    model: 'deepseek-flash',
    scope: 'full_page',
    context: context,
    key: 'sk-TEST-DO-NOT-LEAK'
  });
  add('摘要 host 解析正确', summary.host === 'api.deepseek.com', summary.host);
  add('摘要不回显查询串', summary.line.indexOf('trace=secret') < 0, summary.line);
  add('摘要含「不含图片像素」', summary.line.indexOf('不含图片像素') >= 0, summary.line);
  add('摘要元素数与 context 一致', summary.line.indexOf('当前页 3 元素') >= 0, summary.line);
  add('摘要列出图片元数据', summary.sends.some(function (s) { return s.key === 'attachmentMeta' && s.detail.indexOf('1 张') >= 0; }), summary.sends);
  add('摘要文字字数取自 context', summary.sends.some(function (s) { return s.key === 'text' && s.detail.indexOf('8 字') >= 0; }), summary.sends);
  add('摘要不含密钥', JSON.stringify(summary).indexOf('sk-TEST-DO-NOT-LEAK') < 0, summary);
  add('excluded 声明密钥与像素', summary.excluded.indexOf('API Key') >= 0 && summary.excluded.indexOf('图片像素') >= 0, summary.excluded);
  const bad = privacy.describeAiPayload({ baseUrl: 'not a url', model: 'm', context: context });
  add('非法地址显示自定义地址', bad.host === '自定义地址', bad.host);
  return out;
}

/** 页面内：Mock 模型 */
function installMock() {
  window.__ppterMode = 'privacy';
  window.__ppterLog = [];
  const enc = new TextEncoder();

  function sse(text) {
    const parts = String(text || '').match(/[\s\S]{1,40}/g) || [''];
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

  window.fetch = async function (url, options) {
    const body = JSON.parse(options.body);
    const system = body.messages[0].content;
    const user = body.messages[1].content;
    let type = 'other';
    if (system.indexOf('总控 Agent') >= 0) type = 'orchestrator';
    else if (system.indexOf('需求分析师') >= 0) type = 'intent';
    else if (system.indexOf('PPT 设计助手') >= 0) type = 'answer';
    window.__ppterLog.push({ type: type, user: user });
    if (type === 'intent') {
      const payload = window.__ppterMode === 'deck'
        ? {
          task: 'gen_deck', scope: 'deck', topic: 'AI 演示', goal: '生成整套演示',
          style: '', audience: '', targets: [], pageTargets: ['s1'],
          constraints: [], mustInclude: [], summary: '整稿生成'
        }
        : {
          task: 'modify', scope: 'local', topic: '字体', goal: '放大正文',
          style: '', audience: '', targets: ['t1'], pageTargets: [],
          constraints: [], mustInclude: [], summary: '局部修改'
        };
      return sse(JSON.stringify(payload));
    }
    if (type === 'orchestrator') return json({ next: 'answer', reason: '直接回答' });
    if (type === 'answer') return sse('这一页信息层级基本清晰，建议放大底部正文。');
    return json({ ok: true });
  };
  return true;
}

/** 等待任务卡结束 */
async function waitCardDone(page) {
  await page.waitForFunction(function () {
    const cards = document.querySelectorAll('.pipe-card');
    if (!cards.length) return false;
    const badge = cards[cards.length - 1].querySelector('.pipe-badge');
    return badge && ['已完成', '未完成', '已回答'].indexOf(badge.textContent) >= 0;
  }, { timeout: 30000 });
}

/** 读取最后一张任务卡 */
async function readLastCard(page) {
  return page.evaluate(async function () {
    const cards = document.querySelectorAll('.pipe-card');
    const card = cards[cards.length - 1];
    const privacyNode = card ? card.querySelector('.pipe-privacy') : null;
    const stateMod = await import('/js/core/state.js');
    const intentRequest = (window.__ppterLog || []).find(function (item) { return item.type === 'intent'; });
    let requestElements = -1;
    if (intentRequest) {
      const marker = '当前页信息（JSON）：';
      const at = intentRequest.user.indexOf(marker);
      if (at >= 0) {
        try {
          const ctx = JSON.parse(intentRequest.user.slice(at + marker.length).trim());
          requestElements = Array.isArray(ctx.elements) ? ctx.elements.length : -2;
        } catch (err) {
          requestElements = -3;
        }
      }
    }
    return {
      badge: card ? card.querySelector('.pipe-badge').textContent : '',
      cardText: card ? card.textContent : '',
      bodyText: document.body.textContent,
      privacy: privacyNode ? privacyNode.textContent : '',
      steps: card ? Array.from(card.querySelectorAll('.pipe-step')).map(function (step) {
        return {
          name: step.querySelector('.pipe-step-name').textContent,
          state: step.querySelector('.pipe-step-state').textContent,
          summary: step.querySelector('.pipe-step-summary').textContent,
          artifact: (step.querySelector('.pipe-artifact') || {}).textContent || ''
        };
      }) : [],
      log: (window.__ppterLog || []).map(function (item) { return item.type; }),
      requestElements: requestElements,
      historyPast: stateMod.state.history.past.length
    };
  });
}

/** 发送一次指令 */
async function sendPrompt(page, text) {
  await page.evaluate(function (value) {
    const input = document.querySelector('#aiInput');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#btnAiSend').click();
  }, text);
  await waitCardDone(page);
}

(async function main() {
  let browser = null;
  if (!EXE) {
    console.log('ERROR 未找到可用的 Chrome/Edge，请设置 CHROME_PATH');
    process.exitCode = 1;
    return;
  }
  const pageErrors = [];
  try {
    browser = await puppeteer.launch({
      executablePath: EXE,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    page.on('pageerror', function (e) { pageErrors.push(e.message); });

    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    // 改写存档前先落盘并清掉待保存标记，避免刷新兜底覆盖测试种子
    await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      io.flushAutoSave();
    });
    await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const idb = await import('/js/storage/idb.js');
      io.flushAutoSave();
      localStorage.clear();
      await idb.idbClearAll();
      localStorage.setItem('ppter.onboarding.v1', '1');
    });
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });

    // A. schema / 迁移
    mergeGroup('schema', await page.evaluate(schemaChecks, FIXTURES));

    // B. 页级动作
    mergeGroup('actions', await page.evaluate(actionChecks));

    // C. 存储：v1 迁移、保存 v2、备份键
    const typical = FIXTURES[1].data;
    await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      io.flushAutoSave();
    });
    const preRaw = await page.evaluate(function (deck) {
      localStorage.setItem('ppter.deck.v1', JSON.stringify(deck));
      localStorage.removeItem('ppter.deck.v1.backup');
      return localStorage.getItem('ppter.deck.v1');
    }, typical);
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    let toastSeen = true;
    try {
      await page.waitForFunction(function () {
        return document.body.textContent.indexOf('本地存档已升级为 2.0 格式') >= 0;
      }, { timeout: 2500 });
    } catch (err) {
      toastSeen = false;
    }
    check('[storage] 迁移时提示已升级并保留备份', toastSeen);

    const saved = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const schema = await import('/js/core/schema.js');
      const stateMod = await import('/js/core/state.js');
      io.saveToStorage(true);
      const raw = localStorage.getItem('ppter.deck.v1');
      const backup = localStorage.getItem('ppter.deck.v1.backup');
      io.saveToStorage(true);
      const backupAfter = localStorage.getItem('ppter.deck.v1.backup');
      const doc = schema.serializeDeck({
        deck: stateMod.state.deck,
        slides: stateMod.state.slides,
        current: stateMod.state.current
      });
      const back = schema.hydrateDeck(JSON.parse(JSON.stringify(doc)));
      return {
        payload: JSON.parse(raw),
        backup: backup,
        backupAfter: backupAfter,
        exportDoc: doc,
        reimport: back
      };
    });
    check('[storage] 保存载荷 schemaVersion=2', saved.payload.schemaVersion === 2, saved.payload.schemaVersion);
    check('[storage] 保存后页数不变', saved.payload.slides.length === typical.slides.length, saved.payload.slides.length);
    check('[storage] 保存后 current 不变', saved.payload.current === typical.current, saved.payload.current);
    check('[storage] 备份键与迁移前原文一致', saved.backup === preRaw, { backup: (saved.backup || '').slice(0, 40) });
    check('[storage] 多次保存不覆盖备份', saved.backupAfter === saved.backup);
    check('[storage] 导出 JSON 含 schemaVersion', saved.exportDoc.schemaVersion === 2, saved.exportDoc.schemaVersion);
    check('[storage] 导出可再次导入',
      saved.reimport.ok === true && saved.reimport.slides.length === saved.exportDoc.slides.length,
      saved.reimport.error);

    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    const afterReload = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        body: stateMod.state.deck && stateMod.state.deck.theme ? stateMod.state.deck.theme.typeScale.body : null,
        pages: stateMod.state.slides.length,
        undoPast: stateMod.state.history.past.length,
        slideLayout: stateMod.state.slides[1] ? stateMod.state.slides[1].layout : null,
        roles: stateMod.state.slides.map(function (s) { return s.role; })
      };
    });
    check('[storage] 刷新后主题字阶可用', afterReload.body === 19, afterReload.body);
    check('[storage] 刷新后页数不变', afterReload.pages === typical.slides.length, afterReload.pages);
    check('[storage] 刷新后撤销栈为空', afterReload.undoPast === 0, afterReload.undoPast);
    check('[storage] 刷新后保留页级未知字段', afterReload.slideLayout === 'two-column', afterReload.slideLayout);
    check('[storage] 刷新后角色保持迁移结果',
      afterReload.roles.join(',') === 'cover,content,end', afterReload.roles);

    // D. 清空存档进入示例 deck
    const errorsBefore = pageErrors.length;
    await page.evaluate(async function () {
      const idb = await import('/js/storage/idb.js');
      localStorage.clear();
      await idb.idbClearAll();
    });
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    const starter = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return {
        pages: stateMod.state.slides.length,
        hasDeck: !!(stateMod.state.deck && stateMod.state.deck.id),
        roles: stateMod.state.slides.map(function (s) { return s.role; })
      };
    });
    check('[storage] 清空后进入示例 deck', starter.pages === 3 && starter.hasDeck === true, starter);
    check('[storage] 示例 deck 角色为 cover/content/end',
      starter.roles.join(',') === 'cover,content,end', starter.roles);
    check('[storage] 清空重启无未捕获异常', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore));

    // E. 意图与安全拦截
    await page.evaluate(function (deck) {
      localStorage.setItem('ppter.deck.v1', JSON.stringify(deck));
      localStorage.setItem('ppter.ai.config', JSON.stringify({
        baseUrl: 'http://127.0.0.1:9/v1',
        key: 'sk-TEST-DO-NOT-LEAK',
        model: 'deepseek-flash',
        mode: 'api',
        webSearch: false
      }));
      localStorage.removeItem('ppter.ai.chat.v1');
      localStorage.removeItem('ppter.ai.memory.v1');
    }, ONE_PAGE_V1);
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await page.evaluate(installMock);
    const docBefore = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return JSON.stringify({ slides: stateMod.state.slides, current: stateMod.state.current });
    });
    await page.evaluate(function () { window.__ppterMode = 'deck'; });
    await sendPrompt(page, '帮我做一整套关于 AI 提效的演示');
    const deckRun = await readLastCard(page);
    const docAfter = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return JSON.stringify({ slides: stateMod.state.slides, current: stateMod.state.current });
    });
    // M1 按 TB-2.0-M1 §3.4 移除了 M0 的整稿安全拦截：这里改为验证「进入大纲、不改页面」
    check('[intent] 整稿任务进入 M1 大纲流程',
      deckRun.cardText.indexOf('已生成') >= 0 && deckRun.cardText.indexOf('大纲') >= 0, deckRun.cardText.slice(0, 200));
    check('[intent] 整稿任务不修改页面', docBefore === docAfter, { before: docBefore.length, after: docAfter.length });
    check('[intent] 只调用意图与大纲两次模型', deckRun.log.length === 2 && deckRun.log[0] === 'intent', deckRun.log);
    check('[intent] 大纲写入只产生 1 个历史节点', deckRun.historyPast === 1, deckRun.historyPast);
    check('[intent] pageTargets 写入意图摘要',
      deckRun.steps.length > 0 && deckRun.steps[0].artifact.indexOf('pageTargets') >= 0 &&
      deckRun.steps[0].artifact.indexOf('s1') >= 0,
      deckRun.steps[0] ? deckRun.steps[0].artifact.slice(0, 200) : null);

    // F. 隐私摘要与密钥不泄露
    mergeGroup('privacy', await page.evaluate(privacyChecks));
    await page.evaluate(function () { window.__ppterMode = 'privacy'; });
    await sendPrompt(page, '把底部正文放大一点');
    const privacyRun = await readLastCard(page);
    const lineMatch = /当前页 (\d+) 元素/.exec(privacyRun.privacy);
    check('[privacy] 任务卡出现发送范围摘要', !!privacyRun.privacy, privacyRun.privacy);
    check('[privacy] 摘要含「不含图片像素」', privacyRun.privacy.indexOf('不含图片像素') >= 0, privacyRun.privacy);
    check('[privacy] 摘要元素数与请求体一致',
      !!lineMatch && Number(lineMatch[1]) === privacyRun.requestElements,
      { line: privacyRun.privacy, requestElements: privacyRun.requestElements });
    check('[privacy] 任务卡不含假 Key', privacyRun.cardText.indexOf(FAKE_KEY) < 0, 'leaked');
    check('[privacy] 页面 DOM 不含假 Key', privacyRun.bodyText.indexOf(FAKE_KEY) < 0, 'leaked');
    check('[privacy] 既有单页链路仍能回答', privacyRun.badge === '已回答', privacyRun.badge);

    console.log(failed ? 'RESULT FAIL ' + failed : 'RESULT PASS ' + results.length);
    process.exitCode = failed ? 1 : 0;
  } catch (err) {
    console.log('ERROR ' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
