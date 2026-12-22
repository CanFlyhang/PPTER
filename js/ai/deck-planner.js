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
import { CANVAS_W, CANVAS_H, MARGIN, pickSkeleton, assignLayouts } from '../deck/skeletons.js';
import { themeScale } from '../deck/themes.js';
import { composePage } from '../deck/layout-compose.js';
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
      layout: null,
      title: copy.title,
      keyMessage: copy.keyMessage,
      intent: copy.keyMessage,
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
      layout: String(item.layout || '').slice(0, 4) || null,
      title: title || defaultCopy(role, index + 1, request).title,
      keyMessage: keyMessage || defaultCopy(role, index + 1, request).keyMessage,
      intent: text(item.intent, 30),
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
      layout: null,
      title: copy.title,
      keyMessage: copy.keyMessage,
      intent: copy.keyMessage,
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
        '你是整稿大纲策划 Agent，同时具备版式设计判断。只输出 JSON，不要 Markdown、解释或代码块。',
        '【视觉概念】Dark Editorial：近黑画布上的编辑部排版。一页只讲一个判断；用超大字号承担观点，',
        '用 1px 发丝线组织信息，只用一种强调色标记焦点。不要设计成商务模板或 Word 大纲。',
        '返回结构：',
        '{"scenario":"","audience":"","goal":"","style":"","pageCount":12,',
        '"items":[{"role":"cover|agenda|section|content|data|end","layout":"L01","title":"","keyMessage":"","intent":"","points":[""]}]}',
        '规则：',
        '- items 数量必须等于用户要求的页数；第一页 cover，最后一页 end，至少出现 agenda / section / content 各一次。',
        '- layout 只能按角色选：cover L01/L02；agenda L03/L04；section L05/L06；content L07/L08/L09；data L10/L11；end L12。',
        '- 内容页三种构图都要出现：L07 单主张三栏（有 3 条并列证据时）、L08 编辑双栏（正文较长时）、L09 右图出血（有图或产品形态时）。',
        '- 每个 title 不超过 18 字；keyMessage 不超过 34 字；intent 是「这一页要证明什么」，不超过 24 字。',
        '- points 3–5 条，每条 18–40 字，写成「不超过 10 字的判断句：至少 26 字的证据」，证据要带数字或具体事实。',
        '- 数据页 points 必须包含「数值 + 单位 + 标签 + 口径」，例如「转化率：32%（n=128，对比上一季度）」。',
        '- 同一 layout 在整稿中最多出现 2 次，且不要连续两页用同一版式。',
        '- 只规划「讲什么、用哪种版式」，不要写坐标、颜色、字号。',
        '- 只输出 JSON。'
      ].join('\n'),
      user: [
        '用户需求：' + (agent.promptText || ''),
        '页数要求：' + request.pageCount + ' 页',
        '场景：' + request.scenario,
        '风格：' + (request.style || 'Dark Editorial 深色编辑体'),
        '受众：' + (request.audience || '不限')
      ].join('\n'),
      maxTokens: 16000,
      temperature: 0.4,
      timeout: 120000,
      // 大纲是结构化 JSON：不采用流式，避免推理流被截断后只拿到空内容
      onDelta: undefined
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
  const layouts = assignLayouts(items);
  return items.map(function (item, index) {
    const role = OUTLINE_ROLES.indexOf(item.role) >= 0 ? item.role : 'content';
    const skeleton = layouts[index] || pickSkeleton(role, index);
    return {
      index: index,
      outlineId: item.id,
      role: role,
      roleLabel: ROLE_LABELS[role] || role,
      title: item.title,
      keyMessage: item.keyMessage,
      points: (item.points || []).slice(),
      intent: item.intent || '',
      skeleton: skeleton,
      layoutId: skeleton.layoutId,
      minUnits: skeleton.minUnits,
      theme: theme
    };
  });
}

/**
 * 字号吸附：8 档白名单 + ±2px 容差
 * - 与某一档相差 ≤2px 时吸附到该档；
 * - 否则吸附到最近档，但不再落到旧的 5 档稀疏值上（避免 28→24、20→16）
 * @param {number} size 原字号
 * @param {number[]} scale 字阶（8 档）
 * @returns {number} 吸附后的字号
 */
