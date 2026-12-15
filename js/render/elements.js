/* ============================================================
 * 元素创建、复制、删除、层级与对齐
 * 模块：js/render/elements.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { FONT_FAMILIES, MAX_IMAGE_BYTES, SLIDE_H, SLIDE_W } from '../core/constants.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { clamp, currentSlide, round, selectedElements, toast, uid } from '../core/utils.js';
import { renderAll, renderCanvas, renderThumbnails, updateStatus } from './dom.js';
import { renderInspector } from '../ui/inspector.js';

/* ============================================================
 * 七、元素创建与数据操作
 * ============================================================ */

/**
 * 计算新元素的居中坐标
 */
function centerBox(w, h) {
  return { x: round((SLIDE_W - w) / 2, 1), y: round((SLIDE_H - h) / 2, 1), w: w, h: h };
}

/**
 * 新增文本元素
 */
function addText(custom) {
  const slide = currentSlide();
  if (!slide) return null;
  const box = centerBox(560, 140);
  const element = Object.assign({
    id: uid('t'),
    type: 'text',
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rotation: 0,
    text: '双击编辑文字',
    fontSize: 44,
    fontFamily: FONT_FAMILIES[1].value,
    fontWeight: 700,
    italic: false,
    underline: false,
    color: '#18181b',
    align: 'left',
    valign: 'top',
    lineHeight: 1.32,
    letterSpacing: 0,
    opacity: 1
  }, custom || {});
  slide.elements.push(element);
  state.selection = [element.id];
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
  return element;
}

/**
 * 新增形状元素
 * @param {object} shapeDef 形状定义
 */
function addShape(shapeDef) {
  const slide = currentSlide();
  if (!slide) return null;
  const isLine = shapeDef.type === 'line';
  const box = centerBox(shapeDef.w, shapeDef.h);
  const element = {
    id: uid('s'),
    type: 'shape',
    shape: shapeDef.type === 'roundrect' ? 'rect' : shapeDef.type,
    x: box.x,
    y: box.y,
    w: shapeDef.w,
    h: shapeDef.h,
    rotation: 0,
    fill: isLine ? 'none' : '#3f3f46',
    fillOpacity: 1,
    stroke: isLine ? '#3f3f46' : '#ffffff',
    strokeWidth: isLine ? 6 : 0,
    strokeOpacity: 1,
    radius: shapeDef.type === 'roundrect' ? 28 : 0,
    opacity: 1
  };
  slide.elements.push(element);
  state.selection = [element.id];
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
  return element;
}

/**
 * 以数据 URL 插入图片元素
 * @param {string} src 图片数据 URL
 */
function addImageFromSrc(src) {
  const img = new Image();
  img.onload = function () {
    const slide = currentSlide();
    if (!slide) return;
    const maxW = SLIDE_W * 0.55;
    const maxH = SLIDE_H * 0.6;
    let w = img.naturalWidth || 480;
    let h = img.naturalHeight || 320;
    const k = Math.min(1, maxW / w, maxH / h);
    w = round(w * k, 1);
    h = round(h * k, 1);
    const element = {
      id: uid('img'),
      type: 'image',
      x: round((SLIDE_W - w) / 2, 1),
      y: round((SLIDE_H - h) / 2, 1),
      w: w,
      h: h,
      rotation: 0,
      src: src,
      fit: 'cover',
      radius: 0,
      opacity: 1
    };
    slide.elements.push(element);
    state.selection = [element.id];
    commit();
    renderCanvas();
    renderThumbnails();
    renderInspector();
    updateStatus();
    toast('图片已插入');
  };
  img.onerror = function () { toast('图片读取失败', 'warn'); };
  img.src = src;
}

/**
 * 图片体积预检：超限时给出明确提示并拒绝插入
 * @param {File} file 图片文件
 * @returns {boolean} 是否可继续
 */
function checkImageFileSize(file) {
  if (!file || !/^image\//.test(file.type)) {
    toast('只能插入图片文件', 'warn');
    return false;
  }
  const limitMb = Math.round(MAX_IMAGE_BYTES / 1024 / 1024);
  if (file.size > MAX_IMAGE_BYTES) {
    const size = (file.size / 1024 / 1024).toFixed(1);
    toast('图片 ' + size + 'MB 超过单张 ' + limitMb + 'MB 上限，请压缩后重试', 'warn');
    return false;
  }
  return true;
}

/**
 * 读取本地图片文件并插入
 */
function insertImageFile(file) {
  if (!checkImageFileSize(file)) return;
  const reader = new FileReader();
  reader.onload = function () { addImageFromSrc(String(reader.result)); };
  reader.readAsDataURL(file);
}

/**
 * 替换指定图片元素的图片源（保持位置尺寸不变）
 */
function replaceImageFile(element, file) {
  if (!checkImageFileSize(file)) return;
  const reader = new FileReader();
  reader.onload = function () {
    element.src = String(reader.result);
    commit();
    renderCanvas();
    renderThumbnails();
    renderInspector();
    toast('图片已替换');
  };
  reader.readAsDataURL(file);
}

/**
 * 删除选中元素
 */
function deleteSelection() {
  if (!state.selection.length) return;
  const slide = currentSlide();
  slide.elements = slide.elements.filter(function (x) {
    return state.selection.indexOf(x.id) < 0;
  });
  state.selection = [];
  state.editingId = null;
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
}

/**
 * 复制选中元素（带偏移）
 */
function duplicateSelection() {
  const slide = currentSlide();
  const els = selectedElements();
  if (!els.length) return;
  const created = [];
  els.forEach(function (source) {
    const copy = JSON.parse(JSON.stringify(source));
    copy.id = uid(source.type.charAt(0));
    copy.x = clamp(source.x + 24, -copy.w, SLIDE_W);
    copy.y = clamp(source.y + 24, -copy.h, SLIDE_H);
    slide.elements.push(copy);
    created.push(copy.id);
  });
  state.selection = created;
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
}

