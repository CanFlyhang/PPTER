/* ============================================================
 * 整套执行器：大纲 → 页任务队列 → 逐页生成 → 一次事务应用
 * 模块：js/ai/deck-run.js（2.0-M1 新增）
 *
 * 约束（AC-M1-01/06/07/08）：
 * - 不新增总控工具：页内复用 tools.js 的 layout / review / compile / validate；
 * - 页间串行、失败隔离、单页重试 ≤2；
 * - 生成期间只写内存预览，全部成功后才用 M0 的 mode:"deck" 一次应用；
 * - 应用只产生 1 个撤销节点；取消/刷新不改文档。
 * ============================================================ */
import { aiState, hasAiApi, updateAiSendState } from './chat.js';
import { createAgentCard } from './card.js';
import {
  MAX_DECK_CALLS, MAX_PAGE_RETRIES, MIN_DECK_PAGES, MAX_DECK_PAGES,
  buildPageTasks, capDeckTextColors, checkSkeletonFit, extractDeckRequest,
  normalizeDeckPage, outlineToContent, planDeckOutline, roleLabel,
  validateDensity, validateDeckLayouts
} from './deck-planner.js';
import { agentCompileStep, agentLayoutStep, agentReviewStep, agentValidateStep, createPageAgent } from './tools.js';
import { applyPipelineCompiled } from './repair.js';
import { describeAiPayload } from './privacy.js';
import { buildImageJobs, attachImagesToPages, confirmImageGeneration, runImageLayer } from './image-layer.js';
import { hasImageApi } from './image-provider.js';
import { planImageSlots, layoutOverrides, validateImagePlan, estimateImageRun } from '../deck/image-spec.js';
import { commit, snapshot, undo } from '../core/history.js';
import { shared } from '../core/shared.js';
import { MAX_SLIDES } from '../core/schema.js';
import { state } from '../core/state.js';
import { renderAll } from '../render/dom.js';
import { toast } from '../core/utils.js';
import { normalizeTheme } from '../deck/themes.js';
import { hideDeckConfirm, renderOutlinePanel, setOutlineBusy, setOutlineTab, showDeckConfirm } from '../ui/outline-panel.js';
import { renderDeckView } from '../ui/deck-view.js';
import { getStagedChange, isDiffPreviewEnabled, stageDeckChange } from './deck-stage.js';

/** 待生成的上下文：大纲面板点「生成」时复用 */
let pending = null;

/**
 * 当前是否有待生成的大纲
 * @returns {boolean} 是否存在
 */
function hasPendingDeck() {
  return !!(pending && pending.agent);
}

/**
 * 取待生成上下文（只读）
 * @returns {object|null} 上下文
 */
function getPendingDeck() {
  return pending;
}

/**
 * 设置取消标记：下一次页间检查时停止，文档保持不变
 */
function cancelDeckRun() {
  if (state.deckRun) state.deckRun.cancelled = true;
}

/**
 * 构造整稿应用动作
 * @param {Array} results 成功页
 * @param {string[]} oldIds 应用前的页 id
 * @param {string} mode append | replace
 * @returns {{actions:Array, error:string}} 动作
 */
function buildDeckActions(results, oldIds, mode) {
  const actions = results.map(function (page) {
    return {
      op: 'addSlide',
      role: page.role,
      layout: page.layoutId || null,
      background: page.background,
      elements: page.elements,
      image: page.image || null
    };
  });
  if (mode !== 'replace') return { actions: actions, error: '' };
  if (oldIds.length + results.length <= MAX_SLIDES) {
    return {
      actions: actions.concat(oldIds.map(function (id) { return { op: 'deleteSlide', slideId: id }; })),
      error: ''
    };
  }
  // 旧页 + 新页超过上限时，先保留 1 页、加完新页再删最后一页，过程中页数不为 0
  if (results.length + 1 > MAX_SLIDES) {
    return { actions: [], error: '替换 ' + results.length + ' 页需要先新建文稿（单 deck 上限 ' + MAX_SLIDES + ' 页）' };
  }
  const keep = oldIds[0];
  const pre = oldIds.slice(1).map(function (id) { return { op: 'deleteSlide', slideId: id }; });
  const post = keep ? [{ op: 'deleteSlide', slideId: keep }] : [];
  return { actions: pre.concat(actions, post), error: '' };
}

/**
 * 生成单页：layout → review → compile → validate，最多重试 2 次
 * @param {object} baseAgent 原始 Agent（用于 promptText）
 * @param {object} task 页任务
 * @param {object} theme 主题
 * @param {object} card 任务卡
 * @param {number} total 总页数
 * @param {string} memoryPrompt 记忆片段
 * @returns {Promise<object>} {ok, compiled, error}
 */
