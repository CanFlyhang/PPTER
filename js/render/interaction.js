/* ============================================================
 * 画布交互：拖动、缩放、旋转、框选、吸附
 * 模块：js/render/interaction.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { MIN_SIZE, SLIDE_H, SLIDE_W, SNAP_THRESHOLD } from '../core/constants.js';
import { el } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { currentSlide, findElement, round, selectedElements } from '../core/utils.js';
import { renderCanvas, renderGuides, renderSelection, renderThumbnails, shapePathD, updateStatus } from './dom.js';
import { uiPrefs } from '../settings/prefs.js';
import { renderInspector } from '../ui/inspector.js';

/**
 * 计算吸附结果
 * @param {object} movingEl 正在拖动的元素
 * @param {Array} excludeIds 不参与参考的元素 id
 * @returns {{dx:number, dy:number, guides:Array}}
 */
function computeSnap(movingEl, excludeIds) {
  // 关闭吸附时直接返回零偏移
  if (!uiPrefs.snap) return { dx: 0, dy: 0, guides: [] };
  const slide = currentSlide();
  const linesX = [0, SLIDE_W / 2, SLIDE_W];
  const linesY = [0, SLIDE_H / 2, SLIDE_H];

  slide.elements.forEach(function (other) {
    if (excludeIds.indexOf(other.id) >= 0) return;
    linesX.push(other.x, other.x + other.w / 2, other.x + other.w);
    linesY.push(other.y, other.y + other.h / 2, other.y + other.h);
  });

  const targetsX = [movingEl.x, movingEl.x + movingEl.w / 2, movingEl.x + movingEl.w];
  const targetsY = [movingEl.y, movingEl.y + movingEl.h / 2, movingEl.y + movingEl.h];

  let bestDx = 0;
  let bestDistX = SNAP_THRESHOLD + 1;
  let guideX = null;
  let bestDy = 0;
  let bestDistY = SNAP_THRESHOLD + 1;
  let guideY = null;

  linesX.forEach(function (line) {
    targetsX.forEach(function (t) {
      const dist = Math.abs(t - line);
      if (dist < bestDistX) {
        bestDistX = dist;
        bestDx = line - t;
        guideX = line;
      }
    });
  });

  linesY.forEach(function (line) {
    targetsY.forEach(function (t) {
      const dist = Math.abs(t - line);
      if (dist < bestDistY) {
        bestDistY = dist;
        bestDy = line - t;
        guideY = line;
      }
    });
  });

  const guides = [];
  if (bestDistX <= SNAP_THRESHOLD && bestDx !== 0) guides.push({ axis: 'v', pos: guideX });
  if (bestDistY <= SNAP_THRESHOLD && bestDy !== 0) guides.push({ axis: 'h', pos: guideY });

  return {
    dx: bestDistX <= SNAP_THRESHOLD ? bestDx : 0,
    dy: bestDistY <= SNAP_THRESHOLD ? bestDy : 0,
    guides: guides
  };
}

/**
 * 画布指针按下：分发到缩放 / 旋转 / 移动 / 框选
 */
function onSlidePointerDown(e) {
  if (e.button !== 0) return;
  if (state.editingId) return;

  const handle = e.target.closest ? e.target.closest('.handle') : null;
  if (handle) {
    e.preventDefault();
    e.stopPropagation();
    const element = selectedElements()[0];
    if (!element) return;
    if (handle.dataset.dir === 'rotate') startRotate(e, element);
    else startResize(e, element, handle.dataset.dir);
    return;
  }

  const node = e.target.closest ? e.target.closest('.el') : null;

  if (node) {
    e.preventDefault();
    const id = node.dataset.id;
    const isSelected = state.selection.indexOf(id) >= 0;
    if (e.shiftKey) {
      if (isSelected) state.selection = state.selection.filter(function (x) { return x !== id; });
      else state.selection.push(id);
    } else if (!isSelected) {
      state.selection = [id];
    }
    renderSelection();
    renderInspector();
    updateStatus();
    if (state.selection.length) startMove(e, selectedElements());
    return;
  }

  // 空白区域：清除选择并开始框选
  if (!e.shiftKey) state.selection = [];
  renderSelection();
  renderInspector();
  startMarquee(e);
}

/**
 * 开始拖动元素
 */
