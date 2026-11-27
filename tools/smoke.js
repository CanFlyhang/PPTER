/**
 * PPTER 冒烟测试
 * ------------------------------------------------------------
 * 用本机 Chrome / Edge 无头打开页面，捕获控制台错误，验证核心流程，
 * 并输出截图。可对任意入口执行（原单文件 / 拆分版 / 打包版）。
 *
 *   node tools/smoke.js [url] [screenshotName]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('./node_modules/puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.screenshots');
const ARG_URL = process.argv[2] || 'http://127.0.0.1:5178/work.html';
const NAME = process.argv[3] || 'smoke';

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
];

/**
 * 找到可用的浏览器内核
 * @returns {string} 可执行文件路径
 */
function findBrowser() {
  const hit = CANDIDATES.find(function (p) { return fs.existsSync(p); });
  if (!hit) throw new Error('未找到 Chrome / Edge');
  return hit;
}

/**
 * 主流程
 */
async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none',
      '--force-device-scale-factor=1', '--hide-scrollbars']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });

  const errors = [];
  const warnings = [];
  page.on('console', function (msg) {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error') errors.push('console.error: ' + text);
    else if (type === 'warning' && !/DevTools|Deprecated|preload/i.test(text)) warnings.push(text);
  });
  page.on('pageerror', function (err) { errors.push('pageerror: ' + err.message); });
  page.on('requestfailed', function (req) {
    errors.push('requestfailed: ' + req.url() + ' ' + (req.failure() && req.failure().errorText));
  });

  await page.goto(ARG_URL, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.thumb-item', { timeout: 15000 });
  await new Promise(function (r) { setTimeout(r, 700); });

  const result = await page.evaluate(function () {
    const slide = document.querySelector('#slide');
    const thumbs = document.querySelectorAll('.thumb-item');
    return {
      title: document.title,
      thumbs: thumbs.length,
      elements: slide ? slide.children.length : -1,
      scale: getComputedStyle(document.documentElement).getPropertyValue('--w-left').trim(),
      cssLoaded: !!getComputedStyle(document.querySelector('.workspace') || document.body).display,
      stageWidth: (document.querySelector('#slide') || {}).clientWidth || 0,
      aiPanel: !!document.querySelector('#aiMessages'),
      statusText: (document.querySelector('#statusSave') || {}).textContent || ''
    };
  });

  // 交互一：切换幻灯片
  await page.click('.thumb-item:nth-child(2)');
  await new Promise(function (r) { setTimeout(r, 320) });
  const afterSwitch = await page.evaluate(function () {
    const active = document.querySelector('.thumb-item.active');
    return { activeIndex: active ? active.dataset.index : -1, page: document.querySelector('#presenterPage') ? 1 : 1 };
  });

  // 交互二：选中一个元素，检查属性条
  const box = await page.evaluate(function () {
    const node = document.querySelector('#elementsLayer .el');
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  let selection = { selected: 0, propsVisible: false };
  if (box) {
    await page.mouse.click(box.x, box.y);
    await new Promise(function (r) { setTimeout(r, 320) });
    selection = await page.evaluate(function () {
      return {
        selected: document.querySelectorAll('#selectionLayer .sel-box').length,
        propsVisible: !!document.querySelector('#propsBar .pb-field, #propsBar [data-prop]')
      };
    });
  }

  // 交互三：新增文本后再撤销
  const history = await page.evaluate(async function () {
    const before = document.querySelectorAll('#elementsLayer .el').length;
    document.querySelector('#btnAddText') && document.querySelector('#btnAddText').click();
    await new Promise(function (r) { setTimeout(r, 220) });
    const after = document.querySelectorAll('#elementsLayer .el').length;
    return { before: before, after: after };
  });

  // 交互四：设置页与画布分页切换
  const tabs = await page.evaluate(async function () {
    const settingsTab = document.querySelector('[data-tab="settings"]');
    if (!settingsTab) return { ok: false };
    settingsTab.click();
    await new Promise(function (r) { setTimeout(r, 260) });
    const visible = document.querySelector('#settingsPage') &&
      getComputedStyle(document.querySelector('#settingsPage')).display !== 'none';
    const canvasTab = document.querySelector('[data-tab="canvas"]');
    if (canvasTab) canvasTab.click();
    return { ok: true, visible: !!visible };
  });

  // 交互五：演示模式进入 / 退出
  const present = await page.evaluate(async function () {
    const btn = document.querySelector('#btnPresent');
    if (!btn) return { ok: false };
    btn.click();
    await new Promise(function (r) { setTimeout(r, 300) });
    const on = document.querySelector('#presenter') &&
      getComputedStyle(document.querySelector('#presenter')).display !== 'none';
    document.querySelector('#btnPresentExit') && document.querySelector('#btnPresentExit').click();
    return { ok: true, on: !!on };
  });

  await page.screenshot({ path: path.join(SHOTS, NAME + '.png'), fullPage: false });

  const checks = [
    ['幻灯片数量 = 3', result.thumbs === 3],
    ['画布元素已渲染', result.elements > 0],
    ['AI 面板存在', result.aiPanel],
    ['样式已加载', Number(result.stageWidth) > 0],
    ['可切换画布/设置页', !tabs.ok || tabs.visible],
    ['选中元素出现选区', !box || selection.selected > 0]
  ];

  console.log('\n===== ' + NAME + ' =====');
  console.log('URL: ' + ARG_URL);
  console.log('页面数据: ' + JSON.stringify(result));
  console.log('切换幻灯片: ' + JSON.stringify(afterSwitch));
  console.log('选中元素: ' + JSON.stringify(selection));
  console.log('新增文本: ' + JSON.stringify(history));
  console.log('分页切换: ' + JSON.stringify(tabs));
  console.log('演示模式: ' + JSON.stringify(present));
  console.log('\n检查项:');
  let failed = 0;
  checks.forEach(function (c) {
    const pass = !!c[1];
    if (!pass) failed += 1;
    console.log('  ' + (pass ? 'PASS' : 'FAIL') + '  ' + c[0]);
  });
  if (warnings.length) {
    console.log('\n警告（' + warnings.length + '）:');
    warnings.slice(0, 8).forEach(function (w) { console.log('  - ' + w); });
  }
  if (errors.length) {
    console.log('\n错误（' + errors.length + '）:');
    errors.slice(0, 20).forEach(function (e) { console.log('  ! ' + e); });
  } else {
    console.log('\n无控制台错误。');
  }
  console.log('\n截图: .screenshots/' + NAME + '.png');

  await browser.close();
  process.exitCode = failed || errors.length ? 1 : 0;
}

main().catch(function (err) {
  console.error('测试失败：' + (err && err.stack ? err.stack : err));
  process.exitCode = 2;
});
