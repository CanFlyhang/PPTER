/* ============================================================
 * 主题面板：8 套内置主题 + 基础参数编辑
 * 模块：js/ui/theme-panel.js（2.0-M1 新增）
 *
 * 约束（AC-M1-03 / AC-M1-13）：
 * - 只读取 tokens.css 的既有视觉体系，不新增全局字体 / 主色；
 * - 主题只作用于后续生成，不回改既有元素；
 * - 写回 state.deck.theme 并 commit()，随保存持久化。
 * ============================================================ */
import { $, $$ } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { esc, toast } from '../core/utils.js';
import { getTheme, listThemes, normalizeTheme } from '../deck/themes.js';

/** 字阶预设 */
const SCALE_PRESETS = {
  compact: { display: 56, title: 36, subtitle: 21, body: 14, caption: 11 },
  standard: { display: 64, title: 40, subtitle: 24, body: 16, caption: 12 },
  loose: { display: 72, title: 44, subtitle: 26, body: 18, caption: 13 }
};

/** 是否已绑定 */
let bound = false;

/** 参数提交防抖 */
let commitTimer = null;

/**
 * 当前主题（缺失时回退默认主题）
 * @returns {object} 主题
 */
function currentTheme() {
  return normalizeTheme(state.deck && state.deck.theme ? state.deck.theme : null);
}

/**
 * 渲染主题卡片与参数控件
 */
function renderThemePanel() {
  const grid = $('#themeGrid');
  if (!grid) return;
  const theme = currentTheme();
  const list = listThemes();
  grid.innerHTML = list.map(function (item) {
    const on = item.id === theme.id;
    const data = getTheme(item.id);
    const radius = Math.max(0, Math.min(9, Number(data.radius) || 0));
    const titleSize = Math.max(30, Math.min(60, Number(data.typeScale.title) || 40));
    const aaSize = Math.max(12, Math.min(18, Math.round(titleSize * 0.34)));
    const radiusBox = 10 + Math.round(radius * 0.9);
    const decoDots = Math.max(0, Math.min(3, Math.round((Number(data.decoration && data.decoration.budget) || 0) / 2)));
    return '<button type="button" class="theme-card' + (on ? ' on' : '') + '" data-theme-id="' + item.id + '">' +
      (on ? '<span class="theme-on-badge" aria-hidden="true">✓</span>' : '') +
      '<span class="theme-preview" style="background:' + item.preview.bg + '">' +
        '<span class="theme-swatches">' +
          '<span class="theme-swatch" style="background:' + item.preview.primary + '"></span>' +
          '<span class="theme-swatch" style="background:' + item.preview.accent + '"></span>' +
          (decoDots ? '<span class="theme-dots">' + new Array(decoDots + 1).join('<i></i>') + '</span>' : '') +
        '</span>' +
        '<span class="theme-aa" style="color:' + item.preview.primary + ';font-family:' + esc(data.fontFamily) +
          ';font-size:' + aaSize + 'px">Aa</span>' +
        '<span class="theme-radius" style="border-color:' + item.preview.accent + ';background:' + item.preview.accent +
          ';border-radius:' + radius + 'px;width:' + radiusBox + 'px;height:' + radiusBox + 'px"></span>' +
      '</span>' +
      '<span class="theme-name">' + item.name + '</span>' +
    '</button>';
  }).join('');

  const primary = $('#themePrimary');
  const accent = $('#themeAccent');
  const scale = $('#themeScale');
  const radius = $('#themeRadius');
  const deco = $('#themeDeco');
  if (primary) primary.value = theme.palette.primary;
  if (accent) accent.value = theme.palette.accent;
  if (scale) scale.value = scaleKey(theme);
  if (radius) radius.value = String(theme.radius);
  if (deco) deco.value = String(theme.decoration.budget);
  updateParamLabels(theme);
}

/**
 * 判断当前字阶属于哪个预设
 * @param {object} theme 主题
 * @returns {string} compact | standard | loose | custom
 */
