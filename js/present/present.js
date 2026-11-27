/* ============================================================
 * 演示模式渲染与翻页
 * 模块：js/present/present.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { SLIDE_H, SLIDE_W } from '../core/constants.js';
import { el } from '../core/dom.js';
import { state } from '../core/state.js';
import { clamp } from '../core/utils.js';
import { buildSlideDom } from '../render/dom.js';

/* ============================================================
 * 十三、演示模式
 * ============================================================ */

/**
 * 计算演示页面缩放比例
 */
function presentScale() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return Math.min(vw / SLIDE_W, vh / SLIDE_H);
}

/**
 * 渲染当前演示页
 */
function renderPresentSlide() {
  const slide = state.slides[state.presentIndex];
  if (!slide) return;
  el.presenterStage.innerHTML = '';
  const surface = buildSlideDom(slide);
  const s = presentScale();
  el.presenterStage.style.width = SLIDE_W * s + 'px';
  el.presenterStage.style.height = SLIDE_H * s + 'px';
  surface.style.position = 'absolute';
  surface.style.left = '0';
  surface.style.top = '0';
  surface.style.transform = 'scale(' + s + ')';
  surface.style.transformOrigin = '0 0';
  el.presenterStage.appendChild(surface);
  el.presenterPage.textContent = (state.presentIndex + 1) + ' / ' + state.slides.length;
}

/**
 * 开始演示
 */
function startPresent() {
  state.presenting = true;
  state.presentIndex = state.current;
  el.presenter.classList.add('on', 'ui-open');
  renderPresentSlide();
  setTimeout(function () { el.presenter.classList.remove('ui-open'); }, 2200);
  if (document.documentElement.requestFullscreen) {
    const task = document.documentElement.requestFullscreen();
    if (task && task.catch) task.catch(function () { /* 用户拒绝全屏时忽略 */ });
  }
}

/**
 * 退出演示
 */
function stopPresent() {
  state.presenting = false;
  el.presenter.classList.remove('on');
  el.presenterStage.innerHTML = '';
  if (document.fullscreenElement && document.exitFullscreen) {
    const task = document.exitFullscreen();
    if (task && task.catch) task.catch(function () { /* 忽略 */ });
  }
}

/**
 * 演示翻页
 */
function presentNext(step) {
  const next = clamp(state.presentIndex + step, 0, state.slides.length - 1);
  if (next === state.presentIndex) return;
  state.presentIndex = next;
  renderPresentSlide();
}

export { presentScale, renderPresentSlide, startPresent, stopPresent, presentNext };
