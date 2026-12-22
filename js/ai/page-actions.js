/* ============================================================
 * 页级动作协议：7 个 op 的规范化、权限校验、原子应用与编译
 * 模块：js/ai/page-actions.js（2.0-M0 新增，契约见 docs/SCHEMA-V2.md §4）
 *
 * 约束（AC-M0-09）：
 * - 纯函数：不读写 localStorage、不依赖 state / render / DOM，不写 console；
 * - 只依赖 core/constants.js、core/utils.js 与 core/schema.js 的常量；
 * - 深拷贝用原生 JSON 方案，不引入新库；
 * - 在整稿克隆上顺序执行，任一动作失败即丢弃草稿（原子性）。
 * ============================================================ */
import { GRADIENTS } from '../core/constants.js';
import { MAX_NOTES_LENGTH, MAX_SLIDES, SLIDE_ROLES } from '../core/schema.js';
import { uid } from '../core/utils.js';

/** 页级动作白名单 */
const AI_PAGE_OPS = [
  'addSlide', 'duplicateSlide', 'deleteSlide', 'moveSlide',
  'setSlideRole', 'setSlideNotes', 'setSlideBackground'
];

/** 确定性错误码：只增不改 */
const PAGE_ACTION_ERRORS = {
  ACTION_INVALID: 'E_ACTION_INVALID',
  PAGE_NOT_FOUND: 'E_PAGE_NOT_FOUND',
  SLIDE_LIMIT: 'E_SLIDE_LIMIT',
  INDEX_RANGE: 'E_INDEX_RANGE',
  LAST_SLIDE: 'E_LAST_SLIDE',
  ROLE_INVALID: 'E_ROLE_INVALID',
  NOTES_TOO_LONG: 'E_NOTES_TOO_LONG',
  BACKGROUND_INVALID: 'E_BACKGROUND_INVALID',
  PERMISSION_DENIED: 'E_PERMISSION_DENIED'
};

/** 模型常见的动作别名 */
const OP_ALIASES = {
  add: 'addSlide', insert: 'addSlide', newSlide: 'addSlide',
  duplicate: 'duplicateSlide', copy: 'duplicateSlide', copySlide: 'duplicateSlide',
  remove: 'deleteSlide', delete: 'deleteSlide', removeSlide: 'deleteSlide',
  move: 'moveSlide', reorder: 'moveSlide', reorderSlide: 'moveSlide',
  setRole: 'setSlideRole', setRoleSlide: 'setSlideRole',
  setNotes: 'setSlideNotes', setNote: 'setSlideNotes',
  setBackground: 'setSlideBackground', background: 'setSlideBackground'
};

/** 十六进制颜色：与 ai/legacy-actions.js 的 aiHexColor 同规则 */
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * 深拷贝普通数据
 * @param {*} value 任意可 JSON 序列化的值
 * @returns {*} 拷贝结果
 */
function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * 判断是否为普通对象
 * @param {*} value 值
 * @returns {boolean} 是否对象
 */
function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 把下标参数规范化为整数或 null
 * @param {*} value 原始值
 * @returns {number|null} 整数下标
 */
function toIndex(value) {
  if (value == null || value === '') return null;
  const num = Number(value);
  return isFinite(num) ? Math.trunc(num) : null;
}

/**
 * 规范化背景配置（校验规则与元素级 setBackground 对齐）
 * @param {object} raw 原始背景
 * @returns {object|null} 规范背景或 null
 */
function normalizeBackground(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.type === 'color') {
    return HEX_COLOR_RE.test(raw.value) ? { type: 'color', value: raw.value } : null;
  }
  if (raw.type === 'gradient') {
    const hit = GRADIENTS.some(function (item) { return item.id === raw.value; });
    if (!hit) return null;
    const out = { type: 'gradient', value: raw.value };
    if (typeof raw.opacity === 'number' && isFinite(raw.opacity)) {
      out.opacity = Math.min(1, Math.max(0, raw.opacity));
    }
    return out;
  }
  if (raw.type === 'image') {
    const value = typeof raw.value === 'string' ? raw.value.trim() : '';
    if (!value) return null;
    const out = { type: 'image', value: value, fit: raw.fit === 'contain' ? 'contain' : 'cover' };
    if (isPlainObject(raw.overlay)) out.overlay = deepClone(raw.overlay);
    else out.overlay = null;
    return out;
  }
  return null;
}