async function runPage(baseAgent, task, theme, card, total, memoryPrompt) {
  let lastError = '';
  for (let attempt = 0; attempt <= MAX_PAGE_RETRIES; attempt++) {
    const result = await attemptPage(baseAgent, task, theme, card, total, memoryPrompt, attempt, null);
    if (result.ok) return result;
    lastError = result.error;
    if (attempt < MAX_PAGE_RETRIES) {
      card.beginStep('单页重试', '第 ' + (attempt + 1) + ' 次失败：' + lastError).error(lastError);
    }
  }
  // 连续空响应兜底：降低输出上限并切非流式，再试一次；仍失败才计入隔离
  if (lastError.indexOf('没有返回内容') >= 0) {
    const fallback = card.beginStep('空响应兜底', '连续 3 次空响应：降低输出上限并切非流式重试');
    const result = await attemptPage(baseAgent, task, theme, card, total, memoryPrompt, MAX_PAGE_RETRIES + 1, {
      maxTokens: 1536,
      stream: false
    });
    if (!result.ok) {
      fallback.error('兜底重试仍失败：' + result.error);
      return { ok: false, compiled: null, error: '连续 3 次空响应，兜底重试仍失败：' + result.error };
    }
    fallback.done('兜底重试成功');
    return result;
  }
  return { ok: false, compiled: null, error: lastError };
}

/**
 * 单次页面生成尝试：layout → review → compile → validate
 * @param {object} baseAgent 原始 Agent
 * @param {object} task 页任务
 * @param {object} theme 主题
 * @param {object} card 任务卡
 * @param {number} total 总页数
 * @param {string} memoryPrompt 记忆片段
 * @param {number} attempt 尝试序号
 * @param {object|null} layoutOptions 兜底参数（maxTokens / stream）
 * @returns {Promise<object>} {ok, compiled, error}
 */
async function attemptPage(baseAgent, task, theme, card, total, memoryPrompt, attempt, layoutOptions) {
  const pageAgent = createPageAgent(task, {
    theme: theme,
    totalPages: total,
    card: card,
    memory: memoryPrompt,
    promptText: baseAgent && baseAgent.promptText ? baseAgent.promptText : ''
  });
  pageAgent.content = outlineToContent(task);
  try {
    const s1 = card.beginStep('排版 Agent',
      layoutOptions ? '兜底模式：限制输出长度、关闭流式' :
        (attempt ? '第 ' + (attempt + 1) + ' 次尝试：按骨架重排' : '按骨架与主题排布'));
    pageAgent.currentStep = s1;
    await agentLayoutStep(pageAgent, s1, layoutOptions || undefined);

    const s2 = card.beginStep('方案评审', '检查是否满足大纲与角色');
    await agentReviewStep(pageAgent, s2);
    if (!pageAgent.review || pageAgent.review.ok !== true) {
      throw new Error((pageAgent.review && pageAgent.review.summary) || '方案评审未通过');
    }

    const s3 = card.beginStep('动作编译', '把方案编译成可编辑元素');
    agentCompileStep(pageAgent, s3);
    if (!pageAgent.compiled || pageAgent.compiled.mode !== 'full') {
      throw new Error(pageAgent.lastError || '方案无法编译');
    }

    const s4 = card.beginStep('代码校验', '检查边界、重叠与安全边距');
    await agentValidateStep(pageAgent, s4);
    if (!pageAgent.report || !pageAgent.report.ok) {
      throw new Error((pageAgent.report && pageAgent.report.errors.join('；')) || '校验未通过');
    }
    return { ok: true, compiled: pageAgent.compiled, error: '' };
  } catch (err) {
    return { ok: false, compiled: null, error: err && err.message ? err.message : '生成失败' };
  }
}

/**
 * 把大纲写入 deck 并进入确认态（S2 出口）
 * @param {object} agent Agent
 * @param {object} opts 选项
 * @returns {Promise<object>} 结果
 */
