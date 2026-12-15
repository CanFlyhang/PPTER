/* ============================================================
 * 各阶段 Agent 工具实现
 * 模块：js/ai/tools.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiState, recordAiEditMemory } from './chat.js';
import { buildVisualAudit, validateBeautifyPlan } from './beautify.js';
import { DESIGN_CONTRACT, validateDesignContract } from './design.js';
import { compilePipelinePlan, detectEditPermissions, normalizePipelineIntent, normalizePipelinePlan, resolveAiTargets, validatePlanPermissions } from './plan.js';
import { compileDeckPlan } from './page-actions.js';
import { applyPipelineCompiled, isRetryableAiError, repairPipelinePlanLocally } from './repair.js';
import { AI_LOCAL_REPAIR_LIMIT, aiMaxOutput, aiPipelineCall, aiPipelineTextCall } from './transport.js';
import { validateDeckCompiled, validatePipelineCompiled } from './validate.js';
import { state } from '../core/state.js';
import { uid } from '../core/utils.js';

/**
 * 记录一次 Agent 之间的交接
 * @param {object} agent Agent 运行状态
 * @param {string} from 上游 Agent
 * @param {string} to 下游 Agent
 * @param {string} summary 交接摘要
 * @param {*} data 结构化交接数据
 */
function recordAgentHandoff(agent, from, to, summary, data) {
  if (!agent.handoffs) agent.handoffs = [];
  agent.handoffs.push({
    from: from,
    to: to,
    summary: String(summary || '').slice(0, 180),
    data: data || null
  });
  if (agent.handoffs.length > 20) agent.handoffs = agent.handoffs.slice(-20);
}

/**
 * 取最近的 Agent 交接记录
 * @param {object} agent Agent 运行状态
 * @param {number} limit 条数
 * @returns {Array} 交接记录
 */
function recentHandoffs(agent, limit) {
  return (agent.handoffs || []).slice(-limit);
}

/**
 * 规范化方案评审结果
 * @param {object} data 模型返回
 * @returns {object} 评审结果
 */
function normalizeReviewResult(data) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const toList = function (value) {
    return Array.isArray(value) ? value.slice(0, 8).map(function (item) {
      return String(item).slice(0, 160);
    }) : [];
  };
  const issues = toList(d.issues);
  const ok = d.ok === true;
  const score = Number(d.score);
  return {
    ok: ok,
    score: isFinite(score) ? Math.max(0, Math.min(100, score)) : (ok ? 90 : 50),
    issues: issues,
    suggestions: toList(d.suggestions),
    summary: String(d.summary || '').slice(0, 80) || (ok ? '方案与需求一致' : '方案存在偏差')
  };
}

/**
 * 规范化文本 Agent 输出
 * @param {object} data 模型返回
 * @returns {object} 内容块
 */
function normalizeContentResult(data) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const sections = (Array.isArray(d.sections) ? d.sections : []).slice(0, 6).map(function (section) {
    const s = section && typeof section === 'object' ? section : {};
    return {
      heading: String(s.heading || '').slice(0, 40),
      body: String(s.body || '').slice(0, 240),
      items: (Array.isArray(s.items) ? s.items : []).slice(0, 6).map(function (item) {
        return String(item).slice(0, 80);
      })
    };
  }).filter(function (section) {
    return section.heading || section.body || section.items.length;
  });
  const dataPoints = (Array.isArray(d.dataPoints) ? d.dataPoints : []).slice(0, 6).map(function (point) {
    const p = point && typeof point === 'object' ? point : {};
    return { label: String(p.label || '').slice(0, 30), value: String(p.value || '').slice(0, 30) };
  }).filter(function (point) { return point.label || point.value; });
  return {
    title: String(d.title || '').slice(0, 40),
    subtitle: String(d.subtitle || '').slice(0, 80),
    sections: sections,
    dataPoints: dataPoints,
    summary: String(d.summary || '').slice(0, 80) || '已生成内容块'
  };
}

/**
 * 规范化素材 Agent 输出
 * @param {object} data 模型返回
 * @param {Array} uploaded 上传附件
 * @returns {object} 素材结果
 */
function normalizeAssetResult(data, uploaded) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const uploadedIds = {};
  (uploaded || []).forEach(function (item) { uploadedIds[item.id] = true; });
  const images = [];
  (Array.isArray(d.images) ? d.images : []).slice(0, 3).forEach(function (item) {
    const raw = item && typeof item === 'object' ? item : {};
    const src = String(raw.src || '').trim();
    const isUploaded = !!uploadedIds[src];
    const isHttp = /^https?:\/\//i.test(src);
    if (!isUploaded && !isHttp) return;
    images.push({
      src: src,
      kind: isUploaded ? 'uploaded' : 'search',
      role: ['hero', 'side', 'background', 'icon'].indexOf(raw.role) >= 0 ? raw.role : 'side',
      fit: raw.fit === 'contain' ? 'contain' : 'cover',
      note: String(raw.note || '').slice(0, 80)
    });
  });
  // 上传图片不能被模型悄悄丢掉
  (uploaded || []).forEach(function (item) {
    const exists = images.some(function (img) { return img.src === item.id; });
    if (!exists && images.length < 3) {
      images.push({
        src: item.id,
        kind: 'uploaded',
        role: 'side',
        fit: 'cover',
        note: item.name || '上传图片'
      });
    }
  });
  const searchUsed = images.some(function (img) { return img.kind === 'search'; });
  return {
    images: images,
    searchUsed: searchUsed,
    summary: String(d.summary || '').slice(0, 80) ||
      (images.length ? '准备 ' + images.length + ' 张图片素材' : '本页不需要外部图片')
  };
}