function snapFontSize(size, scale) {
  const list = (scale || []).filter(function (item) { return isFinite(Number(item)) && Number(item) > 0; })
    .map(Number).sort(function (a, b) { return a - b; });
  const value = Number(size);
  if (!isFinite(value) || !list.length) return list[0] || 16;
  for (let i = 0; i < list.length; i++) {
    if (Math.abs(list[i] - value) <= 2) return list[i];
  }
  let best = list[0];
  let gap = Math.abs(best - value);
  list.forEach(function (item) {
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
 * 去空白后的字符数（中文按 1 个字）
 * @param {*} value 文本
 * @returns {number} 字符数
 */
function charLen(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '').length;
}

/**
 * 截断文本并保留省略号
 * @param {*} value 文本
 * @param {number} max 最大字数
 * @returns {string} 结果
 */
function trimText(value, max) {
  const raw = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (charLen(raw) <= max) return raw;
  return raw.slice(0, Math.max(1, max - 1)).replace(/[，。；、,.;\s]+$/, '') + '…';
}

/**
 * 拆「判断句：证据」结构
 * @param {*} point 大纲要点
 * @returns {{label:string, evidence:string}} 判断句与证据
 */
function splitPoint(point) {
  const raw = String(point == null ? '' : point).replace(/\s+/g, ' ').trim();
  const at = raw.search(/[:：]/);
  if (at > 0 && at <= 14) {
    return { label: trimText(raw.slice(0, at), 10), evidence: raw.slice(at + 1).trim() };
  }
  const comma = raw.search(/[，,]/);
  if (comma > 2 && comma <= 12) {
    return { label: trimText(raw.slice(0, comma), 10), evidence: raw };
  }
  return { label: trimText(raw, 10), evidence: raw };
}

/**
 * 保证证据句达到最小字数；不足时用 keyMessage 补写，而不是留空卡
 * @param {*} evidence 证据
 * @param {number} min 最小字数
 * @param {*} fallback 补写来源
 * @returns {string} 证据
 */
function ensureEvidence(evidence, min, fallback, tailIndex) {
  let out = String(evidence == null ? '' : evidence).replace(/\s+/g, ' ').trim();
  if (charLen(out) >= min) return trimText(out, 90);
  const extra = String(fallback == null ? '' : fallback).replace(/\s+/g, ' ').trim();
  if (extra && out.indexOf(extra) < 0) {
    out = out ? out.replace(/[。；;]?$/, '；') + extra : extra;
  }
  const tails = ['，口径与样本可复核', '，来自试点实测记录', '，用于支撑本页结论'];
  // 同一页多个单元按序轮换补写句，避免每栏都以同一句结尾
  const start = Number.isFinite(tailIndex) ? Math.abs(Math.trunc(tailIndex)) % tails.length : 0;
  if (out) out = out.replace(/[。；;，,]+$/, '');
  let cursor = 0;
  while (charLen(out) < min && cursor < tails.length) {
    const tail = tails[(start + cursor) % tails.length];
    out += out ? tail : tail.replace(/^，/, '');
    cursor += 1;
  }
  return trimText(out, 90);
}

/**
 * 收集模型文本（去掉页码与重复空白），按字号从大到小
 * @param {object} compiled 编译结果
 * @returns {Array} [{text,size,x,y}]
 */
function collectModelTexts(compiled) {
  const source = compiled && Array.isArray(compiled.elements) ? compiled.elements : [];
  return source.filter(function (element) {
    if (!element || element.type !== 'text') return false;
    const raw = String(element.text || '').trim();
    if (!raw) return false;
    if (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(raw)) return false;
    if (/^第\s*\d{1,3}\s*页(\s*[/共]\s*\d{1,3}\s*页?)?$/.test(raw)) return false;
    return true;
  }).map(function (element) {
    return {
      text: String(element.text).replace(/\s+/g, ' ').trim(),
      size: Number(element.fontSize) || 16,
      x: Number(element.x) || 0,
      y: Number(element.y) || 0
    };
  }).sort(function (a, b) {
    return (b.size - a.size) || (a.y - b.y) || (a.x - b.x);
  });
}

/**
 * 把文本拆成「标签 + 证据」内容单元
 * @param {Array} texts 模型正文文本
 * @param {object} task 页任务
 * @param {object} layout 版式族
 * @param {number} minEvidence 证据最小字数
 * @returns {Array} 内容单元
 */
function collectUnits(texts, task, layout, minEvidence) {
  const units = [];
  const target = Math.min(4, Math.max(3, layout.minUnits || 3));
  const points = task && Array.isArray(task.points) ? task.points : [];
  // 大纲要点优先：它就是模型给出的「判断句 + 证据」，先保证内容单元完整
  points.forEach(function (point) {
    if (units.length >= target) return;
    const split = splitPoint(point);
    units.push({ label: split.label || ('要点 ' + (units.length + 1)), evidence: split.evidence });
  });

  let pending = '';
  texts.forEach(function (item) {
    if (units.length >= target) return;
    const raw = trimText(item.text, 90);
    const at = raw.search(/[:：]/);
    if (at > 0 && at <= 14) {
      units.push({ label: trimText(raw.slice(0, at), 10), evidence: raw.slice(at + 1) });
      return;
    }
    if (charLen(raw) <= 14 && !/[。；;]/.test(raw)) {
      pending = raw;
      return;
    }
    units.push({ label: pending || ('要点 ' + (units.length + 1)), evidence: raw });
    pending = '';
  });

  // 补写只用中性口径句：keyMessage 会作为本页主张显示，复用它会让每栏都以标题结尾
  const fallback = '';
  const labels = ['现状', '做法', '结果', '价值'];
  while (units.length < target) {
    units.push({ label: labels[units.length] || '要点', evidence: fallback });
  }

  const seen = Object.create(null);
  return units.map(function (unit, index) {
    const label = trimText(unit.label || labels[index] || '要点', 10) || ('要点 ' + (index + 1));
    const evidence = ensureEvidence(unit.evidence, minEvidence, fallback, index);
    return { label: label, evidence: evidence };
  }).filter(function (unit) {
    const key = unit.evidence.slice(0, 18);
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  }).slice(0, 4);
}

/**
 * 标题拆行：封面 96px 需要手动分两行，避免自动换行把行距吃掉
 * @param {*} title 标题
 * @param {number} maxPerLine 每行最大字数
 * @returns {string[]} 行
 */
function splitTitleLines(title, maxPerLine) {
  const raw = trimText(title, 24);
  if (charLen(raw) <= maxPerLine) return [raw];
  const punct = raw.search(/[，,。；;]/);
  if (punct > 1 && charLen(raw.slice(0, punct)) <= maxPerLine) {
    return [raw.slice(0, punct), raw.slice(punct + 1)].filter(Boolean).slice(0, 2);
  }
  const half = Math.min(maxPerLine, Math.ceil(charLen(raw) / 2));
  return [raw.slice(0, half), raw.slice(half)].filter(Boolean).slice(0, 2);
}

/**
 * 从大纲要点与模型文本里提取指标
 * @param {Array} texts 模型文本
 * @param {Array} points 大纲要点
 * @param {string} fallbackLabel 缺标签时的兜底
 * @returns {Array} 指标 [{value,unit,label,note}]
 */
function collectMetrics(texts, points, fallbackLabel) {
  const NUM_RE = /(-?\d+(?:\.\d+)?)\s*(%|×|万|亿|人|天|小时|分钟|秒|倍|分|元|页|所|间|台|个|项|条|次|度|年|月|日|校|套|家)?/;
  const list = [];
  const push = function (value, unit, label, note) {
    const numeric = Number(value);
    const hasUnit = !!unit;
    // 排除 01/02/03 这类序号（无单位、非小数、数值 < 10），避免把编号当数据
    if (!hasUnit && String(value).indexOf('.') < 0 && isFinite(numeric) && numeric < 10) return;
    const key = value + '|' + unit;
    if (list.some(function (item) { return item.value + '|' + item.unit === key; })) return;
    list.push({
      value: String(value),
      unit: unit || '',
      label: trimText(label || fallbackLabel || '指标', 18) || '指标',
      note: trimText(note || '', 36)
    });
  };
  (points || []).forEach(function (point) {
    const match = String(point || '').match(NUM_RE);
    if (!match) return;
    const split = splitPoint(point);
    push(match[1], match[2] || '', split.label, split.evidence);
  });
  texts.forEach(function (item) {
    if (charLen(item.text) > 28) return;
    const match = item.text.match(NUM_RE);
    if (!match) return;
    const label = item.text.replace(match[0], '').replace(/^[：:·\-\s]+/, '');
    push(match[1], match[2] || '', label, '');
  });
  return list.slice(0, 6);
}

/**
 * 构造版式文案：标题 / 引导句 / 内容单元 / 指标 / 图表 / 联系
 * @param {object} compiled 模型编译结果
 * @param {object} layout 版式族
 * @param {object} options 页选项
 * @param {object} theme 主题
 * @returns {object} 文案
 */
function buildLayoutCopy(compiled, layout, options, theme) {
  const opts = options || {};
  const task = opts.task || {};
  const texts = collectModelTexts(compiled);
  const role = opts.role || (layout && layout.role) || 'content';
  const index = opts.pageNumber == null ? 1 : Number(opts.pageNumber);
  const minEvidence = role === 'content' ? 28 : 18;

  const titleText = texts[0] ? texts[0].text : '';
  // 标题与引导句以大纲为准：版式模型的最大字号文本可能是数字，不能当页标题
  const outlineTitle = trimText(task.title || '', 18);
  const title = outlineTitle || trimText(titleText || opts.title || '未命名页面', 18);
  const second = texts.slice(1).filter(function (item) {
    return charLen(item.text) >= 6 && item.size < (texts[0] ? texts[0].size : 0);
  })[0];
  const claimSource = layout && layout.layoutId === 'L08'
    ? (task.intent || task.keyMessage || (second && second.text))
    : (task.keyMessage || (second && second.text));
  const claim = trimText(claimSource || title, 34);
  let subtitle = trimText(task.keyMessage || (second && second.text) || title, 34);
  // 仅 L09 同时渲染主张与引导句，重复才清空；封面/结尾的副文不能因与主张相同被吃掉
  if (subtitle === claim && layout && layout.layoutId === 'L09') subtitle = '';
  if (subtitle === title) subtitle = '';
  const bodyTexts = texts.filter(function (item) {
    return item.text !== titleText && (!second || item.text !== second.text);
  }).sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });

  let units = collectUnits(bodyTexts, task, layout, minEvidence);
  if (!units.length) {
    units = [0, 1, 2].map(function (n) {
      return { label: ['现状', '做法', '结果'][n], evidence: ensureEvidence(task.keyMessage || title, minEvidence, '') };
    });
  }

  const points = Array.isArray(task.points) ? task.points : [];
  const agenda = [];
  const agendaSeen = Object.create(null);
  points.slice(0, 6).forEach(function (point, n) {
    const split = splitPoint(point);
    const title = trimText(split.label || ('第 ' + (n + 1) + ' 部分'), 12);
    if (agendaSeen[title]) return;
    agendaSeen[title] = true;
    agenda.push({
      title: title,
      desc: ensureEvidence(split.evidence, 14, task.keyMessage)
    });
  });
  units.forEach(function (unit) {
    if (agenda.length >= 4) return;
    const title = trimText(unit.label, 12);
    if (agendaSeen[title]) return;
    agendaSeen[title] = true;
    agenda.push({ title: title, desc: ensureEvidence(unit.evidence, 14, task.keyMessage) });
  });

  const facts = points.slice(0, 3).map(function (point) {
    return trimText(String(point || '').replace(/[:：]/, ' · '), 56);
  });
  while (facts.length < 3) facts.push(trimText(units[facts.length] ? units[facts.length].label : title, 30));

  const metrics = collectMetrics(texts.filter(function (item) {
    return item.text !== titleText && item.text !== title && item.text !== task.keyMessage;
  }), points, task.title);
  if (metrics.length && !metrics[0].note) metrics[0].note = trimText(task.keyMessage || '', 36);
  if (metrics.length && metrics[0].label === (task.title || '')) metrics[0].label = trimText(task.title || '主指标', 18);
  const chartBars = (metrics.length ? metrics : units).slice(0, 3).map(function (item, n) {
    if (item.value == null) {
      return { value: '—', unit: '', label: trimText(item.label || ('指标 ' + (n + 1)), 8) };
    }
    return { value: item.value, unit: item.unit || '', label: trimText(item.label || ('指标 ' + (n + 1)), 8) };
  });

  const conclusions = units.slice(0, 3).map(function (unit) {
    return { title: unit.label, desc: unit.evidence };
  });

  const contacts = points.slice(0, 3).map(function (point, n) {
    const split = splitPoint(point);
    return {
      label: trimText(split.label || ('联系 ' + (n + 1)), 14),
      value: trimText(split.evidence || task.keyMessage || point, 44)
    };
  });
  while (contacts.length < 3) {
    contacts.push({ label: '联系方式', value: trimText(task.keyMessage || '欢迎交流与提问', 44) });
  }

  const partNo = String(Math.max(1, index)).padStart(2, '0');
  const eyebrowMap = {
    content: pad2(index) + ' · ' + trimText(task.title || title, 16),
    data: pad2(index) + ' · 数据与结论',
    section: 'PART ' + partNo,
    agenda: '目录 / CONTENTS',
    cover: 'PPTER 2.0',
    end: 'THANK YOU'
  };

  return {
    eyebrow: eyebrowMap[role] || eyebrowMap.content,
    title: title,
    titleLines: role === 'cover' ? splitTitleLines(title, layout && layout.layoutId === 'L02' ? 5 : 9) : [title],
    subtitle: subtitle,
    claim: claim,
    partNo: partNo,
    units: units,
    facts: facts,
    agenda: agenda.slice(0, 6),
    metrics: metrics,
    chart: {
      title: trimText(task.title || '关键指标', 18),
      bars: chartBars
    },
    conclusions: conclusions,
    contacts: contacts,
    meta: [
      role === 'cover' ? (task.scenario || '产品路演') : (task.scenario || '演示文稿'),
      task.audience || '评委与投资人',
      '2026'
    ],
    source: trimText('依据 / ' + (task.keyMessage || task.title || '大纲要点'), 46),
    sideNote: trimText(task.keyMessage || '', 40),
    footer: trimText((task.title || title) + '　｜　PPTER 2.0', 48),
    conclusion: trimText(claim || task.keyMessage || '', 40)
  };
}

