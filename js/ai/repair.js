/* ============================================================
 * 本地修复、方案兜底与应用
 * 模块：js/ai/repair.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { applyAiActions } from './legacy-actions.js';
import { applyPageActions } from './page-actions.js';
import { FONT_FAMILIES } from '../core/constants.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { renderAll } from '../render/dom.js';

/* ---------- 自迭代修复：编译/校验失败后最多重试 50 轮 ---------- */

/** 自然语言中的字体关键词 */
const AI_FONT_HINTS = [
  { re: /(楷体|楷书|楷書|kaiti|stkaiti|kaiti\s*sc)/i, family: '楷体' },
  { re: /(宋体|宋体字|songti|simsun|noto\s*serif)/i, family: '宋体' },
  { re: /(微软雅黑|雅黑|黑体|yahei|pingfang|noto\s*sans)/i, family: '黑体' },
  { re: /(等宽|monospace|consolas|courier)/i, family: '等宽' },
  { re: /georgia/i, family: 'Georgia' },
  { re: /impact/i, family: 'Impact' },
  { re: /(arial|helvetica)/i, family: 'Arial' }
];

/**
 * 异步等待，避免重试请求过于密集
 * @param {number} ms 毫秒
 * @returns {Promise<void>} 等待完成
 */
function aiSleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

/**
 * 判断模型调用错误是否值得重试
 * @param {Error} err 错误对象
 * @returns {boolean} 是否可重试
 */
function isRetryableAiError(err) {
  const msg = String(err && err.message ? err.message : '');
  return !/(HTTP (400|401|403|404)|未配置|API Key|鉴权|Unauthorized|Forbidden)/i.test(msg);
}

/**
 * 从自然语言中识别用户想要的字体，过滤“不用黑体”这类否定表达
 * @param {string} text 用户需求
 * @returns {string} 字体名称或空字符串
 */
function aiDetectFontFamily(text) {
  const clauses = String(text || '').split(/[，,。；;！!？?\n]/);
  const hits = [];
  clauses.forEach(function (clause) {
    AI_FONT_HINTS.forEach(function (hint) {
      const match = clause.match(hint.re);
      if (!match) return;
      const before = clause.slice(0, match.index).slice(-8);
      const negative = /(不用|不要|别用|去掉|避免|而非|不是|不采用|不使用)/.test(before);
      if (!negative) hits.push(hint.family);
    });
  });
  return hits[0] || '';
}

/**
 * 判断用户是否明确要求放大文字
 * @param {string} text 用户需求
 * @returns {boolean} 是否要求放大
 */
function aiWantsLargerText(text) {
  return /(太小|太小了|字太小|小了点|放大|增大|调大|大一点|大一些|看不清)/.test(String(text || ''));
}

/**
 * 当模型给不出可执行动作时，按自然语言中的字体/字号诉求本地合成修改
 * @param {string} text 用户需求
 * @param {string} slideId 目标页 id
 * @returns {object|null} patch 方案或 null
 */
function synthesizePatchPlanFromText(text, slideId) {
  const slide = state.slides.find(function (s) { return s.id === slideId; });
  if (!slide) return null;
  const family = aiDetectFontFamily(text);
  const bigger = aiWantsLargerText(text);
  if (!family && !bigger) return null;

  const texts = slide.elements.filter(function (e) { return e.type === 'text'; });
  if (!texts.length) return null;

  const selected = state.selection.filter(function (id) {
    return texts.some(function (e) { return e.id === id; });
  });
  const useSelection = selected.length > 0;
  const familyDef = FONT_FAMILIES.find(function (f) { return f.name === family; });
  const actions = [];

  texts.forEach(function (item) {
    if (useSelection && selected.indexOf(item.id) < 0) return;
    const props = {};
    if (familyDef) props.fontFamily = familyDef.value;
    // 未选中时只放大偏小的正文，避免把标题整体撑破
    const canGrow = bigger && (useSelection || item.fontSize <= 22);
    if (canGrow) {
      const nextSize = Math.min(160, Math.max(12, Math.round(item.fontSize * 1.25 + 2)));
      if (nextSize > item.fontSize) props.fontSize = nextSize;
    }
    if (Object.keys(props).length) {
      actions.push({ op: 'updateElement', id: item.id, props: props });
    }
  });
  if (!actions.length) return null;
  return {
    mode: 'patch',
    summary: '按需求调整' + (family || '字体') + (bigger ? '并放大字号' : ''),
    actions: actions,
    fallback: true
  };
}

/**
 * 根据字段特征为动作补齐 op，兼容模型省略操作名的写法
 * @param {object} raw 原始动作
 * @returns {object|null} 补齐后的动作
 */
