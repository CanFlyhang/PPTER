/* ============================================================
 * 群链主循环与任务入口
 * 模块：js/ai/loop.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { createAgentCard } from './card.js';
import { aiState, hasAiApi, saveAiChatHistory, updateAiSendState } from './chat.js';
import { buildAiSlideContext, describeFetchError } from './legacy-actions.js';
import { agentStateFingerprint, aiOrchestratorDecide, fallbackAgentDecision } from './orchestrator.js';
import { isDeckTask } from './plan.js';
import { describeAiPayload } from './privacy.js';
import { isRetryableAiError } from './repair.js';
import { agentAnswerStep, agentApplyResult, agentAssetsStep, agentAuditStep, agentCompileStep, agentContentStep, agentIntentStep, agentLayoutStep, agentPlanStep, agentRepairStep, agentResolveStep, agentRestyleStep, agentReviewStep, agentValidateStep } from './tools.js';
import { AI_AGENT_MAX_STEPS, AI_AGENT_TOOL_LIMITS, AI_AGENT_TOOLS } from './transport.js';
import { undo } from '../core/history.js';
import { state } from '../core/state.js';
import { currentSlide, toast } from '../core/utils.js';

/**
 * 记录并展示本次请求的发送范围；只传 baseUrl / model，不触碰密钥
 * @param {object} agent Agent 运行状态
 */
function refreshPrivacy(agent) {
  if (!agent || !agent.card) return;
  const deckTask = agent.intent && isDeckTask(agent.intent.task);
  const summary = describeAiPayload({
    baseUrl: aiState.config.baseUrl,
    model: aiState.config.model,
    scope: agent.intent ? agent.intent.scope : 'full_page',
    context: deckTask ? { slides: state.slides, outline: state.deck && state.deck.outline } : agent.context
  });
  agent.privacy = summary;
  agent.card.setPrivacy(summary.line);
}

/**
 * 生成带上游来源的步骤原因，让协作链在任务卡上可见
 * @param {string} tool 工具 id
 * @param {object} decision 总控决策
 * @returns {string} 展示文案
 */
function stepReason(tool, decision) {
  const from = AI_AGENT_TOOLS[tool] && AI_AGENT_TOOLS[tool].from;
  const reason = decision.reason || '';
  return reason + (from ? ' · 上游：' + from : '');
}

/**
 * 总控循环：由总控决定下一步，直到完成、失败或达到步数上限
 * @param {object} agent Agent 运行状态
 * @returns {Promise<object>} 执行结果
 */
