/* ============================================================
 * 整稿一致性体检：纯本地规则引擎
 * 模块：js/deck/audit.js（2.0-M3 新增）
 *
 * 覆盖 8 类规则：
 *   font-scale / color-limit / title-drift / text-overflow /
 *   empty-card / page-number / image-slot / decoration
 *
 * 约束：
 * - 纯函数：不读写 state / DOM / localStorage，不写 console；
 * - 只依赖 deck/themes.js、deck/skeletons.js 与 core/schema.js 的常量；
 * - 每条问题都带页码、元素 id 与建议，便于定位与一键修复；
 * - 自动修复范围严格限定在：字阶吸附、颜色收敛、页码补齐、空卡降级、装饰越界。
 * ============================================================ */
import { CANVAS_W, CANVAS_H, MARGIN, getSkeleton } from './skeletons.js';
import { normalizeTheme } from './themes.js';

/** 规则顺序（面板与报告统一排序） */
const RULE_ORDER = [
  'font-scale', 'color-limit', 'title-drift', 'text-overflow',
  'empty-card', 'page-number', 'image-slot', 'decoration'
];

/** 规则展示名 */
const RULE_LABELS = {
  'font-scale': '字号越界',
  'color-limit': '颜色超限',
  'title-drift': '标题层级漂移',
  'text-overflow': '正文溢出',
  'empty-card': '空卡密度',
  'page-number': '页码缺失或重复',
  'image-slot': '图片位违规',
  decoration: '装饰越界'
};

/** 可自动修复的规则（与 ai/deck-repair.js 保持一致） */
const AUTO_FIX_RULES = ['font-scale', 'color-limit', 'title-drift', 'empty-card', 'page-number', 'decoration'];

/** 不参与标题层级判断的版式（标题 token 随字数变化） */
const VARIABLE_TITLE_LAYOUTS = ['L02'];

/** 页码默认位置（找不到版式时使用） */
const DEFAULT_PAGE_NUMBER = { x: CANVAS_W - MARGIN - 60, y: 480, w: 60, h: 20 };

/** 最多保留的唯一文本色 */
const MAX_TEXT_COLORS = 3;

/**
 * 去空白后的字符数
 * @param {*} value 文本
 * @returns {number} 字符数
 */
function charLen(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '').length;
}

/**
 * 单个字符的宽度（em），与 layout-compose.js 同口径
 * @param {string} ch 字符
 * @returns {number} 宽度
 */
function charEm(ch) {
  if (/[\u4e00-\u9fa5]/.test(ch)) return 1;
  if (/[A-Za-z0-9%@×+\-]/.test(ch)) return 0.56;
  return 0.5;
}

/**
 * 估算文本行数
 * @param {string} text 文本
 * @param {number} size 字号
 * @param {number} width 文本框宽
 * @returns {number} 行数
 */
function wrapLines(text, size, width) {
  const paragraphs = String(text == null ? '' : text).split('\n');
  const perLine = Math.max(1, (width / Math.max(1, size)) * 0.94);
  let total = 0;
  paragraphs.forEach(function (line) {
    let used = 0;
    let rows = 1;
    for (let i = 0; i < line.length; i++) {
      const w = charEm(line[i]);
      if (used + w > perLine && used > 0) {
        rows += 1;
        used = 0;
      }
      used += w;
    }
    total += rows;
  });
  return Math.max(1, total);
}

/**
 * 判断是否页码元素
 * @param {object} element 元素
 * @returns {boolean} 是否页码
 */
function isPageNumber(element) {
  return !!element && String(element.id || '').indexOf('pagenum_') === 0;
}

/**
 * 判断是否卡片（同色表面 + 1px 描边 + 圆角，面积 ≥ 画布 4%）
 * @param {object} element 元素
 * @returns {boolean} 是否卡片
 */
