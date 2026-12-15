/* ============================================================
 * 本地存档、JSON 导入导出、PNG 导出
 * 模块：js/storage/io.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { AUTOSAVE_DELAY, FONT_FAMILIES, GRADIENTS, SLIDE_H, SLIDE_W, STORAGE_KEY } from '../core/constants.js';
import { el } from '../core/dom.js';
import { snapshot, updateHistoryButtons } from '../core/history.js';
import { hydrateDeck, serializeDeck } from '../core/schema.js';
import { state } from '../core/state.js';
import { currentSlide, download, hexA, hexToRgba, toast, uid } from '../core/utils.js';
import { applyZoom, imageFilterCss, renderAll, shapePathD } from '../render/dom.js';
import { uiPrefs } from '../settings/prefs.js';

/* ============================================================
 * 十四、导入 / 导出 / 保存
 * ============================================================ */

/** 首次迁移前的只读备份键：只在不存在时写入，永不覆盖 */
const BACKUP_KEY = STORAGE_KEY + '.backup';

/** 保存失败时驻留的提示节点 */
let saveErrorNode = null;

/** 是否存在尚未落盘的改动（防抖窗口内或上次保存失败） */
let pendingSave = false;

/**
 * 显示 / 复用保存失败提示：说明数据仍在内存，并提供重试与导出
 * @param {string} reason 失败原因
 */
function showSaveError(reason) {
  if (el.statusSave) {
    el.statusSave.textContent = '保存失败 · 点击重试';
    el.statusSave.classList.add('is-error');
    el.statusSave.title = reason || '本地存储空间不足';
    if (!el.statusSave.dataset.retryBound) {
      el.statusSave.dataset.retryBound = '1';
      el.statusSave.addEventListener('click', function () {
        if (saveToStorage(false)) {
          clearSaveError();
          toast('已重新保存到浏览器本地');
        }
      });
    }
  }
  if (saveErrorNode || !el.toastWrap) return;
  const node = document.createElement('div');
  node.className = 'toast warn is-persist';
  node.innerHTML =
    '<svg class="icon"><use href="#i-info"/></svg>' +
    '<span>自动保存失败：本地存储空间不足，数据仍在内存中，请导出 JSON 备份</span>' +
    '<button type="button" class="toast-btn" data-save-act="retry">重试保存</button>' +
    '<button type="button" class="toast-btn" data-save-act="export">导出 JSON</button>';
  node.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-save-act]');
    if (!btn) return;
    if (btn.dataset.saveAct === 'export') {
      exportJson();
      return;
    }
    if (saveToStorage(false)) {
      clearSaveError();
      toast('已重新保存到浏览器本地');
    } else {
      toast('仍然保存失败：请先导出 JSON，再清理浏览器本地存储', 'warn');
    }
  });
  el.toastWrap.appendChild(node);
  saveErrorNode = node;
}

/**
 * 清除保存失败提示
 */
function clearSaveError() {
  if (el.statusSave) {
    el.statusSave.classList.remove('is-error');
    el.statusSave.removeAttribute('title');
  }
  if (saveErrorNode) {
    saveErrorNode.remove();
    saveErrorNode = null;
  }
}

/**
 * 写入迁移前备份
 * @param {string} raw 迁移前的原始字符串
 */
function writeMigrationBackup(raw) {
  try {
    if (localStorage.getItem(BACKUP_KEY)) return;
    localStorage.setItem(BACKUP_KEY, raw);
  } catch (err) {
    // 备份失败只影响可回滚性，不阻断启动与保存
  }
}

/**
 * 保存到 localStorage（始终写入 schema v2）
 * @param {boolean} silent 是否静默保存
 */
function saveToStorage(silent) {
  pendingSave = false;
  try {
    const payload = JSON.stringify(serializeDeck({
      deck: state.deck,
      slides: state.slides,
      current: state.current
    }));
    localStorage.setItem(STORAGE_KEY, payload);
    clearSaveError();
    const d = new Date();
    const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    el.statusSave.textContent = '已保存 ' + time;
    if (!silent) toast('已保存到浏览器本地');
    return true;
  } catch (err) {
    // 配额失败时保留内存中的文稿，提示导出并允许重试；静默自动保存也必须可见
    pendingSave = true;
    showSaveError(err && err.message ? err.message : '本地存储空间不足');
    if (!silent) toast('保存失败：本地存储空间不足，请导出 JSON 备份', 'warn');
    return false;
  }
}