/**
 * 需求分析工具
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentIntentStep(agent, step) {
  step.run('正在理解目标、风格与约束');
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 设计任务的需求分析师，只输出 JSON，不要输出 Markdown、解释或代码块。',
      '根据用户需求与当前页信息，判断任务类型与范围。',
      '返回结构：',
      '{"task":"design|modify|qa|beautify|plan_deck|gen_deck|restyle_deck|audit_deck","scope":"full_page|local|none|restyle|page|pages|deck","pageTargets":["已有页id"],"topic":"...","goal":"...","style":"...","audience":"...","targets":["已有元素id"],"constraints":["..."],"mustInclude":["..."],"summary":"不超过30字"}',
      '规则：',
      '- 当前页为空 → design + full_page；用户明确要求“重做 / 重新设计 / 重新生成整页” → design + full_page。',
      '- 已有页面上的修改、换风格、优化布局、调整配色 → modify + local 或 beautify + restyle；不要因为说“换风格”就判成整页重建。',
      '- 只改某个元素、某段文字、颜色、位置、字号 → modify + local。',
      '- 美化、高级感、精致、优化视觉、提升设计感，且当前页已有内容 → beautify + restyle。',
      '- beautify 表示保留原设计做视觉精修，不是整页重做；不要把“更高级感”判断成 design + full_page。',
      '- 纯提问、解释、建议，不要求改页面 → qa + none。',
      '- 用户明确要做“一套 / 整套 / 多页 deck / 一份完整的演示 / 帮我做个汇报” → gen_deck + deck；这类需求进入整稿大纲，不要判成单页 design。',
      '- 判为 gen_deck 时，视觉方向固定为 Dark Editorial（近黑画布、超大字号、1px 发丝线、单一强调色），不要商务模板风。',
      '- 用户要求“整稿统一风格 / 整套美化 / 整稿体检” → restyle_deck 或 audit_deck，不要判成单页 beautify。',
      '- 只要提到“这一页 / 本页 / 当前页 / 这个元素 / 这段文字” → 必须优先判为单页任务（design / modify / beautify），不得判成 gen_deck。',
      '- gen_deck 与单页触发词互斥：同时出现时以“这一页 / 本页 / 当前页”为准。',
      '- 用户没有明确要求删除 / 移除 / 合并 / 精简时，不要规划删除元素；删除只用于用户点名的元素。',
      '- 用户使用“这个 / 这三个小点 / 这些字 / 标题 / 正文”等模糊指代时，结合 elements 的 text、fontSize、位置判断，在 targets 中填写最多 6 个最可能的元素 id。',
      '- targets 必须逐字复制当前页 elements 中的 id；无法判断时返回空数组，不要编造。',
      '- 当前页已有选中元素时，优先把修改范围判断为 local。',
      '- 信息不足时：当前页有内容且只是要求更好看 → beautify + restyle；当前页为空 → design + full_page。',
      '- summary 用中文一句话概括，不要展开。'
    ].join('\n'),
    user: [
      '用户需求：' + agent.promptText,
      agent.extraText ? '附件内容：\n' + agent.extraText : '',
      '当前页信息（JSON）：\n' + agent.contextText
    ].filter(Boolean).join('\n\n'),
    maxTokens: 1000,
    temperature: 0.2,
    timeout: 45000,
    onDelta: function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.intent = normalizePipelineIntent(res.data);
  if (agent.intent.task === 'beautify') {
    const constraints = agent.intent.constraints.slice();
    ['保留原文案与元素结构', '只做样式、间距与有限装饰的精修'].forEach(function (item) {
      if (constraints.indexOf(item) < 0) constraints.push(item);
    });
    agent.intent.constraints = constraints;
    agent.intent.scope = 'restyle';
  }

  // 删除/重建权限以用户原文为准；模型判成整页重建但原文没有重做意图时，降级为局部修改
  const hasElements = !!(agent.slide && agent.slide.elements && agent.slide.elements.length);
  const permissions = detectEditPermissions(agent.promptText, hasElements);
  agent.intent.permissions = permissions;
  if (agent.intent.scope === 'full_page' && hasElements && !permissions.allowRebuild) {
    agent.intent.task = 'modify';
    agent.intent.scope = 'local';
    agent.intent.summary = '保留现有元素，只做局部修改';
  }
  if (agent.intent.scope === 'local' && !permissions.allowDelete) {
    const guards = agent.intent.constraints.slice(0, 6);
    ['保留现有元素', '不要删除未点名的元素'].forEach(function (item) {
      if (guards.indexOf(item) < 0) guards.push(item);
    });
    agent.intent.constraints = guards;
  }

  step.done(agent.intent.summary, res.data);
  recordAgentHandoff(agent, '需求分析', '总控', agent.intent.summary, {
    task: agent.intent.task,
    scope: agent.intent.scope,
    targets: agent.intent.targets,
    pageTargets: agent.intent.pageTargets,
    constraints: agent.intent.constraints,
    permissions: permissions
  });
}

/**
 * 目标解析工具（本地）
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
function agentResolveStep(agent, step) {
  agent.resolution = resolveAiTargets(agent.promptText, agent.slide, agent.intent);
  step.done(agent.resolution.summary, agent.resolution);
  recordAgentHandoff(agent, '需求分析', '目标解析', '使用需求分析中的 targets 与页面结构锁定候选', {
    intentTargets: agent.intent ? agent.intent.targets : []
  });
  recordAgentHandoff(agent, '目标解析', '内容与版式', agent.resolution.summary, {
    mode: agent.resolution.mode,
    candidates: agent.resolution.candidates.map(function (item) { return item.id; })
  });
}

/**
 * 视觉审计工具（本地）
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
function agentAuditStep(agent, step) {
  agent.audit = buildVisualAudit(agent.slide);
  step.done(agent.audit.summary, agent.audit);
  recordAgentHandoff(agent, '当前页', '视觉审计', '提取页面视觉结构', {
    density: agent.audit.density,
    whitespace: agent.audit.whitespace,
    roles: agent.audit.roles.length
  });
  recordAgentHandoff(agent, '视觉审计', '美化排版', agent.audit.summary, {
    typeScale: agent.audit.typeScale,
    palette: agent.audit.palette
  });
}

/**
 * 美化排版工具：保留原设计，只做样式与间距精修
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentRestyleStep(agent, step) {
  step.run('正在分析现有视觉结构并做保留式精修');
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 美化排版 Agent。你的任务是在不破坏原设计的前提下提升高级感。',
      '只输出 patch 方案：{"mode":"patch","summary":"不超过40字","actions":[...]}',
      '禁止：',
      '- 输出 full 方案或整页重建。',
      '- deleteElement、addText、updateElement 修改 text。',
      '- 换主题、重排全部元素、为了改而改。',
      '允许：',
      '- updateElement 修改 fontSize / fontWeight / fontFamily / color / lineHeight / letterSpacing / align / valign / opacity / x / y / w / h / radius。',
      '- moveElement、resizeElement、setBackground、setBackgroundOverlay。',
      '- 最多新增 4 个装饰形状或图片。',
      '规则：',
      '- 参考视觉审计中的标题/正文角色、字号层级、对齐方式、色板、密度和留白。',
      '- 优先做小步、高价值调整：字阶、行高、字距、对齐、颜色层级、细线/分隔。',
      '- 保留原文案的换行与语义；不要改变信息结构。',
      '- 如果原页面已经不错，只输出少量关键调整；没有必要时不要新增元素。',
      '- 只输出 JSON，不要 Markdown、解释或代码块。'
    ].join('\n'),
    user: [
      '用户需求：' + agent.promptText,
      '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
      '视觉审计（JSON）：\n' + JSON.stringify(agent.audit, null, 2),
      '上游交接（最近）：\n' + JSON.stringify(recentHandoffs(agent, 8), null, 2),
      '当前页（JSON）：\n' + agent.contextText
    ].join('\n\n'),
    maxTokens: aiMaxOutput(),
    temperature: 0.25,
    timeout: 90000,
    onDelta: function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.plan = normalizePipelinePlan(res.data);
  ensureAttachmentPlacement(agent);
  agent.review = null;
  agent.compiled = null;
  agent.report = null;
  agent.lastError = '';
  step.done(agent.plan.summary, res.data);
  recordAgentHandoff(agent, '美化排版', '方案评审', agent.plan.summary, {
    mode: agent.plan.mode,
    actions: Array.isArray(agent.plan.actions) ? agent.plan.actions.length : 0
  });
}

/**
 * 文本 Agent：生成标题、正文与信息层级，不负责坐标
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentContentStep(agent, step) {
  step.run('正在生成标题、正文与信息层级');
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 文本策划 Agent。只输出 JSON，不要坐标、不要布局、不要 HTML。',
      '返回结构：',
      '{"title":"","subtitle":"","sections":[{"heading":"","body":"","items":[""]}],"dataPoints":[{"label":"","value":""}],"summary":"不超过30字"}',
      '规则：',
      '- 必须遵守需求分析中的 mustInclude / constraints / audience / style。',
      '- 标题不超过 18 字；正文每段不超过 60 字；每节 items 不超过 6 条。',
      '- 不要编造数据；用户给出的专有名词必须保留。',
      '- 内容块只描述“说什么”，不要决定字号、颜色、位置。',
      '- 只输出 JSON。'
    ].join('\n'),
    user: [
      '用户需求：' + agent.promptText,
      '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
      '设计规范（JSON）：\n' + JSON.stringify(DESIGN_CONTRACT, null, 2),
      '当前页（JSON）：\n' + agent.contextText
    ].join('\n\n'),
    maxTokens: 2000,
    temperature: 0.4,
    timeout: 45000,
    onDelta: function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.content = normalizeContentResult(res.data);
  step.done(agent.content.summary, res.data);
  recordAgentHandoff(agent, '文本 Agent', '素材 Agent', agent.content.summary, {
    title: agent.content.title,
    sections: agent.content.sections.length,
    dataPoints: agent.content.dataPoints.length
  });
  recordAgentHandoff(agent, '文本 Agent', '排版 Agent', agent.content.summary, {
    title: agent.content.title,
    sections: agent.content.sections.length
  });
}

/**
 * 找出方案中还没有被使用的上传附件
 * @param {object} plan 方案
 * @returns {Array} 未使用的附件
 */