/**
 * 两位页码
 * @param {number} value 页码
 * @returns {string} 两位字符串
 */
function pad2(value) {
  return String(Math.max(0, Math.trunc(Number(value) || 0))).padStart(2, '0');
}

/**
 * 生成页规范化：按版式族槽位合成元素、字号取自 8 档字阶、颜色收敛到调色板
 * @param {object} compiled 编译结果（mode=full）
 * @param {object} skeleton 版式族
 * @param {object} theme 主题
 * @param {object} [options] pageNumber / role / task
 * @returns {{background:object, elements:Array}} 规范化页面
 */
function normalizeDeckPage(compiled, skeleton, theme, options) {
  const opts = options || {};
  const layout = skeleton || pickSkeleton(opts.role || 'content', opts.pageNumber || 0);
  const copy = buildLayoutCopy(compiled, layout, opts, theme);
  let elements = composePage(layout, theme, copy, {
    pageNumber: opts.pageNumber,
    role: opts.role
  });

  const scale = themeScale(theme);
  const palette = themePalette(theme);
  elements.forEach(function (element) {
    if (!element || element.type !== 'text') return;
    element.fontSize = snapFontSize(element.fontSize, scale);
    if (element.color) element.color = nearestPaletteColor(element.color, palette);
    if (theme && theme.fontFamily) element.fontFamily = theme.fontFamily;
  });

  // 纯数字 / 符号短文本按实际行高抬框高，避免纵向溢出
  const NUMERIC = /^[\s\d%+\-–—→←↑↓/·.,:：()（）×]+$/;
  elements.forEach(function (element) {
    if (!element || element.type !== 'text') return;
    const raw = String(element.text || '').trim();
    if (!raw || raw.length > 6 || !NUMERIC.test(raw)) return;
    const lineHeight = Number(element.lineHeight) > 0 ? Number(element.lineHeight) : 1.35;
    const need = Math.ceil(Number(element.fontSize || 0) * lineHeight) + 2;
    if (Number(element.h) < need) element.h = need;
  });

  // 形状先绘制、文字后绘制：保证任何底板都不会盖住文字
  elements = elements.filter(function (element) { return element && element.type; });
  const shapes = elements.filter(function (element) { return element.type !== 'text'; });
  const texts = elements.filter(function (element) { return element.type === 'text'; });
  const background = {
    type: 'color',
    value: (theme && theme.palette && theme.palette.neutrals && theme.palette.neutrals[0]) || '#0a0a0d'
  };
  return { background: background, elements: shapes.concat(texts) };
}

