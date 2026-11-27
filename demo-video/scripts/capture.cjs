const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const puppeteer = require(path.resolve(__dirname, '../../tools/node_modules/puppeteer-core'));
const { installMock } = require('./mock-agent.cjs');
const { startRecorder } = require('./screencast.cjs');

const ROOT = path.resolve(__dirname, '../..');
const OUTPUT_DIR = path.resolve(__dirname, '../public/capture');
const WORKBENCH_URL = process.env.PPTER_URL || 'http://127.0.0.1:5178/work.html';
const VIDEO_PATH = path.join(OUTPUT_DIR, 'workbench.webm');
const COMPATIBLE_VIDEO_PATH = path.join(OUTPUT_DIR, 'workbench.mp4');
const PROMPT = '生成一页高级感智慧农业 PPT，包含感知、决策、执行三个模块。';
const TARGET_RAW_SECONDS = 28;
const EDIT_TEXT = '让土地自己说话';

const INITIAL_DECK = {
  slides: [{
    id: 'demo-slide',
    background: { type: 'color', value: '#0d1512' },
    elements: []
  }],
  current: 0
};

/** 等待指定毫秒数。 */
function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

/** 检查本地工作台服务是否已经可访问。 */
async function isServerOnline() {
  try {
    const response = await fetch(WORKBENCH_URL, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch (error) {
    return false;
  }
}

/** 必要时启动项目原有静态服务器，并等待服务就绪。 */
async function ensureServer() {
  if (await isServerOnline()) return null;
  const server = spawn(process.execPath, [path.join(ROOT, 'tools/serve.js'), '5178'], {
    cwd: ROOT,
    stdio: 'ignore'
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await sleep(150);
    if (await isServerOnline()) return server;
  }
  server.kill();
  throw new Error('本地工作台服务启动失败');
}

/** 定位本机 Edge 或 Chrome 浏览器。 */
function findBrowser() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  const executable = candidates.find(function (candidate) { return fs.existsSync(candidate); });
  if (!executable) throw new Error('未找到可用的 Edge 或 Chrome 浏览器');
  return executable;
}

/** 在录制页面注入高分辨率自定义光标和点击波纹。 */
function installCursor() {
  const style = document.createElement('style');
  style.id = 'demo-cursor-style';
  style.textContent = `
    * { cursor: none !important; }
    @keyframes demo-click-ripple {
      0% { opacity: .65; transform: translate(-50%, -50%) scale(.25); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(1.5); }
    }
  `;
  document.head.appendChild(style);
  const cursor = document.createElement('div');
  cursor.id = 'demo-cursor';
  cursor.style.cssText = 'position:fixed;left:0;top:0;width:34px;height:34px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 3px 5px rgba(0,0,0,.28));will-change:transform;';
  cursor.innerHTML = '<svg width="34" height="34" viewBox="0 0 34 34" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7 3.5L7 26L13 20.3L17 30L21.3 27.8L17.3 18.7L26 18.2L7 3.5Z" fill="#FAFAFA" stroke="#18181B" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  document.body.appendChild(cursor);
  const move = function (event) {
    cursor.style.transform = `translate(${event.clientX - 4}px, ${event.clientY - 3}px)`;
  };
  document.addEventListener('mousemove', move, true);
  document.addEventListener('mousedown', function (event) {
    const ripple = document.createElement('div');
    ripple.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;width:62px;height:62px;border:2px solid #52525b;border-radius:50%;z-index:2147483646;pointer-events:none;animation:demo-click-ripple .48s ease-out forwards;`;
    document.body.appendChild(ripple);
    setTimeout(function () { ripple.remove(); }, 520);
  }, true);
  cursor.style.transform = 'translate(960px, 540px)';
  return true;
}

/** 读取元素中心坐标，作为真实鼠标移动与点击目标。 */
async function elementCenter(page, selector) {
  return page.$eval(selector, function (node) {
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
}

/** 按文本内容定位画布元素，返回中心坐标与元素 id。 */
async function findTextElement(page, keyword) {
  return page.evaluate(function (keyword) {
    const nodes = Array.from(document.querySelectorAll('#elementsLayer .el-text'));
    const node = nodes.find(function (item) { return (item.textContent || '').indexOf(keyword) >= 0; });
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return {
      id: node.dataset.id,
      left: node.style.left,
      text: node.textContent,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    };
  }, keyword);
}

/** 以缓入缓出轨迹移动真实鼠标，驱动页面内可见光标。 */
async function moveCursor(page, from, to, durationMs) {
  const steps = Math.max(12, Math.round(durationMs / 18));
  for (let index = 1; index <= steps; index += 1) {
    const t = index / steps;
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    await page.mouse.move(
      from.x + (to.x - from.x) * eased,
      from.y + (to.y - from.y) * eased
    );
    await sleep(18);
  }
}

/** 执行一次带短暂按压停顿的真实鼠标点击。 */
async function clickAt(page, point) {
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await sleep(105);
  await page.mouse.up();
}

/** 按住并拖动元素，产生真实的移动与吸附反馈。 */
async function dragElement(page, from, delta, durationMs) {
  await page.mouse.move(from.x, from.y);
  await sleep(160);
  await page.mouse.down();
  await sleep(170);
  const steps = Math.max(12, Math.round(durationMs / 22));
  for (let index = 1; index <= steps; index += 1) {
    const t = index / steps;
    const eased = 1 - Math.pow(1 - t, 2);
    await page.mouse.move(from.x + delta.x * eased, from.y + delta.y * eased);
    await sleep(22);
  }
  await sleep(180);
  await page.mouse.up();
}

/** 发送一次组合键，例如 Ctrl+Z。 */
async function pressShortcut(page, keyName, key) {
  await page.keyboard.down('Control');
  await sleep(60);
  await page.keyboard.press(key);
  await page.keyboard.up('Control');
}

/** 读取录制文件精确时长，供 Remotion 时间线自动适配。 */
function probeDuration(filePath) {
  const output = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', filePath
  ], { encoding: 'utf8' });
  return Number.parseFloat(output.trim());
}

/** 采集真实工作台操作、Agent 生成过程、元素编辑与撤销回退。 */
async function capture() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  let server = null;
  let browser = null;
  let recorder = null;
  const events = [];
  const consoleErrors = [];
  const checks = {};
  const startedAt = Date.now();
  let recordingStart = 0;
  const mark = function (name) {
    events.push({ name, seconds: Number(((performance.now() - recordingStart) / 1000).toFixed(3)) });
  };

  try {
    server = await ensureServer();
    browser = await puppeteer.launch({
      executablePath: findBrowser(),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--font-render-hinting=none']
    });
    const page = await browser.newPage();
    // 录屏按 1:1 采集，成片中不做放大推镜，保证文字保持原生锐度
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
    page.on('pageerror', function (error) { consoleErrors.push(error.message); });
    page.on('console', function (message) {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto(WORKBENCH_URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.evaluate(function (deck) {
      localStorage.setItem('ppter.deck.v1', JSON.stringify(deck));
      localStorage.setItem('ppter.ai.config', JSON.stringify({
        baseUrl: 'http://127.0.0.1:9/v1', key: 'demo-key',
        model: 'deepseek-flash', mode: 'api', webSearch: false
      }));
      localStorage.removeItem('ppter.ai.chat.v1');
      localStorage.removeItem('ppter.ai.memory.v1');
      localStorage.setItem('ppter.onboarding.v1', '1');
    }, INITIAL_DECK);
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForSelector('#aiInput');
    await page.evaluate(installMock);
    await page.evaluate(installCursor);
    await page.evaluate(function () {
      document.documentElement.requestFullscreen = function () { return Promise.resolve(); };
    });
    await sleep(500);

    recorder = await startRecorder(page, {
      frameDir: path.join(OUTPUT_DIR, 'frames'),
      videoPath: COMPATIBLE_VIDEO_PATH,
      fps: 30,
      quality: 96,
      width: 1920,
      height: 1080
    });
    recordingStart = performance.now();
    mark('workspace');
    let cursor = { x: 960, y: 540 };
    await sleep(700);

    const inputPoint = await elementCenter(page, '#aiInput');
    await moveCursor(page, cursor, inputPoint, 760);
    cursor = inputPoint;
    await sleep(170);
    await clickAt(page, inputPoint);
    mark('input-click');
    await sleep(320);

    mark('typing-start');
    for (const character of PROMPT) {
      await page.keyboard.sendCharacter(character);
      await sleep(46);
    }
    mark('typing-end');
    await sleep(380);

    const sendPoint = await elementCenter(page, '#btnAiSend');
    await moveCursor(page, cursor, sendPoint, 620);
    cursor = sendPoint;
    await sleep(160);
    await clickAt(page, sendPoint);
    mark('send-click');

    try {
      await page.waitForFunction(function () {
        const cards = document.querySelectorAll('.pipe-card');
        if (!cards.length) return false;
        const badge = cards[cards.length - 1].querySelector('.pipe-badge');
        return badge && badge.textContent === '已完成';
      }, { timeout: 25000 });
    } catch (error) {
      const debug = await page.evaluate(function () {
        return {
          inputValue: document.querySelector('#aiInput').value,
          cardText: Array.from(document.querySelectorAll('.pipe-card')).map(function (node) { return node.innerText; }),
          messages: document.querySelector('#aiMessages').innerText,
          mockLog: window.__ppterLog,
          runtimeErrors: window.__ppterErrors,
          deck: JSON.parse(localStorage.getItem('ppter.deck.v1'))
        };
      });
      fs.writeFileSync(path.join(OUTPUT_DIR, 'timeout-debug.json'), JSON.stringify(debug, null, 2));
      await page.screenshot({ path: path.join(OUTPUT_DIR, 'timeout-debug.png'), type: 'png' });
      console.error('Agent 现场：' + JSON.stringify({ inputValue: debug.inputValue, cardText: debug.cardText, messages: debug.messages, mockLog: debug.mockLog, runtimeErrors: debug.runtimeErrors }, null, 2));
      throw error;
    }
    mark('agent-complete');
    await sleep(1300);

    // 拖拽指标元素，演示元素可自由移动
    const kpi = await findTextElement(page, '+18%');
    if (!kpi) throw new Error('未找到指标元素');
    checks.kpiLeftBefore = kpi.left;
    await moveCursor(page, cursor, { x: kpi.x, y: kpi.y }, 620);
    cursor = { x: kpi.x, y: kpi.y };
    await sleep(180);
    mark('drag-start');
    await dragElement(page, cursor, { x: 96, y: -54 }, 820);
    mark('drag-end');
    const kpiAfterDrag = await findTextElement(page, '+18%');
    checks.kpiLeftAfterDrag = kpiAfterDrag.left;
    await sleep(520);

    // 双击标题就地编辑，改写字面内容
    const title = await findTextElement(page, '让每一寸土地');
    if (!title) throw new Error('未找到标题元素');
    checks.titleBefore = title.text;
    await page.evaluate(function () {
      const active = document.activeElement;
      if (active && active.blur) active.blur();
    });
    await moveCursor(page, cursor, { x: title.x, y: title.y }, 620);
    cursor = { x: title.x, y: title.y };
    await sleep(180);
    await page.mouse.click(title.x, title.y, { clickCount: 2, delay: 70 });
    await sleep(320);
    // 兜底：若原生双击未进入编辑，则补发同位置的双击事件
    const editing = await page.evaluate(function () {
      return !!document.querySelector('#elementsLayer .txt[contenteditable="true"]');
    });
    if (!editing) {
      await page.evaluate(function () {
        const node = Array.from(document.querySelectorAll('#elementsLayer .el-text'))
          .find(function (item) { return (item.textContent || '').indexOf('让每一寸土地') >= 0; });
        if (node) node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
      });
      await sleep(320);
    }
    mark('edit-open');
    await sleep(480);
    for (const character of EDIT_TEXT) {
      await page.keyboard.sendCharacter(character);
      await sleep(46);
    }
    mark('edit-type-end');
    await sleep(420);
    // 用 Escape 提交编辑，避免组合键误触其他面板
    await page.keyboard.press('Escape');
    await sleep(880);
    const titleAfterEdit = await findTextElement(page, '让土地自己说话');
    checks.titleAfterEdit = titleAfterEdit ? titleAfterEdit.text : '';
    mark('edit-commit');
    await sleep(900);

    // 第一次撤销：恢复文案
    await pressShortcut(page, 'Ctrl+Z', 'z');
    await sleep(1050);
    const titleAfterUndo = await findTextElement(page, '让每一寸土地');
    checks.titleAfterUndo = titleAfterUndo ? titleAfterUndo.text : '';
    mark('undo-text');
    await sleep(720);

    // 第二次撤销：恢复元素位置
    await pressShortcut(page, 'Ctrl+Z', 'z');
    await sleep(1000);
    const kpiAfterUndo = await findTextElement(page, '+18%');
    checks.kpiLeftAfterUndo = kpiAfterUndo ? kpiAfterUndo.left : '';
    mark('undo-drag');
    await sleep(1000);

    const presentPoint = await elementCenter(page, '#btnPresent');
    await moveCursor(page, cursor, presentPoint, 620);
    cursor = presentPoint;
    await sleep(140);
    await clickAt(page, presentPoint);
    mark('present-click');
    await page.waitForSelector('#presenterStage .slide-surface');
    await sleep(4200);

    const elapsed = (performance.now() - recordingStart) / 1000;
    if (elapsed < TARGET_RAW_SECONDS) await sleep((TARGET_RAW_SECONDS - elapsed) * 1000);
    mark('recording-end');
    await recorder.stop();
    recorder = null;

    const report = await page.evaluate(function () {
      const cards = document.querySelectorAll('.pipe-card');
      const card = cards[cards.length - 1];
      return {
        badge: card ? card.querySelector('.pipe-badge').textContent : '',
        steps: card ? Array.from(card.querySelectorAll('.pipe-step-name')).map(function (node) { return node.textContent; }) : [],
        elementCount: document.querySelectorAll('#presenterStage .el').length,
        presenterPage: document.querySelector('#presenterPage').textContent,
        mockLog: window.__ppterLog,
        runtimeErrors: window.__ppterErrors,
        deck: JSON.parse(localStorage.getItem('ppter.deck.v1'))
      };
    });

    // 重新截取一张干净的高分屏结果图，用于成片尾段展示
    await page.evaluate(function () {
      const cursorNode = document.querySelector('#demo-cursor');
      if (cursorNode) cursorNode.style.display = 'none';
      const cursorStyle = document.querySelector('#demo-cursor-style');
      if (cursorStyle) cursorStyle.remove();
      const cleanStyle = document.createElement('style');
      cleanStyle.textContent = '.presenter-ui { display: none !important; }';
      document.head.appendChild(cleanStyle);
      document.querySelector('#btnPresentExit').click();
    });
    await page.mouse.move(10, 10);
    await page.evaluate(function () { document.querySelector('#btnPresent').click(); });
    await page.waitForSelector('#presenterStage .slide-surface');
    await sleep(2600);
    await page.screenshot({ path: path.join(OUTPUT_DIR, 'result.png'), type: 'png' });

    const duration = probeDuration(COMPATIBLE_VIDEO_PATH);
    const metadata = {
      prompt: PROMPT,
      duration,
      recordedAt: new Date(startedAt).toISOString(),
      events
    };
    fs.writeFileSync(path.join(OUTPUT_DIR, 'events.json'), JSON.stringify(metadata, null, 2));
    fs.writeFileSync(path.join(OUTPUT_DIR, 'report.json'), JSON.stringify({
      ...report,
      deck: undefined,
      checks,
      consoleErrors
    }, null, 2));
    fs.writeFileSync(path.join(OUTPUT_DIR, 'deck.json'), JSON.stringify(report.deck, null, 2));
    fs.copyFileSync(path.join(OUTPUT_DIR, 'events.json'), path.resolve(__dirname, '../src/capture-events.json'));

    if (report.badge !== '已完成') throw new Error('Agent 未完成：' + report.badge);
    if (report.elementCount < 16) throw new Error('结果元素数量异常：' + report.elementCount);
    if (report.presenterPage.trim() !== '1 / 1') throw new Error('演示页码异常：' + report.presenterPage);
    if (checks.kpiLeftAfterDrag === checks.kpiLeftBefore) throw new Error('元素拖拽未生效');
    if (checks.titleAfterEdit.indexOf('让土地自己说话') < 0) throw new Error('文本编辑未生效：' + checks.titleAfterEdit);    if (checks.titleAfterUndo.indexOf('让每一寸土地') < 0) throw new Error('撤销未恢复标题');
    if (checks.kpiLeftAfterUndo !== checks.kpiLeftBefore) {
      throw new Error('撤销未恢复元素位置：' + checks.kpiLeftAfterUndo + ' / ' + checks.kpiLeftBefore);
    }
    if (consoleErrors.length || report.runtimeErrors.length) {
      throw new Error('录制出现控制台错误：' + consoleErrors.concat(report.runtimeErrors).join('\n'));
    }
    console.log(JSON.stringify({ ok: true, duration, events, elementCount: report.elementCount, checks }, null, 2));
  } finally {
    if (recorder) await recorder.stop().catch(function () {});
    if (browser) await browser.close();
    if (server) server.kill();
  }
}

capture().catch(function (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
