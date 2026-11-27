/* ============================================================
 * 单轮动作协议：解析、规范化、应用
 * 模块：js/ai/legacy-actions.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiRecentConversation, aiRecentEditMemory, aiState, hasAiApi, pushAiMessage, pushAiTyping, updateAiSendState } from './chat.js';
import { FONT_FAMILIES, GRADIENTS, SHAPES, SLIDE_H, SLIDE_W } from '../core/constants.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { currentSlide, round, uid } from '../core/utils.js';
import { startPresent } from '../present/present.js';
import { renderAll } from '../render/dom.js';
import { addShape, addText, alignSelection, centerBox, deleteSelection, setSlideBackground } from '../render/elements.js';
import { uiPrefs } from '../settings/prefs.js';
import { addSlide, deleteSlide, duplicateSlide, goToSlide } from '../slides/slides.js';
import { exportJson, exportPng, normalizeElement } from '../storage/io.js';

/* ---------- AI 幻灯片编辑协议 ---------- */
/** AI 可执行的指令类型（白名单） */
const AI_ACTION_OPS = [
  'setBackground', 'setBackgroundOverlay', 'addText', 'addShape', 'addImage',
  'updateElement', 'moveElement', 'resizeElement', 'deleteElement', 'reorderElement'
];

/** 各类型元素允许被 AI 修改的属性 */
const AI_ELEMENT_PROPS = {
  text: ['text', 'fontSize', 'fontFamily', 'fontWeight', 'italic', 'underline', 'color',
    'align', 'valign', 'lineHeight', 'letterSpacing', 'x', 'y', 'w', 'h', 'rotation', 'opacity'],
  shape: ['shape', 'fill', 'fillOpacity', 'stroke', 'strokeWidth', 'strokeOpacity', 'radius',
    'x', 'y', 'w', 'h', 'rotation', 'opacity'],
  image: ['src', 'fit', 'radius', 'brightness', 'contrast', 'saturation', 'grayscale', 'blur',
    'x', 'y', 'w', 'h', 'rotation', 'opacity']
};

/**
 * 构建当前页的 AI 上下文（只含必要字段，避免图片 base64 撑大请求）
 * @returns {object} 可序列化的页面快照
 */
function buildAiSlideContext() {
  const slide = currentSlide();
  const elements = slide ? slide.elements.map(function (el) {
    const base = {
      id: el.id,
      type: el.type,
      x: round(el.x, 1), y: round(el.y, 1),
      w: round(el.w, 1), h: round(el.h, 1),
      rotation: round(el.rotation || 0, 1),
      opacity: el.opacity == null ? 1 : el.opacity
    };
    if (el.type === 'text') {
      base.text = el.text || '';
      base.fontSize = el.fontSize;
      base.fontFamily = el.fontFamily;
      base.fontWeight = el.fontWeight;
      base.italic = !!el.italic;
      base.underline = !!el.underline;
      base.color = el.color;
      base.align = el.align || 'left';
      base.valign = el.valign || 'top';
      base.lineHeight = el.lineHeight;
      base.letterSpacing = el.letterSpacing || 0;
    } else if (el.type === 'shape') {
      base.shape = el.shape;
      base.fill = el.fill;
      base.fillOpacity = el.fillOpacity == null ? 1 : el.fillOpacity;
      base.stroke = el.stroke;
      base.strokeWidth = el.strokeWidth || 0;
      base.strokeOpacity = el.strokeOpacity == null ? 1 : el.strokeOpacity;
      base.radius = el.radius || 0;
    } else if (el.type === 'image') {
      base.source = String(el.src || '').indexOf('data:') === 0 ? '上传的本地图片' : (el.src || '');
      base.fit = el.fit || 'cover';
      base.radius = el.radius || 0;
      base.brightness = el.brightness == null ? 1 : el.brightness;
      base.contrast = el.contrast == null ? 1 : el.contrast;
      base.saturation = el.saturation == null ? 1 : el.saturation;
      base.grayscale = el.grayscale == null ? 0 : el.grayscale;
      base.blur = el.blur == null ? 0 : el.blur;
    }
    return base;
  }) : [];

  const selected = state.selection.slice();
  const selectedElements = elements.filter(function (item) {
    return selected.indexOf(item.id) >= 0;
  });

  return {
    canvas: { width: SLIDE_W, height: SLIDE_H },
    page: state.current + 1,
    totalPages: state.slides.length,
    background: aiContextBackground(slide ? slide.background : null),
    selected: selected,
    selectedElements: selectedElements,
    elements: elements,
    attachments: (aiState.pendingImages || []).map(function (item) {
      return {
        id: item.id,
        type: 'image',
        name: item.name,
        width: item.width || 0,
        height: item.height || 0
      };
    }),
    memory: {
      conversation: aiRecentConversation(8),
      edits: aiRecentEditMemory(slide ? slide.id : '', 5)
    }
  };
}

/**
 * 序列化背景供模型读取，避免把本地图片的 base64 传入上下文
 * @param {object} bg 背景配置
 * @returns {object|null} 可序列化的背景信息
 */
function aiContextBackground(bg) {
  if (!bg) return null;
  if (bg.type !== 'image') return bg;
  const isLocal = String(bg.value || '').indexOf('data:') === 0;
  return {
    type: 'image',
    source: isLocal ? '本地图片（未传 URL）' : bg.value,
    fit: bg.fit || 'cover',
    overlay: bg.overlay || null
  };
}

/**
 * 构建注入当前页数据、指令协议与设计约束的系统提示词
 * @param {object} context 当前页快照
 * @param {string} extraContext 用户上传的参考资料
 * @returns {string} 系统提示词
 */
