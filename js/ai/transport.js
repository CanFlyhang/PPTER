/* ============================================================
 * Agent 工具表、模型传输（SSE / JSON）、输出预算
 * 模块：js/ai/transport.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiState } from './chat.js';
import { isTruncatedJson, readApiError } from './legacy-actions.js';

/* ============================================================
 * AI 群链：总控动态调度 需求分析 / 目标解析 / 方案评审 / 编译 / 校验 / 修复 / 问答
 * ============================================================ */
/** 总控 Agent 可调用的动作（白名单） */
const AI_AGENT_TOOLS = {
  intent: { name: '需求分析', desc: '理解目标、范围与约束', from: '用户需求 / 对话记忆' },
  resolve: { name: '目标解析', desc: '把模糊指代解析为具体元素', from: '需求分析' },
  audit: { name: '视觉审计', desc: '提取当前页的视觉结构、密度与留白', from: '当前页 / 设计规范' },
  restyle: { name: '美化排版', desc: '保留原设计，只精修样式与间距', from: '视觉审计 / 当前页' },
  content: { name: '文本 Agent', desc: '生成标题、正文与信息层级', from: '需求分析 / 设计规范' },
  assets: { name: '素材 Agent', desc: '选择上传图片或搜索图片素材', from: '需求分析 / 内容块' },
  layout: { name: '排版 Agent', desc: '把内容块与素材排成页面布局', from: '内容块 / 素材 / 设计规范' },
  plan: { name: '内容与版式', desc: '生成整页方案或局部修改动作', from: '需求分析 / 目标解析' },
  review: { name: '方案评审', desc: '检查方案是否真正满足需求与约束', from: '需求分析 / 目标解析 / 内容与版式' },
  compile: { name: '动作编译', desc: '把方案转为编辑器可执行动作', from: '方案评审' },
  validate: { name: '代码校验', desc: '检查边界、重叠、对比度与目标', from: '动作编译' },
  repair: { name: '方案修复', desc: '根据评审或校验错误重写方案', from: '方案评审 / 代码校验' },
  answer: { name: '回答问题', desc: '纯问答，不改页面', from: '需求分析' },
  finish: { name: '应用并结束', desc: '应用修改并停止流程', from: '方案评审 / 代码校验' }
};

/** 单次任务最多执行多少个动作，防止总控陷入死循环 */
const AI_AGENT_MAX_STEPS = 22;

/** 每个动作的最大尝试次数 */
const AI_AGENT_TOOL_LIMITS = {
  intent: 1, resolve: 1, audit: 1, restyle: 2,
  content: 2, assets: 2, layout: 2,
  plan: 2, review: 3, compile: 4, validate: 4, repair: 3, answer: 1, finish: 2
};

/** 编译阶段本地自动修复的最大轮数（不消耗模型调用） */
const AI_LOCAL_REPAIR_LIMIT = 20;

/**
 * 解析模型返回的任意 JSON 对象（保留全部字段）
 * @param {string} raw 模型原始输出
 * @returns {object|Array|null} 解析结果
 */
function parseRawJson(raw) {
  if (!raw) return null;
  let text = String(raw).trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const tryParse = function (str) {
    try { return JSON.parse(str); } catch (err) { return null; }
  };
  let data = tryParse(text);
  if (!data) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) data = tryParse(text.slice(start, end + 1));
  }
  return data;
}

/**
 * 计算当前模型单次最大输出 tokens
 * @returns {number} token 上限
 */
function aiMaxOutput() {
  const cfg = aiState.config;
  return /deepseek/i.test(cfg.model || '') || /deepseek/i.test(cfg.baseUrl || '') ? 8000 : 4000;
}

/**
 * 读取 OpenAI 兼容的 SSE 流
 * @param {Response} res fetch 响应
 * @param {Function} onDelta 增量回调
 * @returns {Promise<string>} 完整正文
 */
async function aiReadSse(res, onDelta) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';

  /**
   * 处理单条 SSE data
   * @param {string} payload data 内容
   */
  function handle(payload) {
    if (!payload || payload === '[DONE]') return;
    let data = null;
    try {
      data = JSON.parse(payload);
    } catch (err) {
      return;
    }
    const choice = data && data.choices && data.choices[0];
    const delta = choice && choice.delta ? choice.delta : null;
    if (!delta) return;
    const reasonDelta = typeof delta.reasoning_content === 'string' ? delta.reasoning_content
      : typeof delta.reasoning === 'string' ? delta.reasoning : '';
    const contentDelta = typeof delta.content === 'string' ? delta.content : '';
    if (reasonDelta) reasoning += reasonDelta;
    if (contentDelta) content += contentDelta;
    if (reasonDelta || contentDelta) {
      onDelta({
        content: content,
        reasoning: reasoning,
        contentDelta: contentDelta,
        reasoningDelta: reasonDelta
      });
    }
  }

  while (true) {
    const step = await reader.read();
    if (step.done) break;
    buffer += decoder.decode(step.value, { stream: true });
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      if (line.indexOf('data:') === 0) handle(line.slice(5).trim());
      index = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail.indexOf('data:') === 0) handle(tail.slice(5).trim());
  return content;
}