function startMove(e, els) {
  const scale = state.scale;
  const startX = e.clientX;
  const startY = e.clientY;
  const initial = els.map(function (element) {
    return { id: element.id, x: element.x, y: element.y };
  });
  const excludeIds = els.map(function (x) { return x.id; });

  shared.drag = {
    mode: 'move',
    moved: false,
    apply: function (ev) {
      let dx = (ev.clientX - startX) / scale;
      let dy = (ev.clientY - startY) / scale;
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }

      // 以主元素计算吸附
      const primary = findElement(initial[0].id);
      let snapDx = 0;
      let snapDy = 0;
      let guides = [];
      if (primary && initial.length === 1) {
        const probe = {
          x: initial[0].x + dx,
          y: initial[0].y + dy,
          w: primary.w,
          h: primary.h
        };
        const snap = computeSnap(probe, excludeIds);
        snapDx = snap.dx;
        snapDy = snap.dy;
        guides = snap.guides;
      }

      initial.forEach(function (item) {
        const element = findElement(item.id);
        if (!element) return;
        element.x = round(item.x + dx + snapDx, 1);
        element.y = round(item.y + dy + snapDy, 1);
        const node = el.elements.querySelector('[data-id="' + item.id + '"]');
        if (node) {
          node.style.left = element.x + 'px';
          node.style.top = element.y + 'px';
        }
      });
      renderSelection();
      renderGuides(guides);
      shared.drag.moved = true;
    }
  };

  attachDragListeners();
  e.preventDefault();
}

/**
 * 开始缩放手柄拖拽
 */
function startResize(e, element, dir) {
  const scale = state.scale;
  const startX = e.clientX;
  const startY = e.clientY;
  const init = {
    x: element.x, y: element.y, w: element.w, h: element.h,
    rotation: element.rotation || 0
  };
  const cx0 = init.x + init.w / 2;
  const cy0 = init.y + init.h / 2;

  shared.drag = {
    mode: 'resize',
    moved: false,
    apply: function (ev) {
      const dxScreen = (ev.clientX - startX) / scale;
      const dyScreen = (ev.clientY - startY) / scale;

      // 将屏幕位移转换到元素本地坐标系
      const rad = (-init.rotation * Math.PI) / 180;
      const dx = dxScreen * Math.cos(rad) - dyScreen * Math.sin(rad);
      const dy = dxScreen * Math.sin(rad) + dyScreen * Math.cos(rad);

      let left = 0;
      let top = 0;
      let right = init.w;
      let bottom = init.h;

      if (dir.indexOf('w') >= 0) left += dx;
      if (dir.indexOf('e') >= 0) right += dx;
      if (dir.indexOf('n') >= 0) top += dy;
      if (dir.indexOf('s') >= 0) bottom += dy;

      if (dir.indexOf('w') >= 0) left = Math.min(left, right - MIN_SIZE);
      if (dir.indexOf('e') >= 0) right = Math.max(right, left + MIN_SIZE);
      if (dir.indexOf('n') >= 0) top = Math.min(top, bottom - MIN_SIZE);
      if (dir.indexOf('s') >= 0) bottom = Math.max(bottom, top + MIN_SIZE);

      let w = right - left;
      let h = bottom - top;

      // Shift 保持比例（仅对角手柄）
      if (ev.shiftKey && dir.length === 2) {
        const ratio = init.w / init.h;
        if (w / h > ratio) w = h * ratio;
        else h = w / ratio;
        if (dir.indexOf('w') >= 0) left = right - w; else right = left + w;
        if (dir.indexOf('n') >= 0) top = bottom - h; else bottom = top + h;
      }

      // 本地矩形中心偏移
      const offX = (left + right) / 2 - init.w / 2;
      const offY = (top + bottom) / 2 - init.h / 2;

      // 转回画布坐标
      const rad2 = (init.rotation * Math.PI) / 180;
      const gx = offX * Math.cos(rad2) - offY * Math.sin(rad2);
      const gy = offX * Math.sin(rad2) + offY * Math.cos(rad2);

      element.w = round(w, 1);
      element.h = round(h, 1);
      element.x = round(cx0 + gx - element.w / 2, 1);
      element.y = round(cy0 + gy - element.h / 2, 1);

      const node = el.elements.querySelector('[data-id="' + element.id + '"]');
      if (node) {
        node.style.left = element.x + 'px';
        node.style.top = element.y + 'px';
        node.style.width = element.w + 'px';
        node.style.height = element.h + 'px';
        // 形状需要同步 viewBox 与路径，保证圆角与描边不失真
        if (element.type === 'shape') {
          const svg = node.querySelector('svg');
          const path = node.querySelector('path');
          if (svg) svg.setAttribute('viewBox', '0 0 ' + element.w + ' ' + element.h);
          if (path) {
            path.setAttribute('d', shapePathD(
              element.shape, element.w, element.h, element.radius, element.strokeWidth || 0
            ));
          }
        }
      }
      renderSelection();
      shared.drag.moved = true;
    }
  };

  attachDragListeners();
  e.preventDefault();
}