function buildAiSystemPrompt(context, extraContext) {
  const fonts = FONT_FAMILIES.map(function (f) { return f.name + '=' + f.value; }).join('；');
  const gradients = GRADIENTS.map(function (g) { return g.id; }).join(' / ');
  const shapes = SHAPES.map(function (s) { return s.type; }).join(' / ');
  const webSearch = !!aiState.config.webSearch;
  return [
    '你是 PPTER 网页版 PPT 编辑器的幻灯片编辑助手。',
    '当前正在编辑第 ' + context.page + ' 页（共 ' + context.totalPages + ' 页），画布尺寸 ' +
      SLIDE_W + '×' + SLIDE_H + '，坐标原点在左上角。',
    '只允许修改当前页，禁止新增、删除或切换幻灯片。',
    '',
    '只返回一个 JSON 对象（不要 Markdown 代码块、不要任何多余文字），格式：',
    '{"reply":"给用户的简短中文说明","actions":[指令对象]}',
    '',
    '可用指令：',
    '1. 背景：',
    '· 纯色：{"op":"setBackground","background":{"type":"color","value":"#18181b"}}',
    '· 渐变（opacity 可选 0~1）：{"op":"setBackground","background":{"type":"gradient","value":"' +
      GRADIENTS[0].id + '","opacity":0.8}}；可选渐变：' + gradients,
    '· 图片（仅使用用户提供的图片 URL）：{"op":"setBackground","background":{"type":"image",' +
      '"value":"https://example.com/bg.jpg","fit":"cover","overlay":{"type":"gradient","value":"ink","opacity":0.8}}}',
    '· 只调整背景遮罩：{"op":"setBackgroundOverlay","overlay":{"type":"gradient","value":"ink","opacity":0.8}}' +
      '（当前背景必须是图片；overlay 传 null 可移除遮罩）',
    '2. 新增文本：{"op":"addText","element":{"text":"标题","x":96,"y":80,"w":1088,"h":140,' +
      '"fontSize":64,"fontWeight":800,"color":"#18181b","fontFamily":"黑体","align":"left","valign":"top"}}',
    '3. 新增形状：{"op":"addShape","element":{"shape":"rect","x":96,"y":240,"w":320,"h":200,' +
      '"fill":"#3f3f46","radius":12}}；可选形状：' + shapes,
    '4. 新增图片：{"op":"addImage","element":{"src":"https://example.com/a.png","x":96,"y":120,"w":480,"h":320}}' +
      '（仅在用户提供图片地址时使用）',
    '5. 修改元素：{"op":"updateElement","id":"元素 id","props":{...}}',
    '6. 移动元素：{"op":"moveElement","id":"元素 id","x":120,"y":80}',
    '7. 调整尺寸：{"op":"resizeElement","id":"元素 id","w":400,"h":120}',
    '8. 删除元素：{"op":"deleteElement","id":"元素 id"}',
    '9. 调整层级：{"op":"reorderElement","id":"元素 id","position":"front|back|forward|backward"}',
    '',
    '可修改属性：',
    '· 文本：text / fontSize(10~160) / fontFamily / fontWeight(100~900) / italic / underline / color / ' +
      'align(left|center|right) / valign(top|middle|bottom) / lineHeight(0.6~4) / letterSpacing / x / y / w / h / rotation / opacity',
    '· 形状：shape / fill / fillOpacity / stroke / strokeWidth / strokeOpacity / radius / x / y / w / h / rotation / opacity',
    '· 图片：fit(cover|contain) / radius / x / y / w / h / rotation / opacity',
    '· 颜色只接受十六进制（如 #18181b），字体可选：' + fonts,
    '',
    '规则：',
    '- 所有元素必须落在画布内，建议保留 64px 以上安全边距；正文字号不小于 14；单次最多 24 条指令。',
    '- 默认沿用现有灰白 / 炭灰设计体系；只有用户明确指定颜色时才使用彩色。',
    '- 新增或修改文本时避免与现有元素重叠，保证层级清晰、可读。',
    '- 只能引用当前页数据里真实存在的元素 id，禁止编造。',
    '- 如果用户只是提问、不需要修改，则返回 "actions":[]。',
    '- 图片背景只能使用真实的 http(s) 图片地址；不要编造图片链接。' +
      (webSearch
        ? '你已启用 deepseek_web_search 联网工具：用户要背景图片时，请先联网/图片搜索，' +
          '从搜索结果中选择可直接访问的图片地址用于 setBackground；没有合适结果时返回 "actions":[] 并说明。'
        : '如果用户只给了关键词或没有图片，请返回 "actions":[]，请对方提供图片 URL，' +
          '并提示也可以点击顶部属性条的「上传背景图片」按钮选择本地图片。'),
    '- 背景透明度用 opacity（0~1）；图片上的渐变 / 纯色蒙版用 overlay.opacity，例如 0.8 表示 80%。',
    '- 上下文中的背景若为本地图片，source 会显示「本地图片（未传 URL）」，此时只能新增 setBackgroundOverlay 调整遮罩，不能复用该图片地址。',
    '- 需要半透明蒙版时，也可以新增一个覆盖全页的形状并设置 fillOpacity，但不要遮挡文字。',
    '- reply 用简体中文，简短说明改了什么；不要在 reply 中重复整段 JSON。',
    '',
    webSearch
      ? '- 联网工具已启用：搜索与抓取在服务端完成，你只需输出最终 JSON，不要输出搜索过程或引用列表。'
      : '',
    '当前页数据（JSON）：',
    JSON.stringify(context),
    extraContext ? '\n用户上传的参考资料：\n' + extraContext : ''
  ].join('\n');
}

