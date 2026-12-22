/* ============================================================
 * 快照式撤销 / 重做
 * 模块：js/core/history.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from './shared.js';
import { HISTORY_LIMIT } from './constants.js';
import { el } from './dom.js';
import { state } from './state.js';
import { clamp } from './utils.js';
import { renderAll, updateStatus } from '../render/dom.js';
import { scheduleAutoSave } from '../storage/io.js';

/* ============================================================
 * 五、历史记录（快照式撤销 / 重做）
 * ============================================================ */

/**
 * 生成当前文档快照
 */
function snapshot() {
  return JSON.stringify({ deck: state.deck, slides: state.slides, current: state.current });
}

/**
 * 记录一次可撤销的历史节点
 */
function commit() {
  const snap = snapshot();
  if (snap === shared.lastSnapshot) return;
  state.history.past.push(shared.lastSnapshot);
  if (state.history.past.length > HISTORY_LIMIT) state.history.past.shift();
  state.history.future.length = 0;
  shared.lastSnapshot = snap;
  updateHistoryButtons();
  scheduleAutoSave();
  // 通知 Deck 视图等派生 UI 刷新（不改变历史语义）
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ppter:deck-changed'));
  }
}

/**
 * 应用某个快照
 */
function applySnapshot(snap) {
  const data = JSON.parse(snap);
  // 撤销/重做只回滚内容，保留用户当前所在的页码，避免视角跳转
  const keepIndex = state.current;
  // deck 元数据随快照回滚；旧快照没有该字段时保留当前值
  if (data.deck !== undefined) state.deck = data.deck;
  state.slides = data.slides;
  state.current = clamp(keepIndex, 0, state.slides.length - 1);
  state.selection = [];
  state.editingId = null;
  renderAll();
  updateHistoryButtons();
  updateStatus();
  scheduleAutoSave();
}

/**
 * 撤销
 */
function undo() {
  if (!state.history.past.length) return;
  state.history.future.push(shared.lastSnapshot);
  shared.lastSnapshot = state.history.past.pop();
  applySnapshot(shared.lastSnapshot);
}

/**
 * 重做
 */
function redo() {
  if (!state.history.future.length) return;
  state.history.past.push(shared.lastSnapshot);
  shared.lastSnapshot = state.history.future.pop();
  applySnapshot(shared.lastSnapshot);
}

/**
 * 同步撤销/重做按钮的可用状态
 */
function updateHistoryButtons() {
  el.btnUndo.disabled = state.history.past.length === 0;
  el.btnRedo.disabled = state.history.future.length === 0;
}

export { snapshot, commit, applySnapshot, undo, redo, updateHistoryButtons };
