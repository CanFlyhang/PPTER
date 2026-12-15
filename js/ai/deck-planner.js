/* ============================================================
 * 大纲生成与页任务规划
 * 模块：js/ai/deck-planner.js（2.0-M1 新增，契约见 docs/SCHEMA-V2.md §6–§7）
 *
 * 约束（AC-M1-01/02/03/05/06）：
 * - 规划部分（extractDeckRequest / allocateRoles / normalizeOutline / buildPageTasks /
 *   outlineToContent / normalizeDeckPage）为纯函数，不依赖 DOM / state；
 * - 只有 planDeckOutline 调用模型，且失败时本地补齐而不是抛错；
 * - 页数 6–30，items.length 是唯一页数来源。
 * ============================================================ */
import { MAX_SLIDES } from '../core/schema.js';
import { CANVAS_W, CANVAS_H, MARGIN, pickSkeleton } from '../deck/skeletons.js';
import { themeScale } from '../deck/themes.js';
import { aiPipelineCall } from './transport.js';

/** 大纲最少 / 最多页数 */
const MIN_DECK_PAGES = 6;
const MAX_DECK_PAGES = MAX_SLIDES;

/** 整稿模型调用硬上限（DR-2.0-01 Q7） */
const MAX_DECK_CALLS = 70;

/** 单页重试上限 */
const MAX_PAGE_RETRIES = 2;

/** 大纲允许的角色（blank 不参与生成） */
const OUTLINE_ROLES = ['cover', 'agenda', 'section', 'content', 'data', 'end'];

/** 角色展示名 */
const ROLE_LABELS = {
  cover: '封面',
  agenda: '目录',
  section: '章节',
  content: '内容',
  data: '数据',
  end: '结尾',
  blank: '空白'
};

/** 场景关键词，用于本地补齐标题 */
const SCENARIO_HINTS = [
  '校园创赛路演', '课程汇报', '项目汇报', '工作汇报', '产品发布',
  '商业计划', '毕业答辩', '竞品分析', '培训分享', '路演', '汇报', '分享'
];

/** 风格关键词 */
const STYLE_HINTS = ['科技感', '极简', '商务', '学术', '活力', '人文', '数据密集', '发布会', '克制'];

/**
 * 深拷贝普通数据
 * @param {*} value 可 JSON 序列化的值
 * @returns {*} 拷贝
 */
function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * 取字符串并截断
 * @param {*} value 原值
 * @param {number} max 最大长度
 * @returns {string} 结果
 */