/**
 * 解析模型返回的 JSON，兼容代码围栏与前后多余文本
 * @param {string} raw 模型原始输出
 * @returns {{reply:string, actions:Array}|null} 解析结果
 */
function parseAiPayload(raw) {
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
  if (!data) return null;
  if (Array.isArray(data)) return { reply: '已完成修改。', actions: data };
  if (typeof data !== 'object') return null;
  const actions = Array.isArray(data.actions) ? data.actions
    : (Array.isArray(data.ops) ? data.ops : []);
  const reply = typeof data.reply === 'string' && data.reply.trim()
    ? data.reply.trim()
    : (typeof data.message === 'string' ? data.message.trim() : '');
  return { reply: reply || (actions.length ? '已完成修改。' : '收到。'), actions: actions };
}

/**
 * 判断模型返回的 JSON 是否在中途被截断
 * @param {string} raw 模型原始输出
 * @returns {boolean} 是否截断
 */
function isTruncatedJson(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  if (start < 0) return false;
  const body = text.slice(start);
  let inString = false;
  let escape = false;
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body.charAt(i);
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth -= 1;
  }
  return inString || depth > 0;
}

/**
 * 读取接口错误响应中的可读信息
 * @param {Response} res fetch 响应
 * @returns {Promise<string>} 供应商返回的错误说明
 */
async function readApiError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch (err) {
    return '';
  }
  if (!text) return '';
  try {
    const data = JSON.parse(text);
    const message = data && data.error
      ? (data.error.message || data.error.type || '')
      : (data && data.message) || '';
    if (message) return String(message).slice(0, 400);
  } catch (err) {
    // 非 JSON 错误响应，直接截断展示
  }
  return text.replace(/\s+/g, ' ').slice(0, 400);
}

/**
 * 把网络异常转换为可读原因
 * @param {Error} err 异常对象
 * @param {number} timeoutSeconds 超时秒数
 * @returns {string} 可读原因
 */
function describeFetchError(err, timeoutSeconds) {
  if (err && err.name === 'AbortError') return '请求超时（' + timeoutSeconds + ' 秒）';
  const raw = err && err.message ? err.message : String(err);
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) {
    return '网络请求失败：接口地址不可达、网络异常，或服务端未允许浏览器跨域（CORS）';
  }
  return raw;
}

/**
 * 校验十六进制颜色
 * @param {*} value 待校验值
 * @returns {string} 合法颜色或空字符串
 */
function aiHexColor(value) {
  return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.trim())
    ? value.trim() : '';
}

/**
 * 数值夹取，非法值回退
 * @param {*} value 原始值
 * @param {number} min 最小值
 * @param {number} max 最大值
 * @param {number} fallback 回退值
 * @returns {number} 夹取后的数值
 */
