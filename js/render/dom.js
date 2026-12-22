/* ============================================================
 * 渲染引擎：元素节点、画布、选区、缩略图
 * 模块：js/render/dom.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { FONT_FAMILIES, HANDLE_DIRS, SLIDE_H, SLIDE_W } from '../core/constants.js';
import { $, $$, el } from '../core/dom.js';
import { updateHistoryButtons } from '../core/history.js';
import { state } from '../core/state.js';
import { bgToCss, currentSlide, hexA, round, selectedElements } from '../core/utils.js';
import { renderInspector } from '../ui/inspector.js';

/* ============================================================
 * 六、渲染引擎
 * ============================================================ */

/**
 * 生成形状的 SVG path 数据（坐标系即元素像素尺寸）
 * @param {string} type 形状类型
 * @param {number} w 元素宽度
 * @param {number} h 元素高度
 * @param {number} radius 圆角
 * @param {number} strokeWidth 描边宽度（用于内缩避免裁切）
 * @returns {string} path 的 d 属性
 */
function shapePathD(type, w, h, radius, strokeWidth) {
  const sw = strokeWidth || 0;
  const i = sw / 2;
  const x = i;
  const y = i;
  const W = Math.max(0.5, w - sw);
  const H = Math.max(0.5, h - sw);

  switch (type) {
    case 'ellipse': {
      const rx = W / 2;
      const ry = H / 2;
      const cx = x + rx;
      const cy = y + ry;
      return 'M ' + (cx - rx) + ' ' + cy +
        ' A ' + rx + ' ' + ry + ' 0 1 0 ' + (cx + rx) + ' ' + cy +
        ' A ' + rx + ' ' + ry + ' 0 1 0 ' + (cx - rx) + ' ' + cy + ' Z';
    }
    case 'triangle':
      return 'M ' + (x + W / 2) + ' ' + y + ' L ' + (x + W) + ' ' + (y + H) +
        ' L ' + x + ' ' + (y + H) + ' Z';
    case 'diamond':
      return 'M ' + (x + W / 2) + ' ' + y + ' L ' + (x + W) + ' ' + (y + H / 2) +
        ' L ' + (x + W / 2) + ' ' + (y + H) + ' L ' + x + ' ' + (y + H / 2) + ' Z';
    case 'star': {
      const cx = x + W / 2;
      const cy = y + H / 2;
      const R = Math.min(W, H) / 2;
      const r = R * 0.382;
      let d = '';
      for (let k = 0; k < 10; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI) / 5;
        const rad = k % 2 === 0 ? R : r;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        d += (k === 0 ? 'M ' : 'L ') + round(px, 2) + ' ' + round(py, 2) + ' ';
      }
      return d + 'Z';
    }
    case 'arrow': {
      const headW = Math.min(W * 0.42, H);
      const tTop = y + H * 0.28;
      const tBot = y + H * 0.72;
      return 'M ' + x + ' ' + tTop +
        ' L ' + (x + W - headW) + ' ' + tTop +
        ' L ' + (x + W - headW) + ' ' + y +
        ' L ' + (x + W) + ' ' + (y + H / 2) +
        ' L ' + (x + W - headW) + ' ' + (y + H) +
        ' L ' + (x + W - headW) + ' ' + tBot +
        ' L ' + x + ' ' + tBot + ' Z';
    }
    case 'line':
      return 'M ' + x + ' ' + (y + H) + ' L ' + (x + W) + ' ' + y;
    case 'rect':
    case 'roundrect':
    default: {
      const r = Math.max(0, Math.min(radius || 0, Math.min(W, H) / 2));
      if (r <= 0.5) {
        return 'M ' + x + ' ' + y + ' H ' + (x + W) + ' V ' + (y + H) + ' H ' + x + ' Z';
      }
      return 'M ' + (x + r) + ' ' + y +
        ' H ' + (x + W - r) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + W) + ' ' + (y + r) +
        ' V ' + (y + H - r) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + W - r) + ' ' + (y + H) +
        ' H ' + (x + r) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + x + ' ' + (y + H - r) +
        ' V ' + (y + r) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + y + ' Z';
    }
  }
}

/**
 * 生成形状的 SVG 片段
 */