async function runAgentLoop(agent) {
  const card = agent.card;
  let decision = {
    next: 'intent',
    reason: '先理解用户需求与修改范围',
    raw: { next: 'intent', reason: '先理解用户需求与修改范围', source: 'bootstrap' }
  };
  let steps = 0;
  let lastFingerprint = '';
  let stagnant = 0;

  while (steps < AI_AGENT_MAX_STEPS) {
    steps += 1;
    const tool = decision.next;

    if (!AI_AGENT_TOOLS[tool]) {
      const fallback = fallbackAgentDecision(agent);
      decision = { next: fallback.next, reason: '非法动作，回退本地策略：' + fallback.reason, raw: fallback };
      continue;
    }

    if (agent.attempts[tool] >= AI_AGENT_TOOL_LIMITS[tool]) {
      const forced = fallbackAgentDecision(agent);
      if (forced.next === tool) {
        const stopStep = card.beginStep('流程停止', '动作「' + AI_AGENT_TOOLS[tool].name + '」已达到重试上限',
          { next: 'finish', reason: 'tool-limit', tool: tool });
        stopStep.error('达到最大重试次数，流程停止');
        return { ok: false, reason: '动作「' + AI_AGENT_TOOLS[tool].name + '」达到最大重试次数' };
      }
      decision = { next: forced.next, reason: '重试上限切换：' + forced.reason, raw: forced };
      continue;
    }
    agent.attempts[tool] += 1;
    agent.lastTool = tool;

    if (tool === 'finish') {
      const step = card.beginStep(AI_AGENT_TOOLS.finish.name, stepReason('finish', decision),
        decision.raw || { next: 'finish', reason: decision.reason });
      const result = agentApplyResult(agent, step);
      if (!result.ok) return { ok: false, reason: result.reason };
      return { ok: true, summary: result.summary, answered: !!result.answered };
    }

    if (tool === 'answer') {
      const step = card.beginStep(AI_AGENT_TOOLS.answer.name, stepReason('answer', decision),
        decision.raw || { next: 'answer', reason: decision.reason });
      try {
        const answer = await agentAnswerStep(agent, step);
        return { ok: true, answered: true, answer: answer };
      } catch (err) {
        const reason = err && err.message ? err.message : '回答失败';
        step.error(reason);
        if (!isRetryableAiError(err)) throw err;
        return { ok: false, reason: reason };
      }
    }

    const step = card.beginStep(AI_AGENT_TOOLS[tool].name, stepReason(tool, decision),
      decision.raw || { next: tool, reason: decision.reason });
    agent.currentStep = step;
    try {
      if (tool === 'intent') await agentIntentStep(agent, step);
      else if (tool === 'resolve') agentResolveStep(agent, step);
      else if (tool === 'audit') agentAuditStep(agent, step);
      else if (tool === 'restyle') await agentRestyleStep(agent, step);
      else if (tool === 'content') await agentContentStep(agent, step);
      else if (tool === 'assets') await agentAssetsStep(agent, step);
      else if (tool === 'layout') await agentLayoutStep(agent, step);
      else if (tool === 'plan') await agentPlanStep(agent, step);
      else if (tool === 'review') await agentReviewStep(agent, step);
      else if (tool === 'compile') agentCompileStep(agent, step);
      else if (tool === 'validate') await agentValidateStep(agent, step);
      else if (tool === 'repair') await agentRepairStep(agent, step);
    } catch (err) {
      const reason = err && err.message ? err.message : '执行失败';
      step.error(reason);
      agent.lastError = reason;
      if (!isRetryableAiError(err)) return { ok: false, reason: reason };
    }

    // 整稿任务：M1 由独立编排器接管；整稿修改/美化仍未开放
    if (tool === 'intent' && agent.intent) {
      refreshPrivacy(agent);
      if (isDeckTask(agent.intent.task)) {
        if (agent.intent.task === 'gen_deck' || agent.intent.task === 'plan_deck') {
          const deck = await import('./deck-run.js');
          return await deck.runDeckPipeline(agent, { stage: 'outline' });
        }
        const stopStep = card.beginStep('整稿能力', '整稿美化与体检将在 2.0-M2 提供',
          { next: 'finish', reason: 'deck-deferred', task: agent.intent.task });
        stopStep.error('整稿美化与体检将在 2.0-M2 提供，本次未修改文稿');
        return { ok: false, reason: '整稿美化与体检将在 2.0-M2 提供，本次未修改文稿' };
      }
      // 整稿作用域下只支持生成；修改/美化不产生文档改动
      if (aiState.scope === 'deck' && agent.intent.task !== 'qa' && agent.intent.scope !== 'none') {
        const stopStep = card.beginStep('整稿能力', '整稿修改与美化将在 2.0-M2 提供',
          { next: 'finish', reason: 'deck-scope-deferred', task: agent.intent.task });
        stopStep.error('整稿修改与美化将在 2.0-M2 提供，本次未修改文稿');
        return { ok: false, reason: '整稿修改与美化将在 2.0-M2 提供，本次未修改文稿' };
      }
    }

    const fingerprint = agentStateFingerprint(agent);
    if (fingerprint === lastFingerprint) stagnant += 1;
    else stagnant = 0;
    lastFingerprint = fingerprint;

    let nextDecision = null;
    try {
      nextDecision = await aiOrchestratorDecide(agent);
    } catch (err) {
      if (!isRetryableAiError(err)) return { ok: false, reason: err && err.message ? err.message : '总控调用失败' };
      const fallback = fallbackAgentDecision(agent);
      nextDecision = {
        next: fallback.next,
        reason: '总控暂不可用，本地策略：' + fallback.reason,
        raw: { next: fallback.next, reason: fallback.reason, source: 'fallback' }
      };
    }

    if (stagnant >= 3) {
      const forced = fallbackAgentDecision(agent);
      if (forced.next === tool) {
        const stopStep = card.beginStep('流程停止', '连续多轮状态没有变化，停止以避免空转',
          { next: 'finish', reason: 'no-progress', tool: tool });
        stopStep.error('连续 ' + stagnant + ' 轮没有进展：' + (agent.lastError || '状态未变化'));
        return { ok: false, reason: '连续多轮没有进展：' + (agent.lastError || '状态未变化') };
      }
      nextDecision = {
        next: forced.next,
        reason: '无进展切换：' + forced.reason,
        raw: { next: forced.next, reason: forced.reason, source: 'guard' }
      };
    }

    decision = nextDecision;
  }

  const stopStep = card.beginStep('流程停止', '已达到最大步骤数 ' + AI_AGENT_MAX_STEPS,
    { next: 'finish', reason: 'max-steps' });
  stopStep.error('总控在 ' + AI_AGENT_MAX_STEPS + ' 步内没有完成');
  return { ok: false, reason: '总控在 ' + AI_AGENT_MAX_STEPS + ' 步内没有完成' };
}