function aiNumber(value, min, max, fallback) {
  // 兼容 "16px"、"1.6" 这类带单位或字符串的数值
  const num = typeof value === 'string' ? parseFloat(value.replace(/[^0-9.+-]/g, '')) : Number(value);
  if (!isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * 把字体名称或字体栈解析为合法的 fontFamily
 * @param {*} value 字体名称或字体栈
 * @returns {string} 合法字体栈或空字符串
 */
function aiFontFamily(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  const hit = FONT_FAMILIES.find(function (f) { return f.name === raw || f.value === raw; });
  if (hit) return hit.value;
  // 模型常返回完整字体栈或别名，按关键词做一次模糊匹配
  const aliases = [
    { re: /(楷体|楷书|楷書|kaiti|stkaiti|kaiti\s*sc)/i, name: '楷体' },
    { re: /(宋体|宋体字|songti|simsun|noto\s*serif)/i, name: '宋体' },
    { re: /(微软雅黑|雅黑|黑体|yahei|pingfang|noto\s*sans)/i, name: '黑体' },
    { re: /(等宽|monospace|consolas|courier)/i, name: '等宽' },
    { re: /georgia/i, name: 'Georgia' },
    { re: /impact/i, name: 'Impact' },
    { re: /(arial|helvetica)/i, name: 'Arial' },
    { re: /(默认|default|system-ui|segoe)/i, name: '默认' }
  ];
  const fuzzy = aliases.find(function (a) { return a.re.test(raw); });
  if (!fuzzy) return '';
  const target = FONT_FAMILIES.find(function (f) { return f.name === fuzzy.name; });
  return target ? target.value : '';
}

/**
 * 解析 AI 返回的图片地址：支持上传附件 id、http(s) 与 data URL
 * @param {*} value 图片地址或附件 id
 * @returns {string} 可用地址，无效时返回空字符串
 */
function aiResolveImageSrc(value) {
  const src = String(value == null ? '' : value).trim();
  if (!src) return '';
  if (src.indexOf('http://') === 0 || src.indexOf('https://') === 0 || src.indexOf('data:image/') === 0) {
    return src;
  }
  const hit = (aiState.pendingImages || []).find(function (item) {
    return item.id === src || item.name === src;
  });
  return hit ? hit.src : '';
}

/**
 * 按元素类型白名单清洗 AI 传入的属性
 * @param {object} input 原始属性
 * @param {string} type 元素类型
 * @returns {object} 清洗后的属性
 */
function aiSanitizeProps(input, type) {
  const allowed = AI_ELEMENT_PROPS[type] || [];
  const out = {};
  if (!input || typeof input !== 'object') return out;
  allowed.forEach(function (key) {
    if (!(key in input)) return;
    const value = input[key];
    switch (key) {
      case 'text': {
        const text = String(value == null ? '' : value).slice(0, 1200);
        if (text.trim()) out.text = text;
        break;
      }
      case 'fontSize':
        out.fontSize = round(aiNumber(value, 10, 160, 32), 1);
        break;
      case 'fontFamily': {
        const font = aiFontFamily(value);
        if (font) out.fontFamily = font;
        break;
      }
      case 'fontWeight':
        out.fontWeight = Math.round(aiNumber(value, 100, 900, 400) / 100) * 100;
        break;
      case 'italic':
      case 'underline':
        out[key] = !!value;
        break;
      case 'color':
      case 'fill':
      case 'stroke': {
        const color = aiHexColor(value);
        if (color) out[key] = color;
        break;
      }
      case 'align':
        if (['left', 'center', 'right'].indexOf(value) >= 0) out.align = value;
        break;
      case 'valign':
        if (['top', 'middle', 'bottom'].indexOf(value) >= 0) out.valign = value;
        break;
      case 'lineHeight':
        out.lineHeight = round(aiNumber(value, 0.6, 4, 1.35), 2);
        break;
      case 'letterSpacing':
        out.letterSpacing = round(aiNumber(value, -10, 80, 0), 1);
        break;
      case 'shape': {
        const shape = String(value || '');
        if (shape === 'roundrect') {
          out.shape = 'rect';
          if (!('radius' in input)) out.radius = 20;
        } else if (SHAPES.some(function (s) { return s.type === shape; })) {
          out.shape = shape;
        }
        break;
      }
      case 'fillOpacity':
      case 'strokeOpacity':
      case 'opacity':
        out[key] = aiNumber(value, 0, 1, 1);
        break;
      case 'strokeWidth':
        out.strokeWidth = round(aiNumber(value, 0, 60, 0), 1);
        break;
      case 'radius':
        out.radius = round(aiNumber(value, 0, 400, 0), 1);
        break;
      case 'fit':
        if (value === 'cover' || value === 'contain') out.fit = value;
        break;
      case 'src': {
        const src = aiResolveImageSrc(value);
        if (src) out.src = src;
        break;
      }
      case 'brightness':
      case 'contrast':
      case 'saturation':
        out[key] = round(aiNumber(value, 0, 2, 1), 2);
        break;
      case 'grayscale':
        out.grayscale = round(aiNumber(value, 0, 1, 0), 2);
        break;
      case 'blur':
        out.blur = round(aiNumber(value, 0, 20, 0), 1);
        break;
      case 'x':
        out.x = round(aiNumber(value, 0, SLIDE_W, 0), 1);
        break;
      case 'y':
        out.y = round(aiNumber(value, 0, SLIDE_H, 0), 1);
        break;
      case 'w':
        out.w = round(aiNumber(value, 8, SLIDE_W, 100), 1);
        break;
      case 'h':
        out.h = round(aiNumber(value, 8, SLIDE_H, 100), 1);
        break;
      case 'rotation':
        out.rotation = round(aiNumber(value, -360, 360, 0), 1);
        break;
    }
  });
  return out;
}

/**
 * 把元素夹取到画布范围内
 * @param {object} el 元素数据
 * @returns {object} 同一元素
 */
function aiClampElement(el) {
  el.w = round(aiNumber(el.w, 8, SLIDE_W, 100), 1);
  el.h = round(aiNumber(el.h, 8, SLIDE_H, 100), 1);
  el.x = round(aiNumber(el.x, 0, SLIDE_W - el.w, 0), 1);
  el.y = round(aiNumber(el.y, 0, SLIDE_H - el.h, 0), 1);
  el.rotation = round(aiNumber(el.rotation || 0, -360, 360, 0), 1);
  el.opacity = aiNumber(el.opacity == null ? 1 : el.opacity, 0, 1, 1);
  return el;
}

/**
 * 生成不冲突的新元素 id
 * @param {object} draft 目标页草稿
 * @param {*} wanted AI 期望的 id
 * @param {string} prefix id 前缀
 * @returns {string} 可用 id
 */
function aiNewElementId(draft, wanted, prefix) {
  const used = draft.elements.map(function (e) { return e.id; });
  const target = typeof wanted === 'string' ? wanted.trim() : '';
  if (target && used.indexOf(target) < 0) return target;
  let id = uid(prefix);
  while (used.indexOf(id) >= 0) id = uid(prefix);
  return id;
}

/**
 * 依据 AI 数据构建文本元素
 * @param {object} input AI 传入的 element
 * @param {object} draft 目标页草稿
 * @returns {object} 规范化后的元素
 */
function aiBuildTextElement(input, draft) {
  const box = centerBox(760, 160);
  const props = aiSanitizeProps(input, 'text');
  return normalizeElement(Object.assign({
    id: aiNewElementId(draft, input.id, 't'),
    type: 'text',
    x: box.x, y: box.y, w: box.w, h: box.h,
    text: '文本',
    fontSize: 44,
    fontFamily: FONT_FAMILIES[1].value,
    fontWeight: 700,
    color: '#18181b',
    align: 'left',
    valign: 'top',
    lineHeight: 1.32,
    letterSpacing: 0
  }, props));
}

/**
 * 依据 AI 数据构建形状元素
 * @param {object} input AI 传入的 element
 * @param {object} draft 目标页草稿
 * @returns {object} 规范化后的元素
 */
function aiBuildShapeElement(input, draft) {
  const rawShape = String(input.shape || 'rect');
  const def = SHAPES.find(function (s) { return s.type === rawShape; }) || SHAPES[0];
  const box = centerBox(def.w, def.h);
  const props = aiSanitizeProps(input, 'shape');
  return normalizeElement(Object.assign({
    id: aiNewElementId(draft, input.id, 's'),
    type: 'shape',
    shape: def.type === 'roundrect' ? 'rect' : def.type,
    x: box.x, y: box.y, w: def.w, h: def.h,
    fill: '#3f3f46',
    fillOpacity: 1,
    stroke: '#ffffff',
    strokeWidth: 0,
    radius: def.type === 'roundrect' ? 24 : 0
  }, props));
}

/**
 * 依据 AI 数据构建图片元素
 * @param {object} input AI 传入的 element
 * @param {object} draft 目标页草稿
 * @returns {object} 规范化后的元素
 */
function aiBuildImageElement(input, draft) {
  const box = centerBox(480, 320);
  const props = aiSanitizeProps(input, 'image');
  return normalizeElement(Object.assign({
    id: aiNewElementId(draft, input.id, 'img'),
    type: 'image',
    src: aiResolveImageSrc(input.src || input.attachmentId),
    x: box.x, y: box.y, w: box.w, h: box.h,
    fit: 'cover',
    radius: 0,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    grayscale: 0,
    blur: 0
  }, props));
}

/**
 * 把原始指令规范化（结构校验，不依赖元素是否存在）
 * @param {object} raw 原始指令
 * @returns {object|null} 规范指令或 null
 */
/**
 * 规范化背景遮罩配置
 * @param {object|null} overlay 原始遮罩
 * @returns {object|null} 规范遮罩
 */
function aiNormalizeOverlay(overlay) {
  if (!overlay || typeof overlay !== 'object') return null;
  const opacity = aiNumber(overlay.opacity == null ? 0.8 : overlay.opacity, 0, 1, 0.8);
  if (overlay.type === 'gradient') {
    const g = GRADIENTS.find(function (x) { return x.id === overlay.value; });
    return g ? { type: 'gradient', value: g.id, opacity: opacity } : null;
  }
  const color = aiHexColor(overlay.value);
  return color ? { type: 'color', value: color, opacity: opacity } : null;
}

/**
 * 从指令顶层收集元素属性（兼容模型省略 props 的写法）
 * @param {object} raw 原始指令
 * @returns {object} 属性集合
 */
function aiInlineActionProps(raw) {
  const out = {};
  const keys = AI_ELEMENT_PROPS.text.concat(AI_ELEMENT_PROPS.shape, AI_ELEMENT_PROPS.image);
  keys.forEach(function (key) {
    if (key in raw && raw[key] != null) out[key] = raw[key];
  });
  if ('text' in raw) out.text = raw.text;
  return out;
}

/**
 * 把原始指令规范化（结构校验，不依赖元素是否存在）
 * 兼容模型常见的 action / patch / changes 等字段命名
 * @param {object} raw 原始指令
 * @returns {object|null} 规范指令或 null
 */
function aiNormalizeAction(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const aliases = {
    update: 'updateElement', edit: 'updateElement', modify: 'updateElement',
    move: 'moveElement', resize: 'resizeElement', remove: 'deleteElement',
    reorder: 'reorderElement', background: 'setBackground', bg: 'setBackground',
    overlay: 'setBackgroundOverlay', text: 'addText', shape: 'addShape', image: 'addImage'
  };
  let op = String(raw.op || raw.type || raw.action || raw.operation || '').trim();
  op = aliases[op.toLowerCase()] || op;
  // 指令没有显式 op 时，按字段特征推断
  if (!op) {
    if (raw.props || raw.patch || raw.changes || raw.set || raw.properties || raw.updates) op = 'updateElement';
    else if (raw.text != null) op = 'addText';
    else if (raw.src) op = 'addImage';
    else if (raw.shape) op = 'addShape';
    else if (raw.overlay) op = 'setBackgroundOverlay';
    else if (raw.background) op = 'setBackground';
    else if ('x' in raw || 'y' in raw) op = 'moveElement';
    else if ('w' in raw || 'h' in raw) op = 'resizeElement';
  }
  if (AI_ACTION_OPS.indexOf(op) < 0) return null;

  if (op === 'setBackground') {
    const bg = raw.background && typeof raw.background === 'object' ? raw.background
      : raw.bg && typeof raw.bg === 'object' ? raw.bg
        : {
          type: raw.bgType || raw.kind || 'color',
          value: raw.value || raw.color || raw.src
        };
    if (bg.type === 'image') {
      const src = aiResolveImageSrc(bg.value || bg.src || bg.attachmentId);
      if (!src) return null;
      return {
        op: op,
        background: {
          type: 'image',
          value: src,
          fit: bg.fit === 'contain' ? 'contain' : 'cover',
          overlay: aiNormalizeOverlay(bg.overlay)
        }
      };
    }
    const gradient = GRADIENTS.find(function (g) { return g.id === bg.value; });
    const opacity = aiNumber(bg.opacity == null ? 1 : bg.opacity, 0, 1, 1);
    if (gradient && bg.type !== 'color') {
      return { op: op, background: { type: 'gradient', value: gradient.id, opacity: opacity } };
    }
    const color = aiHexColor(bg.value);
    return color ? { op: op, background: { type: 'color', value: color } } : null;
  }

  if (op === 'setBackgroundOverlay') {
    if (raw.overlay === null) return { op: op, overlay: null };
    const overlay = aiNormalizeOverlay(raw.overlay);
    return overlay ? { op: op, overlay: overlay } : null;
  }

  if (op === 'addText') {
    const element = raw.element && typeof raw.element === 'object' ? raw.element
      : raw.text != null ? raw : null;
    return element && String(element.text || '').trim() ? { op: op, element: element } : null;
  }

  if (op === 'addShape') {
    const element = raw.element && typeof raw.element === 'object' ? raw.element
      : raw.shape ? raw : null;
    return element ? { op: op, element: element } : null;
  }

  if (op === 'addImage') {
    const element = raw.element && typeof raw.element === 'object' ? raw.element
      : raw.src || raw.attachmentId ? raw : null;
    const src = element ? aiResolveImageSrc(element.src || element.attachmentId) : '';
    return src ? { op: op, element: element } : null;
  }

  const idSource = raw.id != null ? raw.id
    : raw.elementId != null ? raw.elementId
      : raw.targetId != null ? raw.targetId : raw.target;
  const id = typeof idSource === 'string' ? idSource.trim() : '';
  if (!id) return null;

  if (op === 'updateElement') {
    const props = raw.props && typeof raw.props === 'object' ? raw.props
      : raw.patch && typeof raw.patch === 'object' ? raw.patch
        : raw.changes && typeof raw.changes === 'object' ? raw.changes
          : raw.set && typeof raw.set === 'object' ? raw.set
            : raw.properties && typeof raw.properties === 'object' ? raw.properties
              : raw.updates && typeof raw.updates === 'object' ? raw.updates
                : aiInlineActionProps(raw);
    return Object.keys(props).length ? { op: op, id: id, props: props } : null;
  }
  if (op === 'moveElement') {
    const pos = raw.position && typeof raw.position === 'object' ? raw.position : raw;
    const x = Number(pos.x);
    const y = Number(pos.y);
    if (!isFinite(x) && !isFinite(y)) return null;
    return { op: op, id: id, x: isFinite(x) ? x : null, y: isFinite(y) ? y : null };
  }
  if (op === 'resizeElement') {
    const size = raw.size && typeof raw.size === 'object' ? raw.size : raw;
    const w = Number(size.w);
    const h = Number(size.h);
    if (!isFinite(w) && !isFinite(h)) return null;
    return { op: op, id: id, w: isFinite(w) ? w : null, h: isFinite(h) ? h : null };
  }
  if (op === 'deleteElement') return { op: op, id: id };
  if (op === 'reorderElement') {
    const position = raw.position;
    return ['front', 'back', 'forward', 'backward'].indexOf(position) >= 0
      ? { op: op, id: id, position: position } : null;
  }
  return null;
}

/**
 * 把单条规范指令应用到页面草稿
 * @param {object} draft 页面草稿
 * @param {object} action 规范指令
 * @param {object} stats 统计对象
 * @returns {boolean} 是否应用成功
 */
function aiApplyAction(draft, action, stats) {
  const findEl = function (id) {
    return draft.elements.find(function (e) { return e.id === id; }) || null;
  };

  if (action.op === 'setBackground') {
    draft.background = action.background;
    stats.background += 1;
    return true;
  }

  if (action.op === 'setBackgroundOverlay') {
    if (!draft.background || draft.background.type !== 'image') return false;
    draft.background.overlay = action.overlay;
    stats.background += 1;
    return true;
  }

  if (action.op === 'addText' || action.op === 'addShape' || action.op === 'addImage') {
    const element = action.op === 'addText' ? aiBuildTextElement(action.element, draft)
      : action.op === 'addShape' ? aiBuildShapeElement(action.element, draft)
        : aiBuildImageElement(action.element, draft);
    if (!element) return false;
    draft.elements.push(aiClampElement(element));
    stats.added += 1;
    return true;
  }

  if (action.op === 'deleteElement') {
    const el = findEl(action.id);
    if (!el) return false;
    draft.elements = draft.elements.filter(function (e) { return e.id !== action.id; });
    stats.deleted += 1;
    return true;
  }

  const el = findEl(action.id);
  if (!el) return false;

  if (action.op === 'updateElement') {
    const props = aiSanitizeProps(action.props, el.type);
    if (!Object.keys(props).length) return false;
    Object.assign(el, props);
    // 仅在改动几何属性时夹取，避免底色等修改连带移动原有元素
    const hasGeometry = ['x', 'y', 'w', 'h'].some(function (key) { return key in props; });
    if (hasGeometry) aiClampElement(el);
    stats.updated += 1;
    return true;
  }
  if (action.op === 'moveElement') {
    if (action.x != null) el.x = action.x;
    if (action.y != null) el.y = action.y;
    aiClampElement(el);
    stats.updated += 1;
    return true;
  }
  if (action.op === 'resizeElement') {
    if (action.w != null) el.w = action.w;
    if (action.h != null) el.h = action.h;
    aiClampElement(el);
    stats.updated += 1;
    return true;
  }
  if (action.op === 'reorderElement') {
    const index = draft.elements.indexOf(el);
    draft.elements.splice(index, 1);
    if (action.position === 'front') draft.elements.push(el);
    else if (action.position === 'back') draft.elements.unshift(el);
    else if (action.position === 'forward') draft.elements.splice(Math.min(draft.elements.length, index + 1), 0, el);
    else draft.elements.splice(Math.max(0, index - 1), 0, el);
    stats.reordered += 1;
    return true;
  }
  return false;
}

/**
 * 事务式执行 AI 修改：全部写入草稿后再替换目标页，只记录一步撤销
 * @param {string} slideId 发起请求时的幻灯片 id
 * @param {Array} actions 原始指令列表
 * @returns {{ok:boolean, reason?:string, lines?:Array, page?:number, ignored?:number}} 执行结果
 */
function applyAiActions(slideId, actions) {
  const index = state.slides.findIndex(function (s) { return s.id === slideId; });
  if (index < 0) return { ok: false, reason: '目标幻灯片已不存在，本次修改未执行。' };

  const draft = JSON.parse(JSON.stringify(state.slides[index]));
  const limited = actions.slice(0, 30);
  const cleaned = [];
  limited.forEach(function (raw) {
    const action = aiNormalizeAction(raw);
    if (action) cleaned.push(action);
  });
  if (!cleaned.length) return { ok: false, reason: '模型返回的修改指令无法执行，本页未做修改。' };

  const stats = { background: 0, added: 0, updated: 0, deleted: 0, reordered: 0, applied: 0 };
  try {
    cleaned.forEach(function (action) {
      if (aiApplyAction(draft, action, stats)) stats.applied += 1;
    });
  } catch (err) {
    return { ok: false, reason: '应用修改时出现异常，本页未做修改。' };
  }
  if (!stats.applied) return { ok: false, reason: '模型返回的修改指令无法执行，本页未做修改。' };

  state.slides[index] = draft;

  if (index === state.current) {
    state.selection = state.selection.filter(function (id) {
      return draft.elements.some(function (e) { return e.id === id; });
    });
  }

  commit();
  renderAll();

  const lines = [];
  if (stats.background) lines.push('更新了页面背景');
  if (stats.added) lines.push('新增 ' + stats.added + ' 个元素');
  if (stats.updated) lines.push('修改了 ' + stats.updated + ' 个元素');
  if (stats.deleted) lines.push('删除了 ' + stats.deleted + ' 个元素');
  if (stats.reordered) lines.push('调整了元素层级');

  return {
    ok: true,
    lines: lines,
    page: index + 1,
    ignored: limited.length - stats.applied
  };
}

/**
 * 调用 OpenAI 兼容接口生成回复
 */
async function callAiModel() {
  aiState.busy = true;
  updateAiSendState();
  const typing = pushAiTyping();
  const targetSlide = currentSlide();
  const targetSlideId = targetSlide ? targetSlide.id : '';
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 60000);
  try {
    const cfg = aiState.config;
    const base = cfg.baseUrl.replace(/\/+$/, '');
    const context = buildAiSlideContext();
    const messages = [{
      role: 'system',
      content: buildAiSystemPrompt(context, aiState.pendingContext)
    }].concat(aiState.history.slice(-8).map(function (m) {
      return { role: m.role === 'user' ? 'user' : 'assistant', content: m.text };
    }));

    const isDeepSeek = /deepseek/i.test(cfg.model || '') || /deepseek/i.test(base);
    const maxOutput = isDeepSeek ? 8000 : 4000;
    const requestBody = {
      model: cfg.model,
      messages: messages,
      temperature: 0.25,
      max_tokens: maxOutput
    };
    // 声明 DeepSeek 服务端联网工具：搜索 / 图片搜索由模型自行决定
    if (cfg.webSearch) requestBody.tools = [{ type: 'deepseek_web_search' }];

    const res = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + cfg.key
      },
      signal: controller.signal,
      body: JSON.stringify(requestBody)
    });
    if (!res.ok) {
      const detail = await readApiError(res);
      throw new Error('HTTP ' + res.status + (detail ? '：' + detail : ''));
    }
    const data = await res.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content : '';
    typing.remove();

    const payload = parseAiPayload(content);
    if (!payload) {
      if (isTruncatedJson(content)) {
        pushAiMessage('assistant',
          '模型输出在中途被截断了（达到单次最大输出 ' + maxOutput + ' tokens），本页未做修改。\n' +
          '建议把这一页拆成两次生成：先生成版式骨架，再补充细节；或减少卡片内的条目数量。');
        return;
      }
      // 解析失败时展示模型原话，避免只给一句无法定位问题的提示
      const fallback = String(content || '').trim().replace(/^```[\s\S]*?```$/g, '').slice(0, 800);
      pushAiMessage('assistant', fallback
        ? '模型这次没有按编辑协议返回 JSON，本页未做修改。\n\n模型原话：\n' + fallback
        : '模型没有返回内容，本页未做修改。可以换个说法再试一次。');
      return;
    }
    if (!payload.actions.length) {
      pushAiMessage('assistant', payload.reply || '收到。');
      return;
    }

    const result = applyAiActions(targetSlideId, payload.actions);
    if (!result.ok) {
      const extra = payload.reply ? '\n\n模型说明：' + payload.reply : '';
      pushAiMessage('assistant', (result.reason || '本次修改未执行。') + extra);
      return;
    }

    let text = payload.reply || '已完成修改。';
    if (result.lines && result.lines.length) {
      text += '\n\n本次改动：\n· ' + result.lines.join('\n· ');
    }
    if (result.page !== state.current + 1) {
      text += '\n\n（修改已应用到第 ' + result.page + ' 页）';
    }
    if (result.ignored) {
      text += '\n（有 ' + result.ignored + ' 条指令因不合法被忽略）';
    }
    pushAiMessage('assistant', text, false, { undo: true });
  } catch (err) {
    typing.remove();
    const reason = describeFetchError(err, 60);
    const raw = err && err.message ? err.message : String(err);
    let hint = '请检查 API 地址、密钥与模型 ID 是否与供应商文档一致';
    if (/HTTP 401/.test(raw)) hint = 'API Key 无效或已过期';
    else if (/HTTP 403/.test(raw)) hint = '当前 API Key 没有该模型的访问权限';
    else if (/HTTP 404/.test(raw)) hint = '接口地址或模型 ID 不存在，请核对供应商文档';
    else if (/HTTP 429/.test(raw)) hint = '请求过于频繁或额度不足，请稍后再试';
    pushAiMessage('assistant',
      '调用模型失败：' + reason + '\n' + hint + '，或先用内置指令。');
  } finally {
    clearTimeout(timer);
    aiState.busy = false;
    aiState.pendingContext = '';
    updateAiSendState();
  }
}