function shapeSVG(element) {
  const sw = element.strokeWidth || 0;
  const d = shapePathD(element.shape, element.w, element.h, element.radius, sw);
  const isLine = element.shape === 'line';
  const fill = (isLine || !element.fill || element.fill === 'none')
    ? 'none'
    : hexA(element.fill, element.fillOpacity == null ? 1 : element.fillOpacity);
  const stroke = sw > 0 ? hexA(element.stroke || '#000000', element.strokeOpacity == null ? 1 : element.strokeOpacity) : 'none';
  return '<svg viewBox="0 0 ' + element.w + ' ' + element.h + '" width="100%" height="100%" ' +
    'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw +
    '" stroke-linejoin="round" stroke-linecap="round"/></svg>';
}

/**
 * 应用文本样式到 DOM 节点
 */
function applyTextStyle(node, element) {
  const s = node.style;
  s.fontFamily = element.fontFamily || FONT_FAMILIES[0].value;
  s.fontSize = (element.fontSize || 40) + 'px';
  s.fontWeight = String(element.fontWeight || 400);
  s.fontStyle = element.italic ? 'italic' : 'normal';
  s.textDecoration = element.underline ? 'underline' : 'none';
  s.color = element.color || '#1a1a1a';
  s.textAlign = element.align || 'left';
  s.lineHeight = String(element.lineHeight || 1.35);
  s.letterSpacing = (element.letterSpacing || 0) + 'px';
  s.textDecorationColor = element.color || '#1a1a1a';
  // 数字等宽：多行数字 / 指标对齐，不改变拉丁文外观
  s.fontVariantNumeric = 'tabular-nums';
}

/**
 * 生成图片元素的 CSS 滤镜
 * @param {object} element 图片元素
 * @returns {string} filter 字符串
 */
function imageFilterCss(element) {
  const parts = [];
  const brightness = element.brightness == null ? 1 : Number(element.brightness);
  const contrast = element.contrast == null ? 1 : Number(element.contrast);
  const saturation = element.saturation == null ? 1 : Number(element.saturation);
  const grayscale = element.grayscale == null ? 0 : Number(element.grayscale);
  const blur = element.blur == null ? 0 : Number(element.blur);
  if (isFinite(brightness) && brightness !== 1) parts.push('brightness(' + brightness + ')');
  if (isFinite(contrast) && contrast !== 1) parts.push('contrast(' + contrast + ')');
  if (isFinite(saturation) && saturation !== 1) parts.push('saturate(' + saturation + ')');
  if (isFinite(grayscale) && grayscale > 0) parts.push('grayscale(' + Math.min(1, grayscale) + ')');
  if (isFinite(blur) && blur > 0) parts.push('blur(' + blur + 'px)');
  return parts.join(' ');
}

/**
 * 创建一个元素对应的 DOM 节点
 * @param {object} element 元素数据
 * @returns {HTMLElement}
 */
function createElementNode(element) {
  const node = document.createElement('div');
  node.className = 'el el-' + element.type;
  node.dataset.id = element.id;
  node.style.left = element.x + 'px';
  node.style.top = element.y + 'px';
  node.style.width = element.w + 'px';
  node.style.height = element.h + 'px';
  node.style.opacity = element.opacity == null ? '1' : String(element.opacity);
  if (element.rotation) node.style.transform = 'rotate(' + element.rotation + 'deg)';

  if (element.type === 'text') {
    node.style.justifyContent = element.valign === 'middle'
      ? 'center' : element.valign === 'bottom' ? 'flex-end' : 'flex-start';
    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.textContent = element.text || '';
    applyTextStyle(txt, element);
    node.appendChild(txt);
  } else if (element.type === 'shape') {
    node.innerHTML = shapeSVG(element);
  } else if (element.type === 'image') {
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.style.objectFit = element.fit || 'cover';
    img.style.borderRadius = (element.radius || 0) + 'px';
    img.style.filter = imageFilterCss(element);
    img.addEventListener('error', function () {
      markImageBroken(node);
    });
    img.src = element.src;
    node.appendChild(img);
  }
  return node;
}

/**
 * 图片加载失败时展示明确占位，而不是浏览器默认破图图标
 * @param {HTMLElement} node 图片元素节点
 */
