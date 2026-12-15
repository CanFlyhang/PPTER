/**
 * 快速诊断：加载页面并打印控制台消息与网络失败
 *   node tools/diag.js [url]
 */
'use strict';

const fs = require('fs');
const puppeteer = require('./node_modules/puppeteer-core');

const URL = process.argv[2] || 'http://127.0.0.1:5178/work.html';
const CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean);

(async function () {
  const exe = CANDIDATES.find(function (p) { return fs.existsSync(p); });
  const browser = await puppeteer.launch({
    executablePath: exe, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  page.on('console', function (m) { console.log('[' + m.type() + '] ' + m.text()); });
  page.on('pageerror', function (e) { console.log('[pageerror] ' + e.message); });
  page.on('requestfailed', function (r) {
    console.log('[reqfail] ' + r.url() + ' ' + (r.failure() && r.failure().errorText));
  });
  page.on('response', function (r) {
    if (r.status() >= 400) console.log('[http ' + r.status() + '] ' + r.url());
  });
  await page.goto(URL, { waitUntil: 'load', timeout: 20000 });
  await new Promise(function (r) { setTimeout(r, 1500); });
  const info = await page.evaluate(function () {
    return {
      thumbs: document.querySelectorAll('.thumb-item').length,
      elCount: document.querySelectorAll('#elementsLayer .el').length,
      hasSlide: !!document.querySelector('#slide')
    };
  });
  console.log('页面状态：' + JSON.stringify(info));
  await browser.close();
})().catch(function (e) { console.error('diag 失败：' + e.message); process.exitCode = 1; });