function unusedAttachments(plan) {
  const text = JSON.stringify(plan || {});
  return (aiState.pendingImages || []).filter(function (item) {
    return text.indexOf(item.id) < 0;
  });
}

/**
 * 模型忽略附件时，按默认版式补齐放置动作，避免上传的图片被丢掉
 * @param {object} agent Agent 运行状态
 */
function ensureAttachmentPlacement(agent) {
  if (!agent.plan) return;
  // 整稿逐页生成时不为每页重复放置同一批上传图片
  if (agent.noAttachments) return;
  const missing = unusedAttachments(agent.plan);
  if (!missing.length) return;
  const placements = missing.slice(0, 3).map(function (item, index) {
    return {
      src: item.id,
      x: 760,
      y: 150 + index * 160,
      w: 380,
      h: 300,
      fit: 'cover',
      radius: 16
    };
  });
  if (agent.plan.mode === 'patch') {
    agent.plan.actions = (Array.isArray(agent.plan.actions) ? agent.plan.actions : []).concat(
      placements.map(function (item) { return { op: 'addImage', element: item }; })
    );
  } else {
    agent.plan.elements = (Array.isArray(agent.plan.elements) ? agent.plan.elements : []).concat(
      placements.map(function (item) { return Object.assign({ kind: 'image' }, item); })
    );
  }
  agent.plan.summary = (agent.plan.summary || '已生成方案') +
    '（已自动放置 ' + placements.length + ' 张上传图片）';
  agent.plan.autoPlaced = true;
}

/**
 * 素材 Agent：选择上传图片或搜索图片素材，不负责摆放
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentAssetsStep(agent, step) {
  const uploaded = (aiState.pendingImages || []).map(function (item) {
    return {
      id: item.id,
      name: item.name,
      width: item.width || 0,
      height: item.height || 0
    };
  });
  const uploadedItems = uploaded.map(function (item) {
    return {
      src: item.id,
      kind: 'uploaded',
      role: 'side',
      fit: 'cover',
      note: item.name || '上传图片'
    };
  });
  const wantsImage = /(图片|照片|配图|插图|底图|封面|视觉|image|photo|visual)/i.test(agent.promptText);
  const webSearchEnabled = !!(aiState.config && aiState.config.webSearch);

  if (!uploaded.length && !wantsImage) {
    agent.assets = { images: [], searchUsed: false, summary: '本页不需要外部图片' };
    step.done(agent.assets.summary, agent.assets);
    recordAgentHandoff(agent, '素材 Agent', '排版 Agent', agent.assets.summary, { images: 0 });
    return;
  }

  if (!uploaded.length && !webSearchEnabled) {
    agent.assets = {
      images: [],
      searchUsed: false,
      summary: '未启用联网搜索，使用颜色/形状代替图片'
    };
    step.done(agent.assets.summary, agent.assets);
    recordAgentHandoff(agent, '素材 Agent', '排版 Agent', agent.assets.summary, { images: 0 });
    return;
  }

  // 只有上传图片且未开启联网搜索时，本地完成素材选择
  if (uploaded.length && !webSearchEnabled) {
    agent.assets = normalizeAssetResult({ images: uploadedItems }, uploaded);
    step.done(agent.assets.summary, agent.assets);
    recordAgentHandoff(agent, '素材 Agent', '排版 Agent', agent.assets.summary, {
      images: agent.assets.images.length,
      searchUsed: false
    });
    return;
  }

  step.run('正在选择上传素材或搜索图片');
  let res = null;
  try {
    res = await aiPipelineCall({
      system: [
        '你是 PPT 素材 Agent。只决定图片/图标素材，不做布局。',
        '只输出 JSON：{"images":[{"src":"att_1|https://...","kind":"uploaded|search","role":"hero|side|background|icon","fit":"cover|contain","note":""}],"icons":[],"summary":""}',
        '规则：',
        '- 优先使用 attachments 中的上传图片，src 直接填 att_1。',
        '- 只有联网搜索返回真实可确认的图片直链时才填 https URL；无法确认就返回空数组，不要编造。',
        '- 最多 3 张图片；不要用图片承载大段文字。',
        '- 你只能看到附件名称与宽高，不能读取图片内容。'
      ].join('\n'),
      user: [
        '用户需求：' + agent.promptText,
        '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
        '内容块摘要：' + (agent.content ? agent.content.summary : '暂无'),
        '上传附件（JSON）：\n' + JSON.stringify(uploaded, null, 2),
        '设计规范（JSON）：\n' + JSON.stringify(DESIGN_CONTRACT, null, 2)
      ].join('\n\n'),
      maxTokens: 1400,
      temperature: 0.2,
      timeout: 45000,
      webSearch: true,
      onDelta: function (delta) {
        if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
        if (delta.contentDelta) step.stream(delta.contentDelta);
      }
    });
  } catch (err) {
    if (!isRetryableAiError(err)) throw err;
    agent.assets = normalizeAssetResult({ images: uploadedItems }, uploaded);
    step.done('素材搜索暂不可用，已使用上传图片或占位方案', agent.assets);
    recordAgentHandoff(agent, '素材 Agent', '排版 Agent', agent.assets.summary, {
      images: agent.assets.images.length,
      searchUsed: false,
      fallback: true
    });
    return;
  }

  agent.assets = normalizeAssetResult(res.data, uploaded);
  step.done(agent.assets.summary, res.data);
  recordAgentHandoff(agent, '素材 Agent', '排版 Agent', agent.assets.summary, {
    images: agent.assets.images.length,
    searchUsed: agent.assets.searchUsed
  });
}

/**
 * 内容与版式工具
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentPlanStep(agent, step) {
  step.run('正在组织文案、层级与布局');
  const resolution = agent.resolution || { mode: 'full', candidates: [], summary: '整页级需求，不锁定单个元素' };
  const res = await aiPipelineCall({
    system: [
      '你是资深 PPT 内容策划与版式设计师。根据需求分析结果，输出当前页的完整设计方案或局部修改指令。只输出 JSON。',
      '画布 1280×720。所有内容必须是编辑器原生元素：文字可编辑、图形可编辑，不要用整页图片承载文字。',
      '',
      '如果 scope=full_page，返回：',
      '{"mode":"full","summary":"不超过40字","background":{...},"elements":[...]}',
      'background 可为 {"type":"color","value":"#0a0a0a"} 或 {"type":"gradient","value":"ink","opacity":1} 或 {"type":"image","value":"https://...","fit":"cover","overlay":{"type":"gradient","value":"ink","opacity":0.8}}。',
      'elements 6–20 个，按绘制顺序排列，先背景装饰、后文字。每个元素：',
      '文本：{"kind":"text","text":"...","x":0,"y":0,"w":400,"h":80,"fontSize":44,"fontWeight":700,"color":"#fafafa","fontFamily":"黑体","align":"left","valign":"top","lineHeight":1.4,"letterSpacing":0}',
      '形状：{"kind":"shape","shape":"rect|ellipse|triangle|diamond|star|arrow|line|roundrect","x":0,"y":0,"w":400,"h":2,"fill":"#3f3f46","fillOpacity":1,"stroke":"#3f3f46","strokeWidth":0,"radius":0}',
      '图片：{"kind":"image","src":"https://...","x":0,"y":0,"w":400,"h":300,"fit":"cover","radius":0}',
      '',
      '如果 scope=local，返回：',
      '{"mode":"patch","summary":"不超过40字","actions":[...]}',
      'actions 使用编辑器协议：setBackground / setBackgroundOverlay / updateElement / moveElement / resizeElement / deleteElement / addText / addShape / addImage / reorderElement，最多 20 条；必须逐字引用当前页中已存在的元素 id。',
      '每个 action 必须使用 op 与 props，示例：',
      '{"op":"updateElement","id":"已有元素id","props":{"fontSize":20,"fontFamily":"楷体","lineHeight":1.5}}',
      '{"op":"moveElement","id":"已有元素id","x":100,"y":200}',
      '{"op":"resizeElement","id":"已有元素id","w":400,"h":120}',
      '{"op":"deleteElement","id":"已有元素id"}',
      '{"op":"setBackground","background":{"type":"color","value":"#0a0a0a"}}',
      '{"op":"setBackground","background":{"type":"image","value":"att_1","fit":"cover","overlay":{"type":"gradient","value":"ink","opacity":0.8}}}',
      '{"op":"addImage","element":{"id":"uploaded_1","src":"att_1","x":700,"y":180,"w":420,"h":420,"fit":"cover","radius":24}}',
      '{"op":"updateElement","id":"已有图片id","props":{"src":"att_1"}}',
      '{"op":"updateElement","id":"已有图片id","props":{"grayscale":1,"brightness":1.1,"contrast":1.1,"blur":4,"radius":24}}',
      '有 attachments 时，放置上传图片使用 src:"att_1" 这类附件 id，不要填 data URL；你只能看到附件名称与宽高，不能编造图片内容。',
      'fontFamily 只能取：默认 / 黑体 / 宋体 / 楷体 / 等宽 / Georgia / Impact / Arial。',
      '不要使用 action、patch、changes 等字段名；actions 不得为空。',
      '用户明确说字号太小或要求放大时，正文至少提升到 18px，并保持原有层级关系。',
      '用户使用“这个 / 这三个小点 / 这些字 / 标题 / 正文”等模糊指代时，优先使用“目标解析”中的候选 id；“三个小点”通常指含 · • ・ 的文本或字号最小的文本块。',
      '只修改用户点名的元素，不要顺带重做整页；除非需求明确要求整页重构。',
      '删除与重建权限：',
      '- 当前页已有元素，且需求没有明确“重做 / 重新设计 / 重新生成整页”时，禁止返回 full 方案；必须用 patch 保留现有元素。',
      '- 需求没有明确要求删除 / 移除 / 合并 / 精简时，禁止 deleteElement；不要为了给新元素腾位置删除旧元素。',
      '- 只能删除用户明确点名的元素；删除之前先确认没有 updateElement 能满足需求。',
      '- 修改已有文案时，用 updateElement 修改原元素的 text；不要删除后新增一个相同内容的新元素。',
      '',
      '设计要求：',
      '- 先服从用户指定的风格与配色；没有指定时使用中性灰阶，避免彩色。',
      '- 留白优先，四周至少 64px 安全边距；文字元素之间不要重叠；装饰形状可以垫在文字下方。',
      '- 字号层级明确：主标题 40–96px，副标题 20–32px，正文 12–18px；同页最多两种字重。',
      '- 内容多时合并为多行文本块，不要为每个条目新增元素；总元素数不超过 20。',
      '- 不要编造不存在的图片地址；需要底图但无法获得真实地址时，改用颜色或渐变背景。',
      '- 没有上传附件，也没有确认可访问的图片直链时，不要新增 addImage；用形状、图标形状或文字替代。',
      '- 只修改当前页，不要新增、删除或切换幻灯片。',
      '',
      '只输出 JSON，不要输出 Markdown、解释或代码块。'
    ].join('\n'),
    user: [
      '原始需求：' + agent.promptText,
      agent.extraText ? '附件内容：\n' + agent.extraText : '',
      '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
      '目标解析（本地候选，优先级从高到低）：\n' + JSON.stringify(resolution, null, 2),
      agent.content ? '文本 Agent 内容块（JSON）：\n' + JSON.stringify(agent.content, null, 2) : '',
      agent.assets ? '素材 Agent 结果（JSON）：\n' + JSON.stringify(agent.assets, null, 2) : '',
      '上游交接（最近）：\n' + JSON.stringify(recentHandoffs(agent, 8), null, 2),
      '当前页（JSON）：\n' + agent.contextText
    ].filter(Boolean).join('\n\n'),
    maxTokens: aiMaxOutput(),
    temperature: 0.35,
    timeout: 90000,
    webSearch: true,
    onDelta: function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.plan = normalizePipelinePlan(res.data);
  ensureAttachmentPlacement(agent);
  agent.review = null;
  agent.compiled = null;
  agent.report = null;
  agent.lastError = '';
  step.done(agent.plan.summary, res.data);
  recordAgentHandoff(agent, '内容与版式', '方案评审', agent.plan.summary, {
    mode: agent.plan.mode,
    actions: Array.isArray(agent.plan.actions) ? agent.plan.actions.length : 0,
    elements: Array.isArray(agent.plan.elements) ? agent.plan.elements.length : 0,
    autoPlaced: !!agent.plan.autoPlaced
  });
}

/**
 * 页级版式意图提示词：把 deck 美术方向与 L01–L12 槽位写进排版调用
 * @param {object} agent 页级 Agent
 * @returns {string} 提示词片段
 */