/**
 * 延迟自动保存
 */
function scheduleAutoSave() {
  if (!uiPrefs.autosave) return;
  pendingSave = true;
  clearTimeout(shared.autosaveTimer);
  shared.autosaveTimer = setTimeout(function () {
    saveToStorage(true);
  }, AUTOSAVE_DELAY);
}

/**
 * 立即落盘：页面隐藏 / 刷新时兜底，避免 900ms 防抖窗口内丢改动（D11）
 * 只在有未落盘改动时写入，避免覆盖外部刚写入的存档
 * @returns {boolean} 是否写入成功
 */
function flushAutoSave() {
  if (!uiPrefs.autosave || !pendingSave) return false;
  clearTimeout(shared.autosaveTimer);
  return saveToStorage(true);
}

/**
 * 从 localStorage 恢复
 * @returns {object|null} 成功时返回 {ok:true, deck, slides, current, migrated, warnings}；
 *   存档结构异常时返回 {ok:false, error, errors, raw}，由调用方提示并备份
 */
function loadFromStorage() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    return null;
  }
  if (!raw) return null;
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      raw: raw,
      error: { code: 'E_DECK_SHAPE', message: '本地存档不是合法 JSON' },
      errors: [{ code: 'E_DECK_SHAPE', message: '本地存档不是合法 JSON' }]
    };
  }
  const result = hydrateDeck(data);
  if (!result.ok) {
    result.raw = raw;
    return result;
  }
  // 首次从 v1 升级时留一份原文备份，后续保存不再覆盖
  if (result.migrated) writeMigrationBackup(raw);
  return result;
}

/**
 * 备份无法加载的存档，避免自动保存把问题数据覆盖掉
 * @param {string} raw 原始存档字符串
 * @returns {boolean} 是否写入成功
 */
