/**
 * M3 真实运行：DeepSeek 12 页 + 变更预演 + 体检 / 一键修复
 * ------------------------------------------------------------
 * 需要环境变量 DEEPSEEK_KEY（只写入测试浏览器 localStorage，不落盘、不写日志）：
 *   DEEPSEEK_KEY=sk-... node tools/m3-real.cjs
 *
 * 图片层关闭（省钱），截图与运行数据写入 docs/design/shots-m3/。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('./node_modules/puppeteer-core');

const KEY = process.env.DEEPSEEK_KEY || '';
const BASE_URL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const SHOT_DIR = path.join(__dirname, '..', 'docs', 'design', 'shots-m3');
const RESULT_FILE = path.join(SHOT_DIR, 'real-run.json');
const URL = process.env.PPTER_URL || 'http://127.0.0.1:5178/work.html';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean);
const EXE = CHROME_CANDIDATES.find(function (p) { return fs.existsSync(p); });

/** 代理参数：真实网络环境需要与 sandbox 一致 */
function proxyArgs() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY;
  if (!proxy) return [];
  return ['--proxy-server=' + proxy, '--disable-http2', '--ignore-certificate-errors'];
}

/** 等待任务卡结束 */
async function waitCardDone(page, timeout) {
  await page.waitForFunction(function () {
    const cards = document.querySelectorAll('.pipe-card');
    if (!cards.length) return false;
    const badge = cards[cards.length - 1].querySelector('.pipe-badge');
    return badge && ['已完成', '未完成', '已回答'].indexOf(badge.textContent) >= 0;
  }, { timeout: timeout || 240000 });
}

/** 页面内：网络计量（不读取请求头，避免 Key 进入内存快照） */
function installMeter() {
  window.__m3net = { calls: 0, inChars: 0, outChars: 0, streams: 0, usage: null, errors: [] };
  const original = window.fetch;
  window.fetch = async function () {
    const args = arguments;
    const body = args[1] && args[1].body ? String(args[1].body) : '';
    const res = await original.apply(this, args);
    const contentType = String(res.headers.get('content-type') || '');
    try {
      // SSE 只能消费一次，clone 读取会把流式片段重复计入，输出侧不做字符计量
      if (contentType.indexOf('event-stream') >= 0) {
        window.__m3net.calls += 1;
        window.__m3net.streams += 1;
        window.__m3net.inChars += body.length;
        if (!res.ok) window.__m3net.errors.push(res.status);
        return res;
      }
      const clone = res.clone();
      const text = await clone.text();
      window.__m3net.calls += 1;
      window.__m3net.inChars += body.length;
      window.__m3net.outChars += text.length;
      const match = /"usage"\s*:\s*\{[\s\S]{0,200}?\}/.exec(text);
      if (match) {
        try { window.__m3net.usage = JSON.parse('{' + match[0] + '}').usage; } catch (err) { /* 忽略 */ }
      }
      if (!res.ok) window.__m3net.errors.push(res.status + ' ' + String(text).slice(0, 160));
    } catch (err) {
      /* 计量失败不阻断 */
    }
    return res;
  };
}