function buildPageIntentPrompt(agent) {
  const layout = agent && agent.skeleton ? agent.skeleton : null;
  if (!layout || !layout.layoutId) return '';
  const scale = agent.theme && agent.theme.typeScale ? agent.theme.typeScale : {};
  const textSlots = (layout.slots || []).filter(function (slot) {
    return slot.kind === 'text';
  }).map(function (slot) {
    return slot.id + '(' + [slot.box.x, slot.box.y, slot.box.w, slot.box.h].join(',') + ')';
  });
  const titleSize = Number(scale.title) || 52;
  const subtitleSize = Number(scale.subtitle) || 26;
  const intent = agent.context && agent.context.intent ? agent.context.intent : '';
  const keyMessage = agent.context && agent.context.keyMessage ? agent.context.keyMessage : '';
  const pageNoSide = layout.pageNumberSide === 'left' ? '左下'
    : (layout.pageNumberSide === 'none' ? '本页无页码' : '右下');
  return [
    '【整稿美术方向】Dark Editorial：近黑画布上的编辑部排版。一页只讲一个判断；用超大字号承担观点，',
    '用 1px 发丝线组织信息，只用一种强调色标记焦点。不要商务模板，不要卡片堆叠。',
    '【本页版式意图】' + layout.layoutId + ' ' + layout.name + '｜' + layout.composition,
    '这一页只讲一件事：' + (intent || keyMessage || '说明本页判断'),
    '必须出现的单元 ≥' + (layout.minUnits || 3) + ' 个；每个单元 = 序号 + 不超过 10 字的判断句 + 至少 26 字的证据。',
    '落位（px）：标题 ' + [layout.title.x, layout.title.y, layout.title.w, layout.title.h].join(',') +
      '，用 ' + titleSize + 'px；引导句用 ' + subtitleSize + 'px；内容区从 y=' + (layout.body ? layout.body.y : layout.title.y + layout.title.h) + ' 起。',
    '文字槽位：' + (textSlots.join('；') || '按版式锚点'),
    '页码：' + pageNoSide + '。标题不超过 14 字；引导句不超过 24 字；不得出现无标签数字。',
    '只决定「写什么」，坐标由版式定义给出；不要把正文放到标题区或出血区。'
  ].join('\n');
}

