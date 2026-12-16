/* ============================================================
 * 界面偏好与画布 / 设置页切换
 * 模块：js/settings/prefs.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $, $$, el } from '../core/dom.js';
import { state } from '../core/state.js';
import { applyZoom, renderSelection } from '../render/dom.js';
import { syncConfigInputs, updateAccountInfo, updateSettingsStatus, updateUsageInfo } from './panel.js';

/* ============================================================
 * 十七、分页导航与模型设置页
 * ============================================================ */
const PREFS_KEY = 'ppter.prefs';

/** 编辑器偏好（持久化到本地） */
const uiPrefs = { snap: true, autosave: true, pngScale: 2, aiConfirm: true, diffPreview: true };

/**
 * 读取本地偏好设置
 */
function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) Object.assign(uiPrefs, JSON.parse(raw));
  } catch (err) {
    // 配置损坏时使用默认值
  }
}

/**
 * 保存偏好设置到本地
 */
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(uiPrefs));
  } catch (err) {
    // 忽略存储失败
  }
}

/**
 * 打开 / 关闭「模型设置」分页标签
 * @param {boolean} open 是否显示标签
 */
function setSettingsTabOpen(open) {
  state.settingsTabOpen = open;
  const tab = $('.stage-tab[data-tab="settings"]');
  if (tab) tab.hidden = !open;
  if (!open && state.activeTab === 'settings') switchStageTab('canvas');
}

/**
 * 打开模型设置分页，并定位到指定分类
 * @param {string} section 分类标识，如 model
 */
function openSettingsPage(section) {
  setSettingsTabOpen(true);
  switchStageTab('settings');
  if (!section) return;
  const item = $('.settings-nav-item[data-settings="' + section + '"]');
  if (item) item.click();
}

/**
 * 切换「画布 / 模型设置」分页
 */
function switchStageTab(tab) {
  state.activeTab = tab;
  const isCanvas = tab !== 'settings';
  el.stage.style.display = isCanvas ? '' : 'none';
  el.zoomBar.style.display = isCanvas ? '' : 'none';
  el.settingsPage.classList.toggle('on', !isCanvas);
  $$('.stage-tab').forEach(function (node) {
    node.classList.toggle('on', node.dataset.tab === (isCanvas ? 'canvas' : 'settings'));
  });
  if (isCanvas) {
    // 画布从隐藏恢复后需要重新计算缩放
    requestAnimationFrame(function () {
      applyZoom();
      renderSelection();
    });
  } else {
    syncConfigInputs();
    updateSettingsStatus();
    updateAccountInfo();
    updateUsageInfo();
  }
}

export { PREFS_KEY, uiPrefs, loadPrefs, savePrefs, setSettingsTabOpen, openSettingsPage, switchStageTab };
