/* ============================================================
 * deck schema v2：常量、默认主题、v1 迁移、校验、序列化
 * 模块：js/core/schema.js（2.0-M0 新增，契约见 docs/SCHEMA-V2.md）
 *
 * 约束（AC-M0-09）：
 * - 纯函数：不读写 localStorage、不依赖 state / render / DOM，不写 console；
 * - 只依赖 core/constants.js 与 core/utils.js；
 * - 失败用返回值表达（{ok:false,error}），不抛异常，不吞掉未知字段。
 * ============================================================ */
import { GRADIENTS } from './constants.js';
import { clamp, uid } from './utils.js';

/** 当前契约版本 */
const SCHEMA_VERSION = 2;

/** 页角色枚举；默认 content */
const SLIDE_ROLES = ['cover', 'agenda', 'section', 'content', 'data', 'end', 'blank'];

/** 单 deck 页数硬上限（DR-2.0-01 Q7） */
const MAX_SLIDES = 30;

/** 备注长度上限，超出截断并记 warning */
const MAX_NOTES_LENGTH = 2000;

/** 缺失标题时的占位文案 */
const DEFAULT_DECK_TITLE = '未命名演示';

/** 缺失背景时的默认值 */
const DEFAULT_SLIDE_BACKGROUND = { type: 'color', value: '#ffffff' };

/** 十六进制颜色：3 / 6 / 8 位 */
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** 错误码：M0 冻结，后续只增不改 */
const DECK_ERRORS = {
  SHAPE: 'E_DECK_SHAPE',
  NO_SLIDES: 'E_NO_SLIDES',
  SLIDE_LIMIT: 'E_SLIDE_LIMIT',
  SLIDE_ID: 'E_SLIDE_ID',
  DUPLICATE_SLIDE_ID: 'E_DUPLICATE_SLIDE_ID',
  ELEMENTS_INVALID: 'E_ELEMENTS_INVALID',
  ROLE_INVALID: 'E_ROLE_INVALID',
  BACKGROUND_INVALID: 'E_BACKGROUND_INVALID',
  CURRENT_RANGE: 'E_CURRENT_RANGE',
  THEME_INVALID: 'E_THEME_INVALID',
  SCHEMA_VERSION: 'E_SCHEMA_VERSION'
};

/** 警告码：不阻断打开，只提示 */
const DECK_WARNINGS = {
  BARE_ARRAY: 'W_BARE_ARRAY',
  SLIDE_LIMIT: 'W_SLIDE_LIMIT',
  CURRENT_CLAMPED: 'W_CURRENT_CLAMPED',
  NOTES_TRUNCATED: 'W_NOTES_TRUNCATED'
};

/**
 * 深拷贝普通数据（不引入新依赖）
 * @param {*} value 任意可 JSON 序列化的值
 * @returns {*} 拷贝结果
 */
function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * 判断是否为合法的十六进制颜色
 * @param {*} value 颜色值
 * @returns {boolean} 是否合法
 */
function isHexColor(value) {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

/**
 * 默认主题：字阶与中性灰阶与 ai/design.js 的 DESIGN_CONTRACT 保持一致
 * @returns {object} 主题对象
 */
function createDefaultTheme() {
  return {
    id: 'neutral',
    name: '深色编辑体',
    palette: {
      primary: '#fafafa',
      secondary: '#a1a1aa',
      accent: '#2f6bff',
      neutrals: ['#0a0a0d', '#121216', '#17171d', '#232329', '#7c7c89']
    },
    // 字阶 v2：7 档 + 数字层（96 / 72 / 52 / 26 / 19 / 14 / 11 + 176）
    typeScale: {
      numeral: 176, display: 96, section: 72, title: 52,
      subtitle: 26, body: 19, caption: 14, micro: 11
    },
    lineHeight: 1.72,
    radius: 8,
    decoration: { budget: 3, style: 'dark-editorial' },
    image: { radius: 0, saturation: 1, overlay: 'ink' }
  };
}

/**
 * 字段级合并主题：只补缺失字段，不回溯修改已有元素样式
 * @param {object} theme 已有主题
 * @returns {object} 合并后的主题
 */
function mergeTheme(theme) {
  const base = createDefaultTheme();
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return base;
  const out = Object.assign({}, base, theme);
  out.palette = Object.assign({}, base.palette, theme.palette || {});
  if (!Array.isArray(out.palette.neutrals)) out.palette.neutrals = base.palette.neutrals.slice();
  out.typeScale = Object.assign({}, base.typeScale, theme.typeScale || {});
  out.decoration = Object.assign({}, base.decoration, theme.decoration || {});
  out.image = Object.assign({}, base.image, theme.image || {});
  return out;
}

/**
 * 构造 deck 元数据（缺失字段补默认值，已有字段原样保留）
 * @param {object} [partial] 已有元数据
 * @returns {object} deck 元数据
 */
function createDeckMeta(partial) {
  const p = partial && typeof partial === 'object' && !Array.isArray(partial) ? partial : {};
  const now = Date.now();
  const createdAt = typeof p.createdAt === 'number' && isFinite(p.createdAt) ? p.createdAt : now;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: typeof p.id === 'string' && p.id ? p.id : uid('deck'),
    title: p.title == null ? DEFAULT_DECK_TITLE : String(p.title),
    createdAt: createdAt,
    updatedAt: typeof p.updatedAt === 'number' && isFinite(p.updatedAt) ? p.updatedAt : createdAt,
    theme: mergeTheme(p.theme),
    outline: p.outline === undefined ? null : p.outline,
    meta: Object.assign({ app: 'PPTER' }, p.meta && typeof p.meta === 'object' ? p.meta : null)
  };
}