/**
 * 开始旋转手柄拖拽
 */
function startRotate(e, element) {
  const cx = element.x + element.w / 2;
  const cy = element.y + element.h / 2;
  const rect = el.slide.getBoundingClientRect();
  const screenCx = rect.left + cx * state.scale;
  const screenCy = rect.top + cy * state.scale;
  const startAngle = Math.atan2(e.clientY - screenCy, e.clientX - screenCx) * (180 / Math.PI);
  const startRotation = element.rotation || 0;

  shared.drag = {
    mode: 'rotate',
    moved: false,
    apply: function (ev) {
      const angle = Math.atan2(ev.clientY - screenCy, ev.clientX - screenCx) * (180 / Math.PI);
      let deg = startRotation + (angle - startAngle);
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      element.rotation = round(deg, 1);
      const node = el.elements.querySelector('[data-id="' + element.id + '"]');
      if (node) node.style.transform = 'rotate(' + element.rotation + 'deg)';
      renderSelection();
      shared.drag.moved = true;
    }
  };

  attachDragListeners();
  e.preventDefault();
}

/**
 * 开始框选
 */
function startMarquee(e) {
  const rect = el.slide.getBoundingClientRect();
  const startX = (e.clientX - rect.left) / state.scale;
  const startY = (e.clientY - rect.top) / state.scale;
  let marqueeNode = null;
  const baseSelection = e.shiftKey ? state.selection.slice() : [];

  shared.drag = {
    mode: 'marquee',
    moved: false,
    apply: function (ev) {
      const curX = (ev.clientX - rect.left) / state.scale;
      const curY = (ev.clientY - rect.top) / state.scale;
      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);

      if (!marqueeNode) {
        marqueeNode = document.createElement('div');
        marqueeNode.className = 'marquee';
        el.selection.appendChild(marqueeNode);
      }
      marqueeNode.style.left = x + 'px';
      marqueeNode.style.top = y + 'px';
      marqueeNode.style.width = w + 'px';
      marqueeNode.style.height = h + 'px';

      const slide = currentSlide();
      const hits = slide.elements.filter(function (element) {
        return !(element.x > x + w || element.x + element.w < x ||
                 element.y > y + h || element.y + element.h < y);
      }).map(function (element) { return element.id; });

      state.selection = baseSelection.concat(hits.filter(function (id) {
        return baseSelection.indexOf(id) < 0;
      }));
      renderSelection();
      if (marqueeNode && !el.selection.contains(marqueeNode)) {
        el.selection.appendChild(marqueeNode);
      }
      shared.drag.moved = true;
    },
    cleanup: function () {
      if (marqueeNode) marqueeNode.remove();
    }
  };

  attachDragListeners();
  e.preventDefault();
}

/**
 * 绑定全局拖拽监听
 */
function attachDragListeners() {
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}

/**
 * 全局指针移动
 */
function onPointerMove(e) {
  if (!shared.drag) return;
  shared.drag.apply(e);
}

/**
 * 全局指针抬起：结束拖拽并提交历史
 */
function onPointerUp() {
  if (!shared.drag) return;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerUp);

  if (shared.drag.cleanup) shared.drag.cleanup();
  const changed = shared.drag.moved;
  shared.drag = null;
  renderGuides([]);

  if (changed) {
    commit();
    renderCanvas();
    renderThumbnails();
    renderInspector();
    updateStatus();
  } else {
    renderSelection();
  }
}

export { computeSnap, onSlidePointerDown, startMove, startResize, startRotate, startMarquee, attachDragListeners, onPointerMove, onPointerUp };