async function createOutlineStage(agent, opts) {
  const card = agent.card;
  const request = extractDeckRequest(agent.promptText);
  if (request.pageCount < MIN_DECK_PAGES || request.pageCount > MAX_DECK_PAGES) {
    const reason = '页数 ' + request.pageCount + ' 超出 ' + MIN_DECK_PAGES + '–' + MAX_DECK_PAGES + '，请拆分后再生成';
    const step = card.beginStep('生成大纲', '校验页数预算', { next: 'outline', pageCount: request.pageCount });
    step.error(reason);
    return { ok: false, deck: true, reason: reason };
  }
  const step = card.beginStep('生成大纲', '规划页数、角色与要点', { next: 'outline', pageCount: request.pageCount });
  const res = await planDeckOutline(agent, {
    pageCount: opts.pageCount,
    outline: opts.outline,
    onDelta: function (delta) {
      if (delta && (delta.contentDelta || delta.reasoningDelta)) {
        step.stream(delta.contentDelta || delta.reasoningDelta);
      }
    }
  });
  if (!res.ok) {
    step.error(res.error.message);
    return { ok: false, deck: true, reason: res.error.message };
  }
  const outline = res.outline;
  if (outline.items.length < MIN_DECK_PAGES || outline.items.length > MAX_DECK_PAGES) {
    const reason = '大纲页数 ' + outline.items.length + ' 超出 ' + MIN_DECK_PAGES + '–' + MAX_DECK_PAGES;
    step.error(reason);
    return { ok: false, deck: true, reason: reason };
  }

  state.deck.outline = outline;
  commit();
  // 大纲生成后按整稿真实页数刷新发送范围摘要
  try {
    const summary = describeAiPayload({
      baseUrl: aiState.config.baseUrl,
      model: aiState.config.model,
      scope: 'deck',
      context: { slides: state.slides, outline: outline }
    });
    agent.card.setPrivacy(summary.line);
  } catch (err) {
    /* 摘要失败不阻断 */
  }
  pending = { agent: agent, outline: outline };
  rememberThemeSafe(state.deck.id, state.deck.theme);
  rememberOutlineSafe(state.deck.id, outline);
  renderOutlinePanel();
  setOutlineTab('outline');
  showDeckConfirm();
  renderDeckView();

  step.done('已生成 ' + outline.items.length + ' 页大纲' +
    (res.warnings.length ? ' · ' + res.warnings.length + ' 条提醒' : ''), {
    warnings: res.warnings,
    pageCount: outline.items.length
  });
  return {
    ok: true,
    deck: true,
    outline: true,
    applied: false,
    summary: '已生成 ' + outline.items.length + ' 页大纲，请在右侧大纲确认后生成'
  };
}

/**
 * 安全记录主题（记忆失败不阻断生成）
 * @param {string} deckId deck id
 * @param {object} theme 主题
 */
function rememberThemeSafe(deckId, theme) {
  try {
    if (typeof window === 'undefined') return;
    import('./deck-memory.js').then(function (mod) {
      mod.rememberTheme(deckId, theme);
    }).catch(function () { /* 忽略记忆失败 */ });
  } catch (err) {
    /* 忽略记忆失败 */
  }
}

/**
 * 安全记录大纲
 * @param {string} deckId deck id
 * @param {object} outline 大纲
 */
function rememberOutlineSafe(deckId, outline) {
  try {
    if (typeof window === 'undefined') return;
    import('./deck-memory.js').then(function (mod) {
      mod.rememberOutline(deckId, outline);
    }).catch(function () { /* 忽略记忆失败 */ });
  } catch (err) {
    /* 忽略记忆失败 */
  }
}

/**
 * 执行逐页生成并一次应用（S4/S5）
 * @param {object} agent Agent
 * @param {object} opts mode / card
 * @returns {Promise<object>} 结果
 */
