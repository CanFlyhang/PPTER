/* ============================================================
 * 整稿一键修复：只做可安全自动修复的项
 * 模块：js/ai/deck-repair.js（2.0-M3 新增）
 *
 * 自动修复范围（与 deck/audit.js 的 AUTO_FIX_RULES 一致）：
 * - 字阶吸附：文案字号回到主题 8 档；
 * - 颜色收敛：整稿唯一文本色收到 ≤3 种；
 * - 标题层级：标题字号回到版式声明的 token；
 * - 页码补齐：缺页码补、重复删、序号纠正；
 * - 空卡降级：移除没有内容的底板（保留文字），保证密度校验通过；
 * - 装饰越界：越界装饰夹回画布，4–8px 短条收成 2px。
 *
 * 约束：
 * - 纯函数：返回新的 slides，不写 state / DOM；
 * - 幂等：同一份文稿连续修复两次，第二次 changed=false；
 * - 正文溢出、图片位违规、装饰压字不在自动修复范围，留给人工处理。
 * ============================================================ */
import { CANVAS_W, CANVAS_H, getSkeleton } from '../deck/skeletons.js';
import { normalizeTheme, typeSpec } from '../deck/themes.js';
import { DEFAULT_PAGE_NUMBER, containsRect, isCardShape, isPageNumber } from '../deck/audit.js';
import { snapFontSize } from './deck-planner.js';

/**
 * 深拷贝普通数据
 * @param {*} value 值
 * @returns {*} 拷贝
 */
function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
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
 * 在候选颜色里找最近的一个
 * @param {string[]} list 候选
 * @param {string} color 目标
 * @returns {string} 最近颜色
 */
function nearestColorIn(list, color) {
  const target = hexToRgb(color);
  if (!target || !list.length) return list[0] || color;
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
 * 夹取数值
 * @param {number} value 值
 * @param {number} min 最小
 * @param {number} max 最大
 * @returns {number} 结果
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * 构造页码元素
 * @param {number} index 页下标
 * @param {object} box 位置
 * @param {object} theme 主题
 * @param {string} side left | right
 * @param {string} color 颜色
 * @returns {object} 文本元素
 */
function makePageNumber(index, box, theme, side, color) {
  const spec = typeSpec(theme, 'caption');
  return {
    id: 'pagenum_' + (index + 1),
    type: 'text',
    text: String(index + 1).padStart(2, '0'),
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rotation: 0,
    fontSize: spec.size,
    fontFamily: theme.fontFamily,
    fontWeight: 500,
    italic: false,
    underline: false,
    color: color,
    align: side === 'left' ? 'left' : 'right',
    valign: 'top',
    lineHeight: 1.2,
    letterSpacing: 0,
    opacity: 1
  };
}

/**
 * 页面出现最多的文本色（用于补页码，避免引入新颜色）
 * @param {object} slide 页面
 * @param {object} theme 主题
 * @returns {string} 颜色
 */
function pageTextColor(slide, theme) {
  const counts = Object.create(null);
  (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
    if (!element || element.type !== 'text' || !element.color || isPageNumber(element)) return;
    const key = String(element.color).toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
  });
  const list = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
  if (list.length) return list[0];
  return (theme.palette && theme.palette.secondary) || (theme.palette && theme.palette.primary) || '#52525b';
}

/**
 * 一键修复
 * @param {Array} slides 页面
 * @param {object} deck deck 元数据
 * @param {object} [themeInput] 主题
 * @returns {{ok:boolean, changed:boolean, slides:Array, fixed:Array, summary:string}}
 */
