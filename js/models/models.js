/* ============================================================
 * 模型列表、配置导入导出与连通性测试
 * 模块：js/models/models.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { AI_MODELS, aiState, hasAiApi } from '../ai/chat.js';
import { describeFetchError, readApiError } from '../ai/legacy-actions.js';
import { $ } from '../core/dom.js';
import { esc, toast } from '../core/utils.js';
import { openModelForm } from './model-form.js';
import { persistAiConfig } from '../settings/panel.js';

/* ---------- 模型管理 ---------- */
const MODELS_KEY = 'ppter.models';

/** 常见服务商预设（添加模型时快速填写地址） */
const MODEL_PROVIDERS = [
  { key: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', initial: 'D', brand: 'deepseek' },
  { key: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', initial: 'O', brand: 'openai' },
  { key: 'moonshot', name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', initial: 'K', brand: 'kimi' },
  { key: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', initial: 'Z', brand: 'zhipu' },
  { key: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', initial: 'S', brand: 'siliconflow' },
  { key: 'volc', name: '火山引擎', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', initial: '火', brand: 'volc' },
  { key: 'aliyun', name: '阿里云', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', initial: '阿', brand: 'aliyun' },
  { key: 'tencent', name: '腾讯云', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', initial: '腾', brand: 'tencent' }
];

/**
 * 根据请求地址解析品牌标识 key
 * @param {string} baseUrl 模型请求地址
 * @returns {string} 品牌 key，未匹配时返回空字符串
 */
function brandKeyFor(baseUrl) {
  if (!baseUrl) return '';
  const hit = MODEL_PROVIDERS.find(function (p) { return baseUrl.indexOf(p.baseUrl) === 0; });
  return hit ? hit.brand : '';
}

const modelState = { list: [], editId: null, fromProvider: null };

/**
 * 读取模型清单（内置预设 + 自定义模型）
 */
function loadModels() {
  let saved = [];
  try {
    const raw = localStorage.getItem(MODELS_KEY);
    if (raw) saved = JSON.parse(raw) || [];
  } catch (err) {
    saved = [];
  }
  const builtins = AI_MODELS.filter(function (m) { return !m.local; }).map(function (m) {
    const record = saved.find(function (s) { return s.id === 'builtin_' + m.id; });
    return {
      id: 'builtin_' + m.id,
      name: m.name,
      vendor: 'PPTER',
      brand: m.brand || brandKeyFor(m.baseUrl),
      baseUrl: m.baseUrl,
      model: m.model,
      key: record ? record.key || '' : '',
      enabled: record ? record.enabled !== false : true,
      webSearch: record && record.webSearch != null ? !!record.webSearch : !!m.webSearch,
      builtin: true
    };
  });
  const customs = saved.filter(function (s) { return s.builtin === false; });
  modelState.list = [{ id: 'local', name: '内置指令', vendor: 'PPTER', local: true, builtin: true, enabled: true }]
    .concat(builtins, customs);
}

/**
 * 保存模型清单到本地（不含内置指令）
 */
function saveModels() {
  try {
    localStorage.setItem(MODELS_KEY, JSON.stringify(
      modelState.list.filter(function (m) { return !m.local; })
    ));
  } catch (err) {
    // 忽略存储失败
  }
}

/**
 * 应用 JSON 配置中的模型清单与 AI 配置
 * @param {object} data 配置对象
 * @returns {boolean} 是否至少应用了一项
 */
function applyConfigData(data) {
  if (!data || typeof data !== 'object') return false;
  let applied = false;

  if (Array.isArray(data.models) && data.models.length) {
    const records = data.models.map(function (m) {
      if (!m || typeof m !== 'object') return null;
      const id = String(m.id || '').trim();
      const baseUrl = String(m.baseUrl || '').trim().replace(/\/+$/, '');
      const model = String(m.model || '').trim();
      if (!id || !baseUrl || !model) return null;
      return {
        id: id,
        name: String(m.name || model),
        vendor: String(m.vendor || '自定义'),
        brand: String(m.brand || ''),
        baseUrl: baseUrl,
        model: model,
        key: String(m.key || ''),
        enabled: m.enabled !== false,
        webSearch: m.webSearch === true,
        builtin: m.builtin === true || id.indexOf('builtin_') === 0
      };
    }).filter(function (m) { return !!m; });
    if (records.length) {
      try {
        localStorage.setItem(MODELS_KEY, JSON.stringify(records));
        loadModels();
        renderModelList();
        applied = true;
      } catch (err) {
        // 忽略存储失败
      }
    }
  }

  const ai = data.ai && typeof data.ai === 'object' ? data.ai : null;
  if (ai) {
    const baseUrl = String(ai.baseUrl || '').trim().replace(/\/+$/, '');
    const model = String(ai.model || '').trim();
    const key = String(ai.key || '').trim();
    if (baseUrl && model && key) {
      aiState.config.baseUrl = baseUrl;
      aiState.config.model = model;
      aiState.config.key = key;
      aiState.config.mode = ai.mode === 'local' ? 'local' : 'api';
      aiState.config.webSearch = ai.webSearch === true;
      persistAiConfig();
      applied = true;
    }
  }
  return applied;
}

/**
 * 导出当前模型与 AI 配置为 JSON 文件（包含 API Key）
 */
function exportConfigFile() {
  const data = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ai: {
      mode: aiState.config.mode,
      baseUrl: aiState.config.baseUrl,
      model: aiState.config.model,
      key: aiState.config.key,
      webSearch: !!aiState.config.webSearch
    },
    models: modelState.list.filter(function (m) { return !m.local; })
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ppter.config.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  toast('配置已导出（包含 API Key，请妥善保管）');
}

/**
 * 导入用户选择的 JSON 配置文件
 * @param {File} file 配置文件
 */
function importConfigFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function () {
    try {
      const data = JSON.parse(String(reader.result || '{}'));
      if (!applyConfigData(data)) {
        toast('配置文件中没有可用的 AI 配置或模型', 'warn');
        return;
      }
      toast('配置已导入');
    } catch (err) {
      toast('配置文件解析失败：' + err.message, 'warn');
    }
  };
  reader.readAsText(file, 'utf-8');
}

/**
 * 判断配置数据中是否包含可用的密钥信息
 * @param {object} data 配置对象
 * @returns {boolean} 是否存在可用配置
 */
function configDataHasKey(data) {
  if (!data || typeof data !== 'object') return false;
  const ai = data.ai;
  if (ai && ai.baseUrl && ai.model && ai.key) return true;
  return Array.isArray(data.models) && data.models.some(function (m) {
    return m && m.baseUrl && m.model && m.key;
  });
}

/**
 * 读取项目根目录的 ppter.config.json
 * @param {boolean} auto 自动模式：浏览器已有可用 API 配置或文件无密钥时跳过
 * @returns {Promise<boolean>} 是否成功应用
 */
async function loadConfigFromUrl(auto) {
  try {
    const res = await fetch('ppter.config.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (auto && (hasAiApi() || !configDataHasKey(data))) return false;
    const applied = applyConfigData(data);
    if (!applied && !auto) toast('配置文件中没有可用的 AI 配置或模型', 'warn');
    return applied;
  } catch (err) {
    if (!auto) {
      toast('读取失败：请通过本地服务器打开页面，并把 ppter.config.json 放在项目根目录', 'warn');
    } else if (!hasAiApi()) {
      // 自动读取失败不再静默：没有本地配置时提示用户手动接入
      toast('未找到 ppter.config.json，可在「模型选择」里手动填写 API Key', 'warn');
    }
    return false;
  }
}

/**
 * 显示模型连接测试状态
 * @param {string} kind ok | error | pending | 空字符串（隐藏）
 * @param {string} text 提示文案
 */
function showModelTestStatus(kind, text) {
  const node = $('#modelTestStatus');
  if (!node) return;
  if (!kind || !text) {
    node.hidden = true;
    node.textContent = '';
    node.className = 'model-test-status';
    return;
  }
  node.hidden = false;
  node.className = 'model-test-status ' + kind;
  node.textContent = text;
}

/**
 * 使用当前表单参数发起一次最小请求，验证地址、模型 ID 与密钥
 */
async function testModelConnection() {
  const baseUrl = $('#modelBaseUrlInput').value.trim().replace(/\/+$/, '');
  const modelId = $('#modelIdInput').value.trim();
  const key = $('#modelKeyInput').value.trim();
  if (!baseUrl || !modelId || !key) {
    showModelTestStatus('error', '请先填写请求地址、模型 ID 与 API Key');
    return;
  }
  const btn = $('#modelTestBtn');
  btn.disabled = true;
  showModelTestStatus('pending', '正在连接模型…');
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 20000);
  try {
    const payload = {
      model: modelId,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 16,
      temperature: 0,
      stream: false
    };
    if ($('#modelWebSearch').checked) payload.tools = [{ type: 'deepseek_web_search' }];
    const res = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key
      },
      signal: controller.signal,
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const detail = await readApiError(res);
      const hint = res.status === 401 ? 'API Key 无效或无权限'
        : res.status === 404 ? '接口地址或模型 ID 不存在'
          : res.status === 429 ? '请求过于频繁或额度不足'
            : '请核对接口地址与模型 ID';
      showModelTestStatus('error', '连接失败（HTTP ' + res.status + '）：' + (detail || hint));
      return;
    }
    const data = await res.json();
    if (data && Array.isArray(data.choices)) {
      showModelTestStatus('ok', '连接成功，模型可用');
    } else {
      showModelTestStatus('error', '接口返回格式异常，请确认是否兼容 OpenAI Chat Completions');
    }
  } catch (err) {
    showModelTestStatus('error', '连接失败：' + describeFetchError(err, 20));
  } finally {
    clearTimeout(timer);
    btn.disabled = false;
  }
}

/**
 * 判断某个模型是否为当前使用中
 */
function isModelActive(m) {
  const c = aiState.config;
  if (m.local) return c.mode !== 'api';
  return c.mode === 'api' && c.model === m.model && c.baseUrl === m.baseUrl &&
    !!m.key && m.key === c.key && !!m.webSearch === !!c.webSearch;
}

/**
 * 根据请求地址推断服务商名称
 */
function vendorNameFor(baseUrl) {
  const hit = MODEL_PROVIDERS.find(function (p) { return baseUrl.indexOf(p.baseUrl) === 0; });
  return hit ? hit.name : '自定义';
}

/**
 * 生成模型列表单行 HTML
 */
function modelRowHtml(m) {
  const active = isModelActive(m);
  const off = !m.local && m.enabled === false;
  const brand = m.local ? '' : (m.brand || brandKeyFor(m.baseUrl));
  const logo = m.local
    ? '<span class="model-logo"><svg class="icon"><use href="#i-sparkle"/></svg></span>'
    : brand
      ? '<span class="model-logo"><svg class="icon icon-fill brand-mark"><use href="#i-brand-' + brand + '"/></svg></span>'
      : '<span class="model-logo">' + esc(m.builtin ? m.name.charAt(0) : (m.vendor === '自定义' ? '自' : m.vendor.charAt(0))) + '</span>';

  let ops = active
    ? '<span class="model-active">使用中</span>'
    : '<button class="model-use" data-use="' + m.id + '">使用</button>';

  if (!m.builtin) {
    ops += '<button class="model-icon-btn" data-edit="' + m.id + '" title="编辑"><svg class="icon"><use href="#i-edit"/></svg></button>' +
      '<button class="model-icon-btn danger" data-del="' + m.id + '" title="删除"><svg class="icon"><use href="#i-trash"/></svg></button>' +
      '<label class="switch sm"><input type="checkbox" data-enable="' + m.id + '"' + (m.enabled !== false ? ' checked' : '') + ' /><span class="track"></span></label>';
  } else if (!m.local) {
    ops += '<button class="model-icon-btn" data-edit="' + m.id + '" title="配置密钥"><svg class="icon"><use href="#i-edit"/></svg></button>';
  }

  return '<div class="model-row' + (off ? ' off' : '') + '">' +
    '<div class="model-cell-name">' + logo + '<span>' + esc(m.name) + '</span>' +
      (m.webSearch ? '<span class="model-badge-web">联网</span>' : '') +
    '</div>' +
    '<span class="model-vendor">' + esc(m.vendor) + '</span>' +
    '<div class="model-op">' + ops + '</div>' +
    '</div>';
}

/**
 * 渲染内置与自定义模型列表
 */
function renderModelList() {
  const builtinBox = $('#modelBuiltinList');
  const customBox = $('#modelCustomList');
  if (!builtinBox || !customBox) return;
  builtinBox.innerHTML = modelState.list
    .filter(function (m) { return m.builtin; })
    .map(modelRowHtml).join('');
  const customs = modelState.list.filter(function (m) { return !m.builtin; });
  customBox.innerHTML = customs.length
    ? customs.map(modelRowHtml).join('')
    : '<div class="model-empty">还没有自定义模型，点击上方「添加模型」添加。</div>';
}

/**
 * 切换使用指定模型
 */
function useModel(id) {
  const m = modelState.list.find(function (x) { return x.id === id; });
  if (!m) return;
  if (m.local) {
    aiState.config.mode = 'local';
    persistAiConfig();
    toast('已切换为内置指令模式');
    return;
  }
  if (m.enabled === false) {
    toast('该模型已停用，请先开启开关');
    return;
  }
  if (!m.key) {
    openModelForm(m);
    toast('请先填写该模型的 API Key');
    return;
  }
  aiState.config.mode = 'api';
  aiState.config.baseUrl = m.baseUrl;
  aiState.config.model = m.model;
  aiState.config.key = m.key;
  aiState.config.webSearch = !!m.webSearch;
  persistAiConfig();
  toast('已切换到 ' + m.name + (m.webSearch ? '（联网工具已开启）' : ''));
}

export { MODELS_KEY, MODEL_PROVIDERS, brandKeyFor, modelState, loadModels, saveModels, applyConfigData, exportConfigFile, importConfigFile, configDataHasKey, loadConfigFromUrl, showModelTestStatus, testModelConnection, isModelActive, vendorNameFor, modelRowHtml, renderModelList, useModel };
