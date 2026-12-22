/* ============================================================
 * 幻灯片增删改与切换
 * 模块：js/slides/slides.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { clamp, toast, uid } from '../core/utils.js';
import { renderAll, renderCanvas, renderThumbnails, updateStatus } from '../render/dom.js';
import { renderInspector } from '../ui/inspector.js';

/* ============================================================
 * 十、幻灯片管理
 * ============================================================ */

/**
 * 新建一张空白幻灯片
 */
function addSlide() {
  const slide = {
    id: uid('slide'),
    background: { type: 'color', value: '#ffffff' },
    elements: []
  };
  state.slides.splice(state.current + 1, 0, slide);
  state.current += 1;
  state.selection = [];
  commit();
  renderAll();
  toast('已新建幻灯片');
}

/**
 * 复制指定幻灯片
 */
function duplicateSlide(index) {
  const source = state.slides[index];
  if (!source) return;
  const copy = JSON.parse(JSON.stringify(source));
  copy.id = uid('slide');
  copy.elements.forEach(function (element) {
    element.id = uid(element.type.charAt(0));
  });
  state.slides.splice(index + 1, 0, copy);
  state.current = index + 1;
  state.selection = [];
  commit();
  renderAll();
  toast('已复制幻灯片');
}

/**
 * 删除指定幻灯片
 * @param {number} index 页下标
 * @param {object} [options] quiet=true 时不弹默认 Toast（由调用方接管撤销提示）
 */
function deleteSlide(index, options) {
  if (state.slides.length <= 1) {
    toast('至少需要保留一张幻灯片', 'warn');
    return;
  }
  state.slides.splice(index, 1);
  state.current = clamp(state.current > index ? state.current - 1 : state.current, 0, state.slides.length - 1);
  state.selection = [];
  commit();
  renderAll();
  if (!(options && options.quiet)) toast('已删除幻灯片');
}

/**
 * 切换当前幻灯片
 */
function goToSlide(index) {
  if (index < 0 || index >= state.slides.length || index === state.current) return;
  state.current = index;
  state.selection = [];
  state.editingId = null;
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
  window.dispatchEvent(new CustomEvent('ppter:slide-changed', { detail: { index: index } }));
}

export { addSlide, duplicateSlide, deleteSlide, goToSlide };
