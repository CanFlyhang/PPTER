/* ============================================================
 * 总控 Agent：状态摘要、决策与本地策略
 * 模块：js/ai/orchestrator.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { isDeckTask } from './plan.js';
import { AI_AGENT_TOOL_LIMITS, AI_AGENT_TOOLS, aiPipelineCall } from './transport.js';

/* ---------- 总控 Agent：动态决定下一步与是否停止 ---------- */

/**
 * 构造总控决策所需的轻量状态摘要
 * @param {object} agent Agent 运行状态
 * @returns {object} 状态摘要
 */
function buildAgentStateSummary(agent) {
  const plan = agent.plan;
  const compiled = agent.compiled;
  return {
    intent: agent.intent ? {
      task: agent.intent.task,
      scope: agent.intent.scope,
      deck: isDeckTask(agent.intent.task),
      summary: agent.intent.summary,
      targets: agent.intent.targets,
      pageTargets: agent.intent.pageTargets || [],
      permissions: agent.intent.permissions
    } : null,
    resolution: agent.resolution ? {
      mode: agent.resolution.mode,
      summary: agent.resolution.summary,
      candidates: agent.resolution.candidates.slice(0, 6).map(function (item) { return item.id; })
    } : null,
    audit: agent.audit ? {
      summary: agent.audit.summary,
      density: agent.audit.density,
      typeScale: agent.audit.typeScale,
      whitespace: agent.audit.whitespace
    } : null,
    content: agent.content ? {
      title: agent.content.title,
      subtitle: agent.content.subtitle,
      sections: agent.content.sections.length,
      dataPoints: agent.content.dataPoints.length,
      summary: agent.content.summary
    } : null,
    assets: agent.assets ? {
      images: agent.assets.images.length,
      searchUsed: !!agent.assets.searchUsed,
      summary: agent.assets.summary
    } : null,
    plan: plan ? {
      mode: plan.mode,
      summary: plan.summary,
      actions: Array.isArray(plan.actions) ? plan.actions.length : 0,
      elements: Array.isArray(plan.elements) ? plan.elements.length : 0
    } : null,
    compiled: compiled ? {
      mode: compiled.mode,
      actions: Array.isArray(compiled.actions) ? compiled.actions.length : 0,
      elements: Array.isArray(compiled.elements) ? compiled.elements.length : 0
    } : null,
    validation: agent.report ? {
      ok: agent.report.ok,
      errors: agent.report.errors,
      warnings: agent.report.warnings.slice(0, 4)
    } : null,
    review: agent.review ? {
      ok: agent.review.ok,
      skipped: !!agent.review.skipped,
      score: agent.review.score,
      summary: agent.review.summary,
      issues: (agent.review.issues || []).slice(0, 6)
    } : null,
    handoffs: (agent.handoffs || []).slice(-6),
    // 整稿任务卡展示大纲页数（不改变单页跳转规则）
    outlinePages: agent.context && agent.context.outline && Array.isArray(agent.context.outline.items)
      ? agent.context.outline.items.length
      : (agent.intent && agent.intent.pageTargets ? agent.intent.pageTargets.length : 0),
    attachments: (agent.context.attachments || []).map(function (item) {
      return { id: item.id, name: item.name, width: item.width, height: item.height };
    }),
    applied: agent.applied,
    answered: !!agent.answer,
    attempts: agent.attempts,
    lastTool: agent.lastTool,
    lastError: agent.lastError
  };
}

/**
 * 生成状态指纹，用于判断总控是否在原地打转
 * @param {object} agent Agent 运行状态
 * @returns {string} 指纹
 */
function agentStateFingerprint(agent) {
  return JSON.stringify([
    agent.intent ? agent.intent.task + ':' + agent.intent.scope + ':' +
      (agent.intent.pageTargets || []).join(',') : '',
    agent.resolution ? agent.resolution.mode + ':' + agent.resolution.candidates.map(function (c) { return c.id; }).join(',') : '',
    agent.audit ? 'audit:' + agent.audit.density.label : '',
    agent.content ? 'content:' + agent.content.sections.length : '',
    agent.assets ? 'assets:' + agent.assets.images.length : '',
    agent.plan ? agent.plan.mode + ':' + (Array.isArray(agent.plan.actions) ? agent.plan.actions.length : 0) +
      ':' + (Array.isArray(agent.plan.elements) ? agent.plan.elements.length : 0) : '',
    agent.review ? (agent.review.ok ? 'review-ok' : 'review-' + (agent.review.issues || []).join('|')) : '',
    agent.compiled ? 'compiled' : '',
    agent.report ? (agent.report.ok ? 'ok' : agent.report.errors.join('|')) : '',
    agent.answer ? 'answer' : '',
    agent.applied ? 'applied' : '',
    agent.lastError || ''
  ]);
}