/**
 * 迁移期角色推断：只识别两种确定情形，避免制造错误语义
 * @param {number} index 页下标
 * @param {number} total 总页数
 * @returns {string} 页角色
 */
function inferSlideRole(index, total) {
  if (index === 0) return 'cover';
  if (total > 1 && index === total - 1) return 'end';
  return 'content';
}

/**
 * 校验背景对象是否合法
 * @param {object} bg 背景
 * @returns {boolean} 是否合法
 */
function isValidBackground(bg) {
  if (!bg || typeof bg !== 'object' || Array.isArray(bg)) return false;
  if (bg.type === 'color') return isHexColor(bg.value);
  if (bg.type === 'gradient') {
    return typeof bg.value === 'string' && GRADIENTS.some(function (item) { return item.id === bg.value; });
  }
  if (bg.type === 'image') return typeof bg.value === 'string' && !!bg.value.trim();
  return false;
}

/**
 * 补全单页字段；元素与背景原样保留，未知字段不丢弃
 * @param {object} slide 原始页
 * @param {number} index 页下标
 * @param {number} total 总页数
 * @param {Array} warnings 警告收集
 * @returns {object} 补全后的页
 */
function normalizeSlide(slide, index, total, warnings) {
  const src = slide && typeof slide === 'object' && !Array.isArray(slide) ? slide : {};
  const out = deepClone(src);
  if (typeof out.id !== 'string' || !out.id) out.id = uid('slide');
  if (SLIDE_ROLES.indexOf(out.role) < 0) out.role = inferSlideRole(index, total);
  if (out.title === undefined) out.title = null;
  else if (out.title !== null) out.title = String(out.title);

  let notes = out.notes == null ? '' : String(out.notes);
  if (notes.length > MAX_NOTES_LENGTH) {
    notes = notes.slice(0, MAX_NOTES_LENGTH);
    warnings.push(warn(DECK_WARNINGS.NOTES_TRUNCATED, 'slides[' + index + '].notes',
      '备注超过 ' + MAX_NOTES_LENGTH + ' 字符，已截断'));
  }
  out.notes = notes;

  if (!out.background || typeof out.background !== 'object' || Array.isArray(out.background)) {
    out.background = deepClone(DEFAULT_SLIDE_BACKGROUND);
  }
  if (!Array.isArray(out.elements)) {
    out.elements = [];
  } else {
    out.elements = out.elements.filter(function (item) {
      return item && typeof item === 'object' && !Array.isArray(item);
    });
  }
  return out;
}

/**
 * 构造警告对象
 * @param {string} code 警告码
 * @param {string} path 字段路径
 * @param {string} message 说明
 * @returns {object} 警告
 */
function warn(code, path, message) {
  return { code: code, path: path || '', message: message || '' };
}

/**
 * 构造错误对象
 * @param {string} code 错误码
 * @param {string} path 字段路径
 * @param {string} message 说明
 * @returns {object} 错误
 */
function fail(code, path, message) {
  return { code: code, path: path || '', message: message || '' };
}

/**
 * 组装 v2 文档
 * @param {object} meta deck 元数据
 * @param {Array} slides 页
 * @param {number} current 当前页
 * @param {boolean} touch 是否刷新 updatedAt
 * @returns {object} v2 文档
 */
