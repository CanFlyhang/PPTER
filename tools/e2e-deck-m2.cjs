/**
 * M2-2 图片层 E2E：图片位 / 配额 / 提示词 / 判废 / 蒙版对比度 / 存储 / 导出
 * ------------------------------------------------------------
 * 依赖本地静态服务与 Puppeteer：
 *   node tools/serve.js 5178
 *   CHROME_PATH=/opt/google/chrome/chrome node tools/e2e-deck-m2.cjs
 *
 * 模型与图片全部由页面内 Mock 接管，不产生任何真实调用与费用。
 */
'use strict';

const fs = require('fs');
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

/** 页面内：Mock 模型（与 M1 相同，不含图片请求） */
function installMock() {
  window.__m2log = [];
  window.__PPTER_IMAGE_MOCK__ = true;

  /**
   * 构造 SSE 响应
   * @param {string} text 内容
   * @returns {Response} 响应
   */
  function sse(text) {
    const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\ndata: [DONE]\n\n';
    return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  /**
   * 构造 JSON 响应
   * @param {object} data 数据
   * @returns {Response} 响应
   */
  function json(data) {
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  /**
   * 12 页大纲
   * @param {number} count 页数
   * @returns {object} 大纲
   */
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
        keyMessage: '第 ' + (i + 1) + ' 页核心信息：用一条可验证的判断支撑结论',
        points: [
          '现状：第 ' + (i + 1) + ' 页说明当前问题与约束条件',
          '做法：给出三步可执行动作与责任边界',
          '结果：用试点数据说明预期收益与风险'
        ]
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
    window.__m2log.push({ type: type });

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
      return sse(JSON.stringify({
        mode: 'full',
        summary: '按大纲生成第 ' + (context.page || 1) + ' 页',
        background: { type: 'color', value: '#0a0a0d' },
        elements: [
          { kind: 'text', text: content.title || ('第 ' + (context.page || 1) + ' 页'), x: 180, y: 300, w: 900, h: 90, fontSize: 41, color: '#fafafa', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.3 },
          { kind: 'text', text: content.subtitle || '核心信息', x: 200, y: 420, w: 800, h: 40, fontSize: 19, color: '#a1a1aa', fontFamily: 'Arial', align: 'left', valign: 'top', lineHeight: 1.4 },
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

/** 重置为 1 页 v2 文档并安装 Mock（同时清空 IndexedDB） */
async function resetDeck(page) {
  await page.evaluate(async function () {
    const io = await import('/js/storage/io.js');
    const idb = await import('/js/storage/idb.js');
    io.flushAutoSave();
    localStorage.clear();
    await idb.idbClearAll();
    localStorage.setItem('ppter.onboarding.v1', '1');
    // M3 起默认开启应用前预演；M2 用例验证的是应用后的图片层，这里关闭预演保持原有流程
    localStorage.setItem('ppter.prefs', JSON.stringify({ diffPreview: false }));
    localStorage.setItem('ppter.deck.v1', JSON.stringify({
      schemaVersion: 2,
      id: 'deck_m2',
      title: 'M2 测试文稿',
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
      key: 'sk-M2-TEST-DO-NOT-LEAK',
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

/** 页面内：纯模块断言 */
async function moduleChecks() {
  const out = [];
  window.__PPTER_IMAGE_MOCK__ = true;
  const add = function (name, ok, detail) { out.push({ name: name, ok: !!ok, detail: detail }); };
  const spec = await import('/js/deck/image-spec.js');
  const bake = await import('/js/deck/image-bake.js');
  const provider = await import('/js/ai/image-provider.js');
  const assets = await import('/js/storage/assets.js');
  const transport = await import('/js/ai/transport.js');
  const pageActions = await import('/js/ai/page-actions.js');
  const schema = await import('/js/core/schema.js');

  add('总控工具仍为 14 个、页动作仍为 7 个、schemaVersion 仍为 2',
    Object.keys(transport.AI_AGENT_TOOLS).length === 14 &&
    pageActions.AI_PAGE_OPS.length === 7 && schema.SCHEMA_VERSION === 2);

  const roles = ['cover', 'agenda', 'content', 'content', 'section', 'content', 'content', 'section', 'content', 'data', 'content', 'end'];
  const items = roles.map(function (role, i) {
    return { id: 'oi_' + i, role: role, title: '第 ' + (i + 1) + ' 页', points: ['现状', '做法', '结果'] };
  });
  const plan = spec.planImageSlots(items);
  const quota = spec.validateImagePlan(plan, items);
  add('12 页配额 4 张且通过校验', plan.slots.length === 4 && quota.ok, quota);
  add('图片位角色覆盖 封面 / 章节 / 内容 / 结尾',
    plan.slots.map(function (s) { return s.slotId; }).sort().join(',') === 'content,cover,end,section',
    plan.slots);
  add('数据页不出图', !plan.slots.some(function (s) { return items[s.index].role === 'data'; }), plan.slots);
  add('相邻页不连续且每 3 页 ≤1 张',
    plan.slots.every(function (slot, i) { return i === 0 || slot.index - plan.slots[i - 1].index >= 3; }), plan.slots);

  const badPlan = { slots: [{ index: 8, slotId: 'content' }, { index: 9, slotId: 'content' }] };
  add('连续出图与数据页会被配额校验拒绝',
    spec.validateImagePlan(badPlan, items).ok === false, spec.validateImagePlan(badPlan, items));

  const prompt = spec.buildImagePrompt({ title: '校园创赛路演', points: ['路演现场'] }, 'cover', {
    topic: '校园创赛', palette: { bg: '#0a0a0d', surface: '#121216', accent: '#2f6bff' }
  });
  add('提示词含 deck 级风格锁与英文负面清单',
    prompt.indexOf('STYLE LOCK') >= 0 && prompt.indexOf('NEGATIVE: no text') >= 0 &&
    prompt.indexOf('#2F6BFF') >= 0, prompt.slice(0, 80));
  add('提示词要求无文字 / 无水印 / 无正脸',
    /no text/.test(prompt) && /no watermarks/.test(prompt) && /no faces/.test(prompt));
  add('风格锁留白侧与文字区相反（封面文字在左 → 留白在右）',
    prompt.indexOf('negative space on the RIGHT') >= 0, prompt.match(/negative space on the [A-Z]+/));

  const estimate = spec.estimateImageRun(4);
  add('预计 4 张 ¥0.80 / 340 秒', estimate.cost === 0.8 && estimate.seconds === 340, estimate);

  add('对比度计算符合 WCAG', Math.round(spec.contrastRatio(0.955, 0.0035) * 10) / 10 >= 17,
    spec.contrastRatio(0.955, 0.0035));
  add('字号阈值：≥52 用 3:1，其余 4.5:1',
    spec.contrastThreshold(96) === 3 && spec.contrastThreshold(52) === 3 &&
    spec.contrastThreshold(26) === 4.5 && spec.contrastThreshold(14) === 4.5);
  const m1 = spec.maskParams(spec.IMAGE_SLOTS.cover, 1);
  const m2 = spec.maskParams(spec.IMAGE_SLOTS.cover, 1.3);
  add('蒙版加压后 alpha 单调上升',
    m2.stops[0][1] >= m1.stops[0][1] && m2.ink >= m1.ink, { base: m1, pressed: m2 });

  // Mock 生图 + 蒙版 + 对比度
  const generated = await provider.generateImage(prompt, spec.IMAGE_SLOTS.cover);
  add('Mock provider 出图且不联网、不计费',
    generated.ok && generated.billed === false && generated.bytes > 1000, {
      ok: generated.ok, billed: generated.billed, bytes: generated.bytes
    });
  const processed = await bake.processImage(generated.src, spec.IMAGE_SLOTS.cover, [
    { id: 't1', text: '标题', color: '#fafafa', fontSize: 96, x: 64, y: 220, w: 520, h: 200 },
    { id: 't2', text: '副标题', color: '#a1a1aa', fontSize: 26, x: 64, y: 452, w: 480, h: 78 }
  ]);
  add('蒙版后文字区对比度 / 亮度 / 噪声达标',
    processed.ok && processed.contrast.ok && processed.contrast.minContrast >= 3 &&
    processed.contrast.maxMean <= 0.02 && processed.contrast.maxStd <= 0.015,
    processed.ok ? processed.contrast : processed);
  add('出图按显示尺寸 2× 并压到 ≤400KB',
    processed.width === 2560 && processed.height === 1440 && processed.bytes <= 400 * 1024,
    { w: processed.width, h: processed.height, bytes: processed.bytes });
  add('水印按右下 11% 裁切', processed.croppedSize.width === 1139 && processed.croppedSize.height === 641,
    processed.croppedSize);

  // 判废：文字块 / 纯白压不下去
  const textCanvas = document.createElement('canvas');
  textCanvas.width = 640;
  textCanvas.height = 360;
  const tctx = textCanvas.getContext('2d');
  tctx.fillStyle = '#0a0a0d';
  tctx.fillRect(0, 0, 640, 360);
  tctx.fillStyle = '#ffffff';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 14; col++) {
      tctx.fillRect(20 + col * 42, 20 + row * 40, 16, 22);
    }
  }
  const textJudge = bake.analyzeImage(textCanvas);
  add('带文字 / 数字的图直接判废', textJudge.ok === false &&
    textJudge.reasons.join('').indexOf('文字') >= 0, textJudge);

  const whiteCanvas = document.createElement('canvas');
  whiteCanvas.width = 640;
  whiteCanvas.height = 360;
  const wctx = whiteCanvas.getContext('2d');
  wctx.fillStyle = '#ffffff';
  wctx.fillRect(0, 0, 640, 360);
  const whiteJudge = bake.analyzeImage(whiteCanvas);
  add('高光越界的图判废', whiteJudge.ok === false &&
    whiteJudge.reasons.join('').indexOf('高光') >= 0, whiteJudge.reasons);

  const whiteSrc = whiteCanvas.toDataURL('image/png');
  const whiteProcessed = await bake.processImage(whiteSrc, spec.IMAGE_SLOTS.cover, [
    { id: 't1', text: '标题', color: '#fafafa', fontSize: 96, x: 64, y: 220, w: 520, h: 200 }
  ]);
  add('压不下去时判废换图而不是改字色',
    whiteProcessed.ok === false && ['judge', 'contrast'].indexOf(String(whiteProcessed.stage)) >= 0 &&
    whiteProcessed.reasons.length > 0, { stage: whiteProcessed.stage, reasons: whiteProcessed.reasons });

  add('data URL 体积估算正确', assets.dataUrlBytes('data:image/png;base64,AAAA') === 3,
    assets.dataUrlBytes('data:image/png;base64,AAAA'));
  const idA = assets.assetIdFor('data:image/png;base64,AAAA');
  const idB = assets.assetIdFor('data:image/png;base64,AAAA');
  add('同一图片内容哈希稳定', idA === idB && idA.indexOf('img_') === 0, idA);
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
    browser = await puppeteer.launch({
      executablePath: EXE,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    page.on('dialog', function (dialog) { dialog.accept(); });
    const pageErrors = [];
    page.on('pageerror', function (e) { pageErrors.push(e.message); });
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });

    // A. 纯模块
    mergeGroup('modules', await page.evaluate(moduleChecks));

    // B. 12 页整稿 + 图片层（Mock，零费用）
    await resetDeck(page);
    await useDeckScope(page);
    await sendPrompt(page, '做一套 12 页的校园创赛路演，科技感', 90000);
    const confirmReady = await page.evaluate(function () {
      const btn = document.querySelector('#btnDeckGenerate');
      if (!btn) return null;
      return btn.textContent;
    });
    check('[deck] 大纲确认态出现', !!confirmReady, confirmReady);
    const historyBefore = await page.evaluate(async function () {
      return (await import('/js/core/state.js')).state.history.past.length;
    });
    await page.evaluate(function () {
      const replace = document.querySelector('input[name="deckMode"][value="replace"]');
      if (replace) replace.click();
      document.querySelector('#btnDeckGenerate').click();
    });

    // 图片层确认弹窗：校验张数 / 花费 / 耗时
    await page.waitForSelector('.image-confirm', { timeout: 120000 });
    const confirmText = await page.evaluate(function () {
      const node = document.querySelector('.image-confirm');
      return node ? node.textContent.replace(/\s+/g, ' ') : '';
    });
    check('[image] 生成前展示张数 / 花费 / 耗时并等待确认',
      confirmText.indexOf('4') >= 0 && confirmText.indexOf('¥0.80') >= 0 &&
      confirmText.indexOf('分钟') >= 0, confirmText);
    await page.evaluate(function () {
      const ok = document.querySelector('.image-confirm [data-image-act="ok"]');
      if (ok) ok.click();
    });

    await page.waitForFunction(function () {
      const cards = document.querySelectorAll('.pipe-card');
      const badge = cards.length ? cards[cards.length - 1].querySelector('.pipe-badge') : null;
      return badge && ['已完成', '未完成'].indexOf(badge.textContent) >= 0;
    }, { timeout: 180000 });

    const deckState = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const slides = stateMod.state.slides;
      const withImage = slides.map(function (slide, index) {
        return {
          index: index,
          role: slide.role,
          layout: slide.layout || '',
          hasBgImage: !!(slide.background && slide.background.type === 'image'),
          imageEls: (slide.elements || []).filter(function (el) { return el.type === 'image'; }).length,
          imageMeta: slide.image || null,
          textColors: Array.from(new Set((slide.elements || []).filter(function (el) { return el.type === 'text'; })
            .map(function (el) { return String(el.color).toLowerCase(); })))
        };
      });
      return {
        pages: slides.length,
        images: withImage.filter(function (s) { return s.hasBgImage || s.imageEls > 0; }).length,
        withImage: withImage,
        run: stateMod.state.deckRun ? { statuses: stateMod.state.deckRun.statuses } : null,
        historyPast: stateMod.state.history.past.length
      };
    });
    check('[deck] Mock 生成 12 页', deckState.pages === 12, deckState.pages);
    check('[image] 4 页带图（封面 / 章节 / 内容 / 结尾）', deckState.images === 4,
      deckState.withImage.map(function (s) { return s.index + ':' + s.hasBgImage + '/' + s.imageEls; }));
    const imagePages = deckState.withImage.filter(function (s) { return s.hasBgImage || s.imageEls > 0; });
    check('[image] 图片不连续且数据页不出图',
      imagePages.every(function (s, i) { return i === 0 || s.index - imagePages[i - 1].index >= 2; }) &&
      !imagePages.some(function (s) { return s.role === 'data'; }),
      imagePages.map(function (s) { return s.index + ':' + s.role; }));
    check('[image] 每页图片都带蒙版与实测对比度',
      imagePages.every(function (s) {
        return s.imageMeta && s.imageMeta.contrast && s.imageMeta.contrast.minContrast >= 3 &&
          s.imageMeta.contrast.maxMean <= 0.02;
      }),
      imagePages.map(function (s) { return s.imageMeta && s.imageMeta.contrast; }));
    check('[image] 背景图页没有 text-3 压图（#7c7c89 不上图）',
      imagePages.filter(function (s) { return s.hasBgImage; })
        .every(function (s) { return s.textColors.indexOf('#7c7c89') < 0; }),
      imagePages.map(function (s) { return s.textColors; }));
    check('[image] 唯一文本色 ≤3', deckState.withImage.every(function (s) { return s.textColors.length <= 3; }),
      deckState.withImage.map(function (s) { return s.textColors; }));
    check('[undo] 整稿 + 图片层只新增一次撤销', deckState.historyPast - historyBefore === 1,
      { before: historyBefore, after: deckState.historyPast });

    // C. 存储：图片走 IndexedDB 引用，刷新后回填 data URL
    const stored = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const idb = await import('/js/storage/idb.js');
      io.saveToStorage(true);
      await new Promise(function (resolve) { setTimeout(resolve, 1200); });
      const doc = await idb.idbGetDoc('deck.current');
      const assets = await idb.idbListAssets();
      const mirror = localStorage.getItem('ppter.deck.v1') || '';
      return {
        mode: io.getStorageMode(),
        docSlides: doc ? doc.slides.length : 0,
        refs: doc ? doc.slides.reduce(function (sum, slide) {
          let n = 0;
          if (slide.background && slide.background.type === 'image' &&
            String(slide.background.value).indexOf('idb:') === 0) n += 1;
          n += (slide.elements || []).filter(function (el) {
            return el.type === 'image' && String(el.src || '').indexOf('idb:') === 0;
          }).length;
          return sum + n;
        }, 0) : 0,
        assets: assets.length,
        mirrorRefs: (mirror.match(/idb:img_/g) || []).length,
        mirrorHasDataUrl: mirror.indexOf('data:image') >= 0
      };
    });
    check('[storage] 存储模式为 IndexedDB', stored.mode === 'idb', stored.mode);
    check('[storage] 文档 12 页且 4 张背景图存为引用', stored.docSlides === 12 && stored.refs === 4, stored);
    check('[storage] 资源表有 4 个以上图片 Blob', stored.assets >= 4, stored.assets);
    check('[storage] localStorage 只作降级镜像（引用而非 base64）',
      stored.mirrorRefs >= 4 && stored.mirrorHasDataUrl === false, stored);

    // 模拟 pagehide 写入了比 IndexedDB 更新的镜像：走 localStorage 分支也应回填图片
    await page.evaluate(function () {
      const raw = JSON.parse(localStorage.getItem('ppter.deck.v1'));
      raw.updatedAt = Date.now() + 5000;
      localStorage.setItem('ppter.deck.v1', JSON.stringify(raw));
    });
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForFunction(function () { return window.__PPTER_READY__ === true; }, { timeout: 15000 });
    const restored = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const slides = stateMod.state.slides;
      return {
        pages: slides.length,
        images: slides.reduce(function (sum, slide) {
          let n = 0;
          if (slide.background && slide.background.type === 'image' &&
            String(slide.background.value).indexOf('data:image') === 0) n += 1;
          n += (slide.elements || []).filter(function (el) {
            return el.type === 'image' && String(el.src || '').indexOf('data:image') === 0;
          }).length;
          return sum + n;
        }, 0)
      };
    });
    check('[storage] 刷新后 12 页与 4 张图片无损恢复',
      restored.pages === 12 && restored.images === 4, restored);

    // D. 导出路径：背景图能画进 Canvas（PNG / PPTX 共用）
    const exported = await page.evaluate(async function () {
      const io = await import('/js/storage/io.js');
      const stateMod = await import('/js/core/state.js');
      const slide = stateMod.state.slides.filter(function (s) {
        return s.background && s.background.type === 'image';
      })[0];
      if (!slide) return { ok: false, reason: '没有带图页面' };
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.scale(0.5, 0.5);
      await io.drawBackgroundToCanvas(ctx, slide.background);
      const elements = slide.elements || [];
      for (let i = 0; i < elements.length; i++) {
        await io.drawElementToCanvas(ctx, elements[i]);
      }
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4 * 197) {
        if (data[i] + data[i + 1] + data[i + 2] > 60) bright += 1;
      }
      let url = '';
      try {
        url = canvas.toDataURL('image/jpeg', 0.8).slice(0, 30);
      } catch (err) {
        url = 'TAINTED';
      }
      return { ok: bright > 4 && url.indexOf('data:image/jpeg') === 0, bright: bright, url: url };
    });
    check('[export] 背景图与元素可绘制到 Canvas 且不跨域污染（PNG / PPTX 共用）',
      exported.ok, exported);

    check('[errors] 全流程无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 4));

    console.log('\n---- 汇总 ----');
    console.log('PASS ' + (results.length - failed) + ' / ' + results.length + '，FAIL ' + failed);
    if (failed) process.exitCode = 1;
  } catch (err) {
    console.error('FATAL', err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