/**
 * 精细编排的一次结构化模型调用
 * @param {object} options system / user / maxTokens / temperature / timeout / webSearch / onDelta
 * @returns {Promise<{data:object|Array, raw:string}>} 解析结果
 */
async function aiPipelineCall(options) {
  const cfg = aiState.config;
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = options.timeout || 60000;
  const timer = setTimeout(function () { controller.abort(); }, timeout);
  const streamEnabled = typeof options.onDelta === 'function';
  const maxTokens = options.maxTokens || 1600;

  /**
   * 构建请求体
   * @param {boolean} stream 是否流式
   * @returns {object} 请求体
   */
  function buildBody(stream) {
    const body = {
      model: cfg.model,
      messages: [
        { role: 'system', content: options.system },
        { role: 'user', content: options.user }
      ],
      temperature: options.temperature == null ? 0.3 : options.temperature,
      max_tokens: maxTokens,
      stream: stream
    };
    if (options.webSearch && cfg.webSearch) body.tools = [{ type: 'deepseek_web_search' }];
    return body;
  }

  /**
   * 发起一次补全请求
   * @param {boolean} stream 是否流式
   * @returns {Promise<Response>} 响应
   */
  function request(stream) {
    return fetch(base + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + cfg.key
      },
      signal: controller.signal,
      body: JSON.stringify(buildBody(stream))
    });
  }

  try {
    let res = await request(streamEnabled);
    // 部分服务不支持流式或联网工具与流式组合，回退一次普通请求
    if (!res.ok && streamEnabled && (res.status === 400 || res.status === 422)) {
      res = await request(false);
    }
    if (!res.ok) {
      const detail = await readApiError(res);
      throw new Error('HTTP ' + res.status + (detail ? '：' + detail : ''));
    }
    const contentType = String(res.headers.get('content-type') || '');
    let content = '';
    if (streamEnabled && res.body && /text\/event-stream/i.test(contentType)) {
      content = await aiReadSse(res, options.onDelta);
    } else {
      const data = await res.json();
      content = data && data.choices && data.choices[0] && data.choices[0].message
        ? String(data.choices[0].message.content || '') : '';
      if (streamEnabled && content) {
        options.onDelta({ content: content, reasoning: '', contentDelta: content, reasoningDelta: '' });
      }
    }
    if (!content.trim()) throw new Error('模型没有返回内容');
    const parsed = parseRawJson(content);
    if (!parsed) {
      if (isTruncatedJson(content)) {
        throw new Error('输出在中途被截断（达到 ' + maxTokens + ' tokens），请减少元素或文字量');
      }
      throw new Error('模型没有返回有效 JSON');
    }
    return { data: parsed, raw: content };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('请求超时（' + Math.round(timeout / 1000) + ' 秒），请稍后重试');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 精细编排的纯文本模型调用（用于问答）
 * @param {object} options system / user / maxTokens / timeout / onDelta
 * @returns {Promise<string>} 模型回答
 */
async function aiPipelineTextCall(options) {
  const cfg = aiState.config;
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = options.timeout || 60000;
  const timer = setTimeout(function () { controller.abort(); }, timeout);
  const streamEnabled = typeof options.onDelta === 'function';
  const maxTokens = options.maxTokens || 1200;

  /**
   * 构建请求体
   * @param {boolean} stream 是否流式
   * @returns {object} 请求体
   */
  function buildBody(stream) {
    return {
      model: cfg.model,
      messages: [
        { role: 'system', content: options.system },
        { role: 'user', content: options.user }
      ],
      temperature: options.temperature == null ? 0.4 : options.temperature,
      max_tokens: maxTokens,
      stream: stream
    };
  }

  /**
   * 发起一次补全请求
   * @param {boolean} stream 是否流式
   * @returns {Promise<Response>} 响应
   */
  function request(stream) {
    return fetch(base + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + cfg.key
      },
      signal: controller.signal,
      body: JSON.stringify(buildBody(stream))
    });
  }

  try {
    let res = await request(streamEnabled);
    if (!res.ok && streamEnabled && (res.status === 400 || res.status === 422)) {
      res = await request(false);
    }
    if (!res.ok) {
      const detail = await readApiError(res);
      throw new Error('HTTP ' + res.status + (detail ? '：' + detail : ''));
    }
    const contentType = String(res.headers.get('content-type') || '');
    let content = '';
    if (streamEnabled && res.body && /text\/event-stream/i.test(contentType)) {
      content = await aiReadSse(res, options.onDelta);
    } else {
      const data = await res.json();
      content = data && data.choices && data.choices[0] && data.choices[0].message
        ? String(data.choices[0].message.content || '') : '';
      if (streamEnabled && content) {
        options.onDelta({ content: content, reasoning: '', contentDelta: content, reasoningDelta: '' });
      }
    }
    if (!content.trim()) throw new Error('模型没有返回内容');
    return content.trim();
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('请求超时（' + Math.round(timeout / 1000) + ' 秒），请稍后重试');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export { AI_AGENT_TOOLS, AI_AGENT_MAX_STEPS, AI_AGENT_TOOL_LIMITS, AI_LOCAL_REPAIR_LIMIT, parseRawJson, aiMaxOutput, aiReadSse, aiPipelineCall, aiPipelineTextCall };
