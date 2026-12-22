const puppeteer = require('./node_modules/puppeteer-core');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.PPTER_URL || 'http://127.0.0.1:5178/work.html';

const DECK = {
  slides: [{
    id: 's1',
    background: { type: 'color', value: '#ffffff' },
    elements: [
      { id: 's1bg', type: 'shape', shape: 'rect', x: 0, y: 0, w: 1280, h: 720, rotation: 0, fill: '#ffffff', fillOpacity: 1, stroke: '#ffffff', strokeWidth: 0, strokeOpacity: 1, radius: 0, opacity: 1 },
      { id: 't2', type: 'text', x: 100, y: 80, w: 900, h: 90, rotation: 0, text: 'AI 提效工具', fontSize: 60, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 800, italic: false, underline: false, color: '#18181b', align: 'left', valign: 'top', lineHeight: 1.2, letterSpacing: 1, opacity: 1 },
      { id: 't1', type: 'text', x: 100, y: 320, w: 900, h: 60, rotation: 0, text: '模型 · Agent Harness · 插件', fontSize: 12, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 400, italic: false, underline: false, color: '#18181b', align: 'left', valign: 'top', lineHeight: 1.6, letterSpacing: 0.2, opacity: 1 },
      { id: 't3', type: 'text', x: 100, y: 420, w: 900, h: 80, rotation: 0, text: '三层能力相乘，而不是简单叠加', fontSize: 16, fontFamily: '"Microsoft YaHei", sans-serif', fontWeight: 400, italic: false, underline: false, color: '#52525b', align: 'left', valign: 'top', lineHeight: 1.7, letterSpacing: 0, opacity: 1 }
    ]
  }],
  current: 0
};