/**
 * 总控不可用或返回非法动作时的本地兜底策略
 * @param {object} agent Agent 运行状态
 * @returns {{next:string, reason:string}} 决策
 */
function fallbackAgentDecision(agent) {
  if (!agent.intent) return { next: 'intent', reason: '先理解用户需求与修改范围' };
  // 整稿任务由 deck 编排器接管，不进入单页 fallback / enforce
  if (isDeckTask(agent.intent.task)) {
    return { next: 'finish', reason: '整稿任务由 deck 编排器接管' };
  }
  const isQa = agent.intent.task === 'qa' || agent.intent.scope === 'none';
  if (isQa) {
    if (!agent.answer) return { next: 'answer', reason: '纯问答，直接生成回答' };
    return { next: 'finish', reason: '回答完成，停止流程' };
  }
  const fullPage = agent.intent.scope === 'full_page';
  const beautify = agent.intent.task === 'beautify' || agent.intent.scope === 'restyle';
  if (beautify) {
    if (!agent.audit) return { next: 'audit', reason: '先提取当前页的视觉结构' };
    if (!agent.plan) return { next: 'restyle', reason: '保留原设计做视觉精修' };
  } else if (fullPage) {
    if (!agent.content && agent.attempts.content < AI_AGENT_TOOL_LIMITS.content) {
      return { next: 'content', reason: '先生成标题、正文与信息层级' };
    }
    if (!agent.assets && agent.attempts.assets < AI_AGENT_TOOL_LIMITS.assets) {
      return { next: 'assets', reason: '选择上传素材或搜索图片' };
    }
    if (!agent.plan) {
      if (agent.content || agent.assets) return { next: 'layout', reason: '把内容与素材排成页面' };
      return { next: 'plan', reason: '专家不可用，回退单 Agent 方案' };
    }
  } else {
    if (!agent.resolution) return { next: 'resolve', reason: '解析模糊指代与目标元素' };
    if (!agent.plan) return { next: 'plan', reason: '生成可执行方案' };
  }
  if (!agent.review) return { next: 'review', reason: '检查方案是否真正满足需求' };
  if (!agent.review.ok) return { next: 'repair', reason: '方案评审未通过，修复方案' };
  if (!agent.compiled) {
    if (agent.lastError) return { next: 'repair', reason: '编译失败，重写方案' };
    return { next: 'compile', reason: '把方案编译为编辑器动作' };
  }
  if (!agent.report) return { next: 'validate', reason: '校验编译结果' };
  if (!agent.report.ok) return { next: 'repair', reason: '校验未通过，修复方案' };
  if (!agent.applied) return { next: 'finish', reason: '校验通过，应用并结束' };
  return { next: 'finish', reason: '流程已经完成' };
}

/**
 * 约束总控决策，避免跳过必要步骤或提前结束
 * @param {string} next 总控选择的动作
 * @param {object} agent Agent 运行状态
 * @returns {string} 可执行的下一步
 */