function markImageBroken(node) {
  if (!node || node.classList.contains('is-broken')) return;
  node.classList.add('is-broken');
  const img = node.querySelector('img');
  const src = img ? img.getAttribute('src') || '' : '';
  const placeholder = document.createElement('div');
  placeholder.className = 'img-broken';
  placeholder.title = src
    ? (src.indexOf('data:') === 0 ? '图片数据无法解码，请重新上传' : '无法加载：' + src)
    : '图片地址为空或不可访问';
  placeholder.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="3" y="4" width="18" height="16" rx="2.5"></rect>' +
    '<path d="m4 17 4.7-4.7 3.6 3.6 2.9-2.9L20 18"></path>' +
    '<path d="M8 9h.01"></path>' +
    '</svg><span>图片无法加载</span>';
  node.appendChild(placeholder);
}

/**
 * 构建整页幻灯片的静态 DOM（用于缩略图与演示）
 */
function buildSlideDom(slide) {
  const root = document.createElement('div');
  root.className = 'slide-surface';
  root.style.width = SLIDE_W + 'px';
  root.style.height = SLIDE_H + 'px';
  root.style.overflow = 'hidden';
  root.style.background = bgToCss(slide.background);
  slide.elements.forEach(function (element) {
    root.appendChild(createElementNode(element));
  });
  return root;
}

/**
 * 计算适应窗口的缩放比例
 */
function computeFitScale() {
  const pad = 76;
  const availW = Math.max(200, el.stage.clientWidth - pad);
  const availH = Math.max(120, el.stage.clientHeight - pad);
  return Math.max(0.08, Math.min(availW / SLIDE_W, availH / SLIDE_H));
}

/**
 * 应用缩放（更新画布尺寸、缩放值与手柄尺寸补偿）
 */
function applyZoom() {
  const s = state.zoom || computeFitScale();
  state.scale = s;
  el.slideWrap.style.width = SLIDE_W * s + 'px';
  el.slideWrap.style.height = SLIDE_H * s + 'px';
  el.slide.style.transform = 'scale(' + s + ')';
  el.slide.style.setProperty('--ui', String(round(1 / s, 4)));
  el.zoomValue.textContent = Math.round(s * 100) + '%';
  el.statusZoom.textContent = Math.round(s * 100) + '%';
}

/**
 * 渲染画布元素
 */
function renderCanvas() {
  const slide = currentSlide();
  if (!slide) return;
  el.slideBg.style.background = bgToCss(slide.background);
  el.elements.innerHTML = '';
  const frag = document.createDocumentFragment();
  slide.elements.forEach(function (element) {
    frag.appendChild(createElementNode(element));
  });
  el.elements.appendChild(frag);
  renderSelection();
}

/**
 * 渲染选中状态（选择框 + 手柄 + 辅助线占位）
 */
function renderSelection() {
  el.selection.innerHTML = '';
  el.guides.innerHTML = '';
  const els = selectedElements();
  if (!els.length) return;

  if (els.length === 1) {
    const element = els[0];
    const box = document.createElement('div');
    box.className = 'sel-box';
    box.style.left = element.x + 'px';
    box.style.top = element.y + 'px';
    box.style.width = element.w + 'px';
    box.style.height = element.h + 'px';
    if (element.rotation) box.style.transform = 'rotate(' + element.rotation + 'deg)';

    HANDLE_DIRS.forEach(function (h) {
      const handle = document.createElement('div');
      handle.className = 'handle';
      handle.dataset.dir = h.d;
      handle.style.left = h.x + '%';
      handle.style.top = h.y + '%';
      box.appendChild(handle);
    });

    // 旋转手柄与连接线
    const rotLine = document.createElement('div');
    rotLine.className = 'rot-line';
    rotLine.style.left = '50%';
    rotLine.style.top = 'calc(-24px * var(--ui))';
    rotLine.style.height = 'calc(24px * var(--ui))';
    box.appendChild(rotLine);

    const rot = document.createElement('div');
    rot.className = 'handle handle-rotate';
    rot.dataset.dir = 'rotate';
    rot.style.left = '50%';
    rot.style.top = 'calc(-24px * var(--ui))';
    box.appendChild(rot);

    el.selection.appendChild(box);
  } else {
    els.forEach(function (element) {
      const box = document.createElement('div');
      box.className = 'sel-box plain';
      box.style.left = element.x + 'px';
      box.style.top = element.y + 'px';
      box.style.width = element.w + 'px';
      box.style.height = element.h + 'px';
      if (element.rotation) box.style.transform = 'rotate(' + element.rotation + 'deg)';
      el.selection.appendChild(box);
    });
  }
}