async function generateStage(agent, opts) {
  const card = opts.card || createAgentCard();
  const mode = opts.mode === 'replace' ? 'replace' : 'append';
  const theme = normalizeTheme(state.deck.theme);
  const outline = state.deck && state.deck.outline;
  if (!outline || !Array.isArray(outline.items) || outline.items.length < MIN_DECK_PAGES) {
    card.fail('没有可用的大纲，请先生成大纲');
    return { ok: false, deck: true, reason: '没有可用的大纲' };
  }
  const total = outline.items.length;
  if (mode === 'append' && state.slides.length + total > MAX_SLIDES) {
    const reason = '追加后页数为 ' + (state.slides.length + total) + '，超过单 deck 上限 ' + MAX_SLIDES + '；请先删除部分页面或改用替换';
    card.fail(reason);
    return { ok: false, deck: true, reason: reason };
  }

  const baseSnapshot = JSON.stringify({ slides: state.slides, current: state.current });
  // 生成前的完整文档快照：拒绝 / 回滚后必须与它完全一致（含大纲状态）
  const baseDoc = JSON.parse(JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current }));
  state.deckRun = {
    running: true,
    pageIndex: 0,
    total: total,
    cancelled: false,
    preview: [],
    statuses: {}
  };
  setOutlineBusy(true);
  hideDeckConfirm();

  let memoryPrompt = '';
  try {
    const mod = await import('./deck-memory.js');
    memoryPrompt = mod.buildMemoryPrompt(mod.loadDeckMemory(state.deck.id));
  } catch (err) {
    memoryPrompt = '';
  }

  let tasks = buildPageTasks(outline, theme);
  const results = [];
  let failed = 0;
  let calls = 1;
  let budgetStop = '';

  // 图片层：页面生成前先按角色排好图片位并锁定版式（封面 L02 / 章节 L06 / 内容 L09 / 结尾 L12）
  const deckInfo = {
    topic: outline.scenario || outline.goal || '',
    style: outline.style || '',
    palette: {
      bg: theme.palette && theme.palette.neutrals ? theme.palette.neutrals[0] : '#0a0a0d',
      surface: theme.palette && theme.palette.neutrals ? theme.palette.neutrals[1] : '#121216',
      accent: theme.palette ? theme.palette.accent : '#2f6bff'
    }
  };
  const imagesEnabled = hasImageApi();
  const imagePlan = imagesEnabled ? planImageSlots(outline.items) : { slots: [], pageCount: total, errors: [] };
  if (imagesEnabled && imagePlan.slots.length) {
    layoutOverrides(outline.items, imagePlan).forEach(function (item) {
      if (outline.items[item.index]) outline.items[item.index].layout = item.layoutId;
    });
    // 版式覆盖后重建任务，保证图片位与骨架一致
    tasks = buildPageTasks(outline, theme);
  }
  const imageJobs = imagesEnabled ? buildImageJobs(imagePlan, tasks, deckInfo) : [];

  for (let i = 0; i < tasks.length; i++) {
    if (state.deckRun.cancelled) break;
    const task = tasks[i];
    state.deckRun.pageIndex = i;
    card.beginPage(i + 1, total, roleLabel(task.role));
    card.setProgress('第 ' + (i + 1) + '/' + total + ' 页');
    if (calls + 2 > MAX_DECK_CALLS) {
      budgetStop = '整稿调用达到上限 ' + MAX_DECK_CALLS + ' 次，已停止新增页';
      outline.items[i].status = 'skipped';
      outline.items[i].error = budgetStop;
      state.deckRun.statuses[i] = 'skipped';
      card.endPage('skipped', budgetStop);
      continue;
    }
    calls += 2;
    const pageOpts = {
      pageNumber: i + 1,
      role: task.role,
      title: task.title,
      roleLabel: task.roleLabel,
      task: task
    };
    const page = await runPage(agent, task, theme, card, total, memoryPrompt);
    /**
     * 模型页不合格时用本地排版兜底，保证整稿页数不缺
     * @param {string} reason 原失败原因
     * @returns {boolean} 是否兜底成功
     */
    const acceptLocalFallback = function (reason) {
      // 仅在图片层开启时兜底：图片位已按大纲排定，缺页会让图片位与页码错位
      if (!imagesEnabled) return false;
      const local = normalizeDeckPage({}, task.skeleton, theme, pageOpts);
      const localFit = checkSkeletonFit(local, task.skeleton);
      const localDensity = validateDensity(local, {
        role: task.role,
        layout: task.skeleton,
        layoutId: task.layoutId,
        accent: theme.palette && theme.palette.accent,
        bodySize: theme.typeScale && theme.typeScale.body
      });
      if (!localFit.ok || !localDensity.ok) return false;
      results.push({
        index: i,
        role: task.role,
        title: task.title,
        layoutId: task.layoutId,
        background: local.background,
        elements: local.elements
      });
      outline.items[i].status = 'generated';
      outline.items[i].error = '本地排版兜底：' + reason;
      state.deckRun.statuses[i] = 'generated';
      state.deckRun.preview.push({
        index: i,
        role: task.role,
        title: task.title,
        status: 'generated',
        slide: {
          id: 'preview_' + i,
          role: task.role,
          title: task.title,
          notes: '',
          background: local.background,
          elements: local.elements
        }
      });
      card.endPage('done', '本地排版兜底（模型页未通过校验）');
      renderDeckView();
      return true;
    };
    if (!page.ok) {
      if (acceptLocalFallback(page.error || '模型页未通过校验')) continue;
      failed += 1;
      outline.items[i].status = 'failed';
      outline.items[i].error = page.error;
      state.deckRun.statuses[i] = 'failed';
      card.endPage('failed', page.error);
      renderDeckView();
      continue;
    }
    const normalized = normalizeDeckPage(page.compiled, task.skeleton, theme, pageOpts);
    // 骨架校验：标题锚点、越界、叠字、遮挡、装饰压字
    const fit = checkSkeletonFit(normalized, task.skeleton);
    // 密度硬校验 D1–D8 / D10：空卡、短标签卡、字数、字阶、行宽、强调触点、无口径数字
    const density = validateDensity(normalized, {
      role: task.role,
      layout: task.skeleton,
      layoutId: task.layoutId,
      accent: theme.palette && theme.palette.accent,
      bodySize: theme.typeScale && theme.typeScale.body
    });
    if (!fit.ok || !density.ok) {
      const reason = '版式校验未通过：' + fit.errors.concat(density.errors).join('；');
      if (acceptLocalFallback(reason)) continue;
      failed += 1;
      outline.items[i].status = 'failed';
      outline.items[i].error = reason;
      state.deckRun.statuses[i] = 'failed';
      card.endPage('failed', reason);
      renderDeckView();
      continue;
    }
    results.push({
      index: i,
      role: task.role,
      title: task.title,
      layoutId: task.layoutId,
      background: normalized.background,
      elements: normalized.elements
    });
    state.deckRun.statuses[i] = 'generated';
    state.deckRun.preview.push({
      index: i,
      role: task.role,
      title: task.title,
      status: 'generated',
      slide: {
        id: 'preview_' + i,
        role: task.role,
        title: task.title,
        notes: '',
        background: normalized.background,
        elements: normalized.elements
      }
    });
    card.endPage('done', '已生成 ' + normalized.elements.length + ' 个元素');
    renderDeckView();
  }

  if (state.deckRun.cancelled) {
    state.deckRun.running = false;
    setOutlineBusy(false);
    card.fail('已取消，本次未修改文稿');
    return { ok: false, deck: true, reason: '已取消，本次未修改文稿' };
  }

  if (!results.length) {
    state.deckRun.running = false;
    setOutlineBusy(false);
    const reason = '所有页都没有生成成功' + (budgetStop ? '：' + budgetStop : '');
    card.fail(reason);
    return { ok: false, deck: true, reason: reason };
  }

  // 图片层：先确认张数 / 花费 / 耗时，再并发 2 生成；失败按三级兜底
  let imageStats = null;
  let imageDecision = 'skipped';
  const runnableJobs = imageJobs.filter(function (job) {
    return results.some(function (page) { return page.index === job.index; });
  });
  if (imagesEnabled && runnableJobs.length && results.length) {
    const estimate = estimateImageRun(runnableJobs.length);
    const step = card.beginStep('图片层',
      '预计 ' + estimate.count + ' 张 · ¥' + estimate.cost.toFixed(2) +
      ' · 约 ' + Math.round(estimate.seconds / 60) + ' 分钟', { next: 'images', count: estimate.count });
    const confirmed = await confirmImageGeneration(runnableJobs);
    if (!confirmed) {
      imageDecision = 'cancelled';
      step.done('已跳过图片，保留无图版式');
    } else {
      imageDecision = 'confirmed';
      const run = await runImageLayer(runnableJobs, card, theme, results);
      imageStats = run.stats;
      const attached = attachImagesToPages(results, runnableJobs, theme);
      results.length = 0;
      attached.forEach(function (page) { results.push(page); });
      // 预览同步图片结果，避免应用前 Deck 视图闪回无图版
      state.deckRun.preview.forEach(function (item) {
        const hit = results.filter(function (page) { return page.index === item.index; })[0];
        if (!hit) return;
        item.slide.background = hit.background;
        item.slide.elements = hit.elements;
      });
      step.done('图片 ' + imageStats.generated + ' 张成功' +
        (imageStats.procedural ? ' · ' + imageStats.procedural + ' 张程序化兜底' : '') +
        (imageStats.none ? ' · ' + imageStats.none + ' 张退回无图' : '') +
        ' · 计费 ' + imageStats.billed + ' 次（¥' + imageStats.cost.toFixed(2) + '）',
        { stats: imageStats });
      renderDeckView();
    }
  }
  const imageQuota = imagesEnabled ? validateImagePlan(imagePlan, outline.items) : { ok: true, errors: [], metrics: {} };

  // 整稿 D9：同族 ≤2、不连续；内容页至少三种构图
  const layoutReport = validateDeckLayouts(tasks);
  // 整稿颜色收敛：同 deck 文本主色不超过 3 种
  capDeckTextColors(results.map(function (page) { return { elements: page.elements }; }), theme);

  // M3：应用前预演。暂存差异，等用户整稿或按页确认；拒绝后文档保持生成前状态
  if (isDiffPreviewEnabled()) {
    if (JSON.stringify({ slides: state.slides, current: state.current }) !== baseSnapshot) {
      const reason = '文稿在生成过程中已被修改，本次结果未应用。可以重试或稍后再试。';
      state.deckRun.running = false;
      setOutlineBusy(false);
      card.fail(reason);
      return { ok: false, deck: true, reason: reason };
    }
    const failures = outline.items.map(function (item, index) {
      return item && item.status === 'failed' ? { index: index, error: item.error || '' } : null;
    }).filter(Boolean);
    const staged = stageDeckChange({
      mode: mode,
      results: results,
      outlineItems: outline.items,
      before: baseDoc,
      failures: failures,
      label: '整套生成 ' + results.length + ' 页' + (failed ? '（失败 ' + failed + ' 页）' : ''),
      scope: 'deck',
      failed: failed
    });
    state.deckRun.running = false;
    setOutlineBusy(false);
    renderDeckView();
    if (!staged.ok) {
      card.fail(staged.reason || '变更预演失败');
      return { ok: false, deck: true, reason: staged.reason || '变更预演失败' };
    }
    try {
      const mod = await import('./deck-memory.js');
      mod.rememberOutline(state.deck.id, state.deck.outline);
      mod.rememberTheme(state.deck.id, state.deck.theme);
    } catch (err) {
      /* 忽略记忆失败 */
    }
    const stats = staged.stats || { add: 0, modify: 0, delete: 0 };
    const summary = '已生成 ' + results.length + ' 页，等待确认应用（新增 ' + stats.add +
      ' · 修改 ' + stats.modify + ' · 删除 ' + stats.delete + '）';
    card.finish(summary, false);
    return {
      ok: true,
      deck: true,
      staged: true,
      pages: results.length,
      failed: failed,
      images: imageStats,
      summary: summary
    };
  }

  const oldIds = state.slides.map(function (slide) { return slide.id; });
  const actionSet = buildDeckActions(results, oldIds, mode);
  if (actionSet.error) {
    state.deckRun.running = false;
    setOutlineBusy(false);
    card.fail(actionSet.error);
    return { ok: false, deck: true, reason: actionSet.error };
  }
  if (JSON.stringify({ slides: state.slides, current: state.current }) !== baseSnapshot) {
    const reason = '文稿在生成过程中已被修改，本次结果未应用。可以重试或稍后再试。';
    state.deckRun.running = false;
    setOutlineBusy(false);
    card.fail(reason);
    return { ok: false, deck: true, reason: reason };
  }

  const applied = applyPipelineCompiled({
    mode: 'deck',
    deckId: state.deck && state.deck.id ? state.deck.id : '',
    actions: actionSet.actions,
    summary: '整套生成 ' + results.length + ' 页' + (failed ? '（失败 ' + failed + ' 页）' : '')
  }, {
    allowAddPages: true,
    allowDeletePages: mode === 'replace',
    allowReorderPages: false
  });

  if (!applied.ok) {
    state.deckRun.running = false;
    setOutlineBusy(false);
    card.fail(applied.reason || '整稿应用失败');
    return { ok: false, deck: true, reason: applied.reason || '整稿应用失败' };
  }

  // 回填大纲 slideId/status；失败的页已在上方标记，不进入文档
  const currentOutline = state.deck.outline;
  const newIds = state.slides.map(function (slide) { return slide.id; })
    .filter(function (id) { return oldIds.indexOf(id) < 0; });
  results.forEach(function (page, offset) {
    const item = currentOutline.items[page.index];
    if (!item) return;
    item.status = 'generated';
    item.slideId = newIds[offset] || null;
    item.error = null;
  });
  currentOutline.pageCount = currentOutline.items.length;
  currentOutline.items.forEach(function (item, index) {
    if (item.status === 'planned') {
      item.status = 'skipped';
      item.error = '未生成';
      state.deckRun.statuses[index] = 'skipped';
    }
  });
  // 生成只占 1 个撤销节点：把回填折进当前节点，不新增历史
  shared.lastSnapshot = snapshot();
  state.deckRun.running = false;
  state.deckRun.preview = [];
  setOutlineBusy(false);
  renderAll();
  renderOutlinePanel();
  renderDeckView();

  try {
    const mod = await import('./deck-memory.js');
    mod.rememberOutline(state.deck.id, currentOutline);
    mod.rememberTheme(state.deck.id, state.deck.theme);
  } catch (err) {
    /* 忽略记忆失败 */
  }

  const summary = '已生成 ' + results.length + ' 页' +
    (failed ? '，失败 ' + failed + ' 页（可在任务卡或 Deck 视图单页重试）' : '') +
    (imageStats
      ? '；图片 ' + imageStats.generated + ' 张' +
        (imageStats.procedural ? ' / 兜底 ' + imageStats.procedural + ' 张' : '') +
        (imageStats.none ? ' / 无图 ' + imageStats.none + ' 张' : '') +
        '（计费 ' + imageStats.billed + ' 次，¥' + imageStats.cost.toFixed(2) + '）'
      : (imagesEnabled && imageDecision === 'cancelled' ? '；已跳过图片' : '')) +
    (imageQuota.ok ? '' : '；图片配额提醒：' + imageQuota.errors.join('；')) +
    (layoutReport.ok ? '' : '；版式提醒：' + layoutReport.errors.join('；')) +
    '；一次撤销可回到生成前';
  return {
    ok: true,
    deck: true,
    applied: true,
    pages: results.length,
    failed: failed,
    images: imageStats,
    summary: summary
  };
}