function text(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

/**
 * 从用户原句提取整稿请求：页数、场景、风格、受众
 * @param {string} prompt 用户输入
 * @returns {{pageCount:number, topic:string, scenario:string, style:string, audience:string, goal:string}} 请求
 */
function extractDeckRequest(prompt) {
  const source = String(prompt || '');
  const pageMatch = source.match(/(\d{1,3})\s*页/);
  const pageCount = pageMatch ? Math.trunc(Number(pageMatch[1])) : 12;
  const scenario = (SCENARIO_HINTS.find(function (item) { return source.indexOf(item) >= 0; }) || '').replace(/汇报$/, '汇报');
  const style = (STYLE_HINTS.find(function (item) { return source.indexOf(item) >= 0; }) || '');
  let audience = '';
  if (/(评委|投资人)/.test(source)) audience = '评委与投资人';
  else if (/(老师|同学|学生)/.test(source)) audience = '老师与同学';
  else if (/(客户|领导|管理层)/.test(source)) audience = '客户与领导';
  const topic = text(source.replace(/\d{1,3}\s*页/g, '').replace(/^帮我|^请|^做一套|^做一份|^生成/, ''), 60) || '主题演示';
  return {
    pageCount: pageCount,
    topic: topic,
    scenario: scenario || topic,
    style: style,
    audience: audience,
    goal: scenario ? '说明' + scenario + '的核心价值与结论' : '说明主题与关键结论'
  };
}

/**
 * 按页数分配角色，保证 12 页时覆盖 5 类以上角色
 * @param {number} count 页数
 * @returns {string[]} 角色列表
 */
function allocateRoles(count) {
  const total = Math.max(1, Math.trunc(Number(count) || 0));
  const roles = [];
  for (let i = 0; i < total; i++) roles.push('content');
  if (total >= 1) roles[0] = 'cover';
  if (total >= 2) roles[total - 1] = 'end';
  if (total >= 5) roles[1] = 'agenda';
  if (total >= 6) {
    const sectionAt = Math.min(total - 2, Math.max(2, Math.round(total * 0.3)));
    const dataAt = Math.min(total - 2, Math.max(sectionAt + 2, Math.round(total * 0.75)));
    roles[sectionAt] = 'section';
    if (dataAt < total - 1) roles[dataAt] = 'data';
    if (total >= 9) roles[Math.min(total - 2, sectionAt + 3)] = 'section';
  }
  return roles;
}

/**
 * 按角色生成默认标题与要点
 * @param {string} role 角色
 * @param {number} index 页下标
 * @param {object} request 整稿请求
 * @returns {object} {title, keyMessage, points}
 */
function defaultCopy(role, index, request) {
  const scenario = request.scenario || request.topic || '主题演示';
  if (role === 'cover') {
    return {
      title: scenario,
      keyMessage: request.style ? request.style + '的整套演示' : '一句话讲清主题',
      points: ['副标题：' + (request.style || '结构清晰') + ' · ' + scenario]
    };
  }
  if (role === 'agenda') {
    return {
      title: '内容目录',
      keyMessage: '先看全局，再进入细节',
      points: ['背景与问题', '核心方案', '数据与验证', '下一步计划']
    };
  }
  if (role === 'section') {
    return {
      title: '第 ' + Math.max(1, index) + ' 部分 · 关键议题',
      keyMessage: '这一部分要回答的核心问题',
      points: ['现状与判断', '关键动作', '预期结果']
    };
  }
  if (role === 'data') {
    return {
      title: '关键数据',
      keyMessage: '用可验证的数字支撑结论',
      points: ['核心指标 1：待补充', '核心指标 2：待补充', '核心指标 3：待补充']
    };
  }
  if (role === 'end') {
    return {
      title: '谢谢',
      keyMessage: '欢迎交流与提问',
      points: ['联系方式：待补充']
    };
  }
  return {
    title: '要点 ' + Math.max(1, index) + '：' + (request.topic || '核心内容'),
    keyMessage: '这一页只讲一个重点',
    points: ['要点一：说明现状', '要点二：给出做法', '要点三：说明结果']
  };
}

/**
 * 本地大纲兜底：模型不可用时仍能给出结构合法的大纲
 * @param {object} request 整稿请求
 * @returns {object} outline
 */
function localOutline(request) {
  const count = Math.min(MAX_DECK_PAGES, Math.max(MIN_DECK_PAGES, Math.trunc(request.pageCount || 12)));
  const roles = allocateRoles(count);
  const items = roles.map(function (role, index) {
    const copy = defaultCopy(role, index + 1, request);
    return {
      id: 'oi_' + (index + 1),
      role: role,
      title: copy.title,
      keyMessage: copy.keyMessage,
      points: copy.points,
      status: 'planned',
      slideId: null,
      error: null
    };
  });
  return {
    version: 1,
    generatedAt: Date.now(),
    scenario: request.scenario || '',
    audience: request.audience || '',
    goal: request.goal || '',
    style: request.style || '',
    pageCount: items.length,
    items: items
  };
}

/**
 * 补齐角色覆盖：至少 cover/agenda/section/content/end 五类
 * @param {Array} items 大纲项
 * @returns {Array} 处理后的项
 */
function ensureRoleCoverage(items) {
  const list = items.slice();
  if (!list.length) return list;
  list[0].role = 'cover';
  if (list.length > 1) list[list.length - 1].role = 'end';
  if (list.length < 5) return list;
  const required = ['agenda', 'section', 'content', 'data'];
  const present = list.map(function (item) { return item.role; });
  required.forEach(function (role) {
    if (present.indexOf(role) >= 0) return;
    for (let i = 1; i < list.length - 1; i++) {
      const count = present.filter(function (item) { return item === list[i].role; }).length;
      if (count > 1) {
        present[i] = role;
        list[i].role = role;
        return;
      }
    }
  });
  return list;
}

/**
 * 规范化大纲：字段补齐、页数对齐、角色覆盖
 * @param {object} data 模型返回或已有大纲
 * @param {object} request 整稿请求
 * @returns {{outline:object, warnings:string[]}} 结果
 */
function normalizeOutline(data, request) {
  const warnings = [];
  const src = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const wanted = Math.min(MAX_DECK_PAGES, Math.max(1, Math.trunc(Number(request.pageCount) || 12)));
  let items = (Array.isArray(src.items) ? src.items : []).slice(0, MAX_DECK_PAGES).map(function (raw, index) {
    const item = raw && typeof raw === 'object' ? raw : {};
    let role = String(item.role || '');
    if (OUTLINE_ROLES.indexOf(role) < 0) {
      role = allocateRoles(wanted)[index] || 'content';
      warnings.push('第 ' + (index + 1) + ' 页角色缺失，已补齐为 ' + role);
    }
    const title = text(item.title, 60);
    const keyMessage = text(item.keyMessage, 120);
    const points = (Array.isArray(item.points) ? item.points : [])
      .slice(0, 5)
      .map(function (point) { return text(point, 80); })
      .filter(function (point) { return !!point; });
    if (!title) warnings.push('第 ' + (index + 1) + ' 页标题缺失，已本地补齐');
    if (!points.length) warnings.push('第 ' + (index + 1) + ' 页要点缺失，已本地补齐');
    const status = ['planned', 'generated', 'failed', 'skipped'].indexOf(item.status) >= 0 ? item.status : 'planned';
    return {
      id: 'oi_' + (index + 1),
      role: role,
      title: title || defaultCopy(role, index + 1, request).title,
      keyMessage: keyMessage || defaultCopy(role, index + 1, request).keyMessage,
      points: points.length ? points : defaultCopy(role, index + 1, request).points,
      status: status,
      slideId: typeof item.slideId === 'string' && item.slideId ? item.slideId : null,
      error: item.error == null ? null : text(item.error, 160)
    };
  });

  if (!items.length) {
    const fallback = localOutline(request);
    return { outline: fallback, warnings: ['模型没有返回可用大纲，已使用本地结构'] };
  }

  // 页数与请求对齐：多余截断，不足在结尾前补内容页
  if (items.length > wanted) items = items.slice(0, wanted);
  while (items.length < wanted) {
    const roleList = allocateRoles(wanted);
    const index = items.length;
    const role = roleList[index] || 'content';
    const copy = defaultCopy(role, index + 1, request);
    items.splice(items.length, 0, {
      id: 'oi_' + (index + 1),
      role: role,
      title: copy.title,
      keyMessage: copy.keyMessage,
      points: copy.points,
      status: 'planned',
      slideId: null,
      error: null
    });
  }

  items = ensureRoleCoverage(items);
  items.forEach(function (item, index) { item.id = 'oi_' + (index + 1); });

  return {
    outline: {
      version: 1,
      generatedAt: Date.now(),
      scenario: text(src.scenario || request.scenario, 60),
      audience: text(src.audience || request.audience, 60),
      goal: text(src.goal || request.goal, 120),
      style: text(src.style || request.style, 60),
      pageCount: items.length,
      items: items
    },
    warnings: warnings.slice(0, 8)
  };
}

/**
 * 生成大纲：优先模型，失败时本地补齐
 * @param {object} agent Agent 运行状态
 * @param {object} [options] pageCount / outline / onDelta
 * @returns {Promise<object>} {ok, outline, warnings, error}
 */
async function planDeckOutline(agent, options) {
  const opts = options || {};
  const request = extractDeckRequest(agent && agent.promptText ? agent.promptText : '');
  if (opts.pageCount != null) request.pageCount = Math.trunc(Number(opts.pageCount) || request.pageCount);
  if (opts.style) request.style = String(opts.style).slice(0, 60);
  if (opts.scenario) request.scenario = String(opts.scenario).slice(0, 60);

  if (request.pageCount < MIN_DECK_PAGES || request.pageCount > MAX_DECK_PAGES) {
    return {
      ok: false,
      outline: null,
      warnings: [],
      error: {
        code: 'E_PAGE_RANGE',
        message: '页数 ' + request.pageCount + ' 超出 ' + MIN_DECK_PAGES + '–' + MAX_DECK_PAGES + '，请拆分后再生成'
      }
    };
  }
  if (opts.outline) {
    const normalized = normalizeOutline(opts.outline, request);
    return { ok: true, outline: normalized.outline, warnings: normalized.warnings, error: null };
  }

  let data = null;
  let warning = '';
  try {
    const res = await aiPipelineCall({
      system: [
        '你是整稿大纲策划 Agent。只输出 JSON，不要 Markdown、解释或代码块。',
        '返回结构：',
        '{"scenario":"","audience":"","goal":"","style":"","pageCount":12,',
        '"items":[{"role":"cover|agenda|section|content|data|end","title":"","keyMessage":"","points":[""]}]}',
        '规则：',
        '- items 数量必须等于用户要求的页数；第一页 cover，最后一页 end，至少出现 agenda / section / content 各一次。',
        '- 每个 title 不超过 20 字；keyMessage 不超过 40 字；points 3–5 条，每条不超过 40 字。',
        '- 只规划“讲什么”，不要写坐标、颜色、字号。',
        '- 只输出 JSON。'
      ].join('\n'),
      user: [
        '用户需求：' + (agent.promptText || ''),
        '页数要求：' + request.pageCount + ' 页',
        '场景：' + request.scenario,
        '风格：' + (request.style || '不限'),
        '受众：' + (request.audience || '不限')
      ].join('\n'),
      maxTokens: 3000,
      temperature: 0.4,
      timeout: 45000,
      onDelta: typeof opts.onDelta === 'function' ? opts.onDelta : undefined
    });
    data = res.data;
  } catch (err) {
    warning = '大纲模型暂不可用（' + (err && err.message ? err.message : '未知错误') + '），已使用本地结构';
  }

  if (!data) {
    const outline = localOutline(request);
    return {
      ok: true,
      outline: outline,
      warnings: [warning || '模型没有返回大纲，已使用本地结构'],
      error: null
    };
  }
  const normalized = normalizeOutline(data, request);
  if (warning) normalized.warnings.unshift(warning);
  return { ok: true, outline: normalized.outline, warnings: normalized.warnings, error: null };
}

/**
 * 大纲要点转内容块，省掉每页一次文本 Agent 调用
 * @param {object} item 大纲项
 * @returns {object} content 块
 */
function outlineToContent(item) {
  const src = item && typeof item === 'object' ? item : {};
  const points = (Array.isArray(src.points) ? src.points : []).slice(0, 5).map(function (point) {
    return text(point, 80);
  }).filter(Boolean);
  const dataPoints = [];
  points.forEach(function (point) {
    const match = point.match(/([^\d]{1,10}?)(\d+(?:\.\d+)?\s*(?:%|万|亿|个|人|天|小时|倍|分|元|美元)?)/);
    if (match && dataPoints.length < 3) {
      dataPoints.push({ label: text(match[1], 20) || '指标', value: text(match[2], 20) });
    }
  });
  return {
    title: text(src.title, 40),
    subtitle: text(src.keyMessage, 80),
    sections: [{
      heading: text(src.title, 40),
      body: text(src.keyMessage, 240),
      items: points
    }],
    dataPoints: dataPoints,
    summary: '来自大纲：' + (text(src.title, 20) || '未命名页')
  };
}

/**
 * 预算：整稿模型调用数（意图识别 1 次 + 大纲 1 次 + 每页 2 次）
 * @param {number} pageCount 页数
 * @returns {number} 预计调用数
 */
function estimateDeckCalls(pageCount) {
  const pages = Math.max(0, Math.trunc(Number(pageCount) || 0));
  return Math.min(MAX_DECK_CALLS, pages * 2 + 2);
}

/**
 * 把大纲转成按顺序排列的页任务
 * @param {object} outline 大纲
 * @param {object} theme 主题
 * @returns {Array} 页任务
 */
function buildPageTasks(outline, theme) {
  const items = outline && Array.isArray(outline.items) ? outline.items : [];
  return items.map(function (item, index) {
    const role = OUTLINE_ROLES.indexOf(item.role) >= 0 ? item.role : 'content';
    const skeleton = pickSkeleton(role, index);
    return {
      index: index,
      outlineId: item.id,
      role: role,
      roleLabel: ROLE_LABELS[role] || role,
      title: item.title,
      keyMessage: item.keyMessage,
      points: (item.points || []).slice(),
      skeleton: skeleton,
      theme: theme
    };
  });
}

/**
 * 把字号吸附到主题 5 级字阶
 * @param {number} size 原字号
 * @param {number[]} scale 字阶
 * @returns {number} 吸附后的字号
 */
function snapFontSize(size, scale) {
  const value = Number(size);
  if (!isFinite(value) || !scale.length) return scale[0] || 16;
  let best = scale[0];
  let gap = Math.abs(best - value);
  scale.forEach(function (item) {
    const diff = Math.abs(item - value);
    if (diff < gap) { best = item; gap = diff; }
  });
  return best;
}

/**
 * 十六进制颜色转 RGB
 * @param {string} hex 颜色
 * @returns {number[]} [r,g,b]
 */
function hexRgb(hex) {
  const value = String(hex || '').replace('#', '');
  const full = value.length === 3 ? value.split('').map(function (c) { return c + c; }).join('') : value;
  return [0, 2, 4].map(function (i) { return parseInt(full.slice(i, i + 2), 16) || 0; });
}

/**
 * 找到调色板中最近的颜色
 * @param {string} color 原颜色
 * @param {string[]} palette 调色板
 * @returns {string} 最近颜色
 */
function nearestPaletteColor(color, palette) {
  const list = (palette || []).filter(function (item) { return typeof item === 'string' && item; });
  if (!list.length) return color;
  const source = hexRgb(color);
  let best = list[0];
  let gap = Infinity;
  list.forEach(function (item) {
    const rgb = hexRgb(item);
    const diff = Math.pow(rgb[0] - source[0], 2) + Math.pow(rgb[1] - source[1], 2) + Math.pow(rgb[2] - source[2], 2);
    if (diff < gap) { best = item; gap = diff; }
  });
  return best;
}

/**
 * 主题调色板（去重、小写）
 * @param {object} theme 主题
 * @returns {string[]} 调色板
 */
function themePalette(theme) {
  const palette = theme && theme.palette ? theme.palette : {};
  return [palette.primary, palette.secondary, palette.accent]
    .concat(Array.isArray(palette.neutrals) ? palette.neutrals : [])
    .filter(function (item) { return typeof item === 'string' && item; });
}

/**
 * 把单个元素限制在安全边距内（满幅背景除外）
 * @param {object} element 元素
 */
function clampMargin(element) {
  if (!element) return;
  const fullBleed = element.w >= CANVAS_W * 0.9 && element.h >= CANVAS_H * 0.9;
  if (fullBleed) return;
  element.w = Math.min(element.w, CANVAS_W - MARGIN * 2);
  element.h = Math.min(element.h, CANVAS_H - MARGIN * 2);
  element.x = Math.max(MARGIN, Math.min(element.x, CANVAS_W - MARGIN - element.w));
  element.y = Math.max(MARGIN, Math.min(element.y, CANVAS_H - MARGIN - element.h));
}

/**
 * 判断外框是否完整包含内框
 * @param {object} outer 外框
 * @param {object} inner 内框
 * @param {number} [pad] 容差
 * @returns {boolean} 是否包含
 */
function containsRect(outer, inner, pad) {
  const gap = pad || 0;
  return Number(inner.x) >= Number(outer.x) - gap &&
    Number(inner.y) >= Number(outer.y) - gap &&
    Number(inner.x) + Number(inner.w) <= Number(outer.x) + Number(outer.w) + gap &&
    Number(inner.y) + Number(inner.h) <= Number(outer.y) + Number(outer.h) + gap;
}

/**
 * 判断是否为不透明形状（可作底衬，也可能遮挡文字）
 * @param {object} element 元素
 * @returns {boolean} 是否不透明
 */
function isOpaqueShape(element) {
  if (!element || element.type !== 'shape') return false;
  const opacity = element.fillOpacity == null ? 1 : Number(element.fillOpacity);
  return !!element.fill && opacity >= 0.6 && Number(element.w) >= 24 && Number(element.h) >= 24;
}

/**
 * 判断两个矩形是否相交
 * @param {object} a 矩形
 * @param {object} b 矩形
 * @returns {number} 相交面积
 */
function overlapArea(a, b) {
  const left = Math.max(Number(a.x) || 0, Number(b.x) || 0);
  const top = Math.max(Number(a.y) || 0, Number(b.y) || 0);
  const right = Math.min((Number(a.x) || 0) + (Number(a.w) || 0), (Number(b.x) || 0) + (Number(b.w) || 0));
  const bottom = Math.min((Number(a.y) || 0) + (Number(a.h) || 0), (Number(b.y) || 0) + (Number(b.h) || 0));
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

/**
 * 文本框重叠比例：只有纵向压住一半以上、且相互面积占比够大才算叠字
 * （文本框通常留了行距与内边距，轻微相交不算）
 * @param {object} a 文本框
 * @param {object} b 文本框
 * @returns {number} 0–1 的重叠比例
 */
function textBoxOverlap(a, b) {
  const inter = overlapArea(a, b);
  if (inter <= 0) return 0;
  const aH = Number(a.h) || 0;
  const bH = Number(b.h) || 0;
  const minH = Math.min(aH, bH) || 1;
  const vOverlap = Math.min((Number(a.y) || 0) + aH, (Number(b.y) || 0) + bH) -
    Math.max(Number(a.y) || 0, Number(b.y) || 0);
  if (vOverlap < minH * 0.5) return 0;
  const minArea = Math.min(
    Math.max(1, (Number(a.w) || 0) * aH),
    Math.max(1, (Number(b.w) || 0) * bH)
  );
  return inter / minArea;
}

/**
 * 生成页规范化：字号取自主题、颜色收敛到调色板、标题锚点对齐骨架
 * @param {object} compiled 编译结果（mode=full）
 * @param {object} skeleton 骨架
 * @param {object} theme 主题
 * @param {object} [options] pageNumber / role
 * @returns {{background:object, elements:Array}} 规范化页面
 */
function normalizeDeckPage(compiled, skeleton, theme, options) {
  const opts = options || {};
  const scale = themeScale(theme);
  const palette = themePalette(theme);
  const source = compiled && Array.isArray(compiled.elements) ? deepClone(compiled.elements) : [];
  let elements = source.filter(function (element) {
    if (!element || typeof element !== 'object') return false;
    // 禁止用整页图片承载内容
    if (element.type === 'image' && element.w >= CANVAS_W * 0.9 && element.h >= CANVAS_H * 0.9) return false;
    return true;
  });

  const texts = elements.filter(function (element) { return element.type === 'text'; });
  // 模型自写的页码（04 / 12、第 4 页、底部小号纯数字）会与生成页码重复，先剔除
  const pageNumBox = skeleton && skeleton.pageNumber ? skeleton.pageNumber : null;
  const modelPageNumbers = texts.filter(function (element) {
    const raw = String(element.text || '').trim();
    if (!raw) return false;
    if (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(raw)) return true;
    if (/^第\s*\d{1,3}\s*页(\s*[/共]\s*\d{1,3}\s*页?)?$/.test(raw)) return true;
    if (!/^\d{1,3}$/.test(raw)) return false;
    const small = Number(element.fontSize || 0) <= 20;
    const bottom = Number(element.y) >= CANVAS_H - 120;
    const nearSlot = !!pageNumBox &&
      Math.abs(Number(element.x) - pageNumBox.x) <= 140 &&
      Math.abs(Number(element.y) - pageNumBox.y) <= 70;
    return small && (bottom || nearSlot);
  });
  if (modelPageNumbers.length) {
    elements = elements.filter(function (element) { return modelPageNumbers.indexOf(element) < 0; });
    texts.splice.apply(texts, [0, texts.length].concat(elements.filter(function (element) {
      return element.type === 'text';
    })));
  }
  const fontFamily = theme.fontFamily || '';
  texts.forEach(function (element) {
    element.fontSize = snapFontSize(element.fontSize, scale);
    if (element.color) element.color = nearestPaletteColor(element.color, palette);
    // 字体只允许来自主题（主题字体本身来自 FONT_FAMILIES 白名单）
    if (fontFamily) element.fontFamily = fontFamily;
  });

  // 标题锚点：字号最大的文本
  let titleEl = null;
  texts.forEach(function (element) {
    if (!titleEl || Number(element.fontSize) > Number(titleEl.fontSize)) titleEl = element;
  });
  if (titleEl && skeleton && skeleton.title) {
    titleEl.x = skeleton.title.x;
    titleEl.y = skeleton.title.y;
    titleEl.w = Math.min(Math.max(Number(titleEl.w) || skeleton.title.w, 200), CANVAS_W - MARGIN * 2);
  }

  // 副标题锚点：字号第二大的文本
  const others = texts.filter(function (element) { return element !== titleEl; })
    .sort(function (a, b) { return Number(b.fontSize) - Number(a.fontSize); });
  const subtitleEl = skeleton && skeleton.subtitle ? (others[0] || null) : null;
  if (subtitleEl) {
    subtitleEl.x = skeleton.subtitle.x;
    subtitleEl.y = skeleton.subtitle.y;
  }

  // 骨架约束扩展到正文与装饰：正文收进正文区，细装饰条限长，避免压标题或横贯页面
  const bodyBox = skeleton && skeleton.body ? skeleton.body
    : { x: MARGIN, y: MARGIN, w: CANVAS_W - MARGIN * 2, h: CANVAS_H - MARGIN * 2 };
  elements.forEach(function (element) {
    if (element === titleEl || element === subtitleEl) return;
    if (element.type === 'image') {
      clampMargin(element);
      return;
    }
    const isRule = element.type === 'shape' &&
      (element.shape === 'line' || (Number(element.h) <= 8 && Number(element.w) > Number(element.h)));
    element.w = Math.min(Number(element.w) || 0, isRule ? Math.min(240, bodyBox.w) : bodyBox.w);
    element.h = Math.min(Number(element.h) || 0, bodyBox.h);
    element.x = Math.max(bodyBox.x, Math.min(Number(element.x) || 0, bodyBox.x + bodyBox.w - element.w));
    element.y = Math.max(bodyBox.y, Math.min(Number(element.y) || 0, bodyBox.y + bodyBox.h - element.h));
  });

  // 纯数字 / 符号类短文本按实际行高保证不溢出；锚点文本不挪位置，改为降字号
  const NUMERIC = /^[\s\d%+\-–—→←↑↓/·.,:：()（）]+$/;
  elements.forEach(function (element) {
    if (element.type !== 'text') return;
    const text = String(element.text || '').trim();
    if (!text || text.length > 6 || !NUMERIC.test(text)) return;
    const lineHeight = Number(element.lineHeight) > 0 ? Number(element.lineHeight) : 1.35;
    const need = Math.ceil(Number(element.fontSize || 0) * lineHeight) + 2;
    if (Number(element.h) >= need) return;
    if (element !== titleEl && element !== subtitleEl) {
      element.h = Math.min(need, bodyBox.h);
      return;
    }
    const fit = scale.filter(function (size) { return Math.ceil(size * lineHeight) + 2 <= Number(element.h); });
    if (fit.length) element.fontSize = Math.max.apply(null, fit);
    else element.h = Math.min(need, bodyBox.h);
  });

  // 文本框之间不能叠字：按 y 排序依次下移错行；底部放不下就降字号、截断，最后才丢弃
  const resolveTextOverlaps = function () {
    const ordered = texts.slice().sort(function (a, b) {
      return (Number(a.y) - Number(b.y)) || (Number(a.x) - Number(b.x));
    });
    const placed = [];
    [titleEl, subtitleEl].forEach(function (anchor) {
      if (anchor && ordered.indexOf(anchor) >= 0) placed.push(anchor);
    });
    ordered.forEach(function (text) {
      if (text === titleEl || text === subtitleEl) return;
      let guard = 0;
      while (guard < 12) {
        const clash = placed.filter(function (other) { return textBoxOverlap(text, other) >= 0.2; })[0];
        if (!clash) break;
        const bottom = bodyBox.y + bodyBox.h;
        const below = Number(clash.y) + Number(clash.h) + 6;
        if (below + Number(text.h) <= bottom) {
          text.y = below;
          guard += 1;
          continue;
        }
        // 下方放不下就试着挪到上方
        const above = Number(clash.y) - 6 - Number(text.h);
        if (above >= bodyBox.y) {
          text.y = above;
          guard += 1;
          continue;
        }
        // 上下都没有空间：单行文本降一档字号，仍不行就截断并丢弃这一条
        const lineHeight = Number(text.lineHeight) > 0 ? Number(text.lineHeight) : 1.35;
        const singleLine = Number(text.h) <= Math.ceil(Number(text.fontSize || 0) * lineHeight) + 6;
        const smaller = singleLine ? scale.filter(function (size) { return size < Number(text.fontSize || 0); }) : [];
        if (smaller.length) {
          text.fontSize = Math.max.apply(null, smaller);
          text.h = Math.ceil(text.fontSize * lineHeight) + 2;
          guard += 1;
          continue;
        }
        const raw = String(text.text || '');
        if (raw.length > 8) {
          text.text = raw.slice(0, Math.max(6, raw.length - 8)) + '…';
          text.__truncated = true;
        }
        text.__dropText = true;
        break;
      }
      // 上下反复挪动仍没位置时丢弃这一条，避免整页因叠字被拒稿
      if (!text.__dropText && placed.some(function (other) { return textBoxOverlap(text, other) >= 0.2; })) {
        text.__dropText = true;
      }
      if (!text.__dropText) placed.push(text);
    });
    const dropped = texts.filter(function (text) { return text.__dropText; });
    if (!dropped.length) return;
    elements = elements.filter(function (element) { return dropped.indexOf(element) < 0; });
    dropped.forEach(function (element) {
      const at = texts.indexOf(element);
      if (at >= 0) texts.splice(at, 1);
    });
  };
  resolveTextOverlaps();

  // 正文被不透明形状遮挡时自动移位；完整包住文字且先绘制的形状视为底衬
  const entries = elements.map(function (element, index) { return { el: element, i: index }; });
  const opaque = entries.filter(function (item) { return isOpaqueShape(item.el); });
  const floatTexts = texts.filter(function (element) {
    return element !== titleEl && element !== subtitleEl;
  });
  floatTexts.forEach(function (text) {
    opaque.forEach(function (shape) {
      if (overlapArea(text, shape.el) <= 400) return;
      const index = elements.indexOf(text);
      const backing = containsRect(shape.el, text, 2) && shape.i < index;
      if (backing) return;
      const gap = 8;
      if (Number(shape.el.y) + Number(shape.el.h) + gap + Number(text.h) <= bodyBox.y + bodyBox.h) {
        text.y = Number(shape.el.y) + Number(shape.el.h) + gap;
      } else if (Number(shape.el.y) - gap - Number(text.h) >= bodyBox.y) {
        text.y = Number(shape.el.y) - gap - Number(text.h);
      } else if (Number(shape.el.x) + Number(shape.el.w) + gap + Number(text.w) <= bodyBox.x + bodyBox.w) {
        text.x = Number(shape.el.x) + Number(shape.el.w) + gap;
      } else if (Number(shape.el.x) - gap - Number(text.w) >= bodyBox.x) {
        text.x = Number(shape.el.x) - gap - Number(text.w);
      }
      text.y = Math.max(bodyBox.y, Math.min(Number(text.y) || 0, bodyBox.y + bodyBox.h - Number(text.h)));
      text.x = Math.max(bodyBox.x, Math.min(Number(text.x) || 0, bodyBox.x + bodyBox.w - Number(text.w)));
      // 移位后与其它正文叠在一起时继续下移，避免两行字压在同一位置
      let guard = 0;
      while (guard < 4) {
        const clash = texts.filter(function (other) {
          return other !== text && other !== titleEl && other !== subtitleEl && overlapArea(text, other) > 400;
        })[0];
        if (!clash) break;
        const next = Number(clash.y) + Number(clash.h) + 8;
        if (next + Number(text.h) > bodyBox.y + bodyBox.h) break;
        text.y = next;
        guard += 1;
      }
    });
  });

  // 形状移位可能把文字挤到同一位置，再错行一次
  resolveTextOverlaps();

  // 细装饰条与任何文字相交时让位：优先上移，顶部没空间时下移；仍放不下则删掉装饰
  elements.forEach(function (rule) {
    if (rule.type !== 'shape') return;
    const thin = Number(rule.h) <= 8 && Number(rule.w) > Number(rule.h);
    if (!thin) return;
    const hits = texts.filter(function (text) { return overlapArea(rule, text) > 0; });
    if (!hits.length) return;
    const tops = hits.map(function (text) { return Number(text.y); });
    const bottoms = hits.map(function (text) { return Number(text.y) + Number(text.h); });
    const candidates = [Math.min.apply(null, tops) - Number(rule.h) - 6, Math.max.apply(null, bottoms) + 6]
      .concat(tops.map(function (y) { return y - Number(rule.h) - 6; }))
      .concat(bottoms.map(function (y) { return y + 6; }));
    for (let i = 0; i < candidates.length; i++) {
      const y = candidates[i];
      if (y < bodyBox.y || y + Number(rule.h) > bodyBox.y + bodyBox.h) continue;
      rule.y = y;
      const still = texts.some(function (text) { return overlapArea(rule, text) > 0; });
      if (!still) return;
    }
    rule.__drop = true;
  });
  elements = elements.filter(function (element) { return !element.__drop; });

  // 移位后仍相交时把文字调到最上层（后绘制），保证文字不被形状盖住
  [titleEl, subtitleEl].concat(floatTexts).forEach(function (text) {
    if (!text) return;
    const covered = opaque.some(function (shape) {
      if (overlapArea(text, shape.el) <= 400) return false;
      // 形状先绘制且完整包住文字 = 底衬，不必提层
      if (containsRect(shape.el, text, 2) && elements.indexOf(shape.el) < elements.indexOf(text)) return false;
      return elements.indexOf(shape.el) > elements.indexOf(text);
    });
    if (!covered) return;
    const at = elements.indexOf(text);
    if (at >= 0) {
      elements.splice(at, 1);
      elements.push(text);
    }
  });

  elements.forEach(clampMargin);

  // 每页附一个可编辑页码，位置来自骨架
  if (opts.pageNumber != null && skeleton && skeleton.pageNumber && opts.role !== 'cover' && opts.role !== 'end') {
    elements.push({
      id: 'pagenum_' + opts.pageNumber,
      type: 'text',
      text: String(opts.pageNumber).padStart(2, '0'),
      x: skeleton.pageNumber.x,
      y: skeleton.pageNumber.y,
      w: skeleton.pageNumber.w,
      h: skeleton.pageNumber.h,
      rotation: 0,
      fontSize: scale[scale.length - 1],
      fontFamily: theme.fontFamily,
      fontWeight: 500,
      italic: false,
      underline: false,
      color: (theme.palette && theme.palette.secondary) || '#52525b',
      align: 'right',
      valign: 'middle',
      lineHeight: 1.2,
      letterSpacing: 0,
      opacity: 1
    });
  }

  // AC-M1-01：每页至少 3 个元素；不足时补一条主题色装饰线与说明文本
  if (elements.length < 3 && skeleton) {
    const accent = (theme.palette && theme.palette.accent) || '#2f6bff';
    elements.push({
      id: 'rule_' + opts.pageNumber,
      type: 'shape',
      shape: 'rect',
      x: skeleton.title.x,
      y: Math.min(CANVAS_H - MARGIN - 4, skeleton.title.y + skeleton.title.h + 16),
      w: 120,
      h: 4,
      rotation: 0,
      fill: accent,
      fillOpacity: 1,
      stroke: accent,
      strokeWidth: 0,
      strokeOpacity: 1,
      radius: 2,
      opacity: 1
    });
    elements.push({
      id: 'note_' + opts.pageNumber,
      type: 'text',
      text: text((opts.title || (skeleton.name || '')) + ' · ' + (opts.roleLabel || ''), 40),
      x: skeleton.body.x,
      y: skeleton.body.y,
      w: Math.min(skeleton.body.w, 720),
      h: 48,
      rotation: 0,
      fontSize: scale[3] || 16,
      fontFamily: theme.fontFamily,
      fontWeight: 400,
      italic: false,
      underline: false,
      color: (theme.palette && theme.palette.secondary) || '#52525b',
      align: 'left',
      valign: 'top',
      lineHeight: 1.4,
      letterSpacing: 0,
      opacity: 1
    });
  }

  elements = elements.slice(0, 18);
  // 截断时保证标题仍在（标题是角色骨架的锚点，不能被挤掉）
  if (titleEl && elements.indexOf(titleEl) < 0 && elements.length) {
    elements[elements.length - 1] = titleEl;
  }
  const background = compiled && compiled.background && compiled.background.type
    ? deepClone(compiled.background)
    : { type: 'color', value: (theme.palette && theme.palette.neutrals && theme.palette.neutrals[0]) || '#ffffff' };
  if (background.type === 'image') {
    background.type = 'color';
    background.value = (theme.palette && theme.palette.neutrals && theme.palette.neutrals[0]) || '#ffffff';
  }
  return { background: background, elements: elements };
}

/**
 * 骨架合规检查：标题锚点、正文越界、正文压标题、装饰越界
 * @param {object} page 规范化页面 {background, elements}
 * @param {object} skeleton 骨架
 * @returns {{ok:boolean, errors:string[]}} 检查结果
 */
function checkSkeletonFit(page, skeleton) {
  const errors = [];
  const elements = page && Array.isArray(page.elements) ? page.elements : [];
  if (!skeleton || !elements.length) return { ok: true, errors: errors };
  const texts = elements.filter(function (element) { return element && element.type === 'text'; });
  if (!texts.length) return { ok: true, errors: errors };
  // 标题优先按锚点位置识别：数字标题可能被降过字号，不能只靠字号判断
  let titleEl = null;
  if (skeleton.title) {
    texts.forEach(function (element) {
      if (titleEl) return;
      if (Math.abs(Number(element.x) - skeleton.title.x) <= 1 && Math.abs(Number(element.y) - skeleton.title.y) <= 1) {
        titleEl = element;
      }
    });
  }
  if (!titleEl) {
    texts.forEach(function (element) {
      if (!titleEl || Number(element.fontSize) > Number(titleEl.fontSize)) titleEl = element;
    });
  }
  if (titleEl && skeleton.title) {
    if (Math.abs(Number(titleEl.x) - skeleton.title.x) > 1 || Math.abs(Number(titleEl.y) - skeleton.title.y) > 1) {
      errors.push('标题未对齐骨架锚点');
    }
  }
  const subtitleY = skeleton.subtitle ? skeleton.subtitle.y : null;
  const body = skeleton.body || { x: MARGIN, y: MARGIN, w: CANVAS_W - MARGIN * 2, h: CANVAS_H - MARGIN * 2 };
  const isPageNumber = function (element) {
    return String(element.id || '').indexOf('pagenum_') === 0;
  };
  texts.forEach(function (element) {
    if (element === titleEl || isPageNumber(element)) return;
    if (subtitleY != null && Math.abs(Number(element.y) - subtitleY) <= 1) return;
    if (Number(element.x) < body.x - 2 || Number(element.y) < body.y - 2 ||
      Number(element.x) + Number(element.w) > body.x + body.w + 2 ||
      Number(element.y) + Number(element.h) > body.y + body.h + 2) {
      errors.push('正文越出骨架正文区');
    }
  });
  if (titleEl) {
    const titleArea = Math.max(1, (Number(titleEl.w) || 0) * (Number(titleEl.h) || 0));
    texts.forEach(function (element) {
      if (element === titleEl || isPageNumber(element)) return;
      const area = Math.max(1, (Number(element.w) || 0) * (Number(element.h) || 0));
      const inter = overlapArea(titleEl, element);
      if (inter > Math.min(titleArea, area) * 0.15 && inter > 400) errors.push('正文与标题重叠');
    });
  }
  // 文本框之间不能互相叠字（同组多行 / 两个正文框同一 y）；标题与副标题是锚点对，不在此列
  const indexed = elements.map(function (element, index) { return { el: element, i: index }; });
  const plainTexts = indexed.filter(function (item) {
    return item.el && item.el.type === 'text' && !isPageNumber(item.el);
  });
  plainTexts.forEach(function (a, ai) {
    plainTexts.slice(ai + 1).forEach(function (b) {
      const pairAnchored = (a.el === titleEl && subtitleY != null && Math.abs(Number(b.el.y) - subtitleY) <= 1) ||
        (b.el === titleEl && subtitleY != null && Math.abs(Number(a.el.y) - subtitleY) <= 1);
      if (pairAnchored) return;
      if (textBoxOverlap(a.el, b.el) >= 0.2) errors.push('正文文本互相重叠');
    });
  });
  // 正文与不透明形状：完整包住且先绘制的算底衬，其余相交算遮挡
  const opaque = indexed.filter(function (item) { return isOpaqueShape(item.el); });
  indexed.forEach(function (item) {
    if (!item.el || item.el.type !== 'text') return;
    if (item.el === titleEl || isPageNumber(item.el)) return;
    if (subtitleY != null && Math.abs(Number(item.el.y) - subtitleY) <= 1) return;
    const area = Math.max(1, Number(item.el.w) * Number(item.el.h));
    opaque.forEach(function (shape) {
      const inter = overlapArea(item.el, shape.el);
      if (inter <= Math.min(area, 400) * 0.12) return;
      // 形状在文字之后绘制才算遮挡；文字在上层时视为可读
      if (shape.i < item.i) return;
      errors.push('正文被形状遮挡');
    });
  });
  // 细装饰条穿过文字（任何文字）都算压字：文字与装饰条不能相交
  indexed.forEach(function (rule) {
    const el = rule.el;
    if (!el || el.type !== 'shape') return;
    const thin = el.shape === 'line' || (Number(el.h) <= 8 && Number(el.w) > Number(el.h));
    if (!thin) return;
    indexed.forEach(function (item) {
      if (!item.el || item.el.type !== 'text' || isPageNumber(item.el)) return;
      if (overlapArea(el, item.el) > 4) errors.push('文字与装饰条重叠');
    });
  });
  elements.forEach(function (element) {
    if (!element || element.type !== 'shape') return;
    const isRule = element.shape === 'line' || (Number(element.h) <= 8 && Number(element.w) > Number(element.h));
    if (Number(element.x) < MARGIN - 1 || Number(element.y) < MARGIN - 1 ||
      Number(element.x) + Number(element.w) > CANVAS_W - MARGIN + 1 ||
      Number(element.y) + Number(element.h) > CANVAS_H - MARGIN + 1) {
      errors.push('装饰越出安全边距');
    }
    if (isRule && Number(element.w) > Math.min(240, body.w) + 1) errors.push('装饰条长度超出骨架上限');
  });
  const unique = errors.filter(function (item, index) { return errors.indexOf(item) === index; });
  return { ok: unique.length === 0, errors: unique };
}

/**
 * 整稿颜色收敛：同 deck 文本主色不超过 3 种
 * @param {Array} pages 页面数组（每项含 elements）
 * @param {object} theme 主题
 * @returns {Array} 处理后的页面
 */
function capDeckTextColors(pages, theme) {
  const counts = Object.create(null);
  pages.forEach(function (page) {
    (page.elements || []).forEach(function (element) {
      if (element.type !== 'text' || !element.color) return;
      const key = String(element.color).toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    });
  });
  const kept = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 3);
  if (!kept.length) return pages;
  // 强调色用于数据/亮点文本，若在稿子里出现过就挤进保留集，避免全篇只剩灰阶
  const accent = theme && theme.palette && theme.palette.accent ? String(theme.palette.accent).toLowerCase() : '';
  if (accent && counts[accent] && kept.indexOf(accent) < 0 && kept.length === 3) kept[2] = accent;
  pages.forEach(function (page) {
    (page.elements || []).forEach(function (element) {
      if (element.type !== 'text' || !element.color) return;
      const key = String(element.color).toLowerCase();
      if (kept.indexOf(key) >= 0) return;
      // 只收敛到保留的 3 种颜色，不能再映射回色板，否则唯一色数会超过 3
      element.color = nearestColorIn(kept, element.color);
    });
  });
  return pages;
}

/**
 * 在给定颜色里找最近的一个（用于硬性收敛文本色）
 * @param {string[]} list 候选颜色
 * @param {string} color 目标颜色
 * @returns {string} 最近颜色
 */
function nearestColorIn(list, color) {
  const target = hexToRgb(color);
  if (!target) return list[0];
  let best = list[0];
  let bestDist = Infinity;
  list.forEach(function (item) {
    const rgb = hexToRgb(item);
    if (!rgb) return;
    const dist = Math.pow(rgb.r - target.r, 2) + Math.pow(rgb.g - target.g, 2) + Math.pow(rgb.b - target.b, 2);
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    }
  });
  return best;
}

