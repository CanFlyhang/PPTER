/* ============================================================
 * 设置页同步与账号用量信息
 * 模块：js/settings/panel.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiState, hasAiApi, saveAiConfig, updateAiModelLabel } from '../ai/chat.js';
import { STORAGE_KEY } from '../core/constants.js';
import { $, el } from '../core/dom.js';
import { state } from '../core/state.js';
import { renderModelList } from '../models/models.js';
import { uiPrefs } from './prefs.js';

/**
 * 同步模型配置到 AI 面板的输入框
 */
function syncConfigInputs() {
  const c = aiState.config;
  const pairs = [
    ['#aiBaseUrl', c.baseUrl],
    ['#aiKey', c.key],
    ['#aiModel', c.model]
  ];
  pairs.forEach(function (pair) {
    const node = $(pair[0]);
    if (node) node.value = pair[1];
  });
}

/**
 * 更新设置页的模型接入状态
 */
function updateSettingsStatus() {
  const node = $('#settingsStatus');
  if (!node) return;
  const dot = node.querySelector('.dot');
  const text = node.querySelector('.text');
  const live = hasAiApi();
  if (dot) dot.classList.toggle('live', live);
  if (text) {
    text.textContent = live
      ? '已接入 ' + aiState.config.model
      : '未接入模型 · 当前使用内置指令';
  }
}

/**
 * 刷新账号页的工作区信息
 */
function updateAccountInfo() {
  const auto = $('#accountAutosave');
  const storage = $('#accountStorage');
  const savedAt = $('#accountSavedAt');
  if (auto) auto.textContent = uiPrefs.autosave ? '已开启' : '已关闭';
  if (storage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || '';
      storage.textContent = raw ? (Math.round((raw.length / 1024) * 10) / 10) + ' KB' : '—';
    } catch (err) {
      storage.textContent = '—';
    }
  }
  if (savedAt) savedAt.textContent = el.statusSave ? el.statusSave.textContent : '—';
}

/**
 * 刷新用量管理页的内容统计
 */
function updateUsageInfo() {
  let total = 0;
  let images = 0;
  state.slides.forEach(function (slide) {
    total += slide.elements.length;
    slide.elements.forEach(function (e) {
      if (e.type === 'image') images += 1;
    });
  });
  const setText = function (sel, value) {
    const node = $(sel);
    if (node) node.textContent = value;
  };
  setText('#usageSlides', state.slides.length + ' 页');
  setText('#usageElements', total + ' 个');
  setText('#usageImages', images + ' 张');
  setText('#usageMessages', aiState.history.length + ' 条');
}

/**
 * 保存模型配置并同步 AI 面板与设置页
 */
function persistAiConfig() {
  saveAiConfig();
  updateAiModelLabel();
  syncConfigInputs();
  updateSettingsStatus();
  if (typeof renderModelList === 'function') renderModelList();
}

export { syncConfigInputs, updateSettingsStatus, updateAccountInfo, updateUsageInfo, persistAiConfig };
