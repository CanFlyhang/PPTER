/**
 * 共享设计规范
 * ------------------------------------------------------------
 * 这组约束不属于某个 Agent，而是所有设计类 Agent 共同遵守的契约。
 * 内容 Agent、素材 Agent、排版 Agent、编译器、校验器都读取同一份规范。
 */
import { SLIDE_W, SLIDE_H } from '../core/constants.js';

/** 默认设计规范：单页 1280×720，12 列网格，中性灰阶 */
const DESIGN_CONTRACT = {
  canvas: { width: SLIDE_W, height: SLIDE_H },
  grid: { columns: 12, margin: 64, gutter: 24 },
  typeScale: { numeral: 176, display: 96, section: 72, title: 52, subtitle: 26, body: 19, caption: 14, micro: 11 },
  maxElements: 24,
  maxTextElements: 18,
  decorationBudget: 3,
  palette: ['#0a0a0d', '#fafafa', '#a1a1aa', '#7c7c89', '#2f6bff']
};

/**
 * 以主题为准构建设计规范；没有主题时返回与 M0 完全一致的默认值
 * 主题只覆盖调色板、字阶、圆角与装饰预算，不改画布与网格
 * @param {object} [theme] 主题
 * @returns {object} 设计规范
 */
function buildDesignContract(theme) {
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) {
    return JSON.parse(JSON.stringify(DESIGN_CONTRACT));
  }
  const palette = theme.palette && typeof theme.palette === 'object' ? theme.palette : {};
  const neutrals = Array.isArray(palette.neutrals) ? palette.neutrals.filter(function (item) {
    return typeof item === 'string' && item;
  }) : [];
  const colors = [palette.primary, palette.secondary, palette.accent].filter(function (item) {
    return typeof item === 'string' && item;
  }).concat(neutrals);
  const budget = theme.decoration && Number(theme.decoration.budget);
  return {
    canvas: Object.assign({}, DESIGN_CONTRACT.canvas),
    grid: Object.assign({}, DESIGN_CONTRACT.grid),
    typeScale: Object.assign({}, DESIGN_CONTRACT.typeScale, theme.typeScale && typeof theme.typeScale === 'object' ? theme.typeScale : {}),
    maxElements: DESIGN_CONTRACT.maxElements,
    maxTextElements: DESIGN_CONTRACT.maxTextElements,
    decorationBudget: isFinite(budget) ? Math.min(8, Math.max(0, Math.round(budget))) : DESIGN_CONTRACT.decorationBudget,
    palette: colors.length ? colors : DESIGN_CONTRACT.palette.slice(),
    radius: isFinite(Number(theme.radius)) ? Number(theme.radius) : null,
    fontFamily: typeof theme.fontFamily === 'string' ? theme.fontFamily : ''
  };
}

/**
 * 检查整页方案是否符合共享设计规范
 * 设计问题只作为提醒，不直接阻断应用。
 * @param {object} compiled 编译结果
 * @param {object} [theme] 主题；不传时与 M0 行为完全一致
 * @returns {{ok:boolean, warnings:string[]}} 检查结果
 */
function validateDesignContract(compiled, theme) {
  const warnings = [];
  if (!compiled || compiled.mode !== 'full') return { ok: true, warnings: warnings };
  const contract = buildDesignContract(theme);
  const elements = Array.isArray(compiled.elements) ? compiled.elements : [];
  const margin = contract.grid.margin;

  if (elements.length > contract.maxElements) {
    warnings.push('元素数量 ' + elements.length + ' 超过设计上限 ' + contract.maxElements);
  }

  const texts = elements.filter(function (el) { return el.type === 'text'; });
  if (texts.length > contract.maxTextElements) {
    warnings.push('文本元素 ' + texts.length + ' 个，超过建议上限 ' + contract.maxTextElements);
  }

  const decorations = elements.filter(function (el) {
    if (el.type !== 'shape') return false;
    return !(el.w >= SLIDE_W * 0.9 && el.h >= SLIDE_H * 0.9);
  });
  if (decorations.length > contract.decorationBudget) {
    warnings.push('装饰形状 ' + decorations.length + ' 个，超过装饰预算 ' + contract.decorationBudget);
  }

  // 主题生效时才检查字阶是否来自主题；无主题保持 M0 行为
  if (theme && contract.typeScale) {
    const scale = ['numeral', 'display', 'section', 'title', 'subtitle', 'body', 'caption', 'micro'].map(function (key) {
      return Number(contract.typeScale[key]);
    }).filter(function (value) { return isFinite(value); });
    texts.forEach(function (el) {
      const size = Number(el.fontSize);
      if (!isFinite(size)) return;
      const hit = scale.some(function (value) { return Math.abs(value - size) <= 2; });
      if (!hit) warnings.push('字号 ' + size + ' 不属于当前主题字阶');
    });
  }

  elements.forEach(function (el) {
    if (el.type !== 'text' && el.type !== 'image') return;
    const fullBleed = el.w >= SLIDE_W * 0.9 && el.h >= SLIDE_H * 0.9;
    if (fullBleed) return;
    if (el.x < margin - 2 || el.y < margin - 2 ||
      el.x + el.w > SLIDE_W - margin + 2 || el.y + el.h > SLIDE_H - margin + 2) {
      warnings.push('元素「' + String(el.text || el.id).slice(0, 12) + '」超出安全边距');
    }
  });

  return { ok: true, warnings: warnings.slice(0, 8) };
}

export { DESIGN_CONTRACT, buildDesignContract, validateDesignContract };