/**
 * 规范化单个页级动作
 * @param {object} raw 模型返回的动作
 * @returns {object|null} 规范动作或 null
 */
function normalizePageAction(raw) {
  if (!isPlainObject(raw)) return null;
  const rawOp = String(raw.op || raw.type || raw.action || raw.operation || '').trim();
  const op = OP_ALIASES[rawOp] || rawOp;
  if (AI_PAGE_OPS.indexOf(op) < 0) return null;

  if (op === 'addSlide') {
    const out = {
      op: op,
      index: toIndex(raw.index),
      role: SLIDE_ROLES.indexOf(raw.role) >= 0 ? raw.role : 'content'
    };
    if (raw.background) out.background = raw.background;
    if (typeof raw.layout === 'string') out.layout = raw.layout.slice(0, 8);
    if (Array.isArray(raw.elements)) out.elements = raw.elements.filter(isPlainObject);
    // 图片层元数据（蒙版 / 对比度 / 判废原因）随页保留，便于导出与复检
    if (isPlainObject(raw.image)) out.image = raw.image;
    return out;
  }

  const slideId = String(raw.slideId || raw.pageId || raw.id || '').trim();
  if (!slideId) return null;

  if (op === 'duplicateSlide') return { op: op, slideId: slideId, index: toIndex(raw.index) };
  if (op === 'deleteSlide') return { op: op, slideId: slideId };
  if (op === 'moveSlide') {
    return { op: op, slideId: slideId, toIndex: toIndex(raw.toIndex == null ? raw.index : raw.toIndex) };
  }
  if (op === 'setSlideRole') return { op: op, slideId: slideId, role: String(raw.role || '') };
  if (op === 'setSlideNotes') {
    const text = raw.text == null ? (raw.notes == null ? '' : raw.notes) : raw.text;
    return { op: op, slideId: slideId, text: String(text) };
  }
  if (op === 'setSlideBackground') return { op: op, slideId: slideId, background: raw.background || null };
  return null;
}

/**
 * 构造动作失败对象
 * @param {string} code 错误码
 * @param {number} index 动作下标
 * @param {string} message 说明
 * @returns {object} 失败信息
 */
function actionError(code, index, message) {
  return { code: code, index: index, message: message };
}

/**
 * 在克隆草稿上顺序执行动作（内部实现，validate 与 apply 共用）
 * @param {{deck:object, slides:Array, current:number}} draft 整稿草稿
 * @param {Array} actions 原始动作
 * @param {object} permissions 权限
 * @returns {{ok:boolean, draft:object, stats:object, error:object|null}} 执行结果
 */
