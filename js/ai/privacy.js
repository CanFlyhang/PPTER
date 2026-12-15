/* ============================================================
 * AI 发送范围摘要：描述这次请求发了什么、没发什么
 * 模块：js/ai/privacy.js（2.0-M0 新增，契约见 docs/SCHEMA-V2.md §5）
 *
 * 约束（AC-M0-07 / AC-M0-09）：
 * - 纯函数：不读 DOM、不读 state、不读 localStorage、不写 console；
 * - 入参白名单：只接受 {baseUrl, model, scope, context}，绝不接收、也不返回 apiKey；
 * - 只统计调用方已经构建好的 context，不额外收集用户数据。
 * ============================================================ */

/** 作用域展示名 */
const SCOPE_LABELS = {
  full_page: '当前页',
  page: '当前页',
  local: '当前页',
  restyle: '当前页视觉',
  none: '仅提问',
  pages: '选中页',
  deck: '整稿'
};

/**
 * 从 baseUrl 解析主机名；解析失败不回显完整地址
 * @param {string} baseUrl 接口地址
 * @returns {string} 主机名或「自定义地址」
 */
function resolveHost(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return '自定义地址';
  try {
    const parsed = new URL(raw);
    return parsed.hostname || '自定义地址';
  } catch (err) {
    return '自定义地址';
  }
}

/**
 * 统计文本元素字数
 * @param {Array} elements 元素列表
 * @returns {number} 字符数
 */
function countTextChars(elements) {
  let total = 0;
  elements.forEach(function (item) {
    if (!item || item.type !== 'text') return;
    total += Array.from(String(item.text || '')).length;
  });
  return total;
}

/**
 * 生成发送范围摘要
 * @param {{baseUrl?:string, model?:string, scope?:string, context?:object}} input 请求元数据
 * @returns {{model:string, host:string, scope:string, sends:Array, excluded:string[], line:string}} 摘要
 */
function describeAiPayload(input) {
  const src = input && typeof input === 'object' ? input : {};
  const model = String(src.model || '').slice(0, 80);
  const host = resolveHost(src.baseUrl);
  const scope = SCOPE_LABELS[src.scope] ? src.scope : 'full_page';
  const context = src.context && typeof src.context === 'object' ? src.context : {};
  const elements = Array.isArray(context.elements) ? context.elements : [];
  const attachments = Array.isArray(context.attachments) ? context.attachments : [];
  const textChars = countTextChars(elements);

  // 整稿口径：页数、总元素、大纲字数（字段只追加，不破坏 M0 结构）
  if (scope === 'deck') {
    const outlineItems = context.outline && Array.isArray(context.outline.items) ? context.outline.items : [];
    const pages = outlineItems.length || (Array.isArray(context.slides) ? context.slides.length : 0);
    const totalElements = Array.isArray(context.slides)
      ? context.slides.reduce(function (sum, slide) {
        return sum + (slide && Array.isArray(slide.elements) ? slide.elements.length : 0);
      }, 0)
      : elements.length;
    const outlineChars = outlineItems.reduce(function (sum, item) {
      const title = Array.from(String(item && item.title || '')).length;
      const points = (Array.isArray(item && item.points) ? item.points : []).reduce(function (acc, point) {
        return acc + Array.from(String(point || '')).length;
      }, 0);
      return sum + title + points;
    }, 0);
    const sends = [{
      key: 'deckOutline',
      label: '整稿大纲',
      detail: pages + ' 页 / ' + outlineChars + ' 字'
    }, {
      key: 'elementsTotal',
      label: '页面结构',
      detail: totalElements + ' 个元素'
    }];
    if (attachments.length) {
      sends.push({
        key: 'attachmentMeta',
        label: '图片元数据',
        detail: attachments.length + ' 张（仅名称与宽高）'
      });
    }
    const deckParts = ['发送至 ' + host, '整稿 ' + pages + ' 页', '大纲 ' + outlineChars + ' 字'];
    if (attachments.length) deckParts.push('图片元数据 ' + attachments.length + ' 张');
    deckParts.push('不含图片像素');
    return {
      model: model,
      host: host,
      scope: scope,
      sends: sends,
      excluded: ['API Key', '图片像素', '其他文档'],
      line: deckParts.join(' · ')
    };
  }

  const sends = [];
  if (scope === 'none') {
    sends.push({ key: 'question', label: '提问文本', detail: '仅本次输入' });
  } else {
    sends.push({
      key: 'page',
      label: '当前页结构',
      detail: '1 页 / ' + elements.length + ' 个元素'
    });
    if (textChars > 0) {
      sends.push({ key: 'text', label: '文字内容', detail: '约 ' + textChars + ' 字' });
    }
  }
  if (attachments.length) {
    sends.push({
      key: 'attachmentMeta',
      label: '图片元数据',
      detail: attachments.length + ' 张（仅名称与宽高）'
    });
  }

  const lineParts = ['发送至 ' + host];
  lineParts.push(scope === 'none' ? '仅提问文本' : '当前页 ' + elements.length + ' 元素');
  if (attachments.length) lineParts.push('图片元数据 ' + attachments.length + ' 张');
  lineParts.push('不含图片像素');

  return {
    model: model,
    host: host,
    scope: scope,
    sends: sends,
    excluded: ['API Key', '图片像素', '其他页面'],
    line: lineParts.join(' · ')
  };
}

export { SCOPE_LABELS, resolveHost, describeAiPayload };