/**
 * 整稿入口：outline 生成大纲 / generate 逐页生成
 * @param {object} agent Agent
 * @param {object} [options] stage / mode / pageCount / outline / card
 * @returns {Promise<object>} 结果
 */
async function runDeckPipeline(agent, options) {
  const opts = options || {};
  if (opts.stage === 'generate') return generateStage(agent, opts);
  return createOutlineStage(agent, opts);
}

/**
 * UI 入口：用户在大纲面板确认后开始逐页生成
 * @param {object} [options] mode append | replace
 * @returns {Promise<object>} 结果
 */
async function startDeckGeneration(options) {
  const opts = options || {};
  if (!hasPendingDeck()) {
    toast('没有待生成的大纲', 'warn');
    return { ok: false, reason: '没有待生成的大纲' };
  }
  if (!hasAiApi()) {
    toast('还没有配置 API Key：请先在「模型选择」里接入模型，再生成整套', 'warn');
    return { ok: false, reason: '未配置 API Key' };
  }
  if (aiState.busy) return { ok: false, reason: '正在执行其他任务' };
  if (getStagedChange()) {
    toast('还有待确认的变更：请先在「变更预演」里接受或拒绝', 'warn');
    return { ok: false, reason: '有待确认的变更' };
  }
  const agent = pending.agent;
  const card = createAgentCard();
  aiState.busy = true;
  updateAiSendState();
  card.setProgress('整稿生成');
  const step = card.beginStep('整稿生成', '按大纲逐页生成，全部完成后一次应用',
    { next: 'deck-generate', mode: opts.mode || 'append' });
  try {
    const outcome = await runDeckPipeline(agent, {
      stage: 'generate',
      mode: opts.mode || 'append',
      card: card
    });
    if (outcome.ok) {
      step.done(outcome.summary);
      card.finish(outcome.summary, !outcome.staged, undo);
    } else {
      step.error(outcome.reason || '生成未完成');
      card.fail(outcome.reason || '生成未完成', function () {
        startDeckGeneration(opts);
      });
    }
    return outcome;
  } finally {
    aiState.busy = false;
    updateAiSendState();
    state.deckRun.running = false;
  }
}