/**
 * 骨架合规检查：标题锚点、安全边距、互叠、遮挡、装饰压字、短条装饰
 * @param {object} page 规范化页面 {background, elements}
 * @param {object} skeleton 版式族
 * @returns {{ok:boolean, errors:string[]}} 检查结果
 */
function checkSkeletonFit(page, skeleton) {
  const errors = [];
  const elements = page && Array.isArray(page.elements) ? page.elements : [];
  if (!skeleton || !elements.length) return { ok: true, errors: errors };
  const texts = elements.filter(function (element) { return element && element.type === 'text'; });
  if (!texts.length) return { ok: true, errors: errors };
  const isPageNumber = function (element) {
    return String(element.id || '').indexOf('pagenum_') === 0;
  };
  const title = skeleton.title;
  if (title) {
    const anchored = texts.some(function (element) {
      return Math.abs(Number(element.x) - title.x) <= 1 && Math.abs(Number(element.y) - title.y) <= 1;
    });
    if (!anchored) errors.push('标题未对齐版式锚点');
  }
  // 文字不得越出 64 安全边距；衬底数字与数字层可略微出血，图像 / 色块允许出血
  texts.forEach(function (element) {
    if (isPageNumber(element) || String(element.id || '') === 'footer' || Number(element.y) >= 640) return;
    if (Number(element.opacity) < 0.2 || Number(element.fontSize) >= 96) return;
    if (Number(element.x) < MARGIN - 1 || Number(element.y) < MARGIN - 1 ||
      Number(element.x) + Number(element.w) > CANVAS_W - MARGIN + 1 ||
      Number(element.y) + Number(element.h) > CANVAS_H - MARGIN + 1) {
      errors.push('文字越出安全边距');
    }
  });
  // 文本框互叠
  const plain = texts.filter(function (element) { return !isPageNumber(element); });
  plain.forEach(function (a, ai) {
    plain.slice(ai + 1).forEach(function (b) {
      if (textBoxOverlap(a, b) >= 0.2) errors.push('正文文本互相重叠');
    });
  });
  // 形状遮挡文字：只有「后绘制的形状」才算遮挡
  const indexed = elements.map(function (element, index) { return { el: element, i: index }; });
  const opaque = indexed.filter(function (item) { return isOpaqueShape(item.el); });
  indexed.forEach(function (item) {
    if (!item.el || item.el.type !== 'text' || isPageNumber(item.el)) return;
    const area = Math.max(1, Number(item.el.w) * Number(item.el.h));
    opaque.forEach(function (shape) {
      const inter = overlapArea(item.el, shape.el);
      if (inter <= Math.min(area, 400) * 0.12) return;
      if (shape.i < item.i) return;
      errors.push('正文被形状遮挡');
    });
  });
  // 发丝线 / 强调条压字
  indexed.forEach(function (rule) {
    const el = rule.el;
    if (!el || el.type !== 'shape') return;
    const thin = el.shape === 'line' || Number(el.h) <= 3 || (Number(el.h) <= 8 && Number(el.w) > Number(el.h));
    if (!thin) return;
    indexed.forEach(function (item) {
      if (!item.el || item.el.type !== 'text' || isPageNumber(item.el)) return;
      if (overlapArea(el, item.el) > 4) errors.push('文字与装饰条重叠');
    });
  });
  // 禁止 4–8px 短条铺装饰（规范第 6 节禁止清单）
  elements.forEach(function (element) {
    if (!element || element.type !== 'shape') return;
    const h = Number(element.h);
    const w = Number(element.w);
    if (h >= 3 && h <= 8 && w > h) errors.push('禁止 4px 短装饰条');
  });
  const unique = errors.filter(function (item, index) { return errors.indexOf(item) === index; });
  return { ok: unique.length === 0, errors: unique };
}