function repairDeck(slides, deck, themeInput) {
  const theme = normalizeTheme(themeInput || (deck && deck.theme));
  const scale = ['numeral', 'display', 'section', 'title', 'subtitle', 'body', 'caption', 'micro']
    .map(function (key) { return Math.round(Number(theme.typeScale[key]) || 0); })
    .filter(function (size) { return size > 0; });
  const list = deepClone(Array.isArray(slides) ? slides : []);
  const fixed = [];
  let changed = false;

  /**
   * 记录一类修复数量
   * @param {string} rule 规则 id
   * @param {number} count 数量
   */
  const mark = function (rule, count) {
    if (!count) return;
    const hit = fixed.filter(function (item) { return item.rule === rule; })[0];
    if (hit) hit.count += count;
    else fixed.push({ rule: rule, count: count });
  };

  // 1. 字阶吸附
  let fontCount = 0;
  list.forEach(function (slide) {
    (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
      if (!element || element.type !== 'text') return;
      const size = Math.round(Number(element.fontSize) || 0);
      if (!size) return;
      const next = snapFontSize(size, scale);
      if (next !== size) {
        element.fontSize = next;
        fontCount += 1;
      }
    });
  });
  if (fontCount) changed = true;
  mark('font-scale', fontCount);

  // 2. 标题层级：标题字号回到版式声明的 token
  let titleCount = 0;
  list.forEach(function (slide) {
    const skeleton = getSkeleton(slide && slide.layout);
    if (!skeleton || skeleton.layoutId === 'L02') return;
    const slot = (skeleton.slots || []).filter(function (item) { return item && item.id === 'title'; })[0];
    if (!slot || !slot.token || !skeleton.title) return;
    const expected = Math.round(Number(theme.typeScale[slot.token]) || 0);
    if (!expected) return;
    const element = (slide.elements || []).filter(function (item) {
      return item && item.type === 'text' &&
        Math.abs(Number(item.x) - skeleton.title.x) <= 1 &&
        Math.abs(Number(item.y) - skeleton.title.y) <= 1;
    })[0];
    if (!element) return;
    if (Math.round(Number(element.fontSize) || 0) !== expected) {
      element.fontSize = expected;
      titleCount += 1;
    }
  });
  if (titleCount) changed = true;
  mark('title-drift', titleCount);

  // 3. 颜色收敛：整稿唯一文本色 ≤3
  const colorCounts = Object.create(null);
  list.forEach(function (slide) {
    (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
      if (!element || element.type !== 'text' || !element.color) return;
      const key = String(element.color).toLowerCase();
      colorCounts[key] = (colorCounts[key] || 0) + 1;
    });
  });
  const colorKeys = Object.keys(colorCounts);
  let colorFixed = 0;
  if (colorKeys.length > 3) {
    const kept = colorKeys.slice().sort(function (a, b) { return colorCounts[b] - colorCounts[a]; }).slice(0, 3);
    const accent = theme.palette && theme.palette.accent ? String(theme.palette.accent).toLowerCase() : '';
    if (accent && colorCounts[accent] && kept.indexOf(accent) < 0) kept[2] = accent;
    list.forEach(function (slide) {
      (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
        if (!element || element.type !== 'text' || !element.color) return;
        const key = String(element.color).toLowerCase();
        if (kept.indexOf(key) >= 0) return;
        element.color = nearestColorIn(kept, element.color);
        colorFixed += 1;
      });
    });
  }
  if (colorFixed) changed = true;
  mark('color-limit', colorFixed);

  // 4. 空卡降级：移除没有有效文本的底板（保留文字本身）
  let cardFixed = 0;
  list.forEach(function (slide) {
    if (!slide || !Array.isArray(slide.elements)) return;
    const texts = slide.elements.filter(function (element) { return element && element.type === 'text'; });
    const removed = [];
    slide.elements.forEach(function (element) {
      if (!isCardShape(element)) return;
      const inside = texts.filter(function (text) { return containsRect(element, text, 1); });
      const area = Number(element.w) * Number(element.h);
      const textArea = inside.reduce(function (sum, text) {
        return sum + Number(text.w) * Number(text.h);
      }, 0);
      if (!inside.length || textArea < area * 0.25) {
        removed.push(element.id);
        cardFixed += 1;
      }
    });
    if (removed.length) {
      slide.elements = slide.elements.filter(function (element) {
        return removed.indexOf(element.id) < 0;
      });
    }
  });
  if (cardFixed) changed = true;
  mark('empty-card', cardFixed);

  // 5. 页码补齐 / 去重 / 纠正序号
  let numberFixed = 0;
  list.forEach(function (slide, index) {
    if (!slide) return;
    const skeleton = getSkeleton(slide.layout);
    const expect = skeleton ? !!skeleton.pageNumber : ['cover', 'end', 'blank'].indexOf(slide.role) < 0;
    if (!Array.isArray(slide.elements)) slide.elements = [];
    const numbers = slide.elements.filter(isPageNumber);
    if (!expect) {
      if (numbers.length) {
        slide.elements = slide.elements.filter(function (element) { return !isPageNumber(element); });
        numberFixed += numbers.length;
      }
      return;
    }
    const box = (skeleton && skeleton.pageNumber) || DEFAULT_PAGE_NUMBER;
    const side = (skeleton && skeleton.pageNumberSide) || 'right';
    const want = String(index + 1).padStart(2, '0');
    if (!numbers.length) {
      slide.elements.push(makePageNumber(index, box, theme, side, pageTextColor(slide, theme)));
      numberFixed += 1;
      return;
    }
    const keep = numbers[0];
    if (numbers.length > 1) {
      slide.elements = slide.elements.filter(function (element) {
        return !isPageNumber(element) || element === keep;
      });
      numberFixed += numbers.length - 1;
    }
    if (String(keep.text || '').trim() !== want) {
      keep.text = want;
      numberFixed += 1;
    }
    if (keep.id !== 'pagenum_' + (index + 1)) {
      keep.id = 'pagenum_' + (index + 1);
      numberFixed += 1;
    }
  });
  if (numberFixed) changed = true;
  mark('page-number', numberFixed);

  // 6. 装饰越界：夹回画布，4–8px 短条收成 2px
  let decoFixed = 0;
  list.forEach(function (slide) {
    (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
      if (!element || element.type !== 'shape') return;
      if (isCardShape(element)) return;
      const w = Number(element.w) || 0;
      const h = Number(element.h) || 0;
      const x = Number(element.x) || 0;
      const y = Number(element.y) || 0;
      const fullBleed = w >= CANVAS_W * 0.9 && h >= CANVAS_H * 0.9;
      if (!fullBleed) {
        const nextW = Math.min(w, CANVAS_W);
        const nextH = Math.min(h, CANVAS_H);
        const nextX = clamp(x, 0, CANVAS_W - nextW);
        const nextY = clamp(y, 0, CANVAS_H - nextH);
        if (nextX !== x || nextY !== y || nextW !== w || nextH !== h) {
          element.x = nextX;
          element.y = nextY;
          element.w = nextW;
          element.h = nextH;
          decoFixed += 1;
        }
      }
      if (h >= 3 && h <= 8 && w > h) {
        element.h = 2;
        decoFixed += 1;
      } else if (w >= 3 && w <= 8 && h > w) {
        element.w = 2;
        decoFixed += 1;
      }
    });
  });
  if (decoFixed) changed = true;
  mark('decoration', decoFixed);

  const summary = changed
    ? '已自动修复 ' + fixed.reduce(function (sum, item) { return sum + item.count; }, 0) + ' 项（' +
      fixed.map(function (item) { return item.rule + ' ' + item.count; }).join('、') + '）'
    : '没有可自动修复的问题';
  return { ok: true, changed: changed, slides: list, fixed: fixed, summary: summary };
}

export { repairDeck };
