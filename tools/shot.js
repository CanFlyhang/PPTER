/**
 * PPTER 定妆截图
 * ------------------------------------------------------------
 * 只加载页面、等稳定后截图，不做任何交互，用于拆分前后的 UI 等价对比。
 *   node tools/shot.js <url> <name>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('./node_modules/puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.screenshots');
const URL = process.argv[2] || 'http://127.0.0.1:5178/work.html';
const NAME = process.argv[3] || 'shot';
const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
];

(async function () {
  fs.mkdirSync(SHOTS, { recursive: true });
  const exe = CANDIDATES.find(function (p) { return fs.existsSync(p); });
  const browser = await puppeteer.launch({
    executablePath: exe, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--force-device-scale-factor=1']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); });
  page.on('console', function (m) { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.thumb-item', { timeout: 15000 });
  // 关掉光标闪烁与动画，保证像素稳定
  await page.evaluate(function () {
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    document.head.appendChild(style);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  });
  await new Promise(function (r) { setTimeout(r, 900); });
  await page.screenshot({ path: path.join(SHOTS, NAME + '.png') });
  await browser.close();
  if (errors.length) {
    console.log(NAME + ' 有错误：' + errors.slice(0, 5).join(' | '));
    process.exitCode = 1;
  } else {
    console.log(NAME + ' 截图完成（无控制台错误）→ .screenshots/' + NAME + '.png');
  }
})().catch(function (e) { console.error(e.message); process.exitCode = 2; });