function isCardShape(element) {
  if (!element || element.type !== 'shape') return false;
  const area = Number(element.w) * Number(element.h);
  return Number(element.radius) >= 4 && Number(element.strokeWidth) >= 1 &&
    area >= CANVAS_W * CANVAS_H * 0.04;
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
 * 相交面积
 * @param {object} a 矩形
 * @param {object} b 矩形
 * @returns {number} 面积
 */
function overlapArea(a, b) {
  const left = Math.max(Number(a.x) || 0, Number(b.x) || 0);
  const top = Math.max(Number(a.y) || 0, Number(b.y) || 0);
  const right = Math.min((Number(a.x) || 0) + (Number(a.w) || 0), (Number(b.x) || 0) + (Number(b.w) || 0));
  const bottom = Math.min((Number(a.y) || 0) + (Number(a.h) || 0), (Number(b.y) || 0) + (Number(b.h) || 0));
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

/**
 * 页面标题（用于报告定位）
 * @param {object} slide 页面
 * @param {number} index 下标
 * @returns {string} 标题
 */
function pageTitle(slide, index) {
  const title = String((slide && slide.title) || '').trim();
  if (title) return title;
  const text = (slide && Array.isArray(slide.elements) ? slide.elements : []).filter(function (element) {
    return element && element.type === 'text' && String(element.text || '').trim();
  })[0];
  return text ? String(text.text).slice(0, 20) : '第 ' + (index + 1) + ' 页';
}

/**
 * 主题 8 档字阶
 * @param {object} theme 主题
 * @returns {number[]} 字阶
 */
function scaleList(theme) {
  const scale = theme && theme.typeScale ? theme.typeScale : {};
  return ['numeral', 'display', 'section', 'title', 'subtitle', 'body', 'caption', 'micro']
    .map(function (key) { return Math.round(Number(scale[key]) || 0); })
    .filter(function (size) { return size > 0; });
}

/**
 * 统计整稿文本色
 * @param {Array} slides 页面
 * @returns {{counts:object, kept:string[], colors:string[]}}
 */
function collectTextColors(slides) {
  const counts = Object.create(null);
  (slides || []).forEach(function (slide) {
    (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (element) {
      if (!element || element.type !== 'text' || !element.color) return;
      const key = String(element.color).toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    });
  });
  const colors = Object.keys(counts);
  const kept = colors.slice().sort(function (a, b) { return counts[b] - counts[a]; })
    .slice(0, MAX_TEXT_COLORS);
  return { counts: counts, kept: kept, colors: colors };
}

/**
 * 页面是否有图片（背景图或图片元素）
 * @param {object} slide 页面
 * @returns {boolean} 是否有图
 */
function hasImage(slide) {
  if (!slide) return false;
  if (slide.background && slide.background.type === 'image') return true;
  return (Array.isArray(slide.elements) ? slide.elements : []).some(function (element) {
    return element && element.type === 'image';
  });
}

/**
 * 取版式标题槽位
 * @param {object} skeleton 版式族
 * @returns {object|null} 槽位
 */
function titleSlot(skeleton) {
  if (!skeleton) return null;
  const slots = Array.isArray(skeleton.slots) ? skeleton.slots : [];
  return slots.filter(function (slot) { return slot && slot.id === 'title'; })[0] || null;
}

/**
 * 找出标题锚点元素
 * @param {object} slide 页面
 * @param {object} skeleton 版式族
 * @returns {object|null} 元素
 */
function findTitleElement(slide, skeleton) {
  const anchor = skeleton && skeleton.title;
  const texts = (slide && Array.isArray(slide.elements) ? slide.elements : []).filter(function (element) {
    return element && element.type === 'text';
  });
  if (anchor) {
    const anchored = texts.filter(function (element) {
      return Math.abs(Number(element.x) - anchor.x) <= 1 && Math.abs(Number(element.y) - anchor.y) <= 1;
    })[0];
    if (anchored) return anchored;
  }
  return null;
}

/**
 * 体检主入口
 * @param {{slides:Array, deck:object, theme:object}} input 文稿
 * @returns {object} 体检结果
 */
function auditDeck(input) {
  const src = input || {};
  const slides = Array.isArray(src.slides) ? src.slides : [];
  const deck = src.deck && typeof src.deck === 'object' ? src.deck : {};
  const theme = normalizeTheme(src.theme || deck.theme);
  const scale = scaleList(theme);
  const colorInfo = collectTextColors(slides);
  const findings = [];
  const metrics = {
    pages: slides.length,
    elements: 0,
    textColors: colorInfo.colors,
    fontSizes: [],
    emptyCards: 0,
    pageNumberMissing: 0,
    pageNumberDuplicate: 0,
    imagePages: [],
    decorationIssues: 0
  };

  /**
   * 追加一条问题
   * @param {string} rule 规则 id
   * @param {object} slide 页面
   * @param {number} index 页下标
   * @param {object} [detail] elementId / message / severity / autoFixable
   */
  const add = function (rule, slide, index, detail) {
    const extra = detail || {};
    findings.push({
      rule: rule,
      ruleLabel: RULE_LABELS[rule] || rule,
      severity: extra.severity || 'warn',
      slideIndex: index,
      slideId: slide && slide.id ? slide.id : '',
      pageTitle: pageTitle(slide, index),
      elementId: extra.elementId || '',
      message: extra.message || '',
      autoFixable: extra.autoFixable === undefined ? AUTO_FIX_RULES.indexOf(rule) >= 0 : !!extra.autoFixable
    });
  };

  const imagePages = [];
  slides.forEach(function (slide, index) {
    const elements = slide && Array.isArray(slide.elements) ? slide.elements : [];
    metrics.elements += elements.length;
    const texts = elements.filter(function (element) { return element && element.type === 'text'; });
    const skeleton = getSkeleton(slide && slide.layout);

    // 1. 字号越界：必须落在主题 8 档字阶
    texts.forEach(function (element) {
      const size = Math.round(Number(element.fontSize) || 0);
      if (!size) return;
      if (metrics.fontSizes.indexOf(size) < 0) metrics.fontSizes.push(size);
      if (scale.indexOf(size) < 0) {
        add('font-scale', slide, index, {
          elementId: element.id,
          message: '字号 ' + size + 'px 不在主题字阶（' + scale.join('/') + '）',
          severity: 'warn',
          autoFixable: true
        });
      }
    });

    // 2. 颜色超限：整稿唯一文本色不超过 3 种（按页给出定位）
    if (colorInfo.colors.length > MAX_TEXT_COLORS) {
      const extra = [];
      texts.forEach(function (element) {
        const key = String(element.color || '').toLowerCase();
        if (key && colorInfo.kept.indexOf(key) < 0 && extra.indexOf(key) < 0) extra.push(key);
      });
      if (extra.length) {
        add('color-limit', slide, index, {
          message: '本页出现 ' + extra.length + ' 种超出收敛集的文本色：' + extra.join('、') +
            '（整稿 ' + colorInfo.colors.length + ' 种，上限 ' + MAX_TEXT_COLORS + '）',
          severity: 'error',
          autoFixable: true
        });
      }
    }

    // 3. 标题层级漂移：标题字号应为版式声明的 token
    const slot = titleSlot(skeleton);
    if (skeleton && slot && VARIABLE_TITLE_LAYOUTS.indexOf(skeleton.layoutId) < 0) {
      const element = findTitleElement(slide, skeleton);
      const expected = slot.token ? Math.round(Number(theme.typeScale[slot.token]) || 0) : 0;
      if (!element) {
        add('title-drift', slide, index, {
          message: '缺少标题锚点（应在 ' + skeleton.title.x + ',' + skeleton.title.y + '）',
          severity: 'error',
          autoFixable: false
        });
      } else if (expected && Math.round(Number(element.fontSize) || 0) !== expected) {
        add('title-drift', slide, index, {
          elementId: element.id,
          message: '标题字号 ' + Math.round(Number(element.fontSize) || 0) + 'px，应为 ' +
            slot.token + '（' + expected + 'px）',
          severity: 'warn',
          autoFixable: true
        });
      }
    }

    // 4. 正文溢出：按字宽估算需要的行高，超出框高即溢出
    texts.forEach(function (element) {
      if (!element || isPageNumber(element)) return;
      const raw = String(element.text || '').trim();
      if (!raw || Number(element.opacity) < 0.2) return;
      const size = Number(element.fontSize) || 16;
      const width = Math.max(8, Number(element.w) || 0);
      const height = Math.max(8, Number(element.h) || 0);
      const lines = wrapLines(raw, size, Math.max(8, width - 2));
      const lineHeight = Number(element.lineHeight) > 0 ? Number(element.lineHeight) : 1.4;
      const need = Math.ceil(lines * size * lineHeight) + 2;
      const tolerance = Math.max(8, Math.round(size * 0.45));
      if (need > height + tolerance) {
        add('text-overflow', slide, index, {
          elementId: element.id,
          message: '约需 ' + need + 'px 高，文本框只有 ' + Math.round(height) + 'px（' + lines + ' 行）',
          severity: 'error',
          autoFixable: false
        });
      }
    });

    // 5. 空卡密度：卡内文本面积不足 25%
    elements.filter(isCardShape).forEach(function (card) {
      const inside = texts.filter(function (element) { return containsRect(card, element, 1); });
      const area = Number(card.w) * Number(card.h);
      const textArea = inside.reduce(function (sum, element) {
        return sum + Number(element.w) * Number(element.h);
      }, 0);
      if (!inside.length || textArea < area * 0.25) {
        metrics.emptyCards += 1;
        add('empty-card', slide, index, {
          elementId: card.id,
          message: inside.length
            ? '卡内文本面积仅 ' + Math.round(textArea / area * 100) + '%，低于 25%'
            : '卡片内没有内容',
          severity: 'warn',
          autoFixable: true
        });
      }
    });

    // 6. 页码：应有且仅有一个，且与页序一致
    const numbers = texts.filter(isPageNumber);
    const expectNumber = skeleton ? !!skeleton.pageNumber : ['cover', 'end', 'blank'].indexOf(slide.role) < 0;
    if (expectNumber && !numbers.length) {
      metrics.pageNumberMissing += 1;
      add('page-number', slide, index, {
        message: '缺少页码（版式 ' + (skeleton ? skeleton.layoutId : '未标注') + ' 要求 ' +
          ((skeleton && skeleton.pageNumberSide) || 'right') + ' 页码）',
        severity: 'error',
        autoFixable: true
      });
    } else if (numbers.length > 1) {
      metrics.pageNumberDuplicate += 1;
      add('page-number', slide, index, {
        elementId: numbers[1].id,
        message: '出现 ' + numbers.length + ' 个页码元素',
        severity: 'error',
        autoFixable: true
      });
    } else if (numbers.length === 1) {
      const expected = String(index + 1).padStart(2, '0');
      if (String(numbers[0].text || '').trim() !== expected) {
        metrics.pageNumberDuplicate += 1;
        add('page-number', slide, index, {
          elementId: numbers[0].id,
          message: '页码显示为「' + String(numbers[0].text || '').trim() + '」，应为「' + expected + '」',
          severity: 'error',
          autoFixable: true
        });
      }
    }

    // 7. 图片位：数据页不出图、不连续、每 3 页 ≤1 张
    if (hasImage(slide)) {
      imagePages.push(index);
      metrics.imagePages.push(index);
      if (slide.role === 'data' || (skeleton && (skeleton.layoutId === 'L10' || skeleton.layoutId === 'L11'))) {
        add('image-slot', slide, index, {
          message: '数据页不应出图',
          severity: 'error',
          autoFixable: false
        });
      }
      if (!slide.image) {
        add('image-slot', slide, index, {
          message: '图片缺少蒙版 / 对比度记录',
          severity: 'warn',
          autoFixable: false
        });
      }
    }

    // 8. 装饰越界：越出画布、4–8px 短条、装饰压字
    elements.forEach(function (element) {
      if (!element || element.type !== 'shape') return;
      if (isCardShape(element)) return;
      const w = Number(element.w) || 0;
      const h = Number(element.h) || 0;
      const x = Number(element.x) || 0;
      const y = Number(element.y) || 0;
      const fullBleed = w >= CANVAS_W * 0.9 && h >= CANVAS_H * 0.9;
      if (!fullBleed && (x < -1 || y < -1 || x + w > CANVAS_W + 1 || y + h > CANVAS_H + 1)) {
        metrics.decorationIssues += 1;
        add('decoration', slide, index, {
          elementId: element.id,
          message: '装饰越出画布：' + Math.round(x) + ',' + Math.round(y) + ' · ' +
            Math.round(w) + '×' + Math.round(h),
          severity: 'warn',
          autoFixable: true
        });
      }
      if ((h >= 3 && h <= 8 && w > h) || (w >= 3 && w <= 8 && h > w)) {
        metrics.decorationIssues += 1;
        add('decoration', slide, index, {
          elementId: element.id,
          message: '4–8px 短装饰条（规范禁止）',
          severity: 'warn',
          autoFixable: true
        });
      }
      const thin = element.shape === 'line' || h <= 3 || w <= 3;
      if (thin) {
        const hit = texts.some(function (text) {
          if (!text || isPageNumber(text)) return false;
          return overlapArea(element, text) > 4;
        });
        if (hit) {
          metrics.decorationIssues += 1;
          add('decoration', slide, index, {
            elementId: element.id,
            message: '装饰线压住文字',
            severity: 'warn',
            autoFixable: false
          });
        }
      }
    });
  });

  // 图片位整稿规则：不连续、总张数 ≤ 页数 / 3
  imagePages.forEach(function (index, at) {
    if (at > 0 && index - imagePages[at - 1] <= 1) {
      add('image-slot', slides[index], index, {
        message: '与第 ' + (imagePages[at - 1] + 1) + ' 页连续出图',
        severity: 'error',
        autoFixable: false
      });
    }
  });
  const allowedImages = Math.max(1, Math.round(slides.length / 3));
  if (imagePages.length > allowedImages) {
    add('image-slot', slides[imagePages[allowedImages]], imagePages[allowedImages], {
      message: '共 ' + imagePages.length + ' 张图，超过配额 ' + allowedImages + ' 张（每 3 页 ≤1 张）',
      severity: 'error',
      autoFixable: false
    });
  }

  const order = Object.create(null);
  RULE_ORDER.forEach(function (rule, index) { order[rule] = index; });
  findings.sort(function (a, b) {
    return (a.slideIndex - b.slideIndex) || (order[a.rule] - order[b.rule]);
  });

  const counts = {};
  RULE_ORDER.forEach(function (rule) { counts[rule] = 0; });
  let errorCount = 0;
  let fixable = 0;
  findings.forEach(function (item) {
    counts[item.rule] = (counts[item.rule] || 0) + 1;
    if (item.severity === 'error') errorCount += 1;
    if (item.autoFixable) fixable += 1;
  });

  return {
    ok: findings.length === 0,
    generatedAt: Date.now(),
    deckTitle: String(deck.title || '未命名演示'),
    pages: slides.length,
    total: findings.length,
    errorCount: errorCount,
    warnCount: findings.length - errorCount,
    fixable: fixable,
    manual: findings.length - fixable,
    counts: counts,
    findings: findings,
    metrics: metrics
  };
}

/**
 * 体检结果转文本（可直接导出）
 * @param {object} result auditDeck 结果
 * @returns {string} 文本
 */
function auditToText(result) {
  const r = result || {};
  const findings = Array.isArray(r.findings) ? r.findings : [];
  const lines = [];
  lines.push('PPTER 整稿一致性体检');
  lines.push('文稿：' + (r.deckTitle || '未命名演示') + ' · 页数：' + (r.pages || 0));
  lines.push('时间：' + new Date(r.generatedAt || Date.now()).toLocaleString('zh-CN'));
  lines.push('问题合计：' + (r.total || 0) + '（错误 ' + (r.errorCount || 0) +
    ' / 提醒 ' + (r.warnCount || 0) + '）· 可自动修复 ' + (r.fixable || 0) +
    ' · 需人工 ' + (r.manual || 0));
  lines.push('');
  lines.push('按规则统计：');
  RULE_ORDER.forEach(function (rule) {
    lines.push('  - ' + RULE_LABELS[rule] + '：' + ((r.counts && r.counts[rule]) || 0));
  });
  lines.push('');
  if (!findings.length) {
    lines.push('未发现问题。');
  } else {
    lines.push('问题清单：');
    findings.forEach(function (item, index) {
      lines.push((index + 1) + '. [' + (item.severity === 'error' ? '错误' : '提醒') + '] 第 ' +
        (item.slideIndex + 1) + ' 页「' + item.pageTitle + '」· ' + item.ruleLabel + '：' +
        item.message + (item.elementId ? '（元素 ' + item.elementId + '）' : '') +
        ' · ' + (item.autoFixable ? '可自动修复' : '需人工处理'));
    });
  }
  return lines.join('\n');
}

/**
 * 体检结果转 JSON 文本
 * @param {object} result auditDeck 结果
 * @returns {string} JSON
 */
function auditToJson(result) {
  return JSON.stringify(result || {}, null, 2);
}

export {
  RULE_ORDER, RULE_LABELS, AUTO_FIX_RULES, MAX_TEXT_COLORS, DEFAULT_PAGE_NUMBER,
  auditDeck, auditToText, auditToJson,
  isPageNumber, isCardShape, containsRect, overlapArea, wrapLines, collectTextColors
};
