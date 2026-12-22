/* ============================================================
 * 变更预演暂存区：应用前确认、按页接受 / 拒绝、整稿回滚
 * 模块：js/ai/deck-stage.js（2.0-M3 新增）
 *
 * 约束：
 * - 生成结果先暂存，不写 state.slides；拒绝后文档 JSON 与生成前完全一致；
 * - 接受时用 7 个页动作里的 addSlide / deleteSlide 一次应用，只产生 1 个撤销节点；
 * - 应用前若文稿被改动则拒绝应用，避免覆盖用户编辑；
 * - 图片层与 schemaVersion 2 / 14 工具 / 7 页动作契约不变。
 * ============================================================ */
import { MAX_SLIDES } from '../core/schema.js';
import { shared } from '../core/shared.js';
import { state } from '../core/state.js';
import { applySnapshot, snapshot, undo } from '../core/history.js';
import { renderAll } from '../render/dom.js';
import { renderOutlinePanel } from '../ui/outline-panel.js';
import { buildStagedActions, buildStagedDiff, diffSummaryText } from '../deck/deck-diff.js';
import { applyPipelineCompiled } from './repair.js';

/** 待确认变更（不持久化） */
let staged = null;

/** 最近一次已应用的生成，用于整稿一步回滚 */
let lastApplied = null;

/** 偏好存储键 */
const PREFS_KEY = 'ppter.prefs';

/**
 * 深拷贝普通数据
 * @param {*} value 值
 * @returns {*} 拷贝
 */
function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * 当前文档 JSON（用于严格比对）
 * @returns {string} JSON
 */
function docJson() {
  return JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current });
}

/**
 * 是否开启「应用前预演」（默认开启，可在设置里关闭）
 * @returns {boolean} 是否开启
 */
function isDiffPreviewEnabled() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const prefs = JSON.parse(raw);
      if (prefs && prefs.diffPreview === false) return false;
    }
  } catch (err) {
    /* 配置损坏时按默认开启处理 */
  }
  return true;
}

/**
 * 恢复文档到快照
 * @param {{deck:object, slides:Array, current:number}} before 快照
 */
function restoreDoc(before) {
  if (!before) return;
  state.deck = deepClone(before.deck);
  state.slides = deepClone(before.slides);
  state.current = before.current;
}

/**
 * 通知 Deck 视图刷新
 */
function notifyChanged() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ppter:deck-changed'));
  }
}

/**
 * 暂存一次生成结果
 * @param {object} options mode / results / outlineItems / label / scope / failed
 * @returns {object} 暂存结果
 */
function stageDeckChange(options) {
  const opts = options || {};
  if (staged) return { ok: false, reason: '已有待确认的变更，请先接受或拒绝' };
  const results = Array.isArray(opts.results) ? opts.results : [];
  if (!results.length) return { ok: false, reason: '没有可应用的页面' };
  const before = opts.before && typeof opts.before === 'object'
    ? deepClone(opts.before)
    : { deck: deepClone(state.deck), slides: deepClone(state.slides), current: state.current };
  const outlineItems = opts.outlineItems ||
    (state.deck && state.deck.outline && Array.isArray(state.deck.outline.items) ? state.deck.outline.items : []);
  const diff = buildStagedDiff(before.slides, results, outlineItems, opts.mode);
  const plan = buildStagedActions(diff, null);
  const finalCount = before.slides.length - plan.deletes + plan.adds;
  if (finalCount > MAX_SLIDES) {
    return { ok: false, reason: '应用后 ' + finalCount + ' 页，超过单 deck 上限 ' + MAX_SLIDES };
  }
  staged = {
    id: 'stage_' + Date.now(),
    label: String(opts.label || '整套生成'),
    scope: opts.scope === 'page' ? 'page' : 'deck',
    mode: diff.mode,
    diff: diff,
    before: before,
    beforeJson: JSON.stringify(before),
    beforeSlidesJson: JSON.stringify({ slides: before.slides, current: before.current }),
    failures: Array.isArray(opts.failures) ? deepClone(opts.failures) : [],
    results: results,
    failed: Number(opts.failed) || 0,
    createdAt: Date.now()
  };
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ppter:deck-staged', { detail: { staged: staged } }));
  }
  return { ok: true, staged: staged, diff: diff, stats: diff.stats };
}

/**
 * 取当前待确认变更
 * @returns {object|null} 变更
 */
function getStagedChange() {
  return staged;
}

/**
 * 取最近一次已应用生成
 * @returns {object|null} 记录
 */
function getLastApplied() {
  return lastApplied;
}

/**
 * 勾选 / 取消某条差异
 * @param {string} key 差异 key
 * @param {boolean} accept 是否接受
 * @returns {object|null} 差异项
 */
function setStageItemAccept(key, accept) {
  if (!staged || !Array.isArray(staged.diff.items)) return null;
  const item = staged.diff.items.filter(function (entry) { return entry.key === key; })[0];
  if (!item) return null;
  item.accept = !!accept;
  return item;
}

/**
 * 接受变更（整稿或选中项）
 * @param {string[]} [acceptedKeys] 选中的差异 key；缺省表示全部接受
 * @returns {object} 结果
 */