/**
 * 内置指令解析：把自然语言映射为编辑器操作
 * @returns {string|null} 命中的回复文案，未命中返回 null
 */
function runLocalCommand(raw) {
  const text = String(raw).replace(/\s+/g, '');
  // 已接入模型时，带明确改写意图的句子优先交给模型，避免被关键词快速指令误劫持
  if (hasAiApi() && /(改|换|调|变|放大|缩小|移动|移到|位置|字号|字体|颜色|对齐|排版|美化|设计|把|让|帮)/.test(text)) {
    return null;
  }
  const slide = currentSlide();
  const has = function () {
    for (let i = 0; i < arguments.length; i++) {
      if (text.indexOf(arguments[i]) >= 0) return true;
    }
    return false;
  };

  if (has('帮助', '能做什么', '怎么用', '使用说明')) {
    return '我可以直接操作文稿：\n· 新增 / 复制 / 删除幻灯片\n· 深色、浅色或灰色背景\n· 插入标题、正文或矩形\n· 元素居中、删除选中\n· 上一页 / 下一页、开始演示\n· 导出 PNG 或 JSON\n\n也可以点下方的快捷指令。';
  }

  if (/(新建|新增|添加|加)(一|1)?(页|张)/.test(text) || has('新建页', '新增页', '添加页', '再加一页')) {
    addSlide();
    return '已新增一页空白幻灯片，当前在第 ' + (state.current + 1) + ' 页。';
  }

  if (has('复制') && has('页')) {
    duplicateSlide(state.current);
    return '已复制当前页，当前在第 ' + (state.current + 1) + ' 页。';
  }

  if (has('删除页', '删除这一页', '删掉这一页', '删除当前页')) {
    if (uiPrefs.aiConfirm && !window.confirm('确定让 AI 删除当前页吗？')) {
      return '已取消删除。';
    }
    const before = state.slides.length;
    deleteSlide(state.current);
    return before === state.slides.length ? '至少需要保留一页，所以没有删除。' : '已删除当前页。';
  }

  if (has('深色', '暗色', '黑色', '暗黑')) {
    setSlideBackground({ type: 'gradient', value: 'ink' }, true);
    return '已把当前页背景换成深色渐变。';
  }
  if (has('白色背景', '浅色背景', '白色主题', '亮色')) {
    setSlideBackground({ type: 'color', value: '#ffffff' }, true);
    return '已把当前页背景换成纯白。';
  }
  if (has('灰色', '灰白', '高级灰')) {
    setSlideBackground({ type: 'color', value: '#f4f4f5' }, true);
    return '已把当前页背景换成浅灰。';
  }

  if (has('标题')) {
    addText({ text: '在此输入标题', fontSize: 64, fontWeight: 800, lineHeight: 1.2 });
    return '已在当前页插入标题文本框，双击即可修改文字。';
  }
  if (has('正文', '一段文字', '文本框')) {
    addText({ text: '在此输入正文', fontSize: 26, fontWeight: 400 });
    return '已在当前页插入正文文本框。';
  }
  if (has('矩形', '方块', '形状')) {
    addShape(SHAPES[0]);
    return '已插入一个矩形形状，可在属性条里调整颜色与圆角。';
  }

  if (has('清空')) {
    if (!slide.elements.length) return '当前页已经是空的。';
    if (uiPrefs.aiConfirm && !window.confirm('确定让 AI 清空当前页的所有元素吗？')) {
      return '已取消清空。';
    }
    slide.elements = [];
    state.selection = [];
    commit();
    renderAll();
    return '已清空当前页的所有元素。';
  }

  if (has('删除选中', '删掉选中', '删除元素')) {
    if (!state.selection.length) return '当前没有选中的元素，先在画布中点选一个吧。';
    const count = state.selection.length;
    deleteSelection();
    return '已删除 ' + count + ' 个选中的元素。';
  }

  if (has('居中')) {
    if (!state.selection.length) return '请先选中需要居中的元素。';
    alignSelection('center-h');
    alignSelection('middle-v');
    return '已把选中元素在画布中水平垂直居中。';
  }

  if (has('下一页', '下一张', '后一页')) {
    if (state.current >= state.slides.length - 1) return '已经是最后一页了。';
    goToSlide(state.current + 1);
    return '已切换到第 ' + (state.current + 1) + ' 页。';
  }
  if (has('上一页', '上一张', '前一页')) {
    if (state.current <= 0) return '已经是第一页了。';
    goToSlide(state.current - 1);
    return '已切换到第 ' + (state.current + 1) + ' 页。';
  }

  if (has('演示', '放映', '播放')) {
    startPresent();
    return '已进入演示模式，按 Esc 退出，方向键翻页。';
  }

  if (has('导出') && has('json')) {
    exportJson();
    return '已导出 JSON 文件。';
  }
  if (has('导出', '下载') && has('png', '图片', '截图')) {
    exportPng();
    return '正在导出当前页 PNG。';
  }

  return null;
}

export { AI_ACTION_OPS, AI_ELEMENT_PROPS, buildAiSlideContext, aiContextBackground, buildAiSystemPrompt, parseAiPayload, isTruncatedJson, readApiError, describeFetchError, aiHexColor, aiNumber, aiFontFamily, aiResolveImageSrc, aiSanitizeProps, aiClampElement, aiNewElementId, aiBuildTextElement, aiBuildShapeElement, aiBuildImageElement, aiNormalizeOverlay, aiInlineActionProps, aiNormalizeAction, aiApplyAction, applyAiActions, callAiModel, runLocalCommand };
