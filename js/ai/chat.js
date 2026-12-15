/* ============================================================
 * AI 面板：配置、记忆、消息、附件、发送入口
 * 模块：js/ai/chat.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { runLocalCommand } from './legacy-actions.js';
import { $, $$, el } from '../core/dom.js';
import { state } from '../core/state.js';
import { esc, toast } from '../core/utils.js';
import { loadModels, modelState } from '../models/models.js';
import { addImageFromSrc } from '../render/elements.js';
import { persistAiConfig } from '../settings/panel.js';
import { openSettingsPage } from '../settings/prefs.js';

/* ============================================================
 * 十六、AI 交互对话面板
 * ============================================================ */
const AI_CONFIG_KEY = 'ppter.ai.config';

/** 对话记忆：跨刷新保留最近消息 */
const AI_CHAT_KEY = 'ppter.ai.chat.v1';

/** 修改记忆：记录成功应用过的编辑，供后续模糊指代参考 */
const AI_EDIT_MEMORY_KEY = 'ppter.ai.memory.v1';

const AI_CHAT_LIMIT = 40;

const AI_EDIT_MEMORY_LIMIT = 30;

/** 内置模型预设（均为 OpenAI 兼容接口） */
const AI_MODELS = [
  { id: 'local', name: '内置指令', desc: '无需配置，直接执行编辑操作', local: true },
  { id: 'deepseek-flash', name: 'DeepSeek-Flash（联网）', desc: 'deepseek-flash · 支持联网搜索与图片搜索', brand: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', webSearch: true },
  { id: 'gpt-4o-mini', name: 'GPT-4o mini', desc: 'gpt-4o-mini · 需 API Key', brand: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'gpt-4o', name: 'GPT-4o', desc: 'gpt-4o · 需 API Key', brand: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { id: 'glm-4-flash', name: 'GLM-4-Flash', desc: 'glm-4-flash · 需 API Key', brand: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' }
];

const aiState = {
  config: { baseUrl: '', key: '', model: '', mode: 'local', webSearch: false },
  busy: false,
  scope: 'page',        // page | deck：整稿作用域（U-05）
  history: [],
  editMemory: [],
  pendingContext: '',
  pendingImages: []
};

/** 单页 / 整稿输入框占位文案 */
const AI_PLACEHOLDERS = {
  page: '描述你想做的修改，例如：换成深色背景',
  deck: '描述整套演示，例如：做一套 12 页的校园创赛路演，科技感'
};

/**
 * 切换 AI 作用域（本页 / 整稿）
 * @param {string} scope page | deck
 */
function setAiScope(scope) {
  const next = scope === 'deck' ? 'deck' : 'page';
  aiState.scope = next;
  $$('#aiScope .ai-scope-btn').forEach(function (btn) {
    const on = btn.dataset.scope === next;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (el.aiInput) el.aiInput.placeholder = AI_PLACEHOLDERS[next];
}

/**
 * 绑定作用域胶囊；切换视图时同步默认值
 */
function bindAiScope() {
  const scope = $('#aiScope');
  if (scope && !scope.dataset.bound) {
    scope.dataset.bound = '1';
    scope.addEventListener('click', function (e) {
      const btn = e.target.closest('.ai-scope-btn');
      if (btn) setAiScope(btn.dataset.scope);
    });
  }
  setAiScope(aiState.scope);
}

/**
 * 当前作用域
 * @returns {string} page | deck
 */
function getAiScope() {
  return aiState.scope === 'deck' ? 'deck' : 'page';
}

/**
 * 读取本地保存的模型配置
 */
function loadAiConfig() {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      aiState.config.baseUrl = data.baseUrl || '';
      aiState.config.key = data.key || '';
      aiState.config.model = data.model || '';
      aiState.config.mode = data.mode === 'api' ? 'api' : 'local';
      aiState.config.webSearch = data.webSearch === true;
    }
  } catch (err) {
    // 配置损坏时忽略，回到内置指令模式
  }
  $('#aiBaseUrl').value = aiState.config.baseUrl;
  $('#aiKey').value = aiState.config.key;
  $('#aiModel').value = aiState.config.model;
}

/**
 * 把当前模型配置写入本地存储
 */
function saveAiConfig() {
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(aiState.config));
  } catch (err) {
    // 忽略存储失败，不影响当前会话
  }
}

/**
 * 读取本机保存的对话记忆与修改记忆
 */
function loadAiMemory() {
  try {
    const chat = JSON.parse(localStorage.getItem(AI_CHAT_KEY) || '[]');
    aiState.history = Array.isArray(chat)
      ? chat.filter(function (m) {
        return m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string';
      }).slice(-AI_CHAT_LIMIT)
      : [];
  } catch (err) {
    aiState.history = [];
  }
  try {
    const memory = JSON.parse(localStorage.getItem(AI_EDIT_MEMORY_KEY) || '[]');
    aiState.editMemory = Array.isArray(memory)
      ? memory.filter(function (m) {
        return m && typeof m.slideId === 'string' && typeof m.request === 'string';
      }).slice(-AI_EDIT_MEMORY_LIMIT)
      : [];
  } catch (err) {
    aiState.editMemory = [];
  }
  updateAiMemoryBadge();
}

/**
 * 保存最近对话到本地
 */
function saveAiChatHistory() {
  try {
    localStorage.setItem(AI_CHAT_KEY, JSON.stringify(aiState.history.slice(-AI_CHAT_LIMIT)));
  } catch (err) {
    // 忽略存储失败
  }
}

/**
 * 保存修改记忆到本地
 */
function saveAiEditMemory() {
  try {
    localStorage.setItem(AI_EDIT_MEMORY_KEY, JSON.stringify(aiState.editMemory.slice(-AI_EDIT_MEMORY_LIMIT)));
  } catch (err) {
    // 忽略存储失败
  }
}

/**
 * 记录一次成功应用的修改，供后续模糊指代参考
 * @param {string} request 用户原始需求
 * @param {string} summary 执行结果
 * @param {object} compiled 编译结果
 */
function recordAiEditMemory(request, summary, compiled) {
  if (!compiled || !compiled.slideId) return;
  const index = state.slides.findIndex(function (s) { return s.id === compiled.slideId; });
  aiState.editMemory.push({
    ts: Date.now(),
    slideId: compiled.slideId,
    page: index + 1,
    mode: compiled.mode || 'patch',
    request: String(request || '').slice(0, 200),
    summary: String(summary || '').slice(0, 300)
  });
  if (aiState.editMemory.length > AI_EDIT_MEMORY_LIMIT) {
    aiState.editMemory = aiState.editMemory.slice(-AI_EDIT_MEMORY_LIMIT);
  }
  saveAiEditMemory();
  updateAiMemoryBadge();
}

/**
 * 生成对话记忆摘要，供模型上下文使用
 * @param {number} limit 条数
 * @returns {Array} 最近对话
 */
function aiRecentConversation(limit) {
  return aiState.history.slice(-limit).map(function (m) {
    return { role: m.role, text: String(m.text || '').slice(0, 300) };
  });
}

/**
 * 生成当前页最近的修改记忆
 * @param {string} slideId 当前页 id
 * @param {number} limit 条数
 * @returns {Array} 最近修改
 */
function aiRecentEditMemory(slideId, limit) {
  return aiState.editMemory
    .filter(function (m) { return m.slideId === slideId; })
    .slice(-limit)
    .map(function (m) {
      return { page: m.page, request: m.request, summary: m.summary };
    });
}

/**
 * 更新右上角记忆数量
 */
function updateAiMemoryBadge() {
  const btn = $('#btnAiMemory');
  if (!btn) return;
  const count = aiState.editMemory.length;
  btn.textContent = count ? '记忆 ' + count : '记忆';
  btn.title = count ? '已记住最近 ' + count + ' 次修改，点击查看' : '暂无修改记忆';
}

/**
 * 是否已具备调用模型的条件
 */
function hasAiApi() {
  const c = aiState.config;
  return c.mode === 'api' && !!(c.baseUrl && c.key && c.model);
}

/**
 * 追加一条对话消息
 * @param {string} role user | assistant
 * @param {string} text 文本
 * @param {boolean} skipHistory 是否跳过对话历史（欢迎语等）
 * @param {object} [meta] 附加信息：undo=true 时显示「撤销上一步」按钮
 */
function pushAiMessage(role, text, skipHistory, meta) {
  const node = document.createElement('div');
  node.className = 'ai-msg ' + (role === 'user' ? 'user' : 'assistant');

  if (role === 'user') {
    const bubble = document.createElement('div');
    bubble.className = 'ai-msg-bubble';
    bubble.innerHTML = esc(text).replace(/\n/g, '<br>');
    node.appendChild(bubble);
  } else {
    const undoBtn = meta && meta.undo
      ? '<button class="ai-undo-btn" data-ai-act="undo" title="撤销上一步修改（Ctrl+Z）">' +
          '<svg class="icon"><use href="#i-undo"/></svg><span>撤销上一步</span>' +
        '</button>'
      : '';
    node.innerHTML =
      '<div class="ai-msg-avatar"><img src="logo-mark.png" alt="" /></div>' +
      '<div class="ai-msg-body">' +
        '<div class="ai-text"></div>' +
        '<div class="ai-msg-actions' + (meta && meta.undo ? ' show' : '') + '">' +
          undoBtn +
          '<button class="ai-mini-btn" data-ai-act="copy" title="复制内容">' +
            '<svg class="icon"><use href="#i-copy"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>';
    node.querySelector('.ai-text').innerHTML = esc(text).replace(/\n/g, '<br>');
  }

  hideAiWelcome();
  el.aiMessages.appendChild(node);
  scrollAiToBottom();
  if (!skipHistory) {
    aiState.history.push({ role: role, text: text });
    if (aiState.history.length > AI_CHAT_LIMIT) {
      aiState.history = aiState.history.slice(-AI_CHAT_LIMIT);
    }
    saveAiChatHistory();
  }
}

/**
 * 收起空状态欢迎区
 */
function hideAiWelcome() {
  if (el.aiWelcome) el.aiWelcome.style.display = 'none';
}

/**
 * 重新显示空状态欢迎区
 */
function showAiWelcome() {
  if (el.aiWelcome) el.aiWelcome.style.display = '';
}

/**
 * 对话滚动到底部
 */
function scrollAiToBottom() {
  if (el.aiScroll) el.aiScroll.scrollTop = el.aiScroll.scrollHeight;
}

/**
 * 显示"正在输入"指示器
 * @returns {HTMLElement} 需要移除的节点
 */
function pushAiTyping() {
  const node = document.createElement('div');
  node.className = 'ai-msg assistant';
  node.innerHTML =
    '<div class="ai-msg-avatar"><img src="logo-mark.png" alt="" /></div>' +
    '<div class="ai-msg-body"><div class="ai-text">' +
      '<span class="ai-typing"><span></span><span></span><span></span></span>' +
    '</div></div>';
  el.aiMessages.appendChild(node);
  scrollAiToBottom();
  return node;
}

/**
 * 复制消息文本到剪贴板
 */
function copyAiText(text, btn) {
  if (!text) return;
  const done = function () {
    btn.classList.add('ok');
    setTimeout(function () { btn.classList.remove('ok'); }, 1200);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(function () {
      toast('复制失败，请手动选择文本', 'warn');
    });
  } else {
    toast('当前环境不支持自动复制', 'warn');
  }
}

/**
 * 取当前生效模型的展示名称：自定义名称 > 内置预设名称 > 模型 ID
 */
function activeModelName() {
  const c = aiState.config;
  if (!c.model) return '';
  if (!modelState.list.length) loadModels();
  // 优先取地址与模型 ID 相同、且密钥一致的记录（自定义名称在此生效）
  const same = modelState.list.filter(function (m) {
    return !m.local && m.model === c.model && m.baseUrl === c.baseUrl;
  });
  const hit = same.find(function (m) { return m.key === c.key; }) || same[0];
  if (hit) return hit.name;
  const preset = AI_MODELS.find(function (m) { return !m.local && m.model === c.model; });
  return preset ? preset.name : c.model;
}

/**
 * 更新模型按钮文案、状态点与底部说明
 * 已选择模型时按钮显示所选模型名称，未选择时显示"模型选择"
 */
function updateAiModelLabel() {
  const live = hasAiApi();
  const dot = $('#aiModelDot');
  const label = $('#aiModelLabel');
  const btn = $('#btnAiModel');
  const note = $('#aiFootnote');
  // 只要选中了具体模型（api 模式）就显示其名称，状态点单独表示是否已就绪
  const name = aiState.config.mode === 'api' ? activeModelName() : '';

  if (dot) dot.classList.toggle('live', live);
  if (label) label.textContent = name || '模型选择';
  if (btn) btn.title = name ? name + ' · 点击切换模型' : '选择模型';
  if (note) {
    note.textContent = live
      ? '当前模型：' + (name || aiState.config.model) + ' · 生成内容请核实'
      : '未接入模型 · 使用内置指令';
  }
}

/**
 * 渲染待发送附件列表
 */
function renderAiAttachments() {
  const list = $('#aiAttachList');
  if (!list) return;
  list.innerHTML = shared.aiAttachments.map(function (a, index) {
    return '<div class="ai-attach">' +
      (a.type === 'image'
        ? '<img src="' + a.src + '" alt="" />'
        : '<svg class="icon"><use href="#i-file"/></svg>') +
      '<span class="ai-attach-name">' + esc(a.name) + '</span>' +
      '<button class="ai-attach-del" data-attach-index="' + index + '" title="移除">×</button>' +
      '</div>';
  }).join('');
}

/**
 * 读取本地文件为附件（图片或文本）
 */
function readAiAttachment(file) {
  if (!file) return;
  if (/^image\//.test(file.type)) {
    const reader = new FileReader();
    reader.onload = function () {
      const src = String(reader.result);
      const image = new Image();
      image.onload = function () {
        shared.aiAttachments.push({
          type: 'image',
          name: file.name,
          src: src,
          width: image.naturalWidth || 0,
          height: image.naturalHeight || 0
        });
        renderAiAttachments();
        updateAiSendState();
      };
      image.onerror = function () {
        shared.aiAttachments.push({ type: 'image', name: file.name, src: src, width: 0, height: 0 });
        renderAiAttachments();
        updateAiSendState();
      };
      image.src = src;
    };
    reader.readAsDataURL(file);
    return;
  }
  if (/\.(txt|md|json|csv|log)$/i.test(file.name) || /^text\//.test(file.type)) {
    const reader = new FileReader();
    reader.onload = function () {
      shared.aiAttachments.push({
        type: 'text',
        name: file.name,
        content: String(reader.result).slice(0, 4000)
      });
      renderAiAttachments();
      updateAiSendState();
    };
    reader.readAsText(file);
    return;
  }
  toast('暂不支持该文件类型', 'warn');
}

/**
 * 渲染模型选择弹窗列表
 */
function renderModelPop() {
  const list = $('#aiModelList');
  if (!list) return;
  const cfg = aiState.config;
  let activeId = 'local';
  if (cfg.mode === 'api') {
    const match = AI_MODELS.find(function (m) {
      return m.model === cfg.model && m.baseUrl === cfg.baseUrl;
    });
    activeId = match ? match.id : '';
  }
  list.innerHTML = AI_MODELS.map(function (m) {
    const active = m.id === activeId;
    const icon = m.local
      ? '<span class="ai-model-item-icon"><svg class="icon"><use href="#i-sparkle"/></svg></span>'
      : m.brand
        ? '<span class="ai-model-item-icon"><svg class="icon icon-fill brand-mark"><use href="#i-brand-' + m.brand + '"/></svg></span>'
        : '<span class="ai-model-item-icon">' + esc(m.name.charAt(0)) + '</span>';
    return '<button class="ai-model-item' + (active ? ' on' : '') + '" data-model-id="' + m.id + '">' +
      icon +
      '<span class="ai-model-item-main">' +
        '<span class="ai-model-item-name">' + esc(m.name) + '</span>' +
        '<span class="ai-model-item-desc">' + esc(m.desc) + '</span>' +
      '</span>' +
      (active ? '<svg class="icon ai-model-check"><use href="#i-check"/></svg>' : '') +
    '</button>';
  }).join('');
}

/**
 * 选择某个模型预设
 */
function selectModel(id) {
  const preset = AI_MODELS.find(function (m) { return m.id === id; });
  if (!preset) return;

  if (preset.local) {
    aiState.config.mode = 'local';
    aiState.config.webSearch = false;
    persistAiConfig();
    pushAiMessage('assistant', '已切换为内置指令模式，可以直接执行编辑操作。');
    return;
  }

  aiState.config.mode = 'api';
  aiState.config.baseUrl = preset.baseUrl;
  aiState.config.model = preset.model;
  aiState.config.webSearch = !!preset.webSearch;
  persistAiConfig();

  if (!aiState.config.key) {
    pushAiMessage('assistant', '已选择 ' + preset.name + '，请先在模型设置中填写 API Key。');
    openSettingsPage('model');
  } else {
    pushAiMessage('assistant', '已切换到 ' + preset.name + '。');
  }
}

/**
 * 同步发送按钮的可用状态
 */
function updateAiSendState() {
  const btn = $('#btnAiSend');
  if (!btn) return;
  btn.disabled = aiState.busy || (!el.aiInput.value.trim() && shared.aiAttachments.length === 0);
}

/**
 * 清空对话，回到欢迎状态
 */
function resetAiChat() {
  aiState.history = [];
  saveAiChatHistory();
  el.aiMessages.innerHTML = '';
  showAiWelcome();
  scrollAiToBottom();
}

/**
 * 发送一条消息：优先执行内置指令，其次调用模型
 */
function sendAiMessage(raw) {
  const text = String(raw || '').trim();
  const attachments = shared.aiAttachments.slice();
  if ((!text && !attachments.length) || aiState.busy) return;

  // 清空待发送附件
  shared.aiAttachments = [];
  renderAiAttachments();
  updateAiSendState();

  const images = attachments.filter(function (a) { return a.type === 'image'; });
  const texts = attachments.filter(function (a) { return a.type === 'text'; });
  const useAi = hasAiApi();

  // 文本附件作为模型上下文
  if (texts.length) {
    aiState.pendingContext = texts.map(function (a) {
      return '【' + a.name + '】\n' + a.content;
    }).join('\n\n');
  } else {
    aiState.pendingContext = '';
  }

  // 图片附件：接入模型时交给 Agent 决定放置位置；未接入模型时保持直接插入
  if (images.length && useAi) {
    aiState.pendingImages = images.map(function (a, index) {
      return {
        id: 'att_' + (index + 1),
        name: a.name,
        src: a.src,
        width: a.width || 0,
        height: a.height || 0
      };
    });
  } else {
    aiState.pendingImages = [];
    images.forEach(function (a) { addImageFromSrc(a.src); });
  }

  let display = text;
  if (attachments.length) {
    const names = attachments.map(function (a) { return a.name; }).join('、');
    display = (text ? text + '\n' : '') + '[附件] ' + names;
  }
  pushAiMessage('user', display);

  // 只上传附件、没有指令时的反馈
  if (!text) {
    if (images.length && useAi) {
      setTimeout(function () {
        sendToAiOrPipeline('请把上传的图片放到当前页合适的位置，保持比例，不要遮挡文字。');
      }, 160);
      return;
    }
    setTimeout(function () {
      if (images.length) {
        pushAiMessage('assistant', '已把 ' + images.length + ' 张图片插入当前页，可以拖动调整位置。接入模型后，我可以自动放置和调整图片。');
      } else if (texts.length && !useAi) {
        pushAiMessage('assistant', '已读取 ' + texts.length + ' 个文件。内置指令模式无法解析文件内容，接入模型后可以基于文件内容回答。');
      } else if (texts.length) {
        sendToAiOrPipeline('');
      }
    }, 200);
    return;
  }

  // 有图片附件且已接入模型时，优先交给 Agent 放置/修改，避免被内置指令抢走
  if (useAi && images.length) {
    sendToAiOrPipeline(text);
    return;
  }

  // 未接入模型时图片已经直接插入，给出明确反馈
  if (!useAi && images.length) {
    setTimeout(function () {
      pushAiMessage('assistant',
        '已把 ' + images.length + ' 张图片插入当前页。接入模型后，我可以按你的描述自动放置、替换和调整图片风格。');
    }, 160);
    return;
  }

  // 内置指令同步执行，保证全屏等需要用户手势的 API 仍然有效
  const reply = runLocalCommand(text);
  if (reply) {
    setTimeout(function () { pushAiMessage('assistant', reply); }, 160);
    return;
  }
  if (useAi) {
    sendToAiOrPipeline(text);
    return;
  }
  setTimeout(function () {
    pushAiMessage('assistant',
      '这条我还没有对应的操作。可以试试：新增一页、换成深色背景、插入一个标题、删除选中、开始演示、导出 PNG。\n\n点击输入框下方的「模型选择」接入模型后，我还能回答更自由的问题。');
  }, 160);
}

/**
 * 统一走精细编排入口
 * @param {string} text 用户指令
 */
function sendToAiOrPipeline(text) {
  // 动态导入，避免 chat ↔ loop 的静态循环依赖
  import('./loop.js').then(function (mod) {
    mod.runAiPipeline(text);
  }).catch(function (err) {
    toast('Agent 模块加载失败：' + (err && err.message ? err.message : '未知错误'), 'warn');
  });
}

export { AI_CONFIG_KEY, AI_CHAT_KEY, AI_EDIT_MEMORY_KEY, AI_CHAT_LIMIT, AI_EDIT_MEMORY_LIMIT, AI_MODELS, AI_PLACEHOLDERS, aiState, loadAiConfig, saveAiConfig, loadAiMemory, saveAiChatHistory, saveAiEditMemory, recordAiEditMemory, aiRecentConversation, aiRecentEditMemory, updateAiMemoryBadge, hasAiApi, pushAiMessage, hideAiWelcome, showAiWelcome, scrollAiToBottom, pushAiTyping, copyAiText, activeModelName, updateAiModelLabel, renderAiAttachments, readAiAttachment, renderModelPop, selectModel, updateAiSendState, resetAiChat, sendAiMessage, sendToAiOrPipeline, setAiScope, bindAiScope, getAiScope };
