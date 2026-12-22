/* ============================================================
 * AI 面板事件绑定与初始化
 * 模块：js/ai/panel.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { AI_CONFIG_KEY, aiState, bindAiScope, copyAiText, hasAiApi, hideAiWelcome, loadAiConfig, loadAiMemory, pushAiMessage, readAiAttachment, renderAiAttachments, renderModelPop, resetAiChat, scrollAiToBottom, selectModel, sendAiMessage, updateAiModelLabel, updateAiSendState } from './chat.js';
import { $, el } from '../core/dom.js';
import { undo } from '../core/history.js';
import { toast } from '../core/utils.js';
import { persistAiConfig } from '../settings/panel.js';
import { openSettingsPage } from '../settings/prefs.js';

/**
 * 绑定 AI 面板事件
 */
function bindAiPanel() {
  const input = el.aiInput;
  const sendBtn = $('#btnAiSend');

  /**
   * 读取输入框内容并发送，随后复位高度（纯附件也可以发送）
   */
  function submit() {
    const value = input.value;
    if (aiState.busy) return;
    if (!value.trim() && shared.aiAttachments.length === 0) return;
    input.value = '';
    input.style.height = '22px';
    updateAiSendState();
    sendAiMessage(value);
  }

  sendBtn.addEventListener('click', submit);

  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });

  // 输入时自动增高，并同步发送按钮状态
  input.addEventListener('input', function () {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    updateAiSendState();
  });

  // 委托：欢迎区建议 + 消息复制按钮
  el.aiScroll.addEventListener('click', function (e) {
    const chip = e.target.closest('.ai-chip');
    if (chip) {
      sendAiMessage(chip.dataset.prompt);
      return;
    }
    const undoBtn = e.target.closest('[data-ai-act="undo"]');
    if (undoBtn) {
      undo();
      undoBtn.disabled = true;
      const label = undoBtn.querySelector('span');
      if (label) label.textContent = '已撤销';
      toast('已撤销上一步修改');
      return;
    }
    const copyBtn = e.target.closest('[data-ai-act="copy"]');
    if (copyBtn) {
      const body = copyBtn.closest('.ai-msg-body');
      const textNode = body ? body.querySelector('.ai-text') : null;
      copyAiText(textNode ? textNode.innerText : '', copyBtn);
    }
  });

  // 新对话
  $('#btnAiNew').addEventListener('click', resetAiChat);
  // 修改记忆
  $('#btnAiMemory').addEventListener('click', showAiMemory);

  // 头部齿轮打开模型配置；输入区的"模型选择"打开模型列表弹窗
  const configBtn = $('#btnAiConfig');
  configBtn.addEventListener('click', function () {
    // 齿轮按钮跳转到设置页的模型管理
    openSettingsPage('model');
  });

  const modelPop = $('#aiModelPop');
  $('#btnAiModel').addEventListener('click', function (e) {
    e.stopPropagation();
    const open = modelPop.classList.toggle('open');
    if (open) renderModelPop();
  });

  $('#aiModelList').addEventListener('click', function (e) {
    const item = e.target.closest('[data-model-id]');
    if (!item) return;
    selectModel(item.dataset.modelId);
    modelPop.classList.remove('open');
  });

  $('#btnAiAddModel').addEventListener('click', function () {
    modelPop.classList.remove('open');
    // 自定义添加模型 → 打开设置页的模型管理
    openSettingsPage('model');
  });

  document.addEventListener('click', function (e) {
    if (!modelPop.classList.contains('open')) return;
    if (e.target.closest('#aiModelPop') || e.target.closest('#btnAiModel')) return;
    modelPop.classList.remove('open');
  });

  // 上传图片或文件作为附件
  $('#btnAiAttach').addEventListener('click', function () {
    el.aiFileInput.click();
  });
  el.aiFileInput.addEventListener('change', function () {
    const files = Array.from(this.files || []);
    files.forEach(readAiAttachment);
    this.value = '';
  });
  $('#aiAttachList').addEventListener('click', function (e) {
    const del = e.target.closest('[data-attach-index]');
    if (!del) return;
    shared.aiAttachments.splice(Number(del.dataset.attachIndex), 1);
    renderAiAttachments();
    updateAiSendState();
  });

  $('#btnAiSave').addEventListener('click', function () {
    aiState.config.baseUrl = $('#aiBaseUrl').value.trim();
    aiState.config.key = $('#aiKey').value.trim();
    aiState.config.model = $('#aiModel').value.trim();
    aiState.config.mode = (aiState.config.baseUrl && aiState.config.key && aiState.config.model)
      ? 'api' : 'local';
    persistAiConfig();
    el.aiConfig.classList.remove('open');
    configBtn.classList.remove('on');
    pushAiMessage('assistant', hasAiApi()
      ? '模型配置已保存，接下来我会优先用模型回答。'
      : '配置不完整（需要 API 地址、Key 与模型名），继续使用内置指令。');
  });

  $('#btnAiClear').addEventListener('click', function () {
    aiState.config = { baseUrl: '', key: '', model: '', mode: 'local', webSearch: false };
    try { localStorage.removeItem(AI_CONFIG_KEY); } catch (err) { /* 忽略 */ }
    persistAiConfig();
    pushAiMessage('assistant', '已清除模型配置，回到内置指令模式。');
  });
}

/**
 * 初始化 AI 面板：读取配置、绑定事件、同步界面状态
 */
function initAiPanel() {
  loadAiConfig();
  loadAiMemory();
  bindAiPanel();
  bindAiScope();
  restoreAiChat();
  updateAiModelLabel();
  updateAiSendState();
}

/**
 * 恢复上次对话到界面（只恢复文本消息，不恢复任务卡）
 */
function restoreAiChat() {
  if (!aiState.history.length) return;
  const recent = aiState.history.slice(-20);
  hideAiWelcome();
  recent.forEach(function (message) {
    pushAiMessage(message.role, message.text, true);
  });
  scrollAiToBottom();
}

/**
 * 展示最近的修改记忆
 */
function showAiMemory() {
  const memory = aiState.editMemory.slice(-8).reverse();
  if (!memory.length) {
    pushAiMessage('assistant',
      '目前还没有修改记忆。完成一次 AI 修改后，我会记住需求与结果，后续可以直接说“再大一点”“换成宋体”。', true);
    return;
  }
  const lines = memory.map(function (item, index) {
    return (index + 1) + '. ' + (item.page ? '第 ' + item.page + ' 页' : '当前页') +
      '：用户「' + item.request + '」→ ' + item.summary;
  });
  pushAiMessage('assistant',
    '我记住了最近 ' + memory.length + ' 次修改，会自动带入后续请求：\n\n' + lines.join('\n'), true);
}

export { bindAiPanel, initAiPanel, restoreAiChat, showAiMemory };