function runPageActions(draft, actions, permissions) {
  const policy = isPlainObject(permissions) ? permissions : {};
  const source = isPlainObject(draft) ? draft : {};
  const working = {
    deck: source.deck ? deepClone(source.deck) : null,
    slides: Array.isArray(source.slides) ? deepClone(source.slides) : [],
    current: typeof source.current === 'number' && isFinite(source.current) ? source.current : 0
  };
  const stats = {
    added: 0, removed: 0, moved: 0, roles: 0, notes: 0, backgrounds: 0,
    pagesBefore: working.slides.length, pagesAfter: working.slides.length,
    warnings: []
  };
  const list = Array.isArray(actions) ? actions : [];
  if (!list.length) {
    return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.ACTION_INVALID, 0, '没有可执行的页级动作') };
  }

  /**
   * 按 id 查找页下标
   * @param {string} id 页 id
   * @returns {number} 下标，找不到为 -1
   */
  function indexOfSlide(id) {
    for (let i = 0; i < working.slides.length; i++) {
      if (working.slides[i] && working.slides[i].id === id) return i;
    }
    return -1;
  }

  for (let i = 0; i < list.length; i++) {
    const action = normalizePageAction(list[i]);
    if (!action) {
      return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.ACTION_INVALID, i, '无法识别的页级动作') };
    }

    if (action.op === 'addSlide') {
      if (policy.allowAddPages !== true) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.PERMISSION_DENIED, i, '需求没有要求新增页面') };
      }
      if (working.slides.length + 1 > MAX_SLIDES) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.SLIDE_LIMIT, i, '页数已达上限 ' + MAX_SLIDES + '，不能再新增') };
      }
      const at = action.index == null ? working.slides.length : action.index;
      if (at < 0 || at > working.slides.length) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.INDEX_RANGE, i, '插入位置越界') };
      }
      let background = { type: 'color', value: '#ffffff' };
      if (action.background) {
        const normalized = normalizeBackground(action.background);
        if (!normalized) {
          return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.BACKGROUND_INVALID, i, '背景配置无效') };
        }
        background = normalized;
      }
      const elements = (action.elements || []).map(function (element) {
        const copy = deepClone(element);
        if (typeof copy.id !== 'string' || !copy.id) copy.id = uid(String(copy.type || 'e').charAt(0));
        return copy;
      });
      working.slides.splice(at, 0, {
        id: uid('slide'),
        role: action.role,
        title: null,
        notes: '',
        layout: action.layout || null,
        background: background,
        elements: elements,
        image: action.image ? deepClone(action.image) : null
      });
      if (at <= working.current) working.current += 1;
      stats.added += 1;
      continue;
    }

    const at = indexOfSlide(action.slideId);
    if (at < 0) {
      return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.PAGE_NOT_FOUND, i, '目标页不存在：' + action.slideId) };
    }

    if (action.op === 'duplicateSlide') {
      if (policy.allowAddPages !== true) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.PERMISSION_DENIED, i, '需求没有要求复制页面') };
      }
      if (working.slides.length + 1 > MAX_SLIDES) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.SLIDE_LIMIT, i, '页数已达上限 ' + MAX_SLIDES + '，不能再复制') };
      }
      const rawIndex = action.index == null ? at + 1 : action.index;
      if (rawIndex < 0 || rawIndex > working.slides.length) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.INDEX_RANGE, i, '插入位置越界') };
      }
      const copy = deepClone(working.slides[at]);
      copy.id = uid('slide');
      copy.elements = (Array.isArray(copy.elements) ? copy.elements : []).map(function (element) {
        const next = deepClone(element);
        next.id = uid(String(next.type || 'e').charAt(0));
        return next;
      });
      working.slides.splice(rawIndex, 0, copy);
      if (rawIndex <= working.current) working.current += 1;
      stats.added += 1;
      continue;
    }

    if (action.op === 'deleteSlide') {
      if (policy.allowDeletePages !== true) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.PERMISSION_DENIED, i, '需求没有要求删除页面') };
      }
      if (working.slides.length <= 1) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.LAST_SLIDE, i, '至少需要保留一张幻灯片') };
      }
      working.slides.splice(at, 1);
      if (working.current > at) working.current -= 1;
      else if (working.current === at) working.current = Math.min(at, working.slides.length - 1);
      stats.removed += 1;
      continue;
    }

    if (action.op === 'moveSlide') {
      if (policy.allowReorderPages !== true) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.PERMISSION_DENIED, i, '需求没有要求调整页顺序') };
      }
      if (action.toIndex == null || action.toIndex < 0 || action.toIndex >= working.slides.length) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.INDEX_RANGE, i, '目标位置越界') };
      }
      if (action.toIndex !== at) {
        const moved = working.slides.splice(at, 1)[0];
        working.slides.splice(action.toIndex, 0, moved);
        if (working.current === at) working.current = action.toIndex;
        else if (at < working.current && action.toIndex >= working.current) working.current -= 1;
        else if (at > working.current && action.toIndex <= working.current) working.current += 1;
        stats.moved += 1;
      }
      continue;
    }

    if (action.op === 'setSlideRole') {
      if (SLIDE_ROLES.indexOf(action.role) < 0) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.ROLE_INVALID, i, '非法的页角色：' + action.role) };
      }
      working.slides[at].role = action.role;
      stats.roles += 1;
      continue;
    }

    if (action.op === 'setSlideNotes') {
      let text = action.text;
      if (text.length > MAX_NOTES_LENGTH) {
        if (policy.strictNotes === true) {
          return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.NOTES_TOO_LONG, i, '备注超过 ' + MAX_NOTES_LENGTH + ' 字符') };
        }
        text = text.slice(0, MAX_NOTES_LENGTH);
        stats.warnings.push({ index: i, code: 'W_NOTES_TRUNCATED', message: '备注超过 ' + MAX_NOTES_LENGTH + ' 字符，已截断' });
      }
      working.slides[at].notes = text;
      stats.notes += 1;
      continue;
    }

    if (action.op === 'setSlideBackground') {
      const background = normalizeBackground(action.background);
      if (!background) {
        return { ok: false, draft: working, stats: stats, error: actionError(PAGE_ACTION_ERRORS.BACKGROUND_INVALID, i, '背景配置无效') };
      }
      working.slides[at].background = background;
      stats.backgrounds += 1;
    }
  }

  working.current = Math.min(Math.max(0, working.current), Math.max(0, working.slides.length - 1));
  stats.pagesAfter = working.slides.length;
  return { ok: true, draft: working, stats: stats, error: null };
}