(async function main() {
  if (!KEY) {
    console.error('ERROR 缺少 DEEPSEEK_KEY：只在运行时注入环境变量，不要写进仓库');
    process.exitCode = 2;
    return;
  }
  if (!EXE) {
    console.error('ERROR 未找到 Chrome');
    process.exitCode = 2;
    return;
  }
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const startedAt = Date.now();
  const report = {
    startedAt: new Date(startedAt).toISOString(),
    baseUrl: BASE_URL,
    model: MODEL,
    imageLayer: 'off',
    steps: []
  };
  let browser = null;
  try {
    browser = await puppeteer.launch({
      executablePath: EXE,
      headless: true,
      protocolTimeout: 900000,
      args: ['--no-sandbox', '--disable-dev-shm-usage'].concat(proxyArgs())
    });
    const page = await browser.newPage();
    page.on('dialog', function (dialog) { dialog.accept(); });
    const pageErrors = [];
    page.on('pageerror', function (e) { pageErrors.push(e.message); });
    await page.setViewport({ width: 1440, height: 980 });
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });

    // 种子：1 页占位 + 真实模型配置 + 关闭图片层 + 开启预演
    await page.evaluate(function (config) {
      localStorage.clear();
      localStorage.setItem('ppter.onboarding.v1', '1');
      localStorage.setItem('ppter.prefs', JSON.stringify({ diffPreview: true }));
      localStorage.setItem('ppter.image.config', JSON.stringify({ enabled: false, key: '', endpoint: '' }));
      localStorage.setItem('ppter.deck.v1', JSON.stringify({
        schemaVersion: 2,
        id: 'deck_m3_real',
        title: 'M3 真实运行',
        createdAt: 1,
        updatedAt: Date.now() + 60000,
        theme: null,
        outline: null,
        slides: [{
          id: 'seed_real',
          role: 'cover',
          title: null,
          notes: '',
          background: { type: 'color', value: '#0a0a0d' },
          elements: []
        }],
        current: 0
      }));
      localStorage.setItem('ppter.ai.config', JSON.stringify(config));
      localStorage.removeItem('ppter.ai.chat.v1');
      localStorage.removeItem('ppter.ai.deck-memory.v1');
    }, { baseUrl: BASE_URL, key: KEY, model: MODEL, mode: 'api', webSearch: false });
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForFunction(function () { return window.__PPTER_READY__ === true; }, { timeout: 15000 });
    await page.evaluate(installMeter);

    // 整稿作用域 + 真实生成
    await page.evaluate(function () {
      const btn = document.querySelector('#aiScope .ai-scope-btn[data-scope="deck"]');
      if (btn) btn.click();
    });
    const t0 = Date.now();
    // 用真实键盘输入，确保框架内部草稿同步（避免只改 value 不触发内部状态）
    await page.click('#aiInput');
    await page.evaluate(function () {
      const input = document.querySelector('#aiInput');
      if (input) input.value = '';
    });
    await page.type('#aiInput', '做一套 12 页的校园创赛路演，科技感', { delay: 8 });
    await page.evaluate(function () {
      document.querySelector('#btnAiSend').click();
    });
    await waitCardDone(page, 300000);
    const outlineReady = await page.evaluate(function () {
      const btn = document.querySelector('#btnDeckGenerate');
      return btn ? btn.textContent : '';
    });
    report.steps.push({ step: 'intent+outline', ms: Date.now() - t0, confirm: outlineReady });
    if (!outlineReady) throw new Error('大纲未生成：' + outlineReady);
    // 预演基线取「大纲已确认、尚未生成」的文档，而不是对话前的空文档
    const baseline = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      return JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current });
    });

    const t1 = Date.now();
    await page.evaluate(function () {
      const replace = document.querySelector('input[name="deckMode"][value="replace"]');
      if (replace) replace.click();
      document.querySelector('#btnDeckGenerate').click();
    });
    // 402 余额不足时立即停止，不重跑
    await page.waitForFunction(function () {
      if (document.querySelector('.deck-diff')) return 'staged';
      const net = window.__m3net;
      if (net && net.errors && net.errors.some(function (e) { return String(e).indexOf('402') === 0; })) return '402';
      return false;
    }, { timeout: 900000, polling: 1000 });
    const stopReason = await page.evaluate(function () {
      if (document.querySelector('.deck-diff')) return 'staged';
      return '402';
    });
    if (stopReason === '402') {
      await page.screenshot({ path: path.join(SHOT_DIR, 'real-402.png') });
      throw new Error('402 Insufficient Balance：余额不足，已按约定立即停止，未重试');
    }
    report.steps.push({ step: 'generate+stage', ms: Date.now() - t1 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'real-diff.png') });

    const staged = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const stageMod = await import('/js/ai/deck-stage.js');
      const stage = stageMod.getStagedChange();
      const outline = stateMod.state.deck.outline;
      return {
        docSlides: stateMod.state.slides.length,
        items: stage.diff.items.length,
        stats: stage.diff.stats,
        outlinePages: outline.items.length,
        failed: outline.items.filter(function (i) { return i.status === 'failed'; }).length,
        net: window.__m3net,
        doc: JSON.stringify({ deck: stateMod.state.deck, slides: stateMod.state.slides, current: stateMod.state.current })
      };
    });
    report.staged = {
      docSlides: staged.docSlides,
      items: staged.items,
      stats: staged.stats,
      outlinePages: staged.outlinePages,
      failed: staged.failed,
      unchanged: staged.doc === baseline,
      net: staged.net
    };

    // 接受整稿
    const t2 = Date.now();
    await page.evaluate(function () {
      document.querySelector('[data-diff-act="accept"]').click();
    });
    await page.waitForFunction(function () { return !document.querySelector('.deck-diff'); }, { timeout: 60000 });
    const applied = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const audit = await import('/js/deck/audit.js');
      const outline = stateMod.state.deck.outline;
      return {
        slides: stateMod.state.slides.length,
        generated: outline.items.filter(function (i) { return i.status === 'generated'; }).length,
        failed: outline.items.filter(function (i) { return i.status === 'failed'; }).length,
        historyPast: stateMod.state.history.past.length,
        audit: audit.auditDeck({ slides: stateMod.state.slides, deck: stateMod.state.deck })
      };
    });
    report.steps.push({ step: 'accept', ms: Date.now() - t2 });
    report.applied = {
      slides: applied.slides,
      generated: applied.generated,
      failed: applied.failed,
      historyPast: applied.historyPast,
      audit: {
        total: applied.audit.total,
        errorCount: applied.audit.errorCount,
        fixable: applied.audit.fixable,
        manual: applied.audit.manual,
        counts: applied.audit.counts
      }
    };
    await page.screenshot({ path: path.join(SHOT_DIR, 'real-deck.png') });

    // 体检面板截图
    await page.evaluate(function () {
      const btn = document.querySelector('#btnDeckAudit');
      if (btn) btn.click();
    });
    await page.waitForSelector('.deck-audit', { visible: true, timeout: 15000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'real-audit-before.png') });

    // 一键修复
    const t3 = Date.now();
    const repaired = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const audit = await import('/js/deck/audit.js');
      const historyBefore = stateMod.state.history.past.length;
      const before = audit.auditDeck({ slides: stateMod.state.slides, deck: stateMod.state.deck });
      const btn = document.querySelector('[data-audit-act="repair"]');
      if (btn && !btn.disabled) btn.click();
      const after = audit.auditDeck({ slides: stateMod.state.slides, deck: stateMod.state.deck });
      return {
        before: { total: before.total, fixable: before.fixable, manual: before.manual, counts: before.counts },
        after: { total: after.total, fixable: after.fixable, manual: after.manual, counts: after.counts },
        historyDelta: stateMod.state.history.past.length - historyBefore
      };
    });
    report.steps.push({ step: 'repair', ms: Date.now() - t3 });
    report.repair = repaired;
    await page.screenshot({ path: path.join(SHOT_DIR, 'real-audit-after.png') });

    // 幂等：再点一次（按钮应禁用；直接调用修复模块验证 changed=false）
    const idempotent = await page.evaluate(async function () {
      const stateMod = await import('/js/core/state.js');
      const repair = await import('/js/ai/deck-repair.js');
      const again = repair.repairDeck(stateMod.state.slides, stateMod.state.deck, stateMod.state.deck.theme);
      return { changed: again.changed, buttonDisabled: !!(document.querySelector('[data-audit-act="repair"]') || {}).disabled };
    });
    report.idempotent = idempotent;

    // 逐页截图（单页视图）
    const shots = [];
    const count = await page.evaluate(async function () {
      return (await import('/js/core/state.js')).state.slides.length;
    });
    for (let i = 0; i < count; i++) {
      await page.evaluate(async function (index) {
        const view = await import('/js/ui/deck-view.js');
        const slides = await import('/js/slides/slides.js');
        view.setViewMode('canvas');
        slides.goToSlide(index);
      }, i);
      await new Promise(function (resolve) { setTimeout(resolve, 220); });
      const name = 'real-slide-' + String(i + 1).padStart(2, '0') + '.png';
      const slide = await page.$('#slide');
      if (slide) await slide.screenshot({ path: path.join(SHOT_DIR, name) });
      shots.push(name);
    }
    report.screenshots = shots.concat([
      'real-diff.png', 'real-deck.png', 'real-audit-before.png', 'real-audit-after.png'
    ]);

    // 输入侧字符可计；SSE 输出不做字符计量，费用以两次 /user/balance 差值为准
    const net = await page.evaluate(function () { return window.__m3net; });
    const inTokens = Math.round(net.inChars * 0.55);
    report.net = net;
    report.usageEstimate = {
      inChars: net.inChars,
      inTokens: inTokens,
      note: '流式输出无法可靠计字符；模型费用以账户余额差值为准'
    };
    report.elapsedMs = Date.now() - startedAt;
    report.pageErrors = pageErrors;
    const repairDeltaOk = repaired.before.fixable === 0
      ? repaired.historyDelta === 0
      : repaired.historyDelta === 1;
    report.ok = pageErrors.length === 0 && applied.slides >= 6 &&
      staged.doc === baseline && repairDeltaOk && idempotent.changed === false;

    // 清理测试浏览器里的密钥
    await page.evaluate(function () {
      localStorage.removeItem('ppter.ai.config');
      localStorage.removeItem('ppter.ai.chat.v1');
    });
    fs.writeFileSync(RESULT_FILE, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      ok: report.ok,
      pages: applied.slides,
      failed: applied.failed,
      staged: report.staged.stats,
      auditBefore: repaired.before,
      auditAfter: repaired.after,
      idempotent: idempotent.changed,
      net: { calls: net.calls, inTokens: inTokens, streams: net.streams },
      elapsedMs: report.elapsedMs,
      screenshots: report.screenshots,
      errors: pageErrors.slice(0, 3)
    }, null, 2));
  } catch (err) {
    report.ok = false;
    report.error = err && err.message ? err.message : String(err);
    try { fs.writeFileSync(RESULT_FILE, JSON.stringify(report, null, 2)); } catch (e) { /* 忽略 */ }
    console.error('FATAL', err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