function enforceAgentTransition(next, agent) {
  // 整稿任务只允许结束，避免总控把它导到单页 plan/compile
  if (agent.intent && isDeckTask(agent.intent.task)) return 'finish';
  const isQa = agent.intent && (agent.intent.task === 'qa' || agent.intent.scope === 'none');
  if (isQa) return agent.answer ? 'finish' : 'answer';
  const fullPage = !!(agent.intent && agent.intent.scope === 'full_page');
  const beautify = !!(agent.intent && (agent.intent.task === 'beautify' || agent.intent.scope === 'restyle'));

  if (next === 'finish') {
    if (agent.applied) return 'finish';
    if (!agent.intent) return 'intent';
    if (!agent.plan) return fallbackAgentDecision(agent).next;
    if (!agent.review) return 'review';
    if (!agent.review.ok) return 'repair';
    if (!agent.compiled) return 'compile';
    if (!agent.report) return 'validate';
    if (!agent.report.ok) return 'repair';
    return 'finish';
  }
  if (next === 'intent' && agent.intent) return fallbackAgentDecision(agent).next;
  if (next === 'resolve') {
    if (!agent.intent) return 'intent';
    if (beautify || fullPage) return fallbackAgentDecision(agent).next;
    if (agent.resolution) return fallbackAgentDecision(agent).next;
  }
  if (next === 'audit') {
    if (!agent.intent) return 'intent';
    if (!beautify) return fallbackAgentDecision(agent).next;
    if (agent.audit) return 'restyle';
  }
  if (next === 'restyle') {
    if (!agent.intent) return 'intent';
    if (!beautify) return fallbackAgentDecision(agent).next;
    if (!agent.audit) return 'audit';
  }
  if (next === 'content' || next === 'assets' || next === 'layout' || next === 'plan') {
    if (!agent.intent) return 'intent';
    if (beautify) return agent.audit ? 'restyle' : 'audit';
  }
  if (next === 'content') {
    if (!fullPage) return 'plan';
    if (agent.content) return agent.assets ? 'layout' : 'assets';
  }
  if (next === 'assets') {
    if (!agent.intent) return 'intent';
    if (!fullPage) return 'plan';
    if (!agent.content && agent.attempts.content < AI_AGENT_TOOL_LIMITS.content) return 'content';
    if (agent.assets) return 'layout';
  }
  if (next === 'layout') {
    if (!agent.intent) return 'intent';
    if (!fullPage) return 'plan';
    if (!agent.content && agent.attempts.content < AI_AGENT_TOOL_LIMITS.content) return 'content';
    if (!agent.assets && agent.attempts.assets < AI_AGENT_TOOL_LIMITS.assets) return 'assets';
  }
  if (next === 'plan') {
    if (!agent.intent) return 'intent';
    if (fullPage && !agent.plan) {
      if (agent.content || agent.assets) return 'layout';
      if (!agent.content && agent.attempts.content < AI_AGENT_TOOL_LIMITS.content) return 'content';
      if (!agent.assets && agent.attempts.assets < AI_AGENT_TOOL_LIMITS.assets) return 'assets';
    }
  }
  if (next === 'review') {
    if (!agent.plan) return fallbackAgentDecision(agent).next;
    if (agent.review) return agent.review.ok ? 'compile' : 'repair';
  }
  if (next === 'compile') {
    if (!agent.plan) return fallbackAgentDecision(agent).next;
    if (!agent.review) return 'review';
    if (!agent.review.ok) return 'repair';
    if (agent.compiled && !agent.report) return 'validate';
  }
  if (next === 'validate') {
    if (!agent.plan) return fallbackAgentDecision(agent).next;
    if (!agent.review) return 'review';
    if (!agent.review.ok) return 'repair';
    if (!agent.compiled) return 'compile';
    if (agent.report) return agent.report.ok ? 'finish' : 'repair';
  }
  if (next === 'repair') {
    if (!agent.plan) return fallbackAgentDecision(agent).next;
    if (agent.review && agent.review.ok && agent.report && agent.report.ok) return 'finish';
    if (agent.review && agent.review.ok && agent.compiled && !agent.report) return 'validate';
  }
  return next;
}

/**
 * 默认决策原因
 * @param {string} next 动作
 * @returns {string} 原因
 */
function defaultAgentReason(next) {
  const map = {
    intent: '先理解用户需求与修改范围',
    resolve: '存在模糊指代，需要锁定元素',
    audit: '提取当前页的视觉结构与留白',
    restyle: '保留原设计做视觉精修',
    content: '先生成标题、正文与信息层级',
    assets: '选择上传素材或搜索图片',
    layout: '把内容与素材排成页面布局',
    plan: '信息足够，生成可执行方案',
    review: '检查方案是否真正满足需求',
    compile: '把方案编译为编辑器动作',
    validate: '检查编译结果是否可执行',
    repair: '根据错误修复方案',
    answer: '纯问答，直接回答',
    finish: '满足结束条件，停止流程'
  };
  return map[next] || '继续执行下一步';
}

/**
 * 规范化总控返回的决策
 * @param {object} data 模型返回
 * @param {object} agent Agent 运行状态
 * @returns {object} 规范化决策
 */
function normalizeAgentDecision(data, agent) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  let next = String(d.next || '').trim();
  if (d.stop === true) next = 'finish';
  if (!AI_AGENT_TOOLS[next]) next = '';
  const original = next;
  next = enforceAgentTransition(next, agent);
  if (!AI_AGENT_TOOLS[next]) next = fallbackAgentDecision(agent).next;
  let reason = String(d.reason || '').slice(0, 80);
  if (!reason || next !== original) {
    reason = (next !== original ? '总控调整：' : '') + defaultAgentReason(next);
  }
  return { next: next, reason: reason, raw: d };
}

