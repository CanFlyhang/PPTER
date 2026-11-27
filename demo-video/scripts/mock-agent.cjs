/**
 * 在页面内安装演示专用 Mock Agent，保留真实编排、校验与渲染链路。
 * 该函数会被 Puppeteer 序列化后在浏览器中独立执行，不能引用外部变量。
 */
function installMock() {
  window.__ppterLog = [];
  window.__ppterErrors = [];
  window.addEventListener('error', function (event) {
    window.__ppterErrors.push(String(event.message || event));
  });
  const encoder = new TextEncoder();
  const HERO = 'http://127.0.0.1:5178/assets/demo-farm-hero-clean.jpg';

  /** 创建固定延迟，便于录屏时看清每个 Agent 阶段。 */
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /** 将推理与内容包装成分片 SSE 响应，模拟真实流式输出。 */
  function sseResponse(reasoning, content) {
    const payloads = [];
    String(reasoning || '').match(/[\s\S]{1,8}/g)?.forEach(function (part) {
      payloads.push({ choices: [{ delta: { reasoning_content: part } }] });
    });
    String(content || '').match(/[\s\S]{1,64}/g)?.forEach(function (part) {
      payloads.push({ choices: [{ delta: { content: part } }] });
    });
    const stream = new ReadableStream({
      async start(controller) {
        for (const payload of payloads) {
          controller.enqueue(encoder.encode('data: ' + JSON.stringify(payload) + '\n\n'));
          await sleep(payload.choices[0].delta.reasoning_content ? 42 : 18);
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    });
  }

  /** 返回总控 Agent 使用的非流式 JSON 响应。 */
  function jsonResponse(value) {
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }]
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  /** 按真实总控协议选择下一步，完整覆盖整页设计专家链。 */
  function decisionFor(state) {
    if (!state.intent) return { next: 'intent', reason: '先理解主题、受众与设计目标' };
    if (!state.content) return { next: 'content', reason: '提炼智慧农业的叙事主线' };
    if (!state.assets) return { next: 'assets', reason: '根据版式需要选择视觉素材' };
    if (!state.plan) return { next: 'layout', reason: '将内容与素材组织为专业版面' };
    if (!state.review) return { next: 'review', reason: '检查信息层级与视觉质量' };
    if (!state.review.ok) return { next: 'repair', reason: '根据评审意见修复方案' };
    if (!state.compiled) return { next: 'compile', reason: '编译为编辑器原生动作' };
    if (!state.validation) return { next: 'validate', reason: '执行设计规范与代码校验' };
    if (!state.validation.ok) return { next: 'repair', reason: '修复校验发现的问题' };
    return { next: 'finish', reason: '评审与校验通过，应用设计并完成' };
  }

  /** 构造一页电影感深色智慧农业幻灯片，全部为原生可编辑元素。 */
  function agricultureLayout() {
    const font = '"Microsoft YaHei", "PingFang SC", sans-serif';
    const cream = '#f7f6f2';
    const moss = '#aeb9ad';
    return {
      mode: 'full',
      summary: '生成深色电影感智慧农业发布页',
      background: {
        type: 'image',
        value: HERO,
        fit: 'cover',
        overlay: { type: 'gradient', value: 'ink', opacity: 0.62 }
      },
      elements: [
        { kind: 'shape', shape: 'line', x: 80, y: 92, w: 1120, h: 1, stroke: cream, strokeWidth: 1, strokeOpacity: 0.22 },
        { kind: 'text', text: 'AGRITECH  /  INTELLIGENCE  2026', x: 80, y: 58, w: 620, h: 20, fontSize: 11, fontWeight: 500, color: moss, fontFamily: font, letterSpacing: 3 },
        { kind: 'text', text: '让每一寸土地\n都有数据在场', x: 80, y: 140, w: 780, h: 180, fontSize: 68, fontWeight: 700, color: cream, fontFamily: font, lineHeight: 1.14, letterSpacing: -2 },
        { kind: 'text', text: 'AI 驱动的智慧农业操作系统', x: 80, y: 352, w: 620, h: 34, fontSize: 22, fontWeight: 500, color: '#dfe6da', fontFamily: font, letterSpacing: 0.5 },
        { kind: 'text', text: '从全域感知、智能决策到精准执行，让农业进入可计算的时代。', x: 80, y: 398, w: 600, h: 52, fontSize: 15, fontWeight: 400, color: moss, fontFamily: font, lineHeight: 1.75 },
        { kind: 'text', text: '+18%', x: 80, y: 508, w: 240, h: 58, fontSize: 46, fontWeight: 600, color: cream, fontFamily: font, letterSpacing: -1 },
        { kind: 'text', text: '平均亩产提升', x: 80, y: 574, w: 240, h: 22, fontSize: 13, fontWeight: 400, color: '#8d998d', fontFamily: font, letterSpacing: 1 },
        { kind: 'text', text: '-32%', x: 330, y: 508, w: 240, h: 58, fontSize: 46, fontWeight: 600, color: cream, fontFamily: font, letterSpacing: -1 },
        { kind: 'text', text: '灌溉用水下降', x: 330, y: 574, w: 240, h: 22, fontSize: 13, fontWeight: 400, color: '#8d998d', fontFamily: font, letterSpacing: 1 },
        { kind: 'text', text: '24h', x: 580, y: 508, w: 240, h: 58, fontSize: 46, fontWeight: 600, color: cream, fontFamily: font, letterSpacing: -1 },
        { kind: 'text', text: '全域响应时间', x: 580, y: 574, w: 240, h: 22, fontSize: 13, fontWeight: 400, color: '#8d998d', fontFamily: font, letterSpacing: 1 },
        { kind: 'shape', shape: 'ellipse', x: 900, y: 120, w: 300, h: 300, fill: '#0d1512', fillOpacity: 0.34, stroke: cream, strokeWidth: 1, strokeOpacity: 0.3 },
        { kind: 'shape', shape: 'ellipse', x: 946, y: 166, w: 208, h: 208, fill: '#0d1512', fillOpacity: 0.18, stroke: cream, strokeWidth: 1, strokeOpacity: 0.16 },
        { kind: 'text', text: 'AI', x: 946, y: 226, w: 208, h: 56, fontSize: 42, fontWeight: 600, color: cream, fontFamily: font, align: 'center', letterSpacing: 1 },
        { kind: 'text', text: 'FIELD  OS', x: 946, y: 290, w: 208, h: 22, fontSize: 11, fontWeight: 500, color: moss, fontFamily: font, align: 'center', letterSpacing: 4 },
        { kind: 'shape', shape: 'line', x: 80, y: 644, w: 1120, h: 1, stroke: cream, strokeWidth: 1, strokeOpacity: 0.18 },
        { kind: 'text', text: '01  全域感知      02  智能决策      03  精准执行', x: 80, y: 662, w: 760, h: 22, fontSize: 12, fontWeight: 500, color: '#9faa9e', fontFamily: font, letterSpacing: 1.5 },
        { kind: 'text', text: 'DESIGNED BY PPTER AI', x: 900, y: 662, w: 300, h: 22, fontSize: 11, fontWeight: 500, color: '#78837a', fontFamily: font, align: 'right', letterSpacing: 2 }
      ]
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
    else if (system.indexOf('文本策划 Agent') >= 0) type = 'content';
    else if (system.indexOf('素材 Agent') >= 0) type = 'assets';
    else if (system.indexOf('排版 Agent') >= 0) type = 'layout';
    else if (system.indexOf('视觉评审 Agent') >= 0) type = 'review';
    window.__ppterLog.push({ type: type, at: Date.now(), stream: body.stream === true });

    await sleep(type === 'orchestrator' ? 170 : 240);
    if (type === 'orchestrator') {
      const marker = '任务状态（JSON）：';
      const at = user.indexOf(marker);
      let state = {};
      if (at >= 0) {
        try { state = JSON.parse(user.slice(at + marker.length).trim()); } catch (error) { state = {}; }
      }
      return jsonResponse(decisionFor(state));
    }
    if (type === 'intent') {
      return sseResponse(
        '识别到整页生成需求。主题为智慧农业，面向发布会场景，采用深色电影感影像与克制的信息层级。',
        JSON.stringify({
          task: 'design', scope: 'full_page', topic: '智慧农业操作系统',
          goal: '生成一页具有发布会质感的智慧农业主题幻灯片',
          style: '深色电影感极简风', audience: '行业发布会与合作伙伴',
          targets: [], constraints: ['使用影像背景与低饱和配色', '保留全部原生可编辑元素'],
          mustInclude: ['全域感知', '智能决策', '精准执行'],
          summary: '整页设计：深色智慧农业发布页'
        })
      );
    }
    if (type === 'content') {
      return sseResponse(
        '把技术叙事收敛为一句土地主张，用三项关键指标建立可信度，再用三个模块讲清能力闭环。',
        JSON.stringify({
          title: '让每一寸土地，都有数据在场',
          subtitle: 'AI 驱动的智慧农业操作系统',
          sections: [
            { heading: '全域感知', body: '多源传感实时采集土壤、气象与作物状态。' },
            { heading: '智能决策', body: '模型生成灌溉、施肥与病虫害防治策略。' },
            { heading: '精准执行', body: '农机协同精准作业，让每一项决策落地。' }
          ],
          dataPoints: [
            { label: '平均亩产提升', value: '+18%' },
            { label: '灌溉用水下降', value: '-32%' },
            { label: '全域响应时间', value: '24h' }
          ],
          summary: '形成土地主张、三项指标与三段能力叙事'
        })
      );
    }
    if (type === 'assets') {
      return sseResponse(
        '选用一张暮色梯田航拍作为全幅背景，左侧留出暗部承载标题，不额外叠加装饰图片。',
        JSON.stringify({
          images: [{ src: HERO, kind: 'search', role: 'background', fit: 'cover', note: '暮色梯田航拍' }],
          icons: [],
          summary: '选择一张全幅影像作为背景'
        })
      );
    }
    if (type === 'layout') {
      return sseResponse(
        '以全幅影像铺底，左侧构建标题与指标，右侧用双圆环形成视觉锚点，底部用细线收束三个能力模块。',
        JSON.stringify(agricultureLayout())
      );
    }
    if (type === 'review') {
      return sseResponse(
        '检查影像可读性、标题字阶、指标对齐、安全边距与底部收束，方案达到发布会展示标准。',
        JSON.stringify({ ok: true, score: 97, issues: [], suggestions: [], summary: '影像与信息层级平衡，达到发布标准' })
      );
    }
    if (type === 'repair') {
      return sseResponse('根据评审意见修复当前方案。', JSON.stringify(agricultureLayout()));
    }
    return jsonResponse({ mode: 'patch', summary: '无需额外操作', actions: [] });
  };
  return true;
}

module.exports = { installMock };