/**
 * 卡片判定：同色表面 + 1px 描边 + 圆角，且面积 ≥ 画布 4%
 * @param {object} element 元素
 * @returns {boolean} 是否卡片
 */
function isCardShape(element) {
  if (!element || element.type !== 'shape') return false;
  const area = Number(element.w) * Number(element.h);
  return Number(element.radius) >= 4 && Number(element.strokeWidth) >= 1 && area >= CANVAS_W * CANVAS_H * 0.04;
}

/**
 * 统计页面密度指标（D1–D8 与可读性统计共用）
 * @param {object} page 页面
 * @param {object} [ctx] role / layout / title
 * @returns {object} 指标
 */
function measureDensity(page, ctx) {
  const context = ctx || {};
  const elements = page && Array.isArray(page.elements) ? page.elements : [];
  const layout = context.layout || null;
  const isPageNumber = function (element) {
    return String(element.id || '').indexOf('pagenum_') === 0;
  };
  const texts = elements.filter(function (element) {
    return element && element.type === 'text' && !isPageNumber(element);
  });
  const chars = texts.reduce(function (sum, element) { return sum + charLen(element.text); }, 0);
  const sizes = [];
  texts.forEach(function (element) {
    const size = Number(element.fontSize) || 0;
    if (size > 0 && sizes.indexOf(size) < 0) sizes.push(size);
  });
  sizes.sort(function (a, b) { return b - a; });
  const ratio = sizes.length ? sizes[0] / sizes[sizes.length - 1] : 0;
  const cards = elements.filter(isCardShape);
  let emptyCards = 0;
  let emptyCardArea = 0;
  cards.forEach(function (card) {
    const inside = texts.filter(function (text) { return containsRect(card, text, 1); });
    const area = Number(card.w) * Number(card.h);
    const textArea = inside.reduce(function (sum, text) { return sum + Number(text.w) * Number(text.h); }, 0);
    if (!inside.length || textArea < area * 0.25) {
      emptyCards += 1;
      emptyCardArea += area;
    }
  });
  const units = texts.filter(function (element) { return charLen(element.text) >= 26; }).length;
  const accent = context.accent ? String(context.accent).toLowerCase() : '';
  let accentTouches = 0;
  if (accent) {
    elements.forEach(function (element) {
      if (element.type === 'shape' && String(element.fill || '').toLowerCase() === accent &&
        Number(element.fillOpacity == null ? 1 : element.fillOpacity) >= 0.5) accentTouches += 1;
      if (element.type === 'text' && String(element.color || '').toLowerCase() === accent) accentTouches += 1;
    });
  }
  return {
    chars: chars,
    charsExcludingTitle: chars,
    sizes: sizes,
    tiers: sizes.length,
    ratio: ratio,
    cards: cards.length,
    emptyCards: emptyCards,
    emptyCardArea: emptyCardArea,
    units: units,
    accentTouches: accentTouches,
    bodyWidthMax: texts.reduce(function (max, element) {
      return Number(element.fontSize) === Number(context.bodySize) ? Math.max(max, Number(element.w)) : max;
    }, 0)
  };
}