/**
 * 十六进制颜色转 RGB
 * @param {string} color 颜色
 * @returns {{r:number,g:number,b:number}|null} RGB
 */
function hexToRgb(color) {
  const value = String(color || '').trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short) {
    return { r: parseInt(short[1] + short[1], 16), g: parseInt(short[2] + short[2], 16), b: parseInt(short[3] + short[3], 16) };
  }
  const full = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (full) {
    return { r: parseInt(full[1], 16), g: parseInt(full[2], 16), b: parseInt(full[3], 16) };
  }
  return null;
}

/**
 * 角色展示名
 * @param {string} role 角色
 * @returns {string} 名称
 */
function roleLabel(role) {
  return ROLE_LABELS[role] || String(role || '');
}

export {
  MIN_DECK_PAGES, MAX_DECK_PAGES, MAX_DECK_CALLS, MAX_PAGE_RETRIES, OUTLINE_ROLES, ROLE_LABELS,
  extractDeckRequest, allocateRoles, defaultCopy, localOutline, normalizeOutline, planDeckOutline,
  outlineToContent, estimateDeckCalls, buildPageTasks, normalizeDeckPage, checkSkeletonFit, capDeckTextColors,
  snapFontSize, nearestPaletteColor, themePalette, themeScale, roleLabel
};