/**
 * Agent 编排主流程
 * @param {string} text 用户指令
 */
async function runAiPipeline(text) {
  if (aiState.busy) return;
  if (!hasAiApi()) {
    toast('还没有配置 API Key：请先在「模型选择」里接入模型', 'warn');
    return;
  }
  const slide = currentSlide();
  if (!slide) {
    toast('当前没有可编辑的幻灯片', 'warn');
    return;
  }
  const slideId = slide.id;
  const startSnapshot = JSON.stringify(slide);
  // 整稿任务用整稿快照守卫，避免生成期间用户手改被跨页覆盖
  const startDeckSnapshot = JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current });
  const promptText = String(text || '').trim() || '请根据附件内容设计当前页';
  const extraContext = aiState.pendingContext;
  const card = createAgentCard();
  let agent = null;
  let completed = false;
  aiState.busy = true;
  updateAiSendState();

  try {
    const context = buildAiSlideContext();
    const contextText = JSON.stringify(context);
    const extraText = extraContext ? String(extraContext).slice(0, 6000) : '';
    agent = {
      promptText: promptText,
      extraText: extraText,
      contextText: contextText,
      context: context,
      slideId: slideId,
      slide: slide,
      startSnapshot: startSnapshot,
      startDeckSnapshot: startDeckSnapshot,
      card: card,
      privacy: null,
      intent: null,
      resolution: null,
      audit: null,
      content: null,
      assets: null,
      plan: null,
      review: null,
      compiled: null,
      report: null,
      answer: '',
      applied: false,
      attempts: {
        intent: 0, resolve: 0, audit: 0, restyle: 0,
        content: 0, assets: 0, layout: 0,
        plan: 0, review: 0, compile: 0, validate: 0, repair: 0, answer: 0, finish: 0
      },
      handoffs: [],
      lastTool: '',
      lastError: '',
      currentStep: null
    };

    // 任务卡先展示一条发送范围摘要，意图确定后再按实际作用域刷新
    refreshPrivacy(agent);

    const outcome = await runAgentLoop(agent);
    if (!outcome.ok) {
      card.fail(outcome.reason || '执行失败', function () {
        runAiPipeline(promptText);
      });
      return;
    }
    if (outcome.answered) {
      aiState.history.push({ role: 'assistant', text: outcome.answer || agent.answer });
      saveAiChatHistory();
      return;
    }
    card.finish(outcome.summary || '已完成', outcome.applied !== false, undo);
    aiState.history.push({ role: 'assistant', text: 'Agent 编排完成：' + (outcome.summary || '已完成') });
    saveAiChatHistory();
    completed = true;
  } catch (err) {
    const reason = describeFetchError(err, 90);
    card.fail(reason, function () {
      runAiPipeline(promptText);
    });
  } finally {
    aiState.pendingContext = '';
    // 成功应用后清理待放置图片；失败时保留，方便直接重试
    if (completed) aiState.pendingImages = [];
    aiState.busy = false;
    updateAiSendState();
  }
}

export { runAgentLoop, runAiPipeline };