function backupCorruptStorage(raw) {
  if (!raw) return false;
  try {
    localStorage.setItem(STORAGE_KEY + '.corrupt', raw);
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * 把加载 / 导入错误转成可操作提示
 * @param {object} error 错误对象
 * @param {string} scene load | import
 * @returns {string} 提示文案
 */
function describeDeckError(error, scene) {
  const code = error && error.code ? error.code : '';
  const path = error && error.path ? error.path : '';
  const pageMatch = /slides\[(\d+)\]/.exec(path);
  const pageNo = pageMatch ? Number(pageMatch[1]) + 1 : 0;
  if (code === 'E_DUPLICATE_SLIDE_ID') {
    return (scene === 'import' ? '文件' : '本地存档') + '第 ' + (pageNo || '?') +
      ' 页的页 id 与前面重复，已停止' + (scene === 'import' ? '导入' : '加载') +
      '；请修改该页 id 后重试';
  }
  if (code === 'E_SLIDE_ID') return '第 ' + (pageNo || '?') + ' 页缺少 id，已停止' + (scene === 'import' ? '导入' : '加载');
  if (code === 'E_SLIDE_LIMIT') return '文件页数超过 30 页上限，本次未导入';
  return scene === 'import' ? '文件格式不正确，导入失败' : '本地存档结构异常，已改用示例文稿';
}

/**
 * 导出 JSON 文件（schema v2）
 */
function exportJson() {
  const payload = JSON.stringify(serializeDeck({
    deck: state.deck,
    slides: state.slides,
    current: state.current
  }), null, 2);
  download(new Blob([payload], { type: 'application/json' }), 'ppter-presentation.json');
  toast('已导出 JSON');
}

/**
 * 导入 JSON 文件（接受 v1 / v2）
 * @param {File} file 用户选择的文件
 */
function importJson(file) {
  const reader = new FileReader();
  reader.onload = function () {
    let data = null;
    try {
      data = JSON.parse(String(reader.result));
    } catch (err) {
      data = null;
    }
    const result = data == null
      ? { ok: false, error: { code: 'E_DECK_SHAPE' } }
      : hydrateDeck(data);
    if (!result.ok) {
      // 结构、页 id 与页数分别提示，避免用户把可修复问题当成文件损坏
      toast(describeDeckError(result.error, 'import'), 'warn');
      return;
    }
    if (result.warnings.some(function (item) { return item.code === 'W_SLIDE_LIMIT'; })) {
      toast('文件共 ' + result.slides.length + ' 页，超过 30 页上限，建议拆分后继续编辑', 'warn');
    }
    // 规范化数据结构，补齐缺失字段，保留未知字段
    state.slides = result.slides.map(function (slide) {
      return Object.assign({}, slide, {
        id: slide.id || uid('slide'),
        background: slide.background || { type: 'color', value: '#ffffff' },
        elements: (slide.elements || []).map(function (element) {
          return normalizeElement(element);
        })
      });
    });
    state.deck = result.deck;
    state.current = result.current || 0;
    state.selection = [];
    // 导入内容作为新的历史起点，避免撤销穿越到空快照
    state.history.past.length = 0;
    state.history.future.length = 0;
    shared.lastSnapshot = snapshot();
    renderAll();
    applyZoom();
    updateHistoryButtons();
    toast('导入成功，共 ' + state.slides.length + ' 页');
  };
  reader.readAsText(file);
}

/**
 * 规范化单个元素数据，避免缺字段导致渲染异常
 */
function normalizeElement(source) {
  const element = Object.assign({
    id: uid('e'),
    type: 'shape',
    shape: 'rect',
    x: 100, y: 100, w: 200, h: 120,
    rotation: 0,
    opacity: 1,
    fill: '#3f3f46',
    fillOpacity: 1,
    stroke: '#ffffff',
    strokeWidth: 0,
    strokeOpacity: 1,
    radius: 0
  }, source);
  if (element.type === 'text') {
    element.text = element.text == null ? '文本' : String(element.text);
    element.fontSize = element.fontSize || 32;
    element.fontFamily = element.fontFamily || FONT_FAMILIES[0].value;
    element.fontWeight = element.fontWeight || 400;
    element.color = element.color || '#1a1a1a';
    element.align = element.align || 'left';
    element.valign = element.valign || 'top';
    element.lineHeight = element.lineHeight || 1.35;
    element.letterSpacing = element.letterSpacing || 0;
  }
  return element;
}

/**
 * 绘制背景到 Canvas（供 PNG 导出使用）
 */
/**
 * 加载图片元素（用于 Canvas 绘制）
 * @param {string} src 图片地址
 * @returns {Promise<HTMLImageElement|null>} 图片对象
 */
function loadCanvasImage(src) {
  return new Promise(function (resolve) {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () { resolve(img); };
    img.onerror = function () { resolve(null); };
    img.src = src;
    setTimeout(function () { resolve(null); }, 8000);
  });
}

/**
 * 在 Canvas 上按 cover / contain 绘制图片
 * @param {CanvasRenderingContext2D} ctx 画布上下文
 * @param {HTMLImageElement} img 图片对象
 * @param {string} fit 填充方式
 */
function drawCanvasImage(ctx, img, fit) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = fit === 'contain'
    ? Math.min(SLIDE_W / iw, SLIDE_H / ih)
    : Math.max(SLIDE_W / iw, SLIDE_H / ih);
  const w = iw * scale;
  const h = ih * scale;
  ctx.drawImage(img, (SLIDE_W - w) / 2, (SLIDE_H - h) / 2, w, h);
}

/**
 * 在 Canvas 上填充渐变（支持透明度）
 * @param {CanvasRenderingContext2D} ctx 画布上下文
 * @param {object} gradient 渐变预设
 * @param {number} [opacity] 透明度 0~1
 */
function fillCanvasGradient(ctx, gradient, opacity) {
  const alpha = opacity == null ? 1 : opacity;
  const rad = (gradient.angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const len = Math.abs(SLIDE_W * dx) + Math.abs(SLIDE_H * dy);
  const cx = SLIDE_W / 2;
  const cy = SLIDE_H / 2;
  const grad = ctx.createLinearGradient(
    cx - (dx * len) / 2, cy - (dy * len) / 2,
    cx + (dx * len) / 2, cy + (dy * len) / 2
  );
  gradient.stops.forEach(function (s) { grad.addColorStop(s[0], hexToRgba(s[1], alpha)); });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
}

/**
 * 在 Canvas 上绘制背景遮罩
 * @param {CanvasRenderingContext2D} ctx 画布上下文
 * @param {object} overlay 遮罩配置
 */
function drawCanvasOverlay(ctx, overlay) {
  if (!overlay) return;
  const opacity = overlay.opacity == null ? 1 : overlay.opacity;
  if (overlay.type === 'gradient') {
    const g = GRADIENTS.find(function (x) { return x.id === overlay.value; });
    if (g) fillCanvasGradient(ctx, g, opacity);
    return;
  }
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = overlay.value || '#000000';
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
  ctx.restore();
}

/**
 * 绘制背景到 Canvas（供 PNG 导出使用，支持纯色 / 渐变 / 图片 + 遮罩）
 * @param {CanvasRenderingContext2D} ctx 画布上下文
 * @param {object} bg 背景配置
 */
async function drawBackgroundToCanvas(ctx, bg) {
  if (bg && bg.type === 'image') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
    const img = await loadCanvasImage(bg.value);
    if (img) drawCanvasImage(ctx, img, bg.fit);
    drawCanvasOverlay(ctx, bg.overlay);
    return;
  }
  if (bg && bg.type === 'gradient') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
    const g = GRADIENTS.find(function (x) { return x.id === bg.value; }) || GRADIENTS[0];
    fillCanvasGradient(ctx, g, bg.opacity);
    return;
  }
  ctx.fillStyle = (bg && bg.value) || '#ffffff';
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
}

