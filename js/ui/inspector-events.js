/* ============================================================
 * 属性面板事件处理
 * 模块：js/ui/inspector-events.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $, $$, el } from '../core/dom.js';
import { commit } from '../core/history.js';
import { clamp, currentSlide, selectedElements, toast } from '../core/utils.js';
import { renderCanvas, renderThumbnails } from '../render/dom.js';
import { alignSelection, applyProperty, arrangeSelection, deleteSelection, duplicateSelection } from '../render/elements.js';
import { renderInspector } from './inspector.js';

/* ============================================================
 * 十二、面板事件处理
 * ============================================================ */

/**
 * 属性面板输入（实时预览，不提交历史）
 */
function onInspectorInput(e) {
  const target = e.target;
  // 自定义背景色取色器：拖动取色时实时预览画布背景（轻量更新，不重建缩略图）
  if (target.hasAttribute && target.hasAttribute('data-bg-picker')) {
    const slide = currentSlide();
    if (slide) {
      slide.background = { type: 'color', value: target.value };
      el.slideBg.style.background = target.value;
    }
    return;
  }
  let prop = target.dataset ? target.dataset.prop : null;
  if (!prop) return;

  if (target.type === 'number') {
    const v = parseFloat(target.value);
    if (!isFinite(v)) return;
    if (prop === 'opacity') {
      applyProperty('opacity', clamp(v / 100, 0, 1), false);
    } else {
      applyProperty(prop, v, false);
    }
    // 同步滑块显示
    const range = document.querySelector('input[type="range"][data-prop="' + prop + '"]');
    if (range) range.value = target.value;
    return;
  }

  if (target.type === 'range') {
    const v = parseFloat(target.value);
    applyProperty(prop, v, false);
    const valNode = target.parentElement.querySelector('.val');
    if (valNode) valNode.textContent = Math.round(v * 100) + '%';
    return;
  }

  applyProperty(prop, target.value, false);
}

/**
 * 属性面板变更（提交历史）
 */
function onInspectorChange(e) {
  const target = e.target;
  // 自定义背景色取色器（空值属性需用 hasAttribute 判断）
  if (target.hasAttribute && target.hasAttribute('data-bg-picker')) {
    applyProperty('bg.color', target.value, true);
    return;
  }
  const prop = target.dataset ? target.dataset.prop : null;
  if (prop) {
    commit();
    return;
  }
}

/**
 * 属性面板点击（颜色板、按钮等）
 */
function onInspectorClick(e) {
  const swatch = e.target.closest('[data-bg-color]');
  if (swatch) {
    applyProperty('bg.color', swatch.dataset.bgColor, true);
    // 同步取色器显示，避免自定义色块与当前背景不一致
    document.querySelectorAll('[data-bg-picker]').forEach(function (p) {
      p.value = swatch.dataset.bgColor;
    });
    toast('背景已更新');
    return;
  }
  const grad = e.target.closest('[data-bg-gradient]');
  if (grad) {
    applyProperty('bg.gradient', grad.dataset.bgGradient, true);
    toast('渐变背景已应用');
    return;
  }

  // 背景图片的 80% 渐变遮罩 / 移除遮罩
  const overlayBtn = e.target.closest('[data-bg-overlay]');
  if (overlayBtn) {
    const slide = currentSlide();
    if (!slide || !slide.background || slide.background.type !== 'image') return;
    const id = overlayBtn.dataset.bgOverlay;
    slide.background.overlay = id === 'none' ? null : { type: 'gradient', value: id, opacity: 0.8 };
    renderCanvas();
    renderThumbnails();
    renderInspector();
    commit();
    toast(id === 'none' ? '已移除背景遮罩' : '已应用 80% 渐变遮罩');
    return;
  }

  const seg = e.target.closest('.seg button');
  if (seg) {
    const group = seg.parentElement.dataset.group;
    const value = seg.dataset.value;
    if (group && value) {
      applyProperty(group, value, true);
      $$('button', seg.parentElement).forEach(function (b) {
        b.classList.toggle('on', b === seg);
      });
    }
    return;
  }

  const actBtn = e.target.closest('[data-act]');
  if (!actBtn) return;
  const act = actBtn.dataset.act;

  if (act === 'delete') deleteSelection();
  else if (act === 'bg-image') {
    const input = $('#bgImageInput');
    if (input) input.click();
  }
  else if (act === 'duplicate') duplicateSelection();
  else if (act === 'arrange-front') arrangeSelection('front');
  else if (act === 'arrange-back') arrangeSelection('back');
  else if (act === 'arrange-up') arrangeSelection('up');
  else if (act === 'arrange-down') arrangeSelection('down');
  else if (act.indexOf('align-') === 0) alignSelection(act.replace('align-', ''));
  else if (act === 'replace-image') {
    el.imageInput.dataset.mode = 'replace';
    el.imageInput.value = '';
    el.imageInput.click();
  }
  else if (act === 'bold' || act === 'italic' || act === 'underline') {
    const element = selectedElements()[0];
    if (!element) return;
    if (act === 'bold') {
      const next = (element.fontWeight || 400) >= 600 ? 400 : 700;
      applyProperty('fontWeight', next, true);
    } else {
      applyProperty(act, !element[act], true);
    }
    renderInspector();
  }
}

export { onInspectorInput, onInspectorChange, onInspectorClick };
