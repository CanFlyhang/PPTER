/* ============================================================
 * 添加 / 编辑模型弹窗
 * 模块：js/models/model-form.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { AI_CONFIG_KEY, aiState, updateAiModelLabel } from '../ai/chat.js';
import { $, el } from '../core/dom.js';
import { toast } from '../core/utils.js';
import { isModelActive, modelState, renderModelList, saveModels, showModelTestStatus, vendorNameFor } from './models.js';
import { persistAiConfig, updateSettingsStatus } from '../settings/panel.js';

/**
 * 打开添加模型弹窗（服务商选择视图）
 */
function openModelModal() {
  modelState.editId = null;
  modelState.fromProvider = null;
  $('#modelModalTitle').textContent = '添加模型';
  $('#modelBack').hidden = true;
  $('#modelProviderView').hidden = false;
  $('#modelFormView').hidden = true;
  el.modelModal.classList.add('open');
}

/**
 * 关闭添加模型弹窗
 */
function closeModelModal() {
  el.modelModal.classList.remove('open');
  modelState.editId = null;
  modelState.fromProvider = null;
}

/**
 * 打开模型表单
 * @param {object|null} model 需要编辑的模型，为空表示新增
 */
function openModelForm(model) {
  el.modelModal.classList.add('open');
  $('#modelBack').hidden = false;
  $('#modelProviderView').hidden = true;
  $('#modelFormView').hidden = false;
  showModelTestStatus('', '');

  if (model) {
    modelState.editId = model.id;
    $('#modelModalTitle').textContent = model.builtin ? '配置密钥' : '编辑模型';
    $('#modelFormSave').textContent = '保存';
    $('#modelBaseUrlInput').value = model.baseUrl || '';
    $('#modelIdInput').value = model.model || '';
    $('#modelNameInput').value = model.builtin ? '' : (model.name || '');
    $('#modelKeyInput').value = model.key || '';
    $('#modelWebSearch').checked = !!model.webSearch;
  } else {
    modelState.editId = null;
    $('#modelModalTitle').textContent = modelState.fromProvider ? modelState.fromProvider.name : '自定义模型';
    $('#modelFormSave').textContent = '添加模型';
    $('#modelBaseUrlInput').value = modelState.fromProvider ? modelState.fromProvider.baseUrl : '';
    $('#modelIdInput').value = '';
    $('#modelNameInput').value = '';
    $('#modelKeyInput').value = '';
    $('#modelWebSearch').checked = false;
  }
}

/**
 * 保存模型表单（新增或编辑）
 */
function saveModelForm() {
  const baseUrl = $('#modelBaseUrlInput').value.trim();
  const modelId = $('#modelIdInput').value.trim();
  const name = $('#modelNameInput').value.trim();
  const key = $('#modelKeyInput').value.trim();
  const webSearch = $('#modelWebSearch').checked;
  if (!baseUrl || !modelId || !key) {
    toast('请填写请求地址、模型 ID 与 API Key');
    return;
  }

  if (modelState.editId) {
    const target = modelState.list.find(function (m) { return m.id === modelState.editId; });
    if (target) {
      target.baseUrl = baseUrl;
      target.model = modelId;
      target.key = key;
      target.webSearch = webSearch;
      if (!target.builtin) {
        target.name = name || modelId;
        target.vendor = vendorNameFor(baseUrl);
      }
    }
    toast('模型配置已更新');
  } else {
    modelState.list.push({
      id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: name || modelId,
      vendor: vendorNameFor(baseUrl),
      baseUrl: baseUrl,
      model: modelId,
      key: key,
      enabled: true,
      webSearch: webSearch,
      builtin: false
    });
    toast('模型已添加');
  }

  saveModels();
  renderModelList();
  updateSettingsStatus();
  // 模型名称可能变化，同步 AI 输入区的模型按钮文案
  updateAiModelLabel();
  closeModelModal();
}

/**
 * 删除自定义模型
 */
function deleteModel(id) {
  const m = modelState.list.find(function (x) { return x.id === id; });
  if (!m) return;
  if (!window.confirm('确定删除模型「' + m.name + '」吗？')) return;
  if (isModelActive(m)) {
    aiState.config = { baseUrl: '', key: '', model: '', mode: 'local', webSearch: false };
    try { localStorage.removeItem(AI_CONFIG_KEY); } catch (err) { /* 忽略 */ }
    persistAiConfig();
  }
  modelState.list = modelState.list.filter(function (x) { return x.id !== id; });
  saveModels();
  renderModelList();
  toast('已删除模型');
}

export { openModelModal, closeModelModal, openModelForm, saveModelForm, deleteModel };