function buildDocument(meta, slides, current, touch) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: meta.id,
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: touch ? Date.now() : meta.updatedAt,
    theme: meta.theme,
    outline: meta.outline,
    slides: slides,
    current: current,
    meta: meta.meta
  };
}

/**
 * 把当前页夹取到合法范围
 * @param {*} value 原始 current
 * @param {number} total 页数
 * @param {Array} warnings 警告收集
 * @returns {number} 合法下标
 */
function clampCurrent(value, total, warnings) {
  const max = Math.max(0, total - 1);
  const num = typeof value === 'number' && isFinite(value) ? Math.trunc(value) : 0;
  const next = clamp(num, 0, max);
  if (next !== num) {
    warnings.push(warn(DECK_WARNINGS.CURRENT_CLAMPED, 'current',
      '当前页码 ' + num + ' 越界，已夹取为 ' + next));
  }
  return next;
}

/**
 * v1 → v2 迁移：补字段、推断角色、保留元素与未知字段
 * @param {*} raw 存档或导出的原始数据
 * @returns {{ok:boolean, deck?:object, slides?:Array, current?:number, migrated?:boolean,
 *   warnings:Array, error?:object}} 迁移结果
 */
function migrateDeckV1ToV2(raw) {
  const warnings = [];
  let source = raw;
  if (Array.isArray(source)) {
    warnings.push(warn(DECK_WARNINGS.BARE_ARRAY, '', '检测到裸数组格式，已包装为 deck'));
    source = { slides: source };
  }
  if (!source || typeof source !== 'object') {
    return { ok: false, warnings: warnings, error: fail(DECK_ERRORS.SHAPE, '', '文件格式不正确：不是 deck 对象') };
  }
  if (!Array.isArray(source.slides)) {
    return { ok: false, warnings: warnings, error: fail(DECK_ERRORS.SHAPE, 'slides', '文件格式不正确：缺少 slides 数组') };
  }
  if (!source.slides.length) {
    return { ok: false, warnings: warnings, error: fail(DECK_ERRORS.NO_SLIDES, 'slides', '文件格式不正确：没有可用的页') };
  }
  if (source.slides.length > MAX_SLIDES) {
    warnings.push(warn(DECK_WARNINGS.SLIDE_LIMIT, 'slides',
      '页数 ' + source.slides.length + ' 超过上限 ' + MAX_SLIDES + '，允许打开但不提供自动截断'));
  }

  const total = source.slides.length;
  const slides = source.slides.map(function (slide, index) {
    return normalizeSlide(slide, index, total, warnings);
  });
  const current = clampCurrent(source.current, slides.length, warnings);
  const deck = createDeckMeta(source);
  const doc = buildDocument(deck, slides, current, false);
  return {
    ok: true,
    deck: doc,
    slides: slides,
    current: current,
    migrated: source.schemaVersion !== SCHEMA_VERSION,
    warnings: warnings
  };
}

/**
 * 读取入口：把存档拆成扁平状态（state.deck + state.slides + state.current）
 * @param {*} raw 存档或导入数据
 * @returns {{ok:boolean, deck?:object, slides?:Array, current?:number, migrated?:boolean,
 *   warnings:Array, error?:object}} 水合结果
 */
function hydrateDeck(raw) {
  const result = migrateDeckV1ToV2(raw);
  if (!result.ok) return result;
  const doc = result.deck;
  // 加载 / 导入路径统一校验：重复页 id 等结构问题必须阻断，不能静默接受
  const report = validateDeck(doc);
  const blocking = report.errors.filter(function (item) {
    return item.code !== DECK_ERRORS.SLIDE_LIMIT;
  });
  if (blocking.length) {
    return {
      ok: false,
      warnings: result.warnings.concat(report.warnings),
      error: blocking[0],
      errors: blocking
    };
  }
  return {
    ok: true,
    deck: {
      schemaVersion: doc.schemaVersion,
      id: doc.id,
      title: doc.title,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      theme: doc.theme,
      outline: doc.outline,
      meta: doc.meta
    },
    slides: result.slides,
    current: result.current,
    migrated: result.migrated,
    warnings: result.warnings.concat(report.warnings)
  };
}

/**
 * 保存 / 导出入口：把扁平状态组装为 v2 文档
 * @param {{deck?:object, slides?:Array, current?:number}} input 扁平状态
 * @returns {object} v2 文档
 */
