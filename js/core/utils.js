/* ============================================================
 * 通用工具：id、数值、文本、颜色、提示条
 * 模块：js/core/utils.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from './shared.js';
import { GRADIENTS } from './constants.js';
import { el } from './dom.js';
import { state } from './state.js';

/* ============================================================
 * 四、通用工具函数
 * ============================================================ */

/**
 * 生成唯一 id
 * @param {string} prefix 前缀
 * @returns {string}
 */
function uid(prefix) {
  shared.uidSeed += 1;
  return (prefix || 'e') + '_' + Date.now().toString(36) + '_' + shared.uidSeed.toString(36);
}

/**
 * 数值范围限制
 */
function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/**
 * 保留指定小数位
 */
function round(v, digits) {
  const p = Math.pow(10, digits == null ? 1 : digits);
  return Math.round(v * p) / p;
}

/**
 * HTML 转义，避免注入
 */
function esc(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/**
 * 将十六进制颜色与透明度组合为 rgba / 原色
 */
function hexA(hex, alpha) {
  if (!hex || hex === 'none' || hex === 'transparent') return 'none';
  const a = alpha == null ? 1 : alpha;
  if (a >= 1) return hex;
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
  const r = parseInt(h.slice(0, 2), 16) || 0;
  const g = parseInt(h.slice(2, 4), 16) || 0;
  const b = parseInt(h.slice(4, 6), 16) || 0;
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
}

/**
 * 将背景配置转换为 CSS background 值
 */
/**
 * 十六进制颜色转 rgba
 * @param {string} color 十六进制颜色
 * @param {number} alpha 透明度 0~1
 * @returns {string} rgba 颜色
 */
function hexToRgba(color, alpha) {
  let hex = String(color || '').trim().replace('#', '');
  if (hex.length === 3) {
    hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
  }
  if (hex.length !== 6) return 'rgba(255, 255, 255, ' + alpha + ')';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
}

/**
 * 生成渐变 CSS（支持透明度）
 * @param {object} gradient 渐变预设
 * @param {number} [opacity] 透明度 0~1
 * @returns {string} CSS 渐变
 */
function gradientCss(gradient, opacity) {
  const alpha = opacity == null ? 1 : opacity;
  return 'linear-gradient(' + gradient.angle + 'deg, ' +
    gradient.stops.map(function (s) {
      return hexToRgba(s[1], alpha) + ' ' + (s[0] * 100) + '%';
    }).join(', ') + ')';
}

/**
 * 生成背景遮罩 CSS 图层
 * @param {object} overlay 遮罩配置 { type: 'color'|'gradient', value, opacity }
 * @returns {string} CSS 图层或空字符串
 */
function overlayCss(overlay) {
  if (!overlay) return '';
  const opacity = overlay.opacity == null ? 1 : overlay.opacity;
  if (overlay.type === 'gradient') {
    const g = GRADIENTS.find(function (x) { return x.id === overlay.value; });
    return g ? gradientCss(g, opacity) : '';
  }
  const color = hexToRgba(overlay.value || '#000000', opacity);
  return 'linear-gradient(' + color + ', ' + color + ')';
}

/**
 * 转义 CSS url() 中的图片地址
 * @param {string} url 图片地址
 * @returns {string} 可安全写入 CSS 的地址
 */
function cssImageUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  const safe = value.indexOf('http://') === 0 || value.indexOf('https://') === 0 || value.indexOf('data:image/') === 0;
  return safe ? value.replace(/"/g, '%22') : '';
}

function bgToCss(bg) {
  if (!bg) return '#ffffff';
  if (bg.type === 'gradient') {
    const g = GRADIENTS.find(function (x) { return x.id === bg.value; });
    if (g) return gradientCss(g, bg.opacity);
  }
  if (bg.type === 'image') {
    const url = cssImageUrl(bg.value);
    if (url) {
      const overlay = overlayCss(bg.overlay);
      return (overlay ? overlay + ', ' : '') +
        'url("' + url + '") center/' + (bg.fit === 'contain' ? 'contain' : 'cover') + ' no-repeat';
    }
  }
  return bg.value || '#ffffff';
}

/**
 * 判断事件目标是否为输入类元素
 */
function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return /^(INPUT|TEXTAREA|SELECT|OPTION)$/.test(target.tagName);
}

/**
 * 轻提示
 * @param {string} text 提示文案
 * @param {string} [type] success | warn
 */
function toast(text, type) {
  const node = document.createElement('div');
  node.className = 'toast' + (type === 'warn' ? ' warn' : '');
  node.innerHTML = '<svg class="icon"><use href="#' +
    (type === 'warn' ? 'i-info' : 'i-check') + '"/></svg><span>' + esc(text) + '</span>';
  el.toastWrap.appendChild(node);
  setTimeout(function () {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(function () { node.remove(); }, 220);
  }, 1900);
}

/**
 * 触发浏览器下载
 */
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
}

/**
 * 获取当前幻灯片
 */
function currentSlide() {
  return state.slides[state.current] || null;
}

/**
 * 按 id 查找元素
 */
function findElement(id) {
  const slide = currentSlide();
  if (!slide) return null;
  return slide.elements.find(function (x) { return x.id === id; }) || null;
}

/**
 * 获取当前选中的元素对象数组
 */
function selectedElements() {
  const slide = currentSlide();
  if (!slide) return [];
  return slide.elements.filter(function (x) { return state.selection.indexOf(x.id) >= 0; });
}

export { uid, clamp, round, esc, hexA, hexToRgba, gradientCss, overlayCss, cssImageUrl, bgToCss, isTypingTarget, toast, download, currentSlide, findElement, selectedElements };