/** 页面内 Mock 模型 */
function installMock() {
  window.__mode = 'normal';
  window.__reviewCount = 0;
  window.__ppterLog = [];
  window.__ppterErrors = [];
  window.addEventListener('error', function (e) { window.__ppterErrors.push(String(e.message || e)); });
  const enc = new TextEncoder();

  function sseResponse(reasoning, content) {
    const payloads = [];
    String(reasoning || '').match(/[\s\S]{1,16}/g)?.forEach(function (part) {
      payloads.push({ choices: [{ delta: { reasoning_content: part } }] });
    });
    String(content || '').match(/[\s\S]{1,20}/g)?.forEach(function (part) {
      payloads.push({ choices: [{ delta: { content: part } }] });
    });
    const stream = new ReadableStream({
      async start(controller) {
        for (const payload of payloads) {
          controller.enqueue(enc.encode('data: ' + JSON.stringify(payload) + '\n\n'));
          await new Promise(function (resolve) { setTimeout(resolve, 2); });
        }
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  function jsonResponse(obj) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function decisionFor(state) {
    if (!state.intent) return { next: 'intent', reason: '先理解需求' };
    if (state.intent.task === 'qa') return { next: 'answer', reason: '问答任务直接回答' };
    const beautify = state.intent.task === 'beautify' || state.intent.scope === 'restyle';
    const fullPage = state.intent.scope === 'full_page';
    if (beautify) {
      if (!state.audit) return { next: 'audit', reason: '先提取视觉结构' };
      if (!state.plan) return { next: 'restyle', reason: '保留原设计做精修' };
    } else if (fullPage) {
      if (!state.content) return { next: 'content', reason: '先生成文本内容' };
      if (!state.assets) return { next: 'assets', reason: '再选择或搜索素材' };
      if (!state.plan) return { next: 'layout', reason: '把内容与素材排成页面' };
    } else {
      if (!state.resolution) return { next: 'resolve', reason: '先锁定模糊指代' };
      if (!state.plan) return { next: 'plan', reason: '生成方案' };
    }
    if (!state.review) return { next: 'review', reason: '交给方案评审检查' };
    if (!state.review.ok) return { next: 'repair', reason: '评审未通过，修复方案' };
    if (!state.compiled) return { next: 'compile', reason: '编译为动作' };
    if (!state.validation) return { next: 'validate', reason: '执行代码校验' };
    if (!state.validation.ok) return { next: 'repair', reason: '校验未通过，修复方案' };
    return { next: 'finish', reason: '评审与校验均通过，应用并结束' };
  }

  function fontPlan() {
    return {
      mode: 'patch',
      summary: '正文小字改为楷体并放大到16px',
      actions: [{
        action: 'updateElement',
        id: 't1',
        patch: {
          fontSize: 16,
          fontFamily: '"KaiTi", "STKaiti", "Kaiti SC", 楷体, serif',
          lineHeight: 1.6,
          letterSpacing: 0.2
        }
      }]
    };
  }

  window.fetch = async function (url, options) {
    const body = JSON.parse(options.body);
    const system = body.messages[0].content;
    const user = body.messages[1].content;
    let type = 'other';
    if (system.indexOf('总控 Agent') >= 0) type = 'orchestrator';
    else if (system.indexOf('需求分析师') >= 0) type = 'intent';
    else if (system.indexOf('编辑协议修复器') >= 0) type = 'repair';
    else if (system.indexOf('美化排版 Agent') >= 0) type = 'restyle';
    else if (system.indexOf('文本策划 Agent') >= 0) type = 'content';
    else if (system.indexOf('素材 Agent') >= 0) type = 'assets';
    else if (system.indexOf('排版 Agent') >= 0) type = 'layout';
    else if (system.indexOf('资深 PPT 内容策划') >= 0) type = 'plan';
    else if (system.indexOf('视觉评审 Agent') >= 0) type = 'review';
    else if (system.indexOf('PPT 设计助手') >= 0) type = 'answer';
    window.__ppterLog.push({ type: type, user: user, stream: body.stream === true });

    if (type === 'orchestrator') {
      const marker = '任务状态（JSON）：';
      const at = user.indexOf(marker);
      let state = {};
      if (at >= 0) {
        try { state = JSON.parse(user.slice(at + marker.length).trim()); } catch (e) { state = {}; }
      }
      return jsonResponse(decisionFor(state));
    }

    if (type === 'intent') {
      let intent;
      if (window.__mode === 'qa') {
        intent = { task: 'qa', scope: 'none', topic: '排版评估', goal: '回答问题', style: '', audience: '', targets: [], constraints: [], mustInclude: [], summary: '识别为问答' };
      } else if (window.__mode === 'beautify') {
        intent = { task: 'beautify', scope: 'restyle', topic: '视觉精修', goal: '提升高级感', style: '保持现有设计', audience: '', targets: [], constraints: ['保留原文案与元素结构'], mustInclude: [], summary: '保留原设计做视觉精修' };
      } else if (window.__mode === 'full') {
        intent = { task: 'design', scope: 'full_page', topic: '深色学术风', goal: '设计一页深色学术风版式', style: '深色学术', audience: '', targets: [], constraints: ['使用中性灰阶'], mustInclude: ['AI 提效工具'], summary: '整页设计深色学术风' };
      } else if (window.__mode === 'no-delete') {
        // 故意返回 full_page，模拟旧版本把普通修改误判成整页重建
        intent = { task: 'design', scope: 'full_page', topic: '标题调整', goal: '放大标题', style: '保持版式', audience: '', targets: ['t2'], constraints: ['保留其他元素'], mustInclude: [], summary: '误判为整页重建' };
      } else if (window.__mode === 'broken-images') {
        intent = { task: 'modify', scope: 'local', topic: '流程配图', goal: '给四个步骤补配图', style: '保持版式', audience: '', targets: ['t1'], constraints: ['保留原文'], mustInclude: [], summary: '补充流程配图' };
      } else {
        intent = { task: 'modify', scope: 'local', topic: '字体调整', goal: '放大正文并改为楷体', style: '保持版式', audience: '', targets: ['t1'], constraints: ['保留原文'], mustInclude: [], summary: '放大正文并改为楷体' };
      }
      return sseResponse('分析用户意图，确定任务范围与目标。', JSON.stringify(intent));
    }

    if (type === 'restyle') {
      return sseResponse('保留原文案和版式，只精修字阶、字距与装饰线。', JSON.stringify({
        mode: 'patch',
        summary: '精修字阶、字距与分隔线',
        actions: [
          { op: 'updateElement', id: 't2', props: { fontSize: 64, letterSpacing: 1.5 } },
          { op: 'updateElement', id: 't1', props: { fontSize: 16, color: '#a1a1aa' } },
          { op: 'addShape', element: { shape: 'rect', x: 100, y: 300, w: 80, h: 2, fill: '#3f3f46', fillOpacity: 1 } }
        ]
      }));
    }

    if (type === 'content') {
      return sseResponse('先生成文本内容块，不决定坐标。', JSON.stringify({
        title: 'AI 提效工具',
        subtitle: '模型 · Agent Harness · 插件',
        sections: [
          { heading: '三层能力', body: '三层能力相乘，而不是简单叠加。', items: ['模型', 'Agent Harness', '插件'] }
        ],
        dataPoints: [],
        summary: '生成三层结构内容'
      }));
    }

    if (type === 'assets') {
      return sseResponse('本页使用纯文字与形状，不引入外部图片。', JSON.stringify({
        images: [],
        icons: [],
        summary: '本页不需要外部图片'
      }));
    }

    if (type === 'layout') {
      return sseResponse('使用内容块排版，遵守 12 列网格与安全边距。', JSON.stringify({
        mode: 'full',
        summary: '深色学术风整页布局',
        background: { type: 'color', value: '#0a0a0a' },
        elements: [
          { kind: 'text', text: 'AI 提效工具', x: 96, y: 96, w: 900, h: 90, fontSize: 64, fontWeight: 800, color: '#fafafa', align: 'left' },
          { kind: 'text', text: '模型 · Agent Harness · 插件', x: 96, y: 230, w: 900, h: 50, fontSize: 24, fontWeight: 400, color: '#d4d4d8' },
          { kind: 'shape', shape: 'rect', x: 96, y: 320, w: 900, h: 2, fill: '#3f3f46', fillOpacity: 1 },
          { kind: 'text', text: '三层能力相乘，而不是简单叠加。', x: 96, y: 370, w: 900, h: 60, fontSize: 18, fontWeight: 400, color: '#a1a1aa' },
          { kind: 'text', text: '模型  ·  Agent Harness  ·  插件', x: 96, y: 470, w: 900, h: 50, fontSize: 18, fontWeight: 600, color: '#fafafa' }
        ]
      }));
    }

    if (type === 'plan') {
      if (window.__mode === 'no-delete') {
        // 故意包含未授权的删除动作，验证本地评审守卫会打回修复
        return sseResponse('先删掉旧元素再把标题放大。', JSON.stringify({
          mode: 'patch',
          summary: '删除旧元素并放大标题',
          actions: [
            { op: 'deleteElement', id: 't3' },
            { op: 'updateElement', id: 't1', props: { fontSize: 20 } }
          ]
        }));
      }
      if (window.__mode === 'broken-images') {
        // 故意使用无法访问的图片地址，验证校验阶段会跳过破图
        return sseResponse('给四个步骤各加一张流程图。', JSON.stringify({
          mode: 'patch',
          summary: '补充流程图并调整正文',
          actions: [
            { op: 'addImage', element: { src: 'https://invalid.example.invalid/step-1.png', x: 100, y: 470, w: 180, h: 130, fit: 'cover', radius: 12 } },
            { op: 'addImage', element: { src: 'https://invalid.example.invalid/step-2.png', x: 380, y: 470, w: 180, h: 130, fit: 'cover', radius: 12 } },
            { op: 'addImage', element: { src: 'https://invalid.example.invalid/step-3.png', x: 660, y: 470, w: 180, h: 130, fit: 'cover', radius: 12 } },
            { op: 'addImage', element: { src: 'https://invalid.example.invalid/step-4.png', x: 940, y: 470, w: 180, h: 130, fit: 'cover', radius: 12 } },
            { op: 'updateElement', id: 't1', props: { fontSize: 20 } }
          ]
        }));
      }
      return sseResponse('根据目标元素生成最小修改方案，不改动其他内容。', JSON.stringify(fontPlan()));
    }

    if (type === 'review') {
      window.__reviewCount += 1;
      if (window.__mode === 'review-fail' && window.__reviewCount === 1) {
        return sseResponse('检查后发现方案没有真正遵守用户要求。', JSON.stringify({
          ok: false,
          score: 45,
          issues: ['方案没有把正文改为楷体'],
          suggestions: ['使用 updateElement 将 t1 的 fontFamily 改为楷体'],
          summary: '方案与需求不一致'
        }));
      }
      return sseResponse('检查范围、目标、意图、约束与附件使用，方案基本一致。', JSON.stringify({
        ok: true,
        score: 92,
        issues: [],
        suggestions: [],
        summary: '方案满足需求'
      }));
    }

    if (type === 'repair') {
      return sseResponse('根据评审意见重写方案。', JSON.stringify(fontPlan()));
    }

    if (type === 'answer') {
      return sseResponse('', '这一页信息层级基本清晰，但底部正文偏小，建议放大并统一字体。');
    }

    return jsonResponse({ mode: 'patch', summary: '兜底', actions: [] });
  };
  return true;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

(async function main() {
  let browser = null;
  let failed = 0;
  const check = function (name, ok, detail) {
    if (ok) console.log('PASS ' + name);
    else { failed++; console.log('FAIL ' + name + ' -> ' + JSON.stringify(detail)); }
  };

  try {
    browser = await puppeteer.launch({
      executablePath: EDGE,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', function (e) { pageErrors.push(e.message); });
    page.on('console', function (m) { if (m.type() === 'error') pageErrors.push(m.text()); });

    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.evaluate(function (deck) {
      localStorage.setItem('ppter.deck.v1', JSON.stringify(deck));
      localStorage.setItem('ppter.ai.config', JSON.stringify({
        baseUrl: 'http://127.0.0.1:9/v1',
        key: 'test-key',
        model: 'deepseek-flash',
        mode: 'api',
        webSearch: false
      }));
      localStorage.removeItem('ppter.ai.chat.v1');
      localStorage.removeItem('ppter.ai.memory.v1');
      localStorage.setItem('ppter.onboarding.v1', '1');
    }, DECK);
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await page.evaluate(installMock);

    async function runPrompt(text, mode) {
      await page.evaluate(function (nextMode) {
        window.__mode = nextMode;
        window.__reviewCount = 0;
        window.__ppterLog = [];
        window.__ppterErrors = [];
        window.__beforeCards = document.querySelectorAll('.pipe-card').length;
      }, mode);
      await page.evaluate(function (value) {
        const input = document.querySelector('#aiInput');
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#btnAiSend').click();
      }, text);
      await page.waitForFunction(function (before) {
        const cards = document.querySelectorAll('.pipe-card');
        if (cards.length <= before) return false;
        const badge = cards[cards.length - 1].querySelector('.pipe-badge');
        return badge && ['已完成', '未完成', '已回答'].indexOf(badge.textContent) >= 0;
      }, { timeout: 30000 }, await page.evaluate(function () { return window.__beforeCards; }));
      return await page.evaluate(function () {
        const cards = document.querySelectorAll('.pipe-card');
        const card = cards[cards.length - 1];
        const steps = Array.from(card.querySelectorAll('.pipe-step')).map(function (step) {
          return {
            name: step.querySelector('.pipe-step-name').textContent,
            reason: step.querySelector('.pipe-step-reason').textContent,
            state: step.querySelector('.pipe-step-state').textContent,
            summary: step.querySelector('.pipe-step-summary').textContent
          };
        });
        const result = card.querySelector('.pipe-result');
        const textNode = document.querySelector('#elementsLayer .el-text[data-id="t1"] .txt');
        const titleNode = document.querySelector('#elementsLayer .el-text[data-id="t2"] .txt');
        const thirdNode = document.querySelector('#elementsLayer .el-text[data-id="t3"] .txt');
        const style = textNode ? getComputedStyle(textNode) : null;
        const titleStyle = titleNode ? getComputedStyle(titleNode) : null;
        return {
          badge: card.querySelector('.pipe-badge').textContent,
          steps: steps,
          result: result ? result.textContent : '',
          privacy: card.querySelector('.pipe-privacy') ? card.querySelector('.pipe-privacy').textContent : '',
          cardText: card.textContent,
          fontSize: style ? style.fontSize : '',
          fontFamily: style ? style.fontFamily : '',
          titleSize: titleStyle ? titleStyle.fontSize : '',
          t1Text: textNode ? textNode.textContent : '',
          t3Text: thirdNode ? thirdNode.textContent : '',
          log: window.__ppterLog || [],
          errors: window.__ppterErrors || [],
          memoryBadge: document.querySelector('#btnAiMemory').textContent,
          elementCount: document.querySelectorAll('#elementsLayer .el').length
        };
      });
    }

    // 场景一：正常协作链（需求分析 → 目标解析 → 方案 → 评审 → 编译 → 校验 → 结束）
    const normal = await runPrompt('这页面的中三个小点的字体太小了，并且我觉得字体可以采用楷体，不用黑体', 'normal');
    const normalNames = normal.steps.map(function (s) { return s.name; });
    check('正常任务完成', normal.badge === '已完成', normal.badge);
    check('协作链包含方案评审', normalNames.indexOf('方案评审') >= 0, normalNames);
    check('协作链顺序正确',
      JSON.stringify(normalNames) === JSON.stringify(['需求分析', '目标解析', '内容与版式', '方案评审', '动作编译', '代码校验', '应用并结束']),
      normalNames);
    check('每个步骤显示上游交接',
      normal.steps.every(function (s) { return s.reason.indexOf('总控：') === 0 && s.reason.indexOf('上游：') >= 0; }),
      normal.steps.map(function (s) { return s.reason; }));
    check('评审结果通过', normal.steps[3].state === '完成' && normal.steps[3].summary.indexOf('方案满足需求') >= 0, normal.steps[3]);
    check('字体修改已应用', normal.fontSize === '16px' && /Kaiti|KaiTi|STKaiti/i.test(normal.fontFamily), {
      fontSize: normal.fontSize, fontFamily: normal.fontFamily
    });
    check('总控在评审后继续决策',
      normal.log.filter(function (r) { return r.type === 'orchestrator'; }).length === 6,
      normal.log.map(function (r) { return r.type; }));
    check('正常任务无控制台报错', normal.errors.length === 0 && pageErrors.length === 0, normal.errors.concat(pageErrors));
    // M0：任务卡一行发送范围摘要，且不含 API Key
    check('任务卡展示发送范围摘要', normal.privacy.indexOf('不含图片像素') >= 0, normal.privacy);
    check('任务卡不泄露 API Key', normal.cardText.indexOf('test-key') < 0, 'leaked');

    // 场景二：评审不通过 → 方案修复 → 再次评审通过
    const repaired = await runPrompt('把正文小字改成楷体并放大', 'review-fail');
    const repairedNames = repaired.steps.map(function (s) { return s.name; });
    const reviewStates = repaired.steps.filter(function (s) { return s.name === '方案评审'; }).map(function (s) { return s.state; });
    const repairLog = repaired.log.find(function (r) { return r.type === 'repair'; });
    check('评审失败后任务完成', repaired.badge === '已完成', repaired.badge);
    check('评审失败触发方案修复', repairedNames.indexOf('方案修复') >= 0, repairedNames);
    check('评审执行两次并最终通过', JSON.stringify(reviewStates) === JSON.stringify(['失败', '完成']), reviewStates);
    check('修复请求携带评审问题',
      !!repairLog && repairLog.user.indexOf('方案没有把正文改为楷体') >= 0,
      repairLog && repairLog.user.slice(0, 400));
    check('修复后无控制台报错', repaired.errors.length === 0, repaired.errors);

    // 场景二点五：需求没有删除意图时，即使模型误判整页/给出删除动作，也不能删除原元素
    const noDelete = await runPrompt('把标题改大一点，别的元素不要动，也不要删掉', 'no-delete');
    const noDeleteRepair = noDelete.log.find(function (r) { return r.type === 'repair'; });
    check('无删除意图任务完成', noDelete.badge === '已完成', noDelete.badge);
    check('无删除意图未删除元素',
      noDelete.elementCount === 4 && noDelete.t3Text.indexOf('三层能力') >= 0,
      { count: noDelete.elementCount, t3: noDelete.t3Text });
    check('未授权删除被评审拦截',
      !!noDeleteRepair && noDeleteRepair.user.indexOf('需求没有要求删除元素') >= 0,
      noDeleteRepair && noDeleteRepair.user.slice(0, 400));
    check('无删除意图没有整页重建', noDelete.result.indexOf('重构了整页') < 0, noDelete.result);
    check('无删除意图无控制台报错', noDelete.errors.length === 0, noDelete.errors);

    // 场景二点七：模型给出不可访问的图片地址，校验阶段应跳过破图，其余修改照常应用
    const broken = await runPrompt('给四个流程步骤补上配图', 'broken-images');
    const validateStep = broken.steps.find(function (s) { return s.name === '代码校验'; });
    check('破损图片任务完成', broken.badge === '已完成', broken.badge);
    check('破损图片没有落到页面', broken.elementCount === 4, broken.elementCount);
    check('无效图片被校验跳过',
      !!validateStep && validateStep.summary.indexOf('跳过 4 张无法加载的图片') >= 0,
      validateStep);
    check('其余修改仍然应用', broken.fontSize === '20px', broken.fontSize);
    check('破损图片场景无控制台报错', broken.errors.length === 0, broken.errors);

    // 场景三：美化模式只做保留式精修，不整页重建
    const beautify = await runPrompt('你能把这页PPT做的更高级感吗？', 'beautify');
    const beautifyNames = beautify.steps.map(function (s) { return s.name; });
    check('美化任务完成', beautify.badge === '已完成', beautify.badge);
    check('美化路径正确',
      JSON.stringify(beautifyNames) === JSON.stringify(['需求分析', '视觉审计', '美化排版', '方案评审', '动作编译', '代码校验', '应用并结束']),
      beautifyNames);
    check('美化不走专家重建',
      beautifyNames.indexOf('文本 Agent') < 0 && beautifyNames.indexOf('素材 Agent') < 0 &&
      beautifyNames.indexOf('排版 Agent') < 0 && beautifyNames.indexOf('目标解析') < 0,
      beautifyNames);
    check('美化保留原文案', beautify.t1Text.indexOf('模型 · Agent Harness · 插件') >= 0, beautify.t1Text);
    check('美化只调整样式',
      beautify.fontSize === '16px' && beautify.titleSize === '64px',
      { body: beautify.fontSize, title: beautify.titleSize });
    check('美化只新增一个装饰元素', beautify.elementCount === 5, beautify.elementCount);
    check('美化结果说明正确', /新增 1 个元素/.test(beautify.result) && /修改了 2 个元素/.test(beautify.result), beautify.result);
    check('美化总控决策次数为 6',
      beautify.log.filter(function (r) { return r.type === 'orchestrator'; }).length === 6,
      beautify.log.map(function (r) { return r.type; }));
    check('美化后记忆为 5', beautify.memoryBadge === '记忆 5', beautify.memoryBadge);
    check('美化无控制台报错', beautify.errors.length === 0, beautify.errors);

    // 场景四：整页设计走 文本 Agent → 素材 Agent → 排版 Agent
    const full = await runPrompt('帮我设计一页深色学术风的整页版式', 'full');
    const fullNames = full.steps.map(function (s) { return s.name; });
    check('整页设计完成', full.badge === '已完成', full.badge);
    check('整页协作链包含三个专家',
      JSON.stringify(fullNames) === JSON.stringify(['需求分析', '文本 Agent', '素材 Agent', '排版 Agent', '方案评审', '动作编译', '代码校验', '应用并结束']),
      fullNames);
    check('整页设计跳过目标解析', fullNames.indexOf('目标解析') < 0, fullNames);
    check('整页结果已应用', /重构了整页/.test(full.result), full.result);
    check('整页元素数量正确', full.elementCount === 5, full.elementCount);
    check('整页总控决策次数为 7',
      full.log.filter(function (r) { return r.type === 'orchestrator'; }).length === 7,
      full.log.map(function (r) { return r.type; }));
    check('整页记忆累计为 6', full.memoryBadge === '记忆 6', full.memoryBadge);
    check('整页无控制台报错', full.errors.length === 0, full.errors);

    // 场景五：纯问答不走评审/编译/校验
    const qa = await runPrompt('这一页的排版有什么问题？', 'qa');
    const qaNames = qa.steps.map(function (s) { return s.name; });
    check('问答任务已回答', qa.badge === '已回答', qa.badge);
    check('问答只走需求分析与回答',
      JSON.stringify(qaNames) === JSON.stringify(['需求分析', '回答问题']), qaNames);
    check('问答没有触发方案评审', qaNames.indexOf('方案评审') < 0, qaNames);
    check('问答无控制台报错', qa.errors.length === 0, qa.errors);

    console.log(failed ? 'RESULT FAIL ' + failed : 'RESULT PASS');
    process.exitCode = failed ? 1 : 0;
  } catch (err) {
    console.log('ERROR ' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