function acceptStagedChange(acceptedKeys) {
  if (!staged) return { ok: false, reason: '没有待确认的变更' };
  const stage = staged;
  const currentSlides = JSON.stringify({ slides: state.slides, current: state.current });
  if (currentSlides !== stage.beforeSlidesJson) {
    staged = null;
    notifyChanged();
    return { ok: false, reason: '文稿在预演期间已被修改，本次未应用' };
  }
  const explicit = Array.isArray(acceptedKeys);
  const keys = explicit
    ? acceptedKeys.slice()
    : stage.diff.items.filter(function (item) { return item.accept !== false; })
      .map(function (item) { return item.key; });
  if (!keys.length) return { ok: false, reason: '没有选中任何变更' };

  const plan = buildStagedActions(stage.diff, keys);
  if (!plan.actions.length) return { ok: false, reason: '没有可执行的动作' };
  const finalCount = stage.before.slides.length - plan.deletes + plan.adds;
  if (finalCount > MAX_SLIDES) {
    return { ok: false, reason: '应用后 ' + finalCount + ' 页，超过单 deck 上限 ' + MAX_SLIDES };
  }

  // 先回到生成前文档：保证撤销一步回到生成前，而不是生成期间的大纲状态
  restoreDoc(stage.before);
  shared.lastSnapshot = snapshot();

  const applied = applyPipelineCompiled({
    mode: 'deck',
    deckId: state.deck && state.deck.id ? state.deck.id : '',
    actions: plan.actions,
    summary: stage.label + '（' + diffSummaryText(stage.diff) + '）'
  }, {
    allowAddPages: true,
    allowDeletePages: plan.deletes > 0,
    allowReorderPages: false
  });

  if (!applied.ok) {
    restoreDoc(stage.before);
    shared.lastSnapshot = snapshot();
    staged = null;
    notifyChanged();
    return { ok: false, reason: applied.reason || '变更未能应用' };
  }

  // 回填大纲：接受页标记 generated，拒绝页保持 planned
  const outline = state.deck && state.deck.outline ? state.deck.outline : null;
  const beforeIds = stage.before.slides.map(function (slide) { return slide.id; });
  const newIds = state.slides.map(function (slide) { return slide.id; }).filter(function (id) {
    return beforeIds.indexOf(id) < 0;
  });
  if (outline && Array.isArray(outline.items)) {
    plan.pages.forEach(function (item, offset) {
      const target = outline.items[item.outlineIndex];
      if (!target) return;
      target.status = 'generated';
      target.slideId = newIds[offset] || null;
      target.error = null;
    });
    stage.diff.items.forEach(function (item) {
      if (item.outlineIndex < 0 || keys.indexOf(item.key) >= 0) return;
      const target = outline.items[item.outlineIndex];
      if (!target) return;
      if (target.status !== 'failed') {
        target.status = 'planned';
        target.error = null;
      }
    });
    // 生成阶段失败的页在快照里还是 planned，接受后要把失败状态补回，保留重试入口
    (stage.failures || []).forEach(function (failure) {
      const target = outline.items[failure.index];
      if (!target || target.status === 'generated') return;
      target.status = 'failed';
      target.error = failure.error || '生成失败';
    });
    outline.pageCount = outline.items.length;
  }

  // 回填只折进当前撤销节点，不新增历史
  shared.lastSnapshot = snapshot();
  lastApplied = {
    baseJson: stage.beforeJson,
    label: stage.label,
    at: Date.now(),
    adds: plan.adds,
    deletes: plan.deletes
  };
  staged = null;
  if (state.deckRun) state.deckRun.preview = [];
  renderAll();
  renderOutlinePanel();
  notifyChanged();
  return { ok: true, applied: true, adds: plan.adds, deletes: plan.deletes, pages: state.slides.length };
}

/**
 * 拒绝变更：文档恢复到生成前
 * @returns {object} 结果
 */
function rejectStagedChange() {
  if (!staged) return { ok: false, reason: '没有待确认的变更' };
  const stage = staged;
  const edited = docJson() !== stage.beforeJson;
  restoreDoc(stage.before);
  shared.lastSnapshot = snapshot();
  staged = null;
  if (state.deckRun) {
    state.deckRun.preview = [];
    state.deckRun.statuses = {};
  }
  renderAll();
  renderOutlinePanel();
  notifyChanged();
  return { ok: true, rejected: true, edited: edited, restored: true };
}

/**
 * 清空暂存（新建 / 导入文稿时调用）
 */
function clearStagedChange() {
  staged = null;
  lastApplied = null;
}

/**
 * 整稿一步回滚：撤销一次，必要时按快照兜底
 * @returns {object} 结果
 */
function rollbackLastApplied() {
  if (!lastApplied) return { ok: false, reason: '没有可回滚的生成' };
  const base = lastApplied.baseJson;
  undo();
  let equal = docJson() === base;
  if (!equal) {
    applySnapshot(base);
    equal = docJson() === base;
  }
  lastApplied = null;
  if (state.deckRun) state.deckRun.preview = [];
  renderAll();
  renderOutlinePanel();
  notifyChanged();
  return { ok: true, equal: equal, pages: state.slides.length };
}

export {
  PREFS_KEY,
  isDiffPreviewEnabled, stageDeckChange, getStagedChange, getLastApplied,
  setStageItemAccept, acceptStagedChange, rejectStagedChange, clearStagedChange,
  rollbackLastApplied
};

// 新建 / 导入文稿时丢弃旧预演，避免把上一份文稿的差异应用到新文档
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('ppter:document-reset', function () { clearStagedChange(); });
}