/**
 * 询问总控 Agent 下一步做什么
 * @param {object} agent Agent 运行状态
 * @returns {Promise<object>} 决策
 */
async function aiOrchestratorDecide(agent) {
  const toolLines = Object.keys(AI_AGENT_TOOLS).map(function (id) {
    return '- ' + id + '：' + AI_AGENT_TOOLS[id].desc;
  });
  const stateSummary = buildAgentStateSummary(agent);
  const res = await aiPipelineCall({
    system: [
      '你是 PPT 编辑任务的总控 Agent。你不直接修改页面，只决定下一步做什么，或者是否停止流程。',
      '可用动作：'
    ].concat(toolLines).concat([
      '只输出 JSON：{"next":"intent|resolve|audit|restyle|content|assets|layout|plan|review|compile|validate|repair|answer|finish","reason":"不超过30字"}',
      '规则：',
      '- 每次只选一个动作；不要一次返回多个。',
      '- 如果 intent 为空，先选 intent。',
      '- 纯问答（intent.task=qa）选 answer；回答完成后选 finish。',
      '- 美化 / 高级感 / 精致 / 优化视觉（intent.task=beautify 或 scope=restyle）：audit → restyle → review → compile → validate → finish；不要走 content/assets/layout，也不要整页重建。',
      '- 美化任务只允许 patch，禁止删除元素、新增文本或改写 text；只做样式、间距与有限装饰的精修。',
      '- 整页设计（scope=full_page）：content → assets → layout → review → compile → validate → finish。',
      '- 已有页面且需求没有明确要求重做整页时，不允许选择 full_page 链路；走 resolve → plan 的局部修改，保留现有元素。',
      '- 局部修改（scope=local）：plan → review → compile → validate → finish；跳过 content/assets/layout。',
      '- content 只写文本，assets 只选素材，layout 只排版；不要重复已经完成的专家。',
      '- 局部修改且存在“这个/这些/三个小点/标题/正文”等模糊指代，resolution 为空时选 resolve。',
      '- 已理解需求但 plan 为空：整页设计选 content/assets/layout；局部修改选 plan。',
      '- 有 content 但没有 assets → assets；有 content/assets 但没有 plan → layout。',
      '- 有 plan 但 review 为空 → review。',
      '- review.ok=false → repair；repair 后重新 review。',
      '- review.ok=true 且 compiled 为空 → compile。',
      '- 有 compiled 但 validation 为空 → validate。',
      '- validation.ok=false → repair；修复后重新 review、compile 和 validate。',
      '- 方案评审负责语义一致性，代码校验负责可执行性；两者都通过才能 finish。',
      '- validation.ok=true 且 applied=false → finish。',
      '- applied=true → finish。',
      '- 同一动作失败且状态没有变化时，不要重复同一动作；尝试 repair 或 finish。',
      '- 无法推进时选 finish，让系统报告失败。',
      '- 不要在没有 plan 时选 review/compile/validate/repair。',
      '- 整页重做可以跳过 resolve。',
      '- 如果 attachments 非空且页面里还没有对应图片，选 plan，让方案阶段用 addImage 放置。',
      '- 放置上传图片时 src 使用附件 id（如 att_1），不要编造图片地址。'
    ]).join('\n'),
    user: [
      '用户需求：' + agent.promptText,
      '当前页：第 ' + agent.context.page + ' 页，共 ' + agent.context.totalPages + ' 页，' +
        agent.context.elements.length + ' 个元素；选中元素：' +
        (agent.context.selected.length ? agent.context.selected.join(',') : '无'),
      '协作交接（最近）：\n' + JSON.stringify((agent.handoffs || []).slice(-6), null, 2),
      '任务状态（JSON）：\n' + JSON.stringify(stateSummary, null, 2)
    ].join('\n\n'),
    maxTokens: 400,
    temperature: 0.1,
    timeout: 30000
  });
  return normalizeAgentDecision(res.data, agent);
}

export { buildAgentStateSummary, agentStateFingerprint, fallbackAgentDecision, enforceAgentTransition, defaultAgentReason, normalizeAgentDecision, aiOrchestratorDecide };