/**
 * 密度硬校验 D1–D8 / D10（D9 为整稿级）
 * @param {object} page 页面
 * @param {object} [ctx] role / layout / title / accent / bodySize
 * @returns {{ok:boolean, errors:string[], metrics:object}} 结果
 */
function validateDensity(page, ctx) {
  const context = ctx || {};
  const metrics = measureDensity(page, context);
  const errors = [];
  if (metrics.emptyCards > 0) errors.push('D1 空卡：卡内文本面积不足卡片 25%');
  const cards = (page && page.elements ? page.elements : []).filter(isCardShape);
  cards.forEach(function (card) {
    const inside = (page.elements || []).filter(function (element) {
      return element && element.type === 'text' && containsRect(card, element, 1);
    });
    const lines = inside.reduce(function (sum, element) {
      const size = Number(element.fontSize) || 16;
      const perLine = Math.max(1, Number(element.w) / size);
      return sum + Math.max(1, Math.ceil(charLen(element.text) / perLine));
    }, 0);
    const chars = inside.reduce(function (sum, element) { return sum + charLen(element.text); }, 0);
    if (inside.length && lines <= 1 && chars <= 14) errors.push('D2 单行短标签卡');
  });
  const sizeKeys = Object.create(null);
  cards.forEach(function (card) {
    const key = Math.round(Number(card.w)) + 'x' + Math.round(Number(card.h));
    sizeKeys[key] = (sizeKeys[key] || 0) + 1;
  });
  if (Object.keys(sizeKeys).some(function (key) { return sizeKeys[key] > 6; })) errors.push('D3 同尺寸卡片超过 6 张');
  if (context.role === 'content' && metrics.chars < 120) errors.push('D4 内容页字数不足 120');
  if (metrics.tiers < 3 || metrics.ratio < 2.5) errors.push('D5 字号层级不足');
  const titleEl = context.layout && context.layout.title
    ? (page.elements || []).filter(function (element) {
      return element && element.type === 'text' &&
        Math.abs(Number(element.x) - context.layout.title.x) <= 1 &&
        Math.abs(Number(element.y) - context.layout.title.y) <= 1;
    })[0]
    : null;
  const titleLayout = context.layoutId || (context.layout && context.layout.layoutId) || '';
  const strictTitle = ['L01', 'L02', 'L03', 'L04', 'L05', 'L10', 'L11'].indexOf(titleLayout) >= 0;
  if (titleEl && strictTitle && charLen(titleEl.text) > 18) errors.push('D6 页标题超过 18 字');
  if (context.role === 'content' && context.layoutId !== 'L08' && metrics.bodyWidthMax > 760) {
    errors.push('D7 正文行宽超过 760 且未分栏');
  }
  if (context.accent && metrics.accentTouches > 3) errors.push('D8 强调色触点超过 3 处');
  // D10 无口径数字：纯数值文本必须与标签相邻（数字层允许 260px 内）
  const numeric = (page && page.elements ? page.elements : []).filter(function (element) {
    return element && element.type === 'text' && charLen(element.text) <= 12 && /[%×¥￥元]/.test(String(element.text));
  });
  numeric.forEach(function (element) {
    const reach = Number(element.fontSize) >= 96 ? 280 : 130;
    const hasLabel = (page.elements || []).some(function (other) {
      if (!other || other.type !== 'text' || other === element) return false;
      if (!isFinite(Number(other.y))) return false;
      const sameColumn = Math.abs(Number(other.x) - Number(element.x)) <= 160;
      const near = Math.abs(Number(other.y) - Number(element.y)) <= reach;
      const readable = !/[%×¥￥]/.test(String(other.text));
      return readable && ((sameColumn && Number(other.y) > Number(element.y)) || near);
    });
    if (!hasLabel) errors.push('D10 无口径数字');
  });
  const unique = errors.filter(function (item, index) { return errors.indexOf(item) === index; });
  return { ok: unique.length === 0, errors: unique, metrics: metrics };
}