function serializeDeck(input) {
  const src = input && typeof input === 'object' ? input : {};
  const meta = createDeckMeta(src.deck);
  const rawSlides = Array.isArray(src.slides) ? src.slides : [];
  const warnings = [];
  const slides = rawSlides.map(function (slide, index) {
    return normalizeSlide(slide, index, rawSlides.length, warnings);
  });
  const current = clampCurrent(src.current, slides.length, warnings);
  return buildDocument(meta, slides, current, true);
}

/**
 * 校验 v2 文档；错误阻断，警告提示
 * @param {*} payload 待校验文档
 * @returns {{ok:boolean, errors:Array, warnings:Array}} 校验结果
 */
function validateDeck(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    errors.push(fail(DECK_ERRORS.SHAPE, '', 'deck 必须是对象'));
    return { ok: false, errors: errors, warnings: warnings };
  }
  if (payload.schemaVersion != null && payload.schemaVersion !== SCHEMA_VERSION) {
    errors.push(fail(DECK_ERRORS.SCHEMA_VERSION, 'schemaVersion',
      '不支持的版本 ' + payload.schemaVersion + '，当前只接受 ' + SCHEMA_VERSION));
  }
  const slides = payload.slides;
  if (!Array.isArray(slides)) {
    errors.push(fail(DECK_ERRORS.SHAPE, 'slides', 'slides 必须是数组'));
    return { ok: false, errors: errors, warnings: warnings };
  }
  if (!slides.length) errors.push(fail(DECK_ERRORS.NO_SLIDES, 'slides', '至少需要 1 页'));
  if (slides.length > MAX_SLIDES) {
    errors.push(fail(DECK_ERRORS.SLIDE_LIMIT, 'slides',
      '页数 ' + slides.length + ' 超过上限 ' + MAX_SLIDES));
  }

  const seen = Object.create(null);
  slides.forEach(function (slide, index) {
    const path = 'slides[' + index + ']';
    if (!slide || typeof slide !== 'object' || Array.isArray(slide)) {
      errors.push(fail(DECK_ERRORS.SHAPE, path, '页必须是对象'));
      return;
    }
    if (typeof slide.id !== 'string' || !slide.id) {
      errors.push(fail(DECK_ERRORS.SLIDE_ID, path + '.id', '页缺少 id'));
    } else if (seen[slide.id]) {
      errors.push(fail(DECK_ERRORS.DUPLICATE_SLIDE_ID, path + '.id', '页 id 重复：' + slide.id));
    } else {
      seen[slide.id] = true;
    }
    if (slide.role != null && SLIDE_ROLES.indexOf(slide.role) < 0) {
      errors.push(fail(DECK_ERRORS.ROLE_INVALID, path + '.role', '非法的页角色：' + slide.role));
    }
    if (!Array.isArray(slide.elements)) {
      errors.push(fail(DECK_ERRORS.ELEMENTS_INVALID, path + '.elements', 'elements 必须是数组'));
    }
    if (slide.background != null && !isValidBackground(slide.background)) {
      errors.push(fail(DECK_ERRORS.BACKGROUND_INVALID, path + '.background', '背景配置无效'));
    }
    if (typeof slide.notes === 'string' && slide.notes.length > MAX_NOTES_LENGTH) {
      warnings.push(warn(DECK_WARNINGS.NOTES_TRUNCATED, path + '.notes', '备注超过上限，将截断保存'));
    }
  });

  const current = payload.current;
  if (typeof current !== 'number' || !isFinite(current) || current < 0 || current >= Math.max(1, slides.length)) {
    errors.push(fail(DECK_ERRORS.CURRENT_RANGE, 'current', 'current 越界：' + String(current)));
  }
  if (payload.theme != null && (typeof payload.theme !== 'object' || Array.isArray(payload.theme))) {
    errors.push(fail(DECK_ERRORS.THEME_INVALID, 'theme', 'theme 必须是对象'));
  }
  return { ok: errors.length === 0, errors: errors, warnings: warnings };
}

export {
  SCHEMA_VERSION, SLIDE_ROLES, MAX_SLIDES, MAX_NOTES_LENGTH, DEFAULT_DECK_TITLE,
  DEFAULT_SLIDE_BACKGROUND, DECK_ERRORS, DECK_WARNINGS,
  isHexColor, isValidBackground, createDefaultTheme, mergeTheme, createDeckMeta,
  inferSlideRole, migrateDeckV1ToV2, hydrateDeck, serializeDeck, validateDeck
};
