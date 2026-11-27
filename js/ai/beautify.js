/**
 * 美化模式：视觉审计与保留式校验
 * ------------------------------------------------------------
 * 美化任务不重做页面，只在原设计上做视觉精修。
 * 这里提供两件本地能力：
 * 1. buildVisualAudit：把当前页的视觉结构整理成模型可读的摘要；
 * 2. validateBeautifyPlan：应用前检查是否破坏原文案与整体构图。
 */
import { SLIDE_W, SLIDE_H } from '../core/constants.js';

/**
 * 取整到一位小数
 * @param {number} value 数值
 * @returns {number} 结果
 */
function round1(value) {
  return Math.round(Number(value || 0) * 10) / 10;
}

/**
 * 判断元素在画布中的大致区域
 * @param {object} el 元素
 * @returns {string} 区域，如“左上”
 */
function regionOf(el) {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const col = cx < SLIDE_W / 3 ? '左' : cx > SLIDE_W * 2 / 3 ? '右' : '中';
  const row = cy < SLIDE_H / 3 ? '上' : cy > SLIDE_H * 2 / 3 ? '下' : '中';
  return col + row;
}

/**
 * 生成当前页的视觉审计
 * @param {object} slide 幻灯片
 * @returns {object} 视觉审计
 */
function buildVisualAudit(slide) {
  const elements = slide && Array.isArray(slide.elements) ? slide.elements : [];
  const texts = elements.filter(function (el) { return el.type === 'text'; });
  const shapes = elements.filter(function (el) { return el.type === 'shape'; });
  const images = elements.filter(function (el) { return el.type === 'image'; });

  const sizeCount = {};
  texts.forEach(function (el) {
    const size = Number(el.fontSize) || 0;
    if (!size) return;
    sizeCount[size] = (sizeCount[size] || 0) + 1;
  });
  const typeScale = Object.keys(sizeCount).map(Number).sort(function (a, b) { return b - a; })
    .map(function (size) { return { size: size, count: sizeCount[size] }; });
  const maxSize = typeScale.length ? typeScale[0].size : 0;

  const roles = texts.map(function (el) {
    const size = Number(el.fontSize) || 0;
    let role = '注释';
    if (size >= maxSize * 0.8) role = '主标题';
    else if (size >= maxSize * 0.45) role = '副标题 / 重点';
    else if (size >= 14) role = '正文';
    return {
      id: el.id,
      role: role,
      size: size,
      region: regionOf(el),
      text: String(el.text || '').slice(0, 24)
    };
  });

  const palette = [];
  function addColor(value) {
    const color = String(value || '').trim();
    if (!color || color === 'transparent') return;
    if (palette.indexOf(color) < 0 && palette.length < 6) palette.push(color);
  }
  if (slide && slide.background) {
    if (slide.background.type === 'color' || slide.background.type === 'gradient') addColor(slide.background.value);
  }
  texts.forEach(function (el) { addColor(el.color); });
  shapes.forEach(function (el) { addColor(el.fill); addColor(el.stroke); });

  const fonts = [];
  const weights = [];
  texts.forEach(function (el) {
    const font = String(el.fontFamily || '').trim();
    if (font && fonts.indexOf(font) < 0 && fonts.length < 4) fonts.push(font);
    const weight = Number(el.fontWeight) || 400;
    if (weights.indexOf(weight) < 0) weights.push(weight);
  });
  weights.sort(function (a, b) { return b - a; });

  const alignments = {};
  texts.forEach(function (el) {
    const align = el.align || 'left';
    alignments[align] = (alignments[align] || 0) + 1;
  });

  // 用 16×9 网格粗略估算页面密度
  const cols = 16;
  const rows = 9;
  const cellW = SLIDE_W / cols;
  const cellH = SLIDE_H / rows;
  const occupied = {};
  elements.forEach(function (el) {
    const x1 = Math.max(0, Math.floor(el.x / cellW));
    const x2 = Math.min(cols - 1, Math.floor((el.x + el.w) / cellW));
    const y1 = Math.max(0, Math.floor(el.y / cellH));
    const y2 = Math.min(rows - 1, Math.floor((el.y + el.h) / cellH));
    for (let x = x1; x <= x2; x += 1) {
      for (let y = y1; y <= y2; y += 1) occupied[x + ',' + y] = true;
    }
  });
  const densityValue = Object.keys(occupied).length / (cols * rows);
  const densityLabel = densityValue < 0.25 ? '低' : densityValue < 0.5 ? '中' : '高';

  const minX = elements.length ? Math.min.apply(null, elements.map(function (el) { return el.x; })) : 0;
  const minY = elements.length ? Math.min.apply(null, elements.map(function (el) { return el.y; })) : 0;
  const maxX = elements.length ? Math.max.apply(null, elements.map(function (el) { return el.x + el.w; })) : SLIDE_W;
  const maxY = elements.length ? Math.max.apply(null, elements.map(function (el) { return el.y + el.h; })) : SLIDE_H;
  const whitespace = [];
  if (minX > 80) whitespace.push('左侧约 ' + round1(minX) + 'px 空白');
  if (SLIDE_W - maxX > 80) whitespace.push('右侧约 ' + round1(SLIDE_W - maxX) + 'px 空白');
  if (minY > 80) whitespace.push('顶部约 ' + round1(minY) + 'px 空白');
  if (SLIDE_H - maxY > 80) whitespace.push('底部约 ' + round1(SLIDE_H - maxY) + 'px 空白');

  const decorations = [];
  shapes.forEach(function (el) {
    if (el.w <= 4 || el.h <= 4) decorations.push('细线 / 分隔线');
    else if (el.w >= SLIDE_W * 0.9 && el.h >= SLIDE_H * 0.9) decorations.push('全屏底块');
    else decorations.push('形状装饰');
  });

  const imageArea = images.reduce(function (sum, el) { return sum + el.w * el.h; }, 0);
  const background = slide && slide.background
    ? (slide.background.type + ' ' + String(slide.background.value || ''))
    : '无背景';

  const summaryParts = [
    background,
    densityLabel + '密度',
    texts.length ? '主标题 ' + maxSize + 'px' : '无文本',
    whitespace.length ? whitespace[0] : '边距紧凑'
  ];

  return {
    background: background,
    palette: palette,
    typeScale: typeScale,
    fonts: fonts,
    weights: weights,
    alignments: alignments,
    counts: { text: texts.length, shape: shapes.length, image: images.length },
    roles: roles,
    density: { value: round1(densityValue), label: densityLabel },
    whitespace: whitespace,
    decorations: decorations,
    images: {
      count: images.length,
      coverage: round1(Math.min(1, imageArea / (SLIDE_W * SLIDE_H)))
    },
    summary: summaryParts.join('、')
  };
}