/**
 * 单页重试：只重跑失败页，不重复已成功页
 * @param {number} index 大纲项下标
 * @returns {Promise<object>} 结果
 */
async function retryDeckPage(index) {
  if (!hasPendingDeck()) return { ok: false, reason: '没有可重试的整稿任务' };
  if (!hasAiApi()) {
    toast('还没有配置 API Key：请先在「模型选择」里接入模型，再重试', 'warn');
    return { ok: false, reason: '未配置 API Key' };
  }
  if (aiState.busy) return { ok: false, reason: '正在执行其他任务' };
  if (getStagedChange()) {
    toast('还有待确认的变更：请先在「变更预演」里接受或拒绝', 'warn');
    return { ok: false, reason: '有待确认的变更' };
  }
  const outline = state.deck && state.deck.outline;
  const item = outline && outline.items ? outline.items[index] : null;
  if (!item) return { ok: false, reason: '找不到这一页' };
  if (item.status !== 'failed') return { ok: false, reason: '只有失败页可以重试' };

  const theme = normalizeTheme(state.deck.theme);
  const card = createAgentCard();
  aiState.busy = true;
  updateAiSendState();
  card.beginPage(index + 1, outline.items.length, roleLabel(item.role));
  const task = buildPageTasks({ items: [item] }, theme)[0];
  task.index = index;
  // 单页预演也以重试开始前的完整文档为基线，拒绝后原样恢复
  const retryBase = JSON.parse(JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current }));
  const page = await runPage(pending.agent, task, theme, card, outline.items.length, '');
  if (!page.ok) {
    item.status = 'failed';
    item.error = page.error;
    state.deckRun.statuses[index] = 'failed';
    card.endPage('failed', page.error);
    card.fail('第 ' + (index + 1) + ' 页仍然失败：' + page.error);
    aiState.busy = false;
    updateAiSendState();
    renderDeckView();
    return { ok: false, reason: page.error };
  }
  const normalized = normalizeDeckPage(page.compiled, task.skeleton, theme, {
    pageNumber: index + 1,
    role: task.role,
    title: task.title,
    roleLabel: task.roleLabel,
    task: task
  });
  const fit = checkSkeletonFit(normalized, task.skeleton);
  const density = validateDensity(normalized, {
    role: task.role,
    layout: task.skeleton,
    layoutId: task.layoutId,
    accent: theme.palette && theme.palette.accent,
    bodySize: theme.typeScale && theme.typeScale.body
  });
  if (!fit.ok || !density.ok) {
    const reason = '版式校验未通过：' + fit.errors.concat(density.errors).join('；');
    item.status = 'failed';
    item.error = reason;
    state.deckRun.statuses[index] = 'failed';
    card.endPage('failed', reason);
    card.fail('第 ' + (index + 1) + ' 页仍然失败：' + reason);
    aiState.busy = false;
    updateAiSendState();
    renderDeckView();
    return { ok: false, reason: reason };
  }
  // M3：单页应用前也先预演；接受后才写入文档
  if (isDiffPreviewEnabled()) {
    const staged = stageDeckChange({
      mode: 'append',
      scope: 'page',
      label: '单页重试：第 ' + (index + 1) + ' 页',
      outlineItems: outline.items,
      before: retryBase,
      results: [{
        index: index,
        role: task.role,
        title: task.title,
        layoutId: task.layoutId,
        background: normalized.background,
        elements: normalized.elements
      }]
    });
    aiState.busy = false;
    updateAiSendState();
    renderDeckView();
    if (!staged.ok) {
      card.endPage('failed', staged.reason || '变更预演失败');
      card.fail(staged.reason || '变更预演失败');
      return { ok: false, reason: staged.reason || '变更预演失败' };
    }
    card.endPage('done', '已生成，等待确认应用');
    card.finish('第 ' + (index + 1) + ' 页已生成，请在「变更预演」中确认应用', false);
    return { ok: true, staged: true, summary: '第 ' + (index + 1) + ' 页已生成，等待确认应用' };
  }

  const beforeIds = state.slides.map(function (slide) { return slide.id; });
  const applied = applyPipelineCompiled({
    mode: 'deck',
    deckId: state.deck.id,
    actions: [{ op: 'addSlide', role: task.role, background: normalized.background, elements: normalized.elements }],
    summary: '单页重试：第 ' + (index + 1) + ' 页'
  }, { allowAddPages: true, allowDeletePages: false, allowReorderPages: false });
  if (!applied.ok) {
    card.endPage('failed', applied.reason);
    card.fail(applied.reason || '重试结果未能应用');
    aiState.busy = false;
    updateAiSendState();
    return { ok: false, reason: applied.reason };
  }
  const newSlide = state.slides.find(function (slide) { return beforeIds.indexOf(slide.id) < 0; });
  // applyCompiledDeck 会重建 state.deck，必须重新读取大纲引用
  const outlineNow = state.deck.outline;
  const itemNow = outlineNow && outlineNow.items ? outlineNow.items[index] : null;
  if (itemNow) {
    itemNow.status = 'generated';
    itemNow.slideId = newSlide ? newSlide.id : null;
    itemNow.error = null;
  }
  state.deckRun.statuses[index] = 'generated';
  shared.lastSnapshot = snapshot();
  card.endPage('done', '已重新生成');
  card.finish('第 ' + (index + 1) + ' 页已重新生成并应用', true, undo);
  aiState.busy = false;
  updateAiSendState();
  renderAll();
  renderOutlinePanel();
  renderDeckView();
  return { ok: true, summary: '第 ' + (index + 1) + ' 页已重新生成' };
}

export {
  hasPendingDeck, getPendingDeck, cancelDeckRun, buildDeckActions,
  runDeckPipeline, startDeckGeneration, retryDeckPage
};