/**
 * 文本自动换行（兼顾中英文混排）
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} maxWidth
 * @returns {string[]}
 */
function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text == null ? '' : text).split('\n');
  paragraphs.forEach(function (para) {
    if (!para) { lines.push(''); return; }
    const chars = Array.from(para);
    let line = '';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line !== '') {
        const isWordChar = /[A-Za-z0-9]/.test(ch);
        const prevIsWordChar = /[A-Za-z0-9]/.test(line.slice(-1));
        if (isWordChar && prevIsWordChar) {
          const spaceAt = line.lastIndexOf(' ');
          if (spaceAt > 0) {
            lines.push(line.slice(0, spaceAt));
            line = line.slice(spaceAt + 1) + ch;
            continue;
          }
        }
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    lines.push(line);
  });
  return lines;
}

/**
 * 将单个元素绘制到 Canvas
 */
function drawElementToCanvas(ctx, element) {
  return new Promise(function (resolve) {
    ctx.save();
    ctx.globalAlpha = element.opacity == null ? 1 : element.opacity;
    const cx = element.x + element.w / 2;
    const cy = element.y + element.h / 2;
    ctx.translate(cx, cy);
    if (element.rotation) ctx.rotate((element.rotation * Math.PI) / 180);
    ctx.translate(-element.w / 2, -element.h / 2);

    if (element.type === 'text') {
      const font = (element.italic ? 'italic ' : '') + (element.fontWeight || 400) + ' ' +
        (element.fontSize || 32) + 'px ' + (element.fontFamily || FONT_FAMILIES[0].value);
      ctx.font = font;
      ctx.fillStyle = element.color || '#1a1a1a';
      if ('letterSpacing' in ctx) {
        ctx.letterSpacing = (element.letterSpacing || 0) + 'px';
      }
      const lineH = (element.fontSize || 32) * (element.lineHeight || 1.35);
      const lines = wrapCanvasText(ctx, element.text || '', element.w);
      const totalH = lines.length * lineH;
      let startY = 0;
      if (element.valign === 'middle') startY = (element.h - totalH) / 2;
      else if (element.valign === 'bottom') startY = element.h - totalH;

      ctx.textBaseline = 'top';
      ctx.textAlign = element.align === 'center' ? 'center'
        : element.align === 'right' ? 'right' : 'left';
      const tx = element.align === 'center' ? element.w / 2
        : element.align === 'right' ? element.w : 0;

      lines.forEach(function (line, i) {
        const offset = (lineH - (element.fontSize || 32)) / 2;
        ctx.fillText(line, tx, startY + i * lineH + offset);
      });
      ctx.restore();
      resolve();
      return;
    }

    if (element.type === 'shape') {
      const sw = element.strokeWidth || 0;
      const d = shapePathD(element.shape, element.w, element.h, element.radius, sw);
      const path = new Path2D(d);
      if (element.shape !== 'line' && element.fill && element.fill !== 'none') {
        ctx.fillStyle = hexA(element.fill, element.fillOpacity == null ? 1 : element.fillOpacity);
        ctx.fill(path);
      }
      if (sw > 0) {
        ctx.strokeStyle = hexA(element.stroke || '#000000', element.strokeOpacity == null ? 1 : element.strokeOpacity);
        ctx.lineWidth = sw;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke(path);
      }
      ctx.restore();
      resolve();
      return;
    }

    if (element.type === 'image') {
      const img = new Image();
      img.onload = function () {
        ctx.save();
        if ('filter' in ctx) ctx.filter = imageFilterCss(element) || 'none';
        if (element.radius) {
          const r = Math.min(element.radius, element.w / 2, element.h / 2);
          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(element.w - r, 0);
          ctx.quadraticCurveTo(element.w, 0, element.w, r);
          ctx.lineTo(element.w, element.h - r);
          ctx.quadraticCurveTo(element.w, element.h, element.w - r, element.h);
          ctx.lineTo(r, element.h);
          ctx.quadraticCurveTo(0, element.h, 0, element.h - r);
          ctx.lineTo(0, r);
          ctx.quadraticCurveTo(0, 0, r, 0);
          ctx.closePath();
          ctx.clip();
        }
        // 按 object-fit 语义绘制
        const iw = img.naturalWidth || element.w;
        const ih = img.naturalHeight || element.h;
        if (element.fit === 'contain') {
          const k = Math.min(element.w / iw, element.h / ih);
          const dw = iw * k;
          const dh = ih * k;
          ctx.drawImage(img, (element.w - dw) / 2, (element.h - dh) / 2, dw, dh);
        } else {
          const k = Math.max(element.w / iw, element.h / ih);
          const sw2 = element.w / k;
          const sh2 = element.h / k;
          ctx.drawImage(img, (iw - sw2) / 2, (ih - sh2) / 2, sw2, sh2, 0, 0, element.w, element.h);
        }
        ctx.restore();
        ctx.restore(); // 恢复外层变换与透明度，避免影响后续元素
        resolve();
      };
      img.onerror = function () { ctx.restore(); resolve(); };
      img.src = element.src;
      return;
    }

    ctx.restore();
    resolve();
  });
}