/**
 * 预演页级动作：不产生副作用，用于应用前校验
 * @param {{deck:object, slides:Array, current:number}} draft 整稿草稿
 * @param {Array} actions 原始动作
 * @param {object} permissions 权限
 * @returns {{ok:boolean, errors:Array}} 校验结果
 */
function validatePageActions(draft, actions, permissions) {
  const result = runPageActions(draft, actions, permissions);
  return { ok: result.ok, errors: result.error ? [result.error] : [] };
}

/**
 * 原子应用页级动作：全部成功才返回新草稿，任一失败原对象零改动
 * @param {{deck:object, slides:Array, current:number}} draft 整稿草稿
 * @param {Array} actions 原始动作
 * @param {object} permissions 权限
 * @returns {{ok:boolean, draft:object, stats:object, error:object|null}} 应用结果
 */
function applyPageActions(draft, actions, permissions) {
  const result = runPageActions(draft, actions, permissions);
  // 失败时丢弃草稿：调用方拿到 null，避免误用半改状态
  if (!result.ok) result.draft = null;
  return result;
}

/**
 * 把整稿方案编译为页级动作结果
 * @param {object} plan 整稿方案
 * @param {string} [deckId] deck id 兜底
 * @returns {{mode:string, deckId:string, actions:Array, summary:string}} 编译结果
 */
function compileDeckPlan(plan, deckId) {
  const src = isPlainObject(plan) ? plan : {};
  const actions = [];
  (Array.isArray(src.actions) ? src.actions : []).forEach(function (raw) {
    const action = normalizePageAction(raw);
    if (action) actions.push(action);
  });
  const fallback = actions.length ? '整稿动作 ' + actions.length + ' 条' : '整稿动作 0 条';
  return {
    mode: 'deck',
    deckId: String(src.deckId || deckId || ''),
    actions: actions,
    summary: String(src.summary || '').trim().slice(0, 80) || fallback
  };
}

export {
  AI_PAGE_OPS, PAGE_ACTION_ERRORS, normalizeBackground, normalizePageAction,
  validatePageActions, applyPageActions, compileDeckPlan
};
