/* ============================================================
 * 服务商网格、模型管理事件、分页标签
 * 模块：js/models/providers.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $, $$, el } from '../core/dom.js';
import { esc, toast } from '../core/utils.js';
import { closeModelModal, deleteModel, openModelForm, openModelModal, saveModelForm } from './model-form.js';
import { exportConfigFile, importConfigFile, loadConfigFromUrl, loadModels, MODEL_PROVIDERS, modelState, renderModelList, saveModels, showModelTestStatus, testModelConnection, useModel } from './models.js';
import { syncConfigInputs, updateAccountInfo, updateSettingsStatus, updateUsageInfo } from '../settings/panel.js';
import { loadPrefs, savePrefs, setSettingsTabOpen, switchStageTab, uiPrefs } from '../settings/prefs.js';
import { exportJson } from '../storage/io.js';
import { syncDropdown } from '../ui/dropdown.js';

/**
 * 渲染添加模型弹窗中的服务商网格
 */
function renderProviderGrid() {
  const box = $('#modelProviderGrid');
  if (!box) return;
  box.innerHTML = MODEL_PROVIDERS.map(function (p) {
    const logo = p.brand
      ? '<span class="model-logo big"><svg class="icon icon-fill brand-mark"><use href="#i-brand-' + p.brand + '"/></svg></span>'
      : '<span class="model-logo big">' + esc(p.initial) + '</span>';
    return '<button class="model-provider-cell" data-provider="' + p.key + '">' +
      logo +
      '<span class="model-provider-name">' + esc(p.name) + '</span>' +
      '<svg class="icon arrow"><use href="#i-caret"/></svg>' +
      '</button>';
  }).join('');
}

/**
 * 绑定模型管理的全部事件
 */
function bindModelManager() {
  loadModels();
  renderProviderGrid();
  renderModelList();

  // 列表：展开收起 / 使用 / 编辑 / 删除
  $('.model-table').addEventListener('click', function (e) {
    const head = e.target.closest('.model-group-head');
    if (head) {
      head.parentNode.classList.toggle('collapsed');
      return;
    }
    const useBtn = e.target.closest('[data-use]');
    if (useBtn) { useModel(useBtn.dataset.use); return; }
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      const m = modelState.list.find(function (x) { return x.id === editBtn.dataset.edit; });
      if (m) openModelForm(m);
      return;
    }
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) deleteModel(delBtn.dataset.del);
  });

  // 列表：启用开关
  $('.model-table').addEventListener('change', function (e) {
    const box = e.target.closest('[data-enable]');
    if (!box) return;
    const m = modelState.list.find(function (x) { return x.id === box.dataset.enable; });
    if (!m) return;
    m.enabled = box.checked;
    saveModels();
    renderModelList();
    toast(box.checked ? '已启用 ' + m.name : '已停用 ' + m.name);
  });

  // 弹窗开关
  $('#modelAddBtn').addEventListener('click', openModelModal);
  $('#modelClose').addEventListener('click', closeModelModal);
  $('#modelBack').addEventListener('click', openModelModal);
  el.modelModal.addEventListener('click', function (e) {
    if (e.target === el.modelModal) closeModelModal();
  });

  // 本地配置文件：导入 / 导出 / 从同目录读取
  $('#modelImportBtn').addEventListener('click', function () {
    $('#modelConfigInput').click();
  });
  $('#modelConfigInput').addEventListener('change', function () {
    const file = this.files && this.files[0];
    if (file) importConfigFile(file);
    this.value = '';
  });
  $('#modelExportBtn').addEventListener('click', exportConfigFile);
  $('#modelLoadFileBtn').addEventListener('click', function () {
    loadConfigFromUrl(false);
  });

  // 连接测试
  $('#modelTestBtn').addEventListener('click', testModelConnection);
  ['#modelBaseUrlInput', '#modelIdInput', '#modelKeyInput'].forEach(function (selector) {
    const node = $(selector);
    if (node) node.addEventListener('input', function () { showModelTestStatus('', ''); });
  });

  // 自定义模型入口
  $('#modelCustomEntry').addEventListener('click', function () {
    modelState.fromProvider = null;
    openModelForm(null);
  });

  // 服务商入口
  $('#modelProviderGrid').addEventListener('click', function (e) {
    const cell = e.target.closest('[data-provider]');
    if (!cell) return;
    const provider = MODEL_PROVIDERS.find(function (p) { return p.key === cell.dataset.provider; });
    if (!provider) return;
    modelState.fromProvider = provider;
    openModelForm(null);
  });

  $('#modelFormSave').addEventListener('click', saveModelForm);
  $('#modelFormReset').addEventListener('click', function () {
    $('#modelBaseUrlInput').value = '';
    $('#modelIdInput').value = '';
    $('#modelNameInput').value = '';
    $('#modelKeyInput').value = '';
  });
}

/**
 * 绑定分页标签与设置页事件
 */
function bindStageTabs() {
  loadPrefs();

  $('.stage-tabs').addEventListener('click', function (e) {
    const closeBtn = e.target.closest('[data-close-tab]');
    if (closeBtn) {
      setSettingsTabOpen(false);
      return;
    }
    const tab = e.target.closest('[data-tab]');
    if (!tab) return;
    switchStageTab(tab.dataset.tab);
  });

  $('.settings-nav').addEventListener('click', function (e) {
    const item = e.target.closest('[data-settings]');
    if (!item) return;
    const key = item.dataset.settings;
    $$('.settings-nav-item').forEach(function (node) {
      node.classList.toggle('on', node === item);
    });
    $$('.settings-section').forEach(function (section) {
      section.hidden = section.dataset.section !== key;
    });
    if (key === 'account') updateAccountInfo();
    if (key === 'usage') updateUsageInfo();
  });

  // 通用设置开关
  const bindToggle = function (selector, key) {
    const node = $(selector);
    if (!node) return;
    node.checked = !!uiPrefs[key];
    node.addEventListener('change', function () {
      uiPrefs[key] = node.checked;
      savePrefs();
      if (key === 'autosave') updateAccountInfo();
    });
  };
  bindToggle('#optSnap', 'snap');
  bindToggle('#optAutosave', 'autosave');
  bindToggle('#optAiConfirm', 'aiConfirm');
  bindToggle('#optDiffPreview', 'diffPreview');

  const scaleSel = $('#optPngScale');
  if (scaleSel) {
    scaleSel.value = String(uiPrefs.pngScale || 2);
    // 隐藏输入框赋值后同步自定义下拉框文案
    syncDropdown(scaleSel.closest('[data-cs]'));
    scaleSel.addEventListener('change', function () {
      uiPrefs.pngScale = Number(scaleSel.value) || 2;
      savePrefs();
    });
  }

  $('#accountExport').addEventListener('click', exportJson);

  bindModelManager();

  syncConfigInputs();
  updateSettingsStatus();
}

export { renderProviderGrid, bindModelManager, bindStageTabs };
