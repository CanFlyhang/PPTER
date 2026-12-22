/* ============================================================
 * 应用初始化与启动（入口模块）
 * 模块：js/app/main.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { initAiPanel } from '../ai/panel.js';
import { startDeckGeneration } from '../ai/deck-run.js';
import { bindCanvas, bindDeckUi, bindInspector, bindPaste, bindPresenter, bindShortcuts, bindSlideList } from './bindings.js';
import { bindToolbar, buildShapeMenu } from './toolbar.js';
import { el } from '../core/dom.js';
import { snapshot, updateHistoryButtons } from '../core/history.js';
import { createDeckMeta, inferSlideRole } from '../core/schema.js';
import { state } from '../core/state.js';
import { clamp, toast, uid } from '../core/utils.js';
import { createStarterDeck } from '../deck/starter.js';
import { loadConfigFromUrl } from '../models/models.js';
import { bindStageTabs } from '../models/providers.js';
import { initOnboarding } from './onboarding.js';
import { applyZoom, renderAll } from '../render/dom.js';
import { backupCorruptStorage, describeDeckError, flushAutoSave, initStorage, loadDeckDocument, normalizeElement } from '../storage/io.js';
import { bindElMenu, bindThumbMenu } from '../ui/context-menu.js';
import { bindDropdowns } from '../ui/dropdown.js';
import { renderDeckView, restoreViewMode } from '../ui/deck-view.js';
import { setGenerateHandler } from '../ui/outline-panel.js';
import { bindImageSettings } from '../ui/image-settings.js';

/**
 * 初始化：先确定存储模式（IndexedDB 优先），再读取存档
 * @returns {Promise<void>}
 */
async function init() {
  if (typeof window !== 'undefined') window.__PPTER_READY__ = false;
  await initStorage();
  // 读取本地存档，没有则使用示例内容
  const saved = await loadDeckDocument();
  if (saved && saved.ok === false) {
    // 存档结构异常（如重复页 id）：先备份原文，再提示可操作的处理方式
    const backedUp = backupCorruptStorage(saved.raw);
    toast(describeDeckError(saved.error, 'load') +
      (backedUp ? '（原文已备份在浏览器本地存储）' : ''), 'warn');
  }
  if (saved && saved.ok) {
    state.deck = saved.deck;
    state.slides = saved.slides.map(function (slide) {
      // 保留迁移后的未知字段，只补渲染必需字段
      return Object.assign({}, slide, {
        id: slide.id || uid('slide'),
        background: slide.background || { type: 'color', value: '#ffffff' },
        elements: (slide.elements || []).map(function (element) { return normalizeElement(element); })
      });
    });
    state.current = clamp(saved.current || 0, 0, state.slides.length - 1);
    el.statusSave.textContent = '已恢复本地存档';
    if (saved.migrated) toast('本地存档已升级为 2.0 格式（已保留备份）');
  } else {
    state.deck = createDeckMeta();
    state.slides = createStarterDeck().map(function (slide, index, list) {
      slide.role = inferSlideRole(index, list.length);
      slide.title = null;
      slide.notes = '';
      return slide;
    });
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

  // 刷新 / 关闭前立即落盘，避免自动保存 900ms 防抖窗口内丢大纲等改动（D11）
  window.addEventListener('pagehide', function () { flushAutoSave(); });
  window.addEventListener('beforeunload', function () { flushAutoSave(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushAutoSave();
  });

  initAiPanel();
  bindStageTabs();
  bindImageSettings();
  initOnboarding();

  // M1：视图切换、大纲/主题面板与整稿生成入口
  bindDeckUi();
  setGenerateHandler(function (options) { startDeckGeneration(options); });
  restoreViewMode();
  renderDeckView();

  // 尝试读取同目录本地配置：仅在浏览器没有可用 API 配置时生效
  loadConfigFromUrl(true).then(function (loaded) {
    if (loaded) toast('已从 ppter.config.json 载入配置');
  });

  // 首屏淡入
  el.stageInner.classList.add('fade-in');
  if (typeof window !== 'undefined') window.__PPTER_READY__ = true;
}

// 等待布局稳定后再计算缩放
if (document.readyState === 'complete' || document.readyState === 'interactive') {
  requestAnimationFrame(function () { init(); });
} else {
  document.addEventListener('DOMContentLoaded', function () { requestAnimationFrame(function () { init(); }); });
}

export { init };
