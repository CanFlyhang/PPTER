/* ============================================================
 * 应用初始化与启动（入口模块）
 * 模块：js/app/main.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { initAiPanel } from '../ai/panel.js';
import { bindCanvas, bindInspector, bindPaste, bindPresenter, bindShortcuts, bindSlideList } from './bindings.js';
import { bindToolbar, buildShapeMenu } from './toolbar.js';
import { el } from '../core/dom.js';
import { snapshot, updateHistoryButtons } from '../core/history.js';
import { state } from '../core/state.js';
import { clamp, toast, uid } from '../core/utils.js';
import { createStarterDeck } from '../deck/starter.js';
import { loadConfigFromUrl } from '../models/models.js';
import { bindStageTabs } from '../models/providers.js';
import { initOnboarding } from './onboarding.js';
import { applyZoom, renderAll } from '../render/dom.js';
import { loadFromStorage, normalizeElement } from '../storage/io.js';
import { bindElMenu, bindThumbMenu } from '../ui/context-menu.js';
import { bindDropdowns } from '../ui/dropdown.js';

/**
 * 初始化
 */
function init() {
  // 读取本地存档，没有则使用示例内容
  const saved = loadFromStorage();
  if (saved) {
    state.slides = saved.slides.map(function (slide) {
      return {
        id: slide.id || uid('slide'),
        background: slide.background || { type: 'color', value: '#ffffff' },
        elements: (slide.elements || []).map(function (element) { return normalizeElement(element); })
      };
    });
    state.current = clamp(saved.current || 0, 0, state.slides.length - 1);
    el.statusSave.textContent = '已恢复本地存档';
  } else {
    state.slides = createStarterDeck();
    state.current = 0;
  }

  shared.lastSnapshot = snapshot();

  buildShapeMenu();
  bindToolbar();
  bindCanvas();
  bindSlideList();
  bindThumbMenu();
  bindElMenu();
  bindInspector();
  bindDropdowns();
  bindPresenter();
  bindShortcuts();
  bindPaste();

  applyZoom();
  renderAll();
  updateHistoryButtons();
  initAiPanel();
  bindStageTabs();
  initOnboarding();

  // 尝试读取同目录本地配置：仅在浏览器没有可用 API 配置时生效
  loadConfigFromUrl(true).then(function (loaded) {
    if (loaded) toast('已从 ppter.config.json 载入配置');
  });

  // 首屏淡入
  el.stageInner.classList.add('fade-in');
}

// 等待布局稳定后再计算缩放
if (document.readyState === 'complete' || document.readyState === 'interactive') {
  requestAnimationFrame(init);
} else {
  document.addEventListener('DOMContentLoaded', function () { requestAnimationFrame(init); });
}

export { init };