/**
 * 排版 Agent：使用内容块和素材生成整页布局
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentLayoutStep(agent, step, options) {
  const opt = options || {};
  step.run('正在把内容块与素材排成页面布局');
  const content = agent.content || {};
  const assets = agent.assets || { images: [] };
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 排版 Agent。你拿到内容块、素材和设计规范，只负责布局，不重写内容。',
      '输出 full 方案：{"mode":"full","summary":"不超过40字","background":{...},"elements":[...]}',
      '背景：{"type":"color","value":"#0a0a0a"} 或 {"type":"gradient","value":"ink","opacity":1} 或 {"type":"image","value":"att_1","fit":"cover","overlay":{"type":"gradient","value":"ink","opacity":0.8}}。',
      '元素示例：',
      '文本：{"kind":"text","text":"...","x":64,"y":64,"w":520,"h":80,"fontSize":48,"fontWeight":700,"color":"#fafafa","fontFamily":"黑体","align":"left","valign":"top","lineHeight":1.3,"letterSpacing":0}',
      '形状：{"kind":"shape","shape":"rect","x":64,"y":180,"w":2,"h":300,"fill":"#3f3f46","fillOpacity":1,"stroke":"#3f3f46","strokeWidth":0}',
      '图片：{"kind":"image","src":"att_1","x":700,"y":120,"w":480,"h":480,"fit":"cover","radius":16}',
      '规则：',
      '- 必须使用 content 中的 title / subtitle / sections / items 文本；可以压缩、分行，但不能编造新内容。',
      '- 如果 content 为空，才根据需求分析生成最小内容。',
      '- 必须优先使用 assets.images 中的 src；没有素材就用颜色/渐变/形状，不要编造图片 URL。',
      '- assets.images 为空时禁止添加图片元素；用形状、线条或文字符号表达图标含义。',
      '- 遵守设计规范：画布 1280×720、安全边距 64、12 列网格、typeScale（96/72/52/26/19/14/11，数字 176）、maxElements 24。',
      '- 字号只能取 96 / 72 / 52 / 26 / 19 / 14 / 11（数字可用 176）；不要引入 4px 装饰短条、阴影或渐变卡片。',
      '- 每页至少 3 个内容单元；每个单元 = 序号 + 不超过 10 字的判断句 + 至少 26 字的证据。',
      '- 文字、形状、图片必须是编辑器原生元素，文字不要转成图片。',
      '- 只输出 JSON，不要 Markdown、解释或代码块。'
    ].concat(agent.theme ? [
      '',
      '当前主题（JSON）：字号只能取 8 档字阶，颜色取自 palette；不要引入新字体。',
      JSON.stringify(agent.theme),
      agent.skeleton ? '本页骨架（JSON）：标题锚点、槽位、页码区均已固定，元素不要越出安全边距。\n' + JSON.stringify(agent.skeleton) : '',
      agent.deckMemoryPrompt ? 'deck 记忆：\n' + agent.deckMemoryPrompt : ''
    ] : []).concat(buildPageIntentPrompt(agent) ? ['', buildPageIntentPrompt(agent)] : []).filter(Boolean).join('\n'),
    user: [
      '用户需求：' + agent.promptText,
      '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
      '内容块（JSON）：\n' + JSON.stringify(content, null, 2),
      '素材（JSON）：\n' + JSON.stringify(assets, null, 2),
      '设计规范（JSON）：\n' + JSON.stringify(DESIGN_CONTRACT, null, 2),
      '上游交接（最近）：\n' + JSON.stringify(recentHandoffs(agent, 8), null, 2),
      '当前页（JSON）：\n' + agent.contextText
    ].join('\n\n'),
    maxTokens: opt.maxTokens || Math.max(aiMaxOutput(), 16000),
    temperature: 0.3,
    timeout: 90000,
    webSearch: true,
    onDelta: opt.stream === false ? undefined : function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.plan = normalizePipelinePlan(res.data);
  ensureAttachmentPlacement(agent);
  agent.review = null;
  agent.compiled = null;
  agent.report = null;
  agent.lastError = '';
  step.done(agent.plan.summary, res.data);
  recordAgentHandoff(agent, '排版 Agent', '方案评审', agent.plan.summary, {
    mode: agent.plan.mode,
    elements: Array.isArray(agent.plan.elements) ? agent.plan.elements.length : 0,
    autoPlaced: !!agent.plan.autoPlaced
  });
}

/**
 * 方案评审工具：检查方案是否真正满足需求与约束
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentReviewStep(agent, step) {
  step.run('正在检查方案是否满足需求与约束');

  // 本地确定性守卫：用户没有删除/重建意图时，任何删除或整页覆盖都直接打回修复
  const permissions = agent.intent && agent.intent.permissions
    ? agent.intent.permissions
    : detectEditPermissions(agent.promptText, !!(agent.slide && agent.slide.elements && agent.slide.elements.length));
  const guard = validatePlanPermissions(agent.plan, permissions, agent.slide);
  if (!guard.ok) {
    const summary = agent.plan && agent.plan.mode === 'full'
      ? '方案试图整页覆盖现有元素' : '方案包含未授权的删除动作';
    agent.review = {
      ok: false,
      score: 0,
      issues: [guard.reason],
      suggestions: ['改用 patch，保留原元素，移除 deleteElement'],
      summary: summary
    };
    agent.lastError = guard.reason;
    step.error(summary + '：' + guard.reason, agent.review);
    recordAgentHandoff(agent, '方案评审', '方案修复', guard.reason, {
      ok: false,
      permissionGuard: true,
      permissions: permissions
    });
    return;
  }

  let res;
  try {
    res = await aiPipelineCall({
      system: [
        '你是 PPT 方案的视觉评审 Agent。你不修改页面，只检查方案是否真正满足用户需求。',
        '只输出 JSON：{"ok":true|false,"score":0,"issues":["..."],"suggestions":["..."],"summary":"不超过30字"}',
        '检查项：',
        '1. 范围一致性：局部修改不能重做整页；整页重构必须有足够元素，并且用户明确要求重做整页。',
        '2. 目标一致性：方案动作应指向目标解析中的候选 id；除非用户明确指定其他元素。',
        '3. 意图一致性：只改字号就只改字号，不要把“改字体”扩大成改文案或重排。',
        '4. 约束遵守：用户明确“不用黑体 / 不要删除 / 保留内容 / 不要遮挡”等必须遵守。',
        '5. 附件使用：有 attachments 时，方案应引用附件 id 或明确说明不需要使用。',
        '6. 可执行性：动作字段符合 op/props，坐标尺寸在画布内。',
        '7. 内容与素材一致性：方案文本应来自内容块，图片应来自素材列表；不要编造新文案或图片地址。',
        '8. 美化任务：必须保留原文案与元素结构，只允许样式、间距与有限装饰调整；不能整页重建或删除元素。',
        '9. 删除权限：用户没有明确要求删除 / 移除 / 合并 / 精简时，方案不得包含 deleteElement；当前页已有元素且用户没有明确要求重做整页时，不得用 full 覆盖原页面。',
        '10. 原地修改：修改已有文案、字号或颜色时，应 updateElement 原元素，不要删除后新增同类元素。',
        '方案基本满足需求时 ok=true；存在实质问题时 ok=false，并给出可执行的修改建议。'
      ].join('\n'),
      user: [
        '用户需求：' + agent.promptText,
        '需求分析（JSON）：\n' + JSON.stringify(agent.intent, null, 2),
        '目标解析（JSON）：\n' + JSON.stringify(agent.resolution, null, 2),
        agent.audit ? '视觉审计（JSON）：\n' + JSON.stringify(agent.audit, null, 2) : '',
        agent.content ? '文本内容块（JSON）：\n' + JSON.stringify(agent.content, null, 2) : '',
        agent.assets ? '素材结果（JSON）：\n' + JSON.stringify(agent.assets, null, 2) : '',
        '协作交接（最近）：\n' + JSON.stringify(recentHandoffs(agent, 8), null, 2),
        '附件（JSON）：\n' + JSON.stringify(agent.context.attachments || [], null, 2),
        '待评审方案（JSON）：\n' + JSON.stringify(agent.plan).slice(0, 12000)
      ].filter(Boolean).join('\n\n'),
      maxTokens: 800,
      temperature: 0.1,
      timeout: 45000,
      onDelta: function (delta) {
        if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
        if (delta.contentDelta) step.stream(delta.contentDelta);
      }
    });
  } catch (err) {
    if (!isRetryableAiError(err)) throw err;
    agent.review = {
      ok: true,
      skipped: true,
      score: 0,
      issues: [],
      suggestions: [],
      summary: '评审服务暂不可用，已跳过'
    };
    step.done('评审服务暂不可用，已跳过');
    recordAgentHandoff(agent, '方案评审', '动作编译', '评审服务不可用，跳过语义评审', { skipped: true });
    return;
  }
  const review = normalizeReviewResult(res.data);
  agent.review = review;
  if (review.ok) {
    step.done(review.summary, review);
    recordAgentHandoff(agent, '方案评审', '动作编译', review.summary, {
      ok: true,
      score: review.score,
      suggestions: review.suggestions
    });
  } else {
    step.error(review.summary, review);
    recordAgentHandoff(agent, '方案评审', '方案修复', review.summary, {
      ok: false,
      issues: review.issues,
      suggestions: review.suggestions
    });
  }
}

/**
 * 动作编译工具（含本地自动修复）
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
function agentCompileStep(agent, step) {
  // 整稿方案走页级协议，不进入元素级编译
  if (agent.plan && agent.plan.mode === 'deck') {
    agent.compiled = compileDeckPlan(agent.plan, state.deck && state.deck.id ? state.deck.id : '');
    agent.report = null;
    agent.lastError = '';
    const deckLabel = '已编译 ' + agent.compiled.actions.length + ' 条页级动作';
    step.done(deckLabel, { mode: 'deck', actions: agent.compiled.actions });
    recordAgentHandoff(agent, '动作编译', '代码校验', deckLabel, {
      mode: 'deck',
      actions: agent.compiled.actions.length
    });
    return;
  }
  let plan = agent.plan;
  let lastError = '';
  let repairs = 0;
  for (let i = 0; i < AI_LOCAL_REPAIR_LIMIT; i++) {
    try {
      const compiled = compilePipelinePlan(plan, agent.slideId, agent.intent && agent.intent.permissions, agent.compileSlide);
      agent.plan = plan;
      agent.compiled = compiled;
      agent.report = null;
      agent.lastError = '';
      const label = compiled.mode === 'patch'
        ? '已编译 ' + compiled.actions.length + ' 条局部修改'
        : '已编译 ' + compiled.elements.length + ' 个元素';
      step.done(label + (repairs ? '（本地修复 ' + repairs + ' 轮）' : ''), {
        mode: compiled.mode,
        actions: compiled.actions
      });
      recordAgentHandoff(agent, '动作编译', '代码校验', label, {
        mode: compiled.mode,
        localRepairs: repairs
      });
      return;
    } catch (err) {
      lastError = err && err.message ? err.message : '方案编译失败';
      const local = repairPipelinePlanLocally(plan, [lastError], agent.promptText, agent.slideId,
        !!(agent.intent && agent.intent.scope === 'local'));
      if (!local.changed) break;
      plan = local.plan;
      repairs += 1;
    }
  }
  agent.plan = plan;
  agent.compiled = null;
  agent.lastError = lastError || '方案无法编译';
  step.error(agent.lastError);
  recordAgentHandoff(agent, '动作编译', '方案修复', agent.lastError, { compileFailed: true });
}

/**
 * 检测单个图片地址是否可以加载
 * @param {string} src 图片地址
 * @param {Map<string, Promise<boolean>>} cache 本次校验的缓存
 * @returns {Promise<boolean>} 是否可加载
 */
