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
  typeScale: { display: 64, title: 40, subtitle: 24, body: 16, caption: 12 },
  maxElements: 18,
  maxTextElements: 12,
  decorationBudget: 4,
  palette: ['#0a0a0a', '#fafafa', '#a1a1aa', '#3f3f46', '#e4e4e7']
};

/**
 * 检查整页方案是否符合共享设计规范
 * 设计问题只作为提醒，不直接阻断应用。
 * @param {object} compiled 编译结果
 * @returns {{ok:boolean, warnings:string[]}} 检查结果
 */
function validateDesignContract(compiled) {
  const warnings = [];
  if (!compiled || compiled.mode !== 'full') return { ok: true, warnings: warnings };
  const elements = Array.isArray(compiled.elements) ? compiled.elements : [];
  const margin = DESIGN_CONTRACT.grid.margin;

  if (elements.length > DESIGN_CONTRACT.maxElements) {
    warnings.push('元素数量 ' + elements.length + ' 超过设计上限 ' + DESIGN_CONTRACT.maxElements);
  }

  const texts = elements.filter(function (el) { return el.type === 'text'; });
  if (texts.length > DESIGN_CONTRACT.maxTextElements) {
    warnings.push('文本元素 ' + texts.length + ' 个，超过建议上限 ' + DESIGN_CONTRACT.maxTextElements);
  }

  const decorations = elements.filter(function (el) {
    if (el.type !== 'shape') return false;
    return !(el.w >= SLIDE_W * 0.9 && el.h >= SLIDE_H * 0.9);
  });
  if (decorations.length > DESIGN_CONTRACT.decorationBudget) {
    warnings.push('装饰形状 ' + decorations.length + ' 个，超过装饰预算 ' + DESIGN_CONTRACT.decorationBudget);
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

export { DESIGN_CONTRACT, validateDesignContract };