/**
 * 在画布上绘制吸附辅助线
 * @param {Array} list 线列表 {axis:'v'|'h', pos:number}
 */
function renderGuides(list) {
  el.guides.innerHTML = '';
  (list || []).forEach(function (line) {
    const div = document.createElement('div');
    div.className = 'guide ' + line.axis;
    if (line.axis === 'v') div.style.left = line.pos + 'px';
    else div.style.top = line.pos + 'px';
    el.guides.appendChild(div);
  });
}

/**
 * 渲染左侧缩略图列表
 */
function renderThumbnails() {
  const keepScroll = el.slideList.scrollTop;
  el.slideList.innerHTML = '';
  const failures = [];
  const outline = state.deck && state.deck.outline ? state.deck.outline : null;
  if (outline && Array.isArray(outline.items)) {
    let lastIndex = -1;
    outline.items.forEach(function (item, ordinal) {
      const found = item.slideId ? state.slides.findIndex(function (slide) { return slide.id === item.slideId; }) : -1;
      if (found >= 0) lastIndex = found;
      else if (item.status === 'failed') failures.push({ pos: Math.max(0, lastIndex + 1), page: ordinal + 1 });
    });
  }
  let failCursor = 0;
  const flushFailures = function (index) {
    while (failCursor < failures.length && failures[failCursor].pos <= index) {
      const fail = failures[failCursor];
      const item = document.createElement('div');
      item.className = 'thumb-item is-failed';
      item.setAttribute('aria-label', '第 ' + fail.page + ' 页生成失败');
      item.innerHTML =
        '<span class="thumb-no">!</span>' +
        '<div class="thumb-frame"><span class="thumb-fail">第 ' + fail.page + ' 页失败</span></div>';
      el.slideList.appendChild(item);
      failCursor += 1;
    }
  };
  state.slides.forEach(function (slide, index) {
    flushFailures(index);
    const item = document.createElement('div');
    item.className = 'thumb-item' + (index === state.current ? ' active' : '');
    item.dataset.index = String(index);
    item.innerHTML =
      '<span class="thumb-no">' + (index + 1) + '</span>' +
      '<div class="thumb-frame">' +
        '<div class="thumb-actions">' +
          '<button class="mini-btn" data-act="dup" title="复制幻灯片">' +
            '<svg class="icon"><use href="#i-copy"/></svg></button>' +
          '<button class="mini-btn danger" data-act="del" title="删除幻灯片">' +
            '<svg class="icon"><use href="#i-trash"/></svg></button>' +
        '</div>' +
      '</div>';

    const frame = $('.thumb-frame', item);
    const surface = buildSlideDom(slide);
    surface.classList.add('thumb-surface');
    frame.appendChild(surface);
    el.slideList.appendChild(item);
  });
  flushFailures(state.slides.length);

  // 布局完成后再按实际宽度缩放缩略图
  requestAnimationFrame(function () {
    $$('.thumb-item', el.slideList).forEach(function (item) {
      const frame = $('.thumb-frame', item);
      const surface = $('.thumb-surface', item);
      if (!frame || !surface) return;
      const s = frame.clientWidth / SLIDE_W;
      surface.style.transform = 'scale(' + s + ')';
    });
  });

  el.slideCount.textContent = (state.current + 1) + ' / ' + state.slides.length;
  el.slideList.scrollTop = keepScroll;
}

/**
 * 更新状态栏信息
 */
function updateStatus() {
  const slide = currentSlide();
  if (!slide) return;
  el.statusElems.textContent = slide.elements.length + ' 个元素';
  el.statusZoom.textContent = Math.round(state.scale * 100) + '%';
}

/**
 * 渲染全部 UI
 */
function renderAll() {
  renderCanvas();
  renderThumbnails();
  renderInspector();
  updateStatus();
  updateHistoryButtons();
}

export { shapePathD, shapeSVG, applyTextStyle, imageFilterCss, createElementNode, buildSlideDom, computeFitScale, applyZoom, renderCanvas, renderSelection, renderGuides, renderThumbnails, updateStatus, renderAll };