function aiInferActionOp(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const copy = Object.assign({}, raw);
  if (!copy.op && !copy.type && !copy.action && !copy.operation) {
    if (copy.props || copy.patch || copy.changes || copy.set || copy.properties || copy.updates) copy.op = 'updateElement';
    else if (copy.text != null) copy.op = 'addText';
    else if (copy.src) copy.op = 'addImage';
    else if (copy.shape) copy.op = 'addShape';
    else if (copy.overlay) copy.op = 'setBackgroundOverlay';
    else if (copy.background) copy.op = 'setBackground';
    else if ('x' in copy || 'y' in copy) copy.op = 'moveElement';
    else if ('w' in copy || 'h' in copy) copy.op = 'resizeElement';
  }
  return copy;
}

/**
 * 在本地修复模型方案中的常见字段问题，减少无效的模型重试
 * @param {object} plan 当前方案
 * @param {string[]} errors 当前错误
 * @param {string} promptText 原始需求
 * @param {string} slideId 目标页 id
 * @param {boolean} allowFallback 是否允许按需求关键词本地合成修改
 * @returns {{changed:boolean, plan:object}} 修复结果
 */
function repairPipelinePlanLocally(plan, errors, promptText, slideId, allowFallback) {
  const next = JSON.parse(JSON.stringify(plan && typeof plan === 'object' ? plan : {}));
  let changed = false;

  // 兼容 patches / edits / changes / operations 等数组命名
  if (!Array.isArray(next.actions)) {
    const alt = next.patches || next.edits || next.changes || next.operations;
    if (Array.isArray(alt)) {
      next.actions = alt;
      changed = true;
    } else if (alt && typeof alt === 'object') {
      next.actions = [alt];
      changed = true;
    }
  }

  if (next.mode !== 'patch' && next.mode !== 'full') {
    next.mode = Array.isArray(next.elements) ? 'full' : 'patch';
    changed = true;
  }
  if (next.mode === 'full' && !Array.isArray(next.elements) && Array.isArray(next.actions)) {
    next.mode = 'patch';
    changed = true;
  }

  if (next.mode === 'patch') {
    if (!Array.isArray(next.actions)) next.actions = [];
    const normalized = next.actions.map(aiInferActionOp).filter(Boolean);
    if (JSON.stringify(normalized) !== JSON.stringify(next.actions)) {
      next.actions = normalized;
      changed = true;
    }
    // 模型完全没有给出动作时，用自然语言诉求做一次确定性兜底
    if (!next.actions.length && allowFallback) {
      const fallback = synthesizePatchPlanFromText(promptText, slideId);
      if (fallback) return { changed: true, plan: fallback };
    }
  }
  return { changed: changed, plan: next };
}

/**
 * 应用整稿（页级）编译结果：整稿原子应用，成功后只提交一次
 * @param {object} compiled 编译结果（mode=deck）
 * @param {object} [permissions] 页级权限
 * @returns {object} 应用结果
 */
function applyCompiledDeck(compiled, permissions) {
  const result = applyPageActions(
    { deck: state.deck, slides: state.slides, current: state.current },
    compiled.actions,
    permissions || {}
  );
  if (!result.ok) {
    const error = result.error || {};
    return { ok: false, reason: error.message || '整稿修改没有通过校验', error: error };
  }
  state.deck = result.draft.deck;
  state.slides = result.draft.slides;
  state.current = result.draft.current;
  state.selection = [];
  // 整稿只提交一次，撤销一步回到应用前
  commit();
  renderAll();
  return {
    ok: true,
    lines: [compiled.summary || '整稿修改已应用'],
    page: state.current + 1,
    stats: result.stats
  };
}

/**
 * 应用编译后的方案：整页方案一次性替换，局部方案走事务动作，整稿方案走页级动作
 * @param {object} compiled 编译结果
 * @param {object} [permissions] 页级权限（mode=deck 时使用）
 * @returns {object} 应用结果
 */
function applyPipelineCompiled(compiled, permissions) {
  if (compiled && compiled.mode === 'deck') {
    return applyCompiledDeck(compiled, permissions);
  }
  const index = state.slides.findIndex(function (s) { return s.id === compiled.slideId; });
  if (index < 0) return { ok: false, reason: '目标幻灯片已不存在，本次修改未执行。' };

  if (compiled.mode === 'patch') {
    return applyAiActions(compiled.slideId, compiled.actions);
  }

  const next = JSON.parse(JSON.stringify(state.slides[index]));
  if (compiled.background) next.background = compiled.background;
  next.elements = compiled.elements;
  state.slides[index] = next;
  state.selection = [];
  commit();
  renderAll();
  return {
    ok: true,
    lines: ['重构了整页，共 ' + compiled.elements.length + ' 个元素'],
    page: index + 1
  };
}

export { AI_FONT_HINTS, aiSleep, isRetryableAiError, aiDetectFontFamily, aiWantsLargerText, synthesizePatchPlanFromText, aiInferActionOp, repairPipelinePlanLocally, applyPipelineCompiled };