/**
 * 导出当前页为 PNG（2 倍分辨率）
 */
async function exportPng() {
  const slide = currentSlide();
  if (!slide) return;
  toast('正在生成图片…');
  try {
    const SCALE = uiPrefs.pngScale || 2;
    const canvas = document.createElement('canvas');
    canvas.width = SLIDE_W * SCALE;
    canvas.height = SLIDE_H * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    await drawBackgroundToCanvas(ctx, slide.background);

    for (let i = 0; i < slide.elements.length; i++) {
      await drawElementToCanvas(ctx, slide.elements[i]);
    }

    try {
      canvas.toBlob(function (blob) {
        if (!blob) { toast('图片生成失败', 'warn'); return; }
        download(blob, 'slide-' + (state.current + 1) + '.png');
        toast('PNG 已导出');
      }, 'image/png');
    } catch (err) {
      toast('导出失败：画布包含跨域图片', 'warn');
    }
  } catch (err) {
    toast('导出失败：' + err.message, 'warn');
  }
}

export { saveToStorage, scheduleAutoSave, flushAutoSave, loadFromStorage, backupCorruptStorage, describeDeckError, showSaveError, exportJson, importJson, normalizeElement, loadCanvasImage, drawCanvasImage, fillCanvasGradient, drawCanvasOverlay, drawBackgroundToCanvas, wrapCanvasText, drawElementToCanvas, exportPng };