function probeImageSource(src, cache) {
  if (!src) return Promise.resolve(false);
  if (cache.has(src)) return cache.get(src);
  const task = new Promise(function (resolve) {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(function () { finish(false); }, 4000);
    /**
     * 结束探测并清理事件
     * @param {boolean} ok 是否成功
     */
    function finish(ok) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    }
    img.onload = function () { finish(true); };
    img.onerror = function () { finish(false); };
    img.src = src;
  });
  cache.set(src, task);
  return task;
}

/**
 * 移除编译结果中无法加载的图片，避免页面上出现破损占位
 * @param {object} compiled 编译结果
 * @returns {Promise<string[]>} 被移除的图片地址
 */
async function pruneBrokenImages(compiled) {
  const broken = [];
  if (!compiled) return broken;
  const cache = new Map();

  if (compiled.mode === 'patch') {
    const imageActions = compiled.actions.filter(function (action) {
      return action.op === 'addImage' && action.element && action.element.src;
    });
    const srcs = Array.from(new Set(imageActions.map(function (action) {
      return action.element.src;
    })));
    const results = await Promise.all(srcs.map(function (src) {
      return probeImageSource(src, cache);
    }));
    const valid = new Set(srcs.filter(function (src, index) { return results[index]; }));
    compiled.actions = compiled.actions.filter(function (action) {
      return action.op !== 'addImage' || (action.element && valid.has(action.element.src));
    });
    imageActions.forEach(function (action) {
      if (!valid.has(action.element.src)) broken.push(action.element.src);
    });
    return broken;
  }

  const elements = compiled.elements || [];
  const imageElements = elements.filter(function (element) {
    return element.type === 'image' && element.src;
  });
  const srcs = Array.from(new Set(imageElements.map(function (element) { return element.src; })));
  const results = await Promise.all(srcs.map(function (src) {
    return probeImageSource(src, cache);
  }));
  const valid = new Set(srcs.filter(function (src, index) { return results[index]; }));
  const kept = [];
  const keptPlan = [];
  elements.forEach(function (element, index) {
    if (element.type === 'image' && !valid.has(element.src)) {
      broken.push(element.src || '');
      return;
    }
    kept.push(element);
    if (compiled.planElements) keptPlan.push(compiled.planElements[index]);
  });
  compiled.elements = kept;
  if (compiled.planElements) compiled.planElements = keptPlan;
  const keptSet = new Set(kept);
  compiled.actions = (compiled.actions || []).filter(function (action) {
    return action.op !== 'addImage' || (action.element && keptSet.has(action.element));
  });
  return Array.from(new Set(broken));
}

