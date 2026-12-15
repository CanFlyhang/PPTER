/* ============================================================
 * 编译结果校验：边界、重叠、对比度
 * 模块：js/ai/validate.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiApplyAction } from './legacy-actions.js';
import { validatePageActions } from './page-actions.js';
import { SLIDE_H, SLIDE_W } from '../core/constants.js';
import { state } from '../core/state.js';

/**
 * 计算十六进制颜色的相对亮度
 * @param {string} hex 颜色
 * @returns {number} 0-1 亮度
 */
function aiColorLuminance(hex) {
  const value = String(hex || '').replace('#', '');
  if (value.length !== 6) return 0;
  const rgb = [0, 2, 4].map(function (i) {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

/**
 * 计算两色对比度
 * @param {string} a 颜色 A
 * @param {string} b 颜色 B
 * @returns {number} 对比度
 */
function aiContrastRatio(a, b) {
  const l1 = aiColorLuminance(a);
  const l2 = aiColorLuminance(b);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * 代码校验编译结果
 * @param {object} compiled 编译结果
 * @param {object} plan 原始方案
 * @param {object} [theme] 主题；不传时与 M0 行为完全一致
 * @returns {{ok:boolean, errors:string[], warnings:string[], metrics:object}} 校验报告
 */
function validatePipelineCompiled(compiled, plan, theme) {
  const errors = [];
  const warnings = [];
  if (compiled.mode === 'patch') {
    const slide = state.slides.find(function (s) { return s.id === compiled.slideId; });
    if (!slide) {
      errors.push('目标页不存在');
    } else {
      const draft = JSON.parse(JSON.stringify(slide));
      const stats = { background: 0, added: 0, updated: 0, deleted: 0, reordered: 0, applied: 0 };
      let failed = 0;
      compiled.actions.forEach(function (action) {
        if (aiApplyAction(draft, action, stats)) {
          stats.applied += 1;
        } else {
          failed += 1;
        }
      });
      if (!stats.applied) errors.push('所有局部修改指令都无法执行');
      if (failed) warnings.push(failed + ' 条指令因目标或属性无效被忽略');
      if (compiled.actions.length > 20) warnings.push('局部修改指令较多，建议拆分为多步');
    }
    return {
      ok: !errors.length,
      errors: errors,
      warnings: warnings,
      metrics: { mode: 'patch', actions: compiled.actions.length }
    };
  }

  if (!compiled.elements.length) errors.push('页面没有元素');
  if (compiled.elements.length > 20) warnings.push('元素数量为 ' + compiled.elements.length + ' 个，页面可能偏满');
  const texts = compiled.elements.filter(function (e) { return e.type === 'text'; });
  if (!texts.length) warnings.push('页面没有文本元素，信息表达可能不完整');

  // 原始坐标检查：越界会被编译器夹取，但应提示模型下一轮修正
  (compiled.planElements || []).forEach(function (raw, index) {
    const x = Number(raw.x), y = Number(raw.y), w = Number(raw.w), h = Number(raw.h);
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) {
      warnings.push('第 ' + (index + 1) + ' 个元素尺寸无效，已使用默认值');
    } else if (x < 0 || y < 0 || x + w > SLIDE_W + 2 || y + h > SLIDE_H + 2) {
      warnings.push('第 ' + (index + 1) + ' 个元素超出画布，已自动夹取');
    }
  });

  // 文本与文本重叠（装饰形状垫在文字下方不算）
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      const left = Math.max(a.x, b.x);
      const top = Math.max(a.y, b.y);
      const right = Math.min(a.x + a.w, b.x + b.w);
      const bottom = Math.min(a.y + a.h, b.y + b.h);
      if (right <= left || bottom <= top) continue;
      const area = (right - left) * (bottom - top);
      const minArea = Math.min(a.w * a.h, b.w * b.h);
      if (minArea > 0 && area / minArea > 0.3) {
        warnings.push('文本「' + String(a.text || '').slice(0, 12) + '」与「' + String(b.text || '').slice(0, 12) + '」可能重叠');
      }
    }
  }

  // 对比度：只检查不在形状上方的文本
  if (compiled.background && compiled.background.type === 'color') {
    const shapes = compiled.elements.filter(function (e) { return e.type === 'shape'; });
    texts.forEach(function (text) {
      const covered = shapes.some(function (shape) {
        const left = Math.max(text.x, shape.x);
        const top = Math.max(text.y, shape.y);
        const right = Math.min(text.x + text.w, shape.x + shape.w);
        const bottom = Math.min(text.y + text.h, shape.y + shape.h);
        if (right <= left || bottom <= top) return false;
        return (right - left) * (bottom - top) / Math.max(1, text.w * text.h) > 0.5;
      });
      if (covered) return;
      const ratio = aiContrastRatio(text.color || '#000000', compiled.background.value || '#ffffff');
      const minRatio = text.fontSize >= 24 ? 3 : 4.5;
      if (ratio < minRatio) {
        warnings.push('文本「' + String(text.text || '').slice(0, 12) + '」对比度偏低（' + ratio.toFixed(1) + ':1）');
      }
    });
  }

  texts.forEach(function (text) {
    if (text.fontSize < 10) warnings.push('存在小于 10px 的文本，可读性可能不足');
  });

  // 主题生效时按主题字阶与调色板判定；只增加提醒，不改变错误分级
  if (theme && typeof theme === 'object') {
    const scale = theme.typeScale || {};
    const scaleValues = ['numeral', 'display', 'section', 'title', 'subtitle', 'body', 'caption', 'micro'].map(function (key) {
      return Number(scale[key]);
    }).filter(function (value) { return isFinite(value); });
    texts.forEach(function (text) {
      const size = Number(text.fontSize);
      if (!isFinite(size) || !scaleValues.length) return;
      const hit = scaleValues.some(function (value) { return Math.abs(value - size) <= 2; });
      if (!hit) warnings.push('字号 ' + size + ' 不在主题 8 档字阶内');
    });
    const palette = theme.palette && typeof theme.palette === 'object' ? theme.palette : {};
    const colors = [palette.primary, palette.secondary, palette.accent]
      .concat(Array.isArray(palette.neutrals) ? palette.neutrals : [])
      .filter(function (item) { return typeof item === 'string' && item; })
      .map(function (item) { return item.toLowerCase(); });
    if (colors.length) {
      texts.forEach(function (text) {
        const color = String(text.color || '').toLowerCase();
        if (color && colors.indexOf(color) < 0) {
          warnings.push('文本颜色 ' + text.color + ' 不在主题调色板内');
        }
      });
    }
  }

  return {
    ok: !errors.length,
    errors: errors,
    warnings: warnings.slice(0, 8),
    metrics: {
      mode: 'full',
      elements: compiled.elements.length,
      texts: texts.length,
      background: compiled.background ? compiled.background.type : 'keep'
    }
  };
}

/**
 * 校验整稿（页级）编译结果：页数、目标页、角色、备注与背景
 * 与单页校验分开实现，避免影响 1.0 的 full / patch 链路
 * @param {object} compiled 编译结果（mode=deck）
 * @returns {{ok:boolean, errors:string[], warnings:string[], metrics:object}} 校验报告
 */
function validateDeckCompiled(compiled) {
  const errors = [];
  const warnings = [];
  if (!compiled || compiled.mode !== 'deck') {
    return {
      ok: false,
      errors: ['编译结果不是整稿模式'],
      warnings: warnings,
      metrics: { mode: 'deck', actions: 0 }
    };
  }
  const actions = Array.isArray(compiled.actions) ? compiled.actions : [];
  // 页级动作在整稿克隆上预演；这里只校验结构，不重复做权限判定
  const checked = validatePageActions(
    { deck: state.deck, slides: state.slides, current: state.current },
    actions,
    { allowAddPages: true, allowDeletePages: true, allowReorderPages: true }
  );
  checked.errors.forEach(function (item) {
    errors.push(item.code + '：' + item.message);
  });
  if (!actions.length) warnings.push('整稿方案没有产生任何页级动作');
  return {
    ok: !errors.length,
    errors: errors,
    warnings: warnings.slice(0, 8),
    metrics: { mode: 'deck', actions: actions.length, pages: state.slides.length }
  };
}

export { aiColorLuminance, aiContrastRatio, validatePipelineCompiled, validateDeckCompiled };