/**
 * 整稿级 D9：同 layoutId ≤2 页、不得连续两页同族、内容页至少三种构图
 * @param {Array} tasks 页任务（含 skeleton.layoutId / role）
 * @returns {{ok:boolean, errors:string[], layouts:Array}} 结果
 */
function validateDeckLayouts(tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  const counts = Object.create(null);
  const roleTotals = Object.create(null);
  list.forEach(function (task) {
    const role = task && task.role ? task.role : 'content';
    roleTotals[role] = (roleTotals[role] || 0) + 1;
  });
  const errors = [];
  let prev = '';
  list.forEach(function (task, index) {
    const layoutId = task && (task.layoutId || (task.skeleton && task.skeleton.layoutId)) || '';
    if (!layoutId) return;
    const role = task.role || 'content';
    const cap = role === 'content'
      ? Math.max(2, Math.ceil((roleTotals.content || 0) / 3))
      : 2;
    counts[layoutId] = (counts[layoutId] || 0) + 1;
    if (counts[layoutId] > cap) errors.push('D9 版式 ' + layoutId + ' 使用超过 ' + cap + ' 次');
    if (layoutId === prev) errors.push('D9 第 ' + (index + 1) + ' 页与上一页同族');
    prev = layoutId;
  });
  const contentLayouts = list.filter(function (task) { return task.role === 'content'; })
    .map(function (task) { return task.layoutId || (task.skeleton && task.skeleton.layoutId); });
  const uniqueContent = contentLayouts.filter(function (id, index, arr) { return id && arr.indexOf(id) === index; });
  if (contentLayouts.length >= 3 && uniqueContent.length < 3) errors.push('D9 内容页构型少于三种');
  return {
    ok: errors.filter(function (item, index, arr) { return arr.indexOf(item) === index; }).length === 0,
    errors: errors.filter(function (item, index, arr) { return arr.indexOf(item) === index; }),
    layouts: list.map(function (task) {
      return task.layoutId || (task.skeleton && task.skeleton.layoutId) || '';
    })
  };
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
  snapFontSize, nearestPaletteColor, themePalette, themeScale, roleLabel,
  validateDensity, measureDensity, validateDeckLayouts, buildLayoutCopy
};