function scaleKey(theme) {
  const keys = Object.keys(SCALE_PRESETS);
  for (let i = 0; i < keys.length; i++) {
    const preset = SCALE_PRESETS[keys[i]];
    const same = Object.keys(preset).every(function (key) {
      return Math.abs(Number(theme.typeScale[key]) - preset[key]) <= 1;
    });
    if (same) return keys[i];
  }
  return 'custom';
}

/**
 * 更新参数旁的数字标签
 * @param {object} theme 主题
 */
function updateParamLabels(theme) {
  const radiusValue = $('#themeRadiusValue');
  const decoValue = $('#themeDecoValue');
  if (radiusValue) radiusValue.textContent = String(theme.radius) + 'px';
  if (decoValue) decoValue.textContent = String(theme.decoration.budget) + ' 个';
}

/**
 * 写回主题（防抖提交）
 * @param {object} theme 主题
 * @param {boolean} immediate 是否立即提交
 */
function persistTheme(theme, immediate) {
  state.deck.theme = normalizeTheme(theme);
  updateParamLabels(state.deck.theme);
  clearTimeout(commitTimer);
  if (immediate) {
    commit();
    return;
  }
  commitTimer = setTimeout(function () { commit(); }, 300);
}

/**
 * 应用某套内置主题
 * @param {string} id 主题 id
 */
function applyTheme(id) {
  const theme = getTheme(id);
  persistTheme(theme, true);
  renderThemePanel();
  toast('已切换主题：' + theme.name + '（作用于新生成页面）');
}

/**
 * 打开主题面板
 */
function openThemePanel() {
  const panel = $('#themePanel');
  if (!panel) return;
  renderThemePanel();
  panel.hidden = false;
}

/**
 * 关闭主题面板
 */
function closeThemePanel() {
  const panel = $('#themePanel');
  if (panel) panel.hidden = true;
}

/**
 * 绑定主题面板事件
 */
function bindThemePanel() {
  if (bound) return;
  bound = true;

  ['#btnTheme', '#btnDeckTheme', '#btnDeckEmptyTheme'].forEach(function (selector) {
    const btn = $(selector);
    if (btn) {
      btn.addEventListener('click', function () {
        const panel = $('#themePanel');
        if (panel && !panel.hidden) closeThemePanel();
        else openThemePanel();
      });
    }
  });

  const close = $('#themeClose');
  if (close) close.addEventListener('click', closeThemePanel);

  const panel = $('#themePanel');
  if (panel) {
    panel.addEventListener('click', function (e) {
      // 卡片重渲染会让事件目标脱离文档，阻止冒泡避免被外部点击逻辑误关面板
      e.stopPropagation();
      const card = e.target.closest('.theme-card');
      if (card && card.dataset.themeId) applyTheme(card.dataset.themeId);
    });
    panel.addEventListener('input', function (e) {
      const theme = currentTheme();
      if (e.target.id === 'themePrimary') theme.palette.primary = e.target.value;
      else if (e.target.id === 'themeAccent') theme.palette.accent = e.target.value;
      else if (e.target.id === 'themeRadius') theme.radius = Number(e.target.value);
      else if (e.target.id === 'themeDeco') theme.decoration.budget = Number(e.target.value);
      else if (e.target.id === 'themeScale') {
        const preset = SCALE_PRESETS[e.target.value];
        if (preset) theme.typeScale = Object.assign({}, preset);
      } else {
        return;
      }
      persistTheme(theme, false);
    });
  }

  // 点击面板与按钮以外区域时收起
  document.addEventListener('click', function (e) {
    const host = $('#themePanel');
    if (!host || host.hidden) return;
    if (e.target.closest('#themePanel') || e.target.closest('#btnTheme') ||
      e.target.closest('#btnDeckTheme') || e.target.closest('#btnDeckEmptyTheme')) return;
    closeThemePanel();
  });

  window.addEventListener('ppter:theme-open', openThemePanel);
}

export {
  SCALE_PRESETS, currentTheme, renderThemePanel, applyTheme,
  openThemePanel, closeThemePanel, bindThemePanel
};