/**
 * 代码校验工具（本地）
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentValidateStep(agent, step) {
  if (!agent.compiled) {
    agent.lastError = '还没有可校验的编译结果';
    step.error(agent.lastError);
    return;
  }
  // 整稿编译结果单独校验，不混用单页的元素级规则
  if (agent.compiled.mode === 'deck') {
    const deckReport = validateDeckCompiled(agent.compiled);
    agent.report = deckReport;
    if (deckReport.ok) {
      agent.lastError = '';
      step.done('通过' + (deckReport.warnings.length ? ' · ' + deckReport.warnings.length + ' 条提醒' : ''), deckReport);
      recordAgentHandoff(agent, '代码校验', '应用并结束', '整稿校验通过', {
        mode: 'deck',
        warnings: deckReport.warnings.length
      });
    } else {
      agent.lastError = deckReport.errors.join('；');
      step.error(agent.lastError, deckReport);
      recordAgentHandoff(agent, '代码校验', '方案修复', agent.lastError, { errors: deckReport.errors });
    }
    return;
  }
  step.run('正在校验图片可用性与元素边界');
  const brokenImages = await pruneBrokenImages(agent.compiled);
  const report = validatePipelineCompiled(agent.compiled, agent.plan, agent.theme);
  const design = validateDesignContract(agent.compiled, agent.theme);
  report.warnings = report.warnings.concat(design.warnings).slice(0, 8);
  if (brokenImages.length) {
    report.warnings = ['已跳过 ' + brokenImages.length + ' 张无法加载的图片'].concat(report.warnings).slice(0, 8);
  }
  if (agent.intent && (agent.intent.task === 'beautify' || agent.intent.scope === 'restyle')) {
    const beauty = validateBeautifyPlan(agent.compiled, agent.slide);
    report.errors = report.errors.concat(beauty.errors);
    report.warnings = report.warnings.concat(beauty.warnings).slice(0, 8);
    if (beauty.errors.length) report.ok = false;
  }
  agent.report = report;
  if (report.ok) {
    agent.lastError = '';
    const brokenNote = brokenImages.length
      ? ' · 跳过 ' + brokenImages.length + ' 张无法加载的图片' : '';
    step.done('通过' + brokenNote + (report.warnings.length ? ' · ' + report.warnings.length + ' 条提醒' : ''), report);
    recordAgentHandoff(agent, '代码校验', '应用并结束', '校验通过', {
      warnings: report.warnings.length,
      brokenImages: brokenImages.length
    });
  } else {
    agent.lastError = report.errors.join('；');
    step.error(agent.lastError, report);
    recordAgentHandoff(agent, '代码校验', '方案修复', agent.lastError, {
      errors: report.errors
    });
  }
}

/**
 * 方案修复工具
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 */
async function agentRepairStep(agent, step) {
  const errors = agent.report && agent.report.errors.length
    ? agent.report.errors
    : [agent.lastError || '方案未通过校验'];
  const warnings = agent.report ? agent.report.warnings : [];
  const reviewIssues = agent.review && !agent.review.ok ? agent.review.issues : [];
  step.run('正在根据评审与校验错误重写方案');
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 编辑协议修复器，只输出 JSON，不要输出 Markdown、解释或代码块。',
      '上一轮方案没有通过编译或校验，请按错误修正后重新输出完整方案。',
      '必须保持原来的 mode（patch 或 full），除非错误明确说明 mode 判断有误。',
      'patch 方案结构：{"mode":"patch","summary":"...","actions":[...]}',
      '每个 action 必须使用 op 与 props，并逐字复制当前页中存在的元素 id：',
      '{"op":"updateElement","id":"元素id","props":{"fontSize":20,"fontFamily":"楷体"}}',
      '{"op":"moveElement","id":"元素id","x":100,"y":200}',
      '{"op":"resizeElement","id":"元素id","w":400,"h":120}',
      '{"op":"deleteElement","id":"元素id"}',
      '{"op":"setBackground","background":{"type":"color","value":"#0a0a0a"}}',
      'fontFamily 只能取：默认 / 黑体 / 宋体 / 楷体 / 等宽 / Georgia / Impact / Arial。',
      'actions 不得为空；不要使用 action、patch、changes 等字段名。',
      '图片动作：addImage 的 src 可用附件 id（如 att_1）；updateElement 的 props 支持 src / brightness / contrast / saturation / grayscale / blur / radius。',
      'full 方案结构：{"mode":"full","summary":"...","background":{...},"elements":[...]}，元素 6–20 个，文字必须使用可编辑文本元素。',
      '修复时优先保留文本 Agent 的内容块和素材 Agent 的图片，不要重写文案或编造图片地址。',
      '图片地址无法加载时直接移除该图片，不要换成另一个未确认的 URL；需要视觉元素时用形状或文字替代。',
      '删除权限：用户没有明确要求删除 / 移除 / 合并 / 精简时，禁止 deleteElement；只能删除用户点名的元素。',
      '当前页已有元素且用户没有明确要求重做整页时，必须输出 patch，保留原有元素。',
      '修改已有文案必须用 updateElement 原地修改 text，不要删除后新增；如果评审指出“未授权的删除 / 整页覆盖”，必须改为 patch 并移除 deleteElement。',
      agent.intent && agent.intent.task === 'beautify'
        ? '注意：这是美化任务，只允许 patch；禁止 full、deleteElement、addText 或修改 text，只做样式、间距与有限装饰精修。'
        : '',
      '如果无法完全修复，也要返回符合协议的最佳方案。'
    ].join('\n'),
    user: [
      '原始需求：' + agent.promptText,
      agent.extraText ? '附件内容：\n' + agent.extraText.slice(0, 3000) : '',
      '当前页信息（JSON）：\n' + agent.contextText,
      agent.audit ? '视觉审计（JSON）：\n' + JSON.stringify(agent.audit, null, 2) : '',
      agent.content ? '文本内容块（JSON）：\n' + JSON.stringify(agent.content, null, 2) : '',
      agent.assets ? '素材结果（JSON）：\n' + JSON.stringify(agent.assets, null, 2) : '',
      '上一轮方案（JSON）：\n' + JSON.stringify(agent.plan).slice(0, 12000),
      '编辑权限（JSON）：\n' + JSON.stringify(agent.intent && agent.intent.permissions),
      '方案评审问题：' + (reviewIssues.length ? reviewIssues.join('；') : '无'),
      '协作交接（最近）：\n' + JSON.stringify(recentHandoffs(agent, 6), null, 2),
      '错误：' + errors.join('；'),
      warnings.length ? '提醒：' + warnings.slice(0, 6).join('；') : ''
    ].filter(Boolean).join('\n\n'),
    maxTokens: aiMaxOutput(),
    temperature: 0.15,
    timeout: 90000,
    onDelta: function (delta) {
      if (delta.reasoningDelta) step.stream(delta.reasoningDelta);
      if (delta.contentDelta) step.stream(delta.contentDelta);
    }
  });
  agent.plan = normalizePipelinePlan(res.data);
  ensureAttachmentPlacement(agent);
  agent.review = null;
  agent.compiled = null;
  agent.report = null;
  agent.lastError = '';
  step.done(agent.plan.summary, res.data);
  recordAgentHandoff(agent, '方案修复', '方案评审', agent.plan.summary, {
    mode: agent.plan.mode,
    actions: Array.isArray(agent.plan.actions) ? agent.plan.actions.length : 0,
    elements: Array.isArray(agent.plan.elements) ? agent.plan.elements.length : 0,
    reviewIssues: reviewIssues.slice(0, 6)
  });
}

/**
 * 问答工具
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 * @returns {Promise<string>} 回答
 */
async function agentAnswerStep(agent, step) {
  step.run('正在生成回答');
  agent.card.answerStart();
  const answer = await aiPipelineTextCall({
    system: [
      '你是 PPT 设计助手。简洁回答用户问题，不要修改页面，不要输出 JSON 或 Markdown，控制在 200 字以内。',
      '如果用户问“图片为什么破损 / 没显示”，先列出当前页图片的实际来源，再说明可能是地址不可访问、防盗链或文件失效；给出可执行建议（删除、重新上传或替换为形状），不要编造图片内容。'
    ].join('\n'),
    user: [
      '用户问题：' + agent.promptText,
      agent.extraText ? '附件内容：\n' + agent.extraText : '',
      '当前页：第 ' + agent.context.page + ' 页，共 ' + agent.context.totalPages + ' 页，' + agent.context.elements.length + ' 个元素',
      '当前页图片（JSON）：\n' + JSON.stringify((agent.context.elements || []).filter(function (el) {
        return el.type === 'image';
      }).map(function (el) {
        return { id: el.id, source: el.source || '本地图片', w: el.w, h: el.h };
      }))
    ].filter(Boolean).join('\n\n'),
    maxTokens: 1200,
    temperature: 0.4,
    timeout: 45000,
    onDelta: function (delta) {
      if (delta.contentDelta) agent.card.answerDelta(delta.contentDelta);
    }
  });
  agent.answer = answer;
  agent.card.answer(answer);
  step.done('已回答');
  recordAgentHandoff(agent, '回答问题', '用户', String(answer).slice(0, 180), {
    chars: String(answer).length
  });
  return answer;
}