/**
 * 将选中元素写入内部剪贴板
 * @returns {number} 复制的元素数量
 */
function stashSelection() {
  const els = selectedElements();
  if (!els.length) return 0;
  state.clipboard = JSON.parse(JSON.stringify(els));
  return els.length;
}

/**
 * 粘贴内部剪贴板中的元素（带偏移）
 */
function pasteClipboard() {
  if (!state.clipboard.length) return;
  const slide = currentSlide();
  const created = [];
  state.clipboard.forEach(function (source) {
    const copy = JSON.parse(JSON.stringify(source));
    copy.id = uid(source.type.charAt(0));
    copy.x = clamp(source.x + 28, -copy.w, SLIDE_W);
    copy.y = clamp(source.y + 28, -copy.h, SLIDE_H);
    slide.elements.push(copy);
    created.push(copy.id);
  });
  state.selection = created;
  commit();
  renderAll();
  toast('已粘贴 ' + created.length + ' 个元素');
}

/**
 * 调整选中元素的层级
 * @param {string} action front | back | up | down
 */
function arrangeSelection(action) {
  const slide = currentSlide();
  const els = selectedElements();
  if (!els.length) return;
  const ids = els.map(function (x) { return x.id; });

  if (action === 'front') {
    const rest = slide.elements.filter(function (x) { return ids.indexOf(x.id) < 0; });
    slide.elements = rest.concat(els);
  } else if (action === 'back') {
    const rest = slide.elements.filter(function (x) { return ids.indexOf(x.id) < 0; });
    slide.elements = els.concat(rest);
  } else if (action === 'up') {
    for (let i = slide.elements.length - 2; i >= 0; i--) {
      if (ids.indexOf(slide.elements[i].id) >= 0 && ids.indexOf(slide.elements[i + 1].id) < 0) {
        const tmp = slide.elements[i];
        slide.elements[i] = slide.elements[i + 1];
        slide.elements[i + 1] = tmp;
      }
    }
  } else if (action === 'down') {
    for (let i = 1; i < slide.elements.length; i++) {
      if (ids.indexOf(slide.elements[i].id) >= 0 && ids.indexOf(slide.elements[i - 1].id) < 0) {
        const tmp = slide.elements[i];
        slide.elements[i] = slide.elements[i - 1];
        slide.elements[i - 1] = tmp;
      }
    }
  }
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
}

/**
 * 将选中元素对齐到画布
 * @param {string} mode left|center-h|right|top|middle-v|bottom
 */
function alignSelection(mode) {
  const els = selectedElements();
  if (!els.length) return;
  if (els.length === 1) {
    const e = els[0];
    if (mode === 'left') e.x = 0;
    if (mode === 'center-h') e.x = round((SLIDE_W - e.w) / 2, 1);
    if (mode === 'right') e.x = round(SLIDE_W - e.w, 1);
    if (mode === 'top') e.y = 0;
    if (mode === 'middle-v') e.y = round((SLIDE_H - e.h) / 2, 1);
    if (mode === 'bottom') e.y = round(SLIDE_H - e.h, 1);
  } else {
    // 多选：相对整体外接框对齐
    const xs = els.map(function (e) { return e.x; });
    const ys = els.map(function (e) { return e.y; });
    const minX = Math.min.apply(null, xs);
    const minY = Math.min.apply(null, ys);
    const maxX = Math.max.apply(null, els.map(function (e) { return e.x + e.w; }));
    const maxY = Math.max.apply(null, els.map(function (e) { return e.y + e.h; }));
    els.forEach(function (e) {
      if (mode === 'left') e.x = minX;
      if (mode === 'center-h') e.x = round((minX + maxX - e.w) / 2, 1);
      if (mode === 'right') e.x = round(maxX - e.w, 1);
      if (mode === 'top') e.y = minY;
      if (mode === 'middle-v') e.y = round((minY + maxY - e.h) / 2, 1);
      if (mode === 'bottom') e.y = round(maxY - e.h, 1);
    });
  }
  commit();
  renderCanvas();
  renderThumbnails();
  renderInspector();
}

/**
 * 直接设置当前幻灯片的背景（不受元素选中状态影响）
 * @param {object} bg 背景配置 { type: 'color'|'gradient'|'image', value, opacity?, fit?, overlay? }
 * @param {boolean} withHistory 是否记录历史
 */
function setSlideBackground(bg, withHistory) {
  const slide = currentSlide();
  if (!slide) return;
  slide.background = bg;
  renderCanvas();
  renderThumbnails();
  renderInspector();
  if (withHistory) commit();
}

/**
 * 修改选中元素（或幻灯片）的某个属性
 * @param {string} prop 属性名
 * @param {*} value 新值
 * @param {boolean} withHistory 是否记录历史
 */
function applyProperty(prop, value, withHistory) {
  const els = selectedElements();
  if (!els.length) {
    // 未选中元素 —— 处理幻灯片背景
    if (prop === 'bg.color') {
      setSlideBackground({ type: 'color', value: value }, withHistory);
    } else if (prop === 'bg.gradient') {
      setSlideBackground({ type: 'gradient', value: value }, withHistory);
    }
    return;
  }
  els.forEach(function (element) { element[prop] = value; });
  renderCanvas();
  renderThumbnails();
  if (withHistory) commit();
}

export { centerBox, addText, addShape, addImageFromSrc, checkImageFileSize, insertImageFile, replaceImageFile, deleteSelection, duplicateSelection, stashSelection, pasteClipboard, arrangeSelection, alignSelection, setSlideBackground, applyProperty };