/**
 * 检查美化方案是否破坏原文案与整体构图
 * @param {object} compiled 编译结果
 * @param {object} slide 原始幻灯片
 * @returns {{ok:boolean, errors:string[], warnings:string[]}} 检查结果
 */
function validateBeautifyPlan(compiled, slide) {
  const errors = [];
  const warnings = [];
  if (!compiled || compiled.mode !== 'patch') {
    errors.push('美化模式只能使用局部 patch 方案，不能整页重建');
    return { ok: false, errors: errors, warnings: warnings };
  }
  const actions = Array.isArray(compiled.actions) ? compiled.actions : [];
  let addedDecorations = 0;
  const originals = {};
  (slide && Array.isArray(slide.elements) ? slide.elements : []).forEach(function (el) {
    originals[el.id] = el;
  });

  actions.forEach(function (action) {
    if (!action || !action.op) return;
    if (action.op === 'deleteElement') {
      errors.push('美化模式不允许删除元素');
      return;
    }
    if (action.op === 'addText') {
      errors.push('美化模式不允许新增文本，避免破坏原有信息结构');
      return;
    }
    if (action.op === 'addShape' || action.op === 'addImage') {
      addedDecorations += 1;
    }
    if (action.op === 'updateElement') {
      const props = action.props || {};
      if (Object.prototype.hasOwnProperty.call(props, 'text')) {
        errors.push('美化模式不允许改写文本');
      }
      const original = originals[action.id];
      if (original && original.type === 'text' && props.fontSize != null) {
        const nextSize = Number(props.fontSize);
        const oldSize = Number(original.fontSize) || 0;
        if (oldSize && nextSize > oldSize * 1.6) {
          warnings.push('元素「' + String(original.text || action.id).slice(0, 12) + '」字号变化过大，可能破坏层级');
        }
        if (nextSize && nextSize < 12) {
          warnings.push('元素「' + String(original.text || action.id).slice(0, 12) + '」字号低于 12px');
        }
      }
    }
  });

  if (addedDecorations > 4) {
    errors.push('美化模式最多新增 4 个装饰元素');
  }
  if (!actions.length) {
    warnings.push('美化方案没有产生任何视觉调整');
  }

  return { ok: errors.length === 0, errors: errors, warnings: warnings };
}

export { buildVisualAudit, validateBeautifyPlan };