/**
 * 构造页级（整稿逐页）Agent 运行状态：复用现有 layout/review/compile/validate
 * @param {object} task 页任务（来自 deck-planner.buildPageTasks）
 * @param {object} options theme / totalPages / card / memory / promptText
 * @returns {object} 页级 Agent
 */
function createPageAgent(task, options) {
  const opts = options || {};
  const source = task && typeof task === 'object' ? task : {};
  const theme = opts.theme || null;
  const draft = {
    id: uid('slide'),
    role: source.role || 'content',
    title: source.title || null,
    notes: '',
    background: { type: 'color', value: (theme && theme.palette && theme.palette.neutrals && theme.palette.neutrals[0]) || '#ffffff' },
    elements: []
  };
  const context = {
    page: (source.index || 0) + 1,
    totalPages: opts.totalPages || 0,
    elements: [],
    selected: [],
    attachments: [],
    role: source.role || 'content',
    title: source.title || '',
    keyMessage: source.keyMessage || '',
    intent: source.intent || '',
    layoutId: source.layoutId || (source.skeleton && source.skeleton.layoutId) || '',
    minUnits: source.minUnits || 3,
    skeleton: source.skeleton || null,
    theme: theme
  };
  return {
    promptText: opts.promptText || source.title || '',
    extraText: '',
    contextText: JSON.stringify(context),
    context: context,
    slideId: draft.id,
    slide: draft,
    compileSlide: draft,
    noAttachments: true,
    theme: theme,
    skeleton: source.skeleton || null,
    deckMemoryPrompt: opts.memory || '',
    intent: {
      task: 'design',
      scope: 'full_page',
      topic: source.title || '',
      goal: source.keyMessage || '',
      style: theme && theme.name ? theme.name : '',
      audience: '',
      targets: [],
      pageTargets: [],
      constraints: ['只生成这一页', '文字必须可编辑', '不得使用整页图片承载文字'],
      mustInclude: (source.points || []).slice(0, 5),
      summary: '整稿逐页：' + (source.roleLabel || source.role || '内容页'),
      permissions: {
        allowDelete: false,
        allowRebuild: true,
        allowAddPages: false,
        allowDeletePages: false,
        allowReorderPages: false,
        hasExistingElements: false
      }
    },
    resolution: null,
    audit: null,
    content: source.content || null,
    assets: { images: [], searchUsed: false, summary: '整稿页面不使用外部图片' },
    plan: null,
    review: null,
    compiled: null,
    report: null,
    answer: '',
    applied: false,
    attempts: {
      intent: 1, resolve: 0, audit: 0, restyle: 0,
      content: 1, assets: 0, layout: 0,
      plan: 0, review: 0, compile: 0, validate: 0, repair: 0, answer: 0, finish: 0
    },
    handoffs: [],
    lastTool: '',
    lastError: '',
    currentStep: null,
    card: opts.card || null
  };
}

/**
 * 应用整稿（页级）编译结果：以整稿快照为守卫，成功后只提交一次
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 * @returns {object} 应用结果
 */
function applyDeckResult(agent, step) {
  const latest = JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current });
  if (typeof agent.startDeckSnapshot !== 'string' || latest !== agent.startDeckSnapshot) {
    const reason = '文稿在生成过程中已被修改，本次结果未应用。可以重试或稍后再试。';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  if (agent.report && !agent.report.ok) {
    const reason = '整稿方案尚未通过校验，不能应用';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  const result = applyPipelineCompiled(agent.compiled, agent.intent && agent.intent.permissions);
  if (!result.ok) {
    const reason = result.reason || '整稿修改失败';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  agent.applied = true;
  const summary = result.lines && result.lines.length ? result.lines.join('；') : '整稿修改已应用';
  step.done('已应用整稿修改，流程停止');
  recordAgentHandoff(agent, '应用并结束', '用户', summary.slice(0, 180), {
    pages: state.slides.length,
    warnings: agent.report ? agent.report.warnings.length : 0
  });
  return { ok: true, summary: summary, result: result };
}

/**
 * 应用并结束：校验快照、评审与报告后写入文档
 * @param {object} agent Agent 运行状态
 * @param {object} step 任务卡步骤
 * @returns {object} 应用结果
 */
function agentApplyResult(agent, step) {
  const isQa = agent.intent && (agent.intent.task === 'qa' || agent.intent.scope === 'none');
  if (isQa && agent.answer) {
    step.done('回答完成，流程停止');
    return { ok: true, answered: true, summary: agent.answer };
  }
  if (agent.applied) {
    step.done('流程已经结束');
    return { ok: true, summary: '已完成' };
  }
  // 整稿任务用整稿快照守卫，避免跨页覆盖
  if (agent.compiled && agent.compiled.mode === 'deck') {
    return applyDeckResult(agent, step);
  }
  if (!agent.review || !agent.review.ok) {
    const reason = '方案尚未通过方案评审，不能应用';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  if (!agent.compiled) {
    const reason = '还没有可应用的编译结果';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  if (!agent.report || !agent.report.ok) {
    const reason = '方案尚未通过校验，不能应用';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  const latest = state.slides.find(function (item) { return item.id === agent.slideId; });
  if (!latest || JSON.stringify(latest) !== agent.startSnapshot) {
    const reason = '页面在生成过程中已被修改，本次结果未应用。可以重试或稍后再试。';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  const result = applyPipelineCompiled(agent.compiled);
  if (!result.ok) {
    const reason = result.reason || '应用修改失败';
    step.error(reason);
    return { ok: false, reason: reason };
  }
  agent.applied = true;
  let summary = result.lines && result.lines.length ? result.lines.join('；') : '已完成';
  if (agent.plan && agent.plan.fallback) {
    summary += '\n模型未给出可执行动作，已按需求关键词本地合成修改';
  }
  if (agent.report.warnings.length) {
    summary += '\n校验提醒：' + agent.report.warnings.slice(0, 3).join('；') +
      (agent.report.warnings.length > 3 ? ' 等 ' + agent.report.warnings.length + ' 条' : '');
  }
  if (result.page && result.page !== state.current + 1) {
    summary += '\n（修改已应用到第 ' + result.page + ' 页）';
  }
  recordAiEditMemory(agent.promptText,
    result.lines && result.lines.length ? result.lines.join('；') : '已完成',
    agent.compiled);
  step.done('已应用修改，流程停止');
  recordAgentHandoff(agent, '应用并结束', '用户', summary.replace(/\n/g, ' ').slice(0, 180), {
    page: result.page || state.current + 1,
    warnings: agent.report.warnings.length
  });
  return { ok: true, summary: summary, result: result };
}

export { recordAgentHandoff, recentHandoffs, normalizeReviewResult, normalizeContentResult, normalizeAssetResult, agentIntentStep, agentResolveStep, agentAuditStep, agentRestyleStep, agentContentStep, agentAssetsStep, unusedAttachments, ensureAttachmentPlacement, agentPlanStep, agentLayoutStep, agentReviewStep, agentCompileStep, agentValidateStep, agentRepairStep, agentAnswerStep, createPageAgent, agentApplyResult };
