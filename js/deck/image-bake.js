/* ============================================================
 * 图片后处理：水印裁切、蒙版烘焙、对比度实测、判废检测、体积压缩
 * 模块：js/deck/image-bake.js（2.0-M2-2 新增）
 *
 * 依据 image-layer.md：
 * - §2 两层蒙版（方向梯度 + 统一 ink），文字区亮度 / 对比度实测；
 * - §3.4 不合格图判据（文字、水印、logo、正脸、主色偏离、高光越界）；
 * - §6 水印按右下角裁切，WebP 压缩单张 ≤400KB。
 * ============================================================ */
import { IMAGE_MAX_BYTES, contrastThreshold, maskParams } from './image-spec.js';
import { downsampleDataUrl, loadImageElement } from '../storage/assets.js';

/** 画布底色（与主题一致） */
const INK_COLOR = { r: 10, g: 10, b: 13 };

/** 水印裁切比例：保留左上 89%，裁掉右下 11%（规范 2280/2560 ≈ 0.89） */
const WATERMARK_KEEP = 0.89;

/**
 * 夹取
 * @param {number} value 原值
 * @param {number} min 最小
 * @param {number} max 最大
 * @returns {number} 结果
 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * sRGB 通道转线性
 * @param {number} channel 0–255
 * @returns {number} 0–1
 */
function linear(channel) {
  const c = clamp(channel / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * 单像素相对亮度
 * @param {Uint8ClampedArray} data 像素
 * @param {number} i 起始下标
 * @returns {number} 0–1
 */
function pixelLuminance(data, i) {
  return 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]);
}

/**
 * 水印裁切：保留左上 89%，直接去掉右下角平台角标
 * @param {HTMLImageElement} img 原图
 * @returns {{canvas:HTMLCanvasElement, width:number, height:number}} 裁切结果
 */
function cropWatermark(img) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  const w = Math.max(1, Math.round(sw * WATERMARK_KEEP));
  const h = Math.max(1, Math.round(sh * WATERMARK_KEEP));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h, 0, 0, w, h);
  }
  return { canvas: canvas, width: w, height: h };
}

/**
 * cover 裁切到目标比例（按 object-position 焦点）
 * @param {HTMLCanvasElement|HTMLImageElement} source 源
 * @param {number} destW 目标宽
 * @param {number} destH 目标高
 * @param {string} objectPosition "66% 42%"
 * @returns {HTMLCanvasElement} 结果
 */
function coverCrop(source, destW, destH, objectPosition) {
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(destW));
  canvas.height = Math.max(1, Math.round(destH));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const pos = String(objectPosition || '50% 50%').split(/\s+/);
  const fx = clamp(parseFloat(pos[0]) || 50, 0, 100) / 100;
  const fy = clamp(parseFloat(pos[1]) || 50, 0, 100) / 100;
  const scale = Math.max(canvas.width / sw, canvas.height / sh);
  const cropW = canvas.width / scale;
  const cropH = canvas.height / scale;
  const sx = clamp(sw * fx - cropW / 2, 0, Math.max(0, sw - cropW));
  const sy = clamp(sh * fy - cropH / 2, 0, Math.max(0, sh - cropH));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * 烘焙两层蒙版：方向梯度 + 统一 ink
 * @param {HTMLCanvasElement} cropped 水印裁切后的图
 * @param {object} slot 图片位
 * @param {object} params {stops, ink}
 * @returns {HTMLCanvasElement} 烘焙结果
 */
function bakeMask(cropped, slot, params) {
  const rect = slot.rect || { w: 1280, h: 720 };
  const destW = Math.min(2560, Math.max(256, Math.round(rect.w * 2)));
  const destH = Math.min(2560, Math.max(256, Math.round(rect.h * 2)));
  const canvas = coverCrop(cropped, destW, destH, slot.objectPosition);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const w = canvas.width;
  const h = canvas.height;
  // 层 2：统一 ink
  if (params.ink > 0) {
    ctx.fillStyle = 'rgba(' + INK_COLOR.r + ',' + INK_COLOR.g + ',' + INK_COLOR.b + ',' + params.ink + ')';
    ctx.fillRect(0, 0, w, h);
  }
  // 层 1：方向梯度（文字区 → 主体区）
  const mirror = slot.textSide === 'right';
  const gradient = mirror
    ? ctx.createLinearGradient(w, 0, 0, 0)
    : ctx.createLinearGradient(0, 0, w, 0);
  (params.stops || []).forEach(function (stop) {
    gradient.addColorStop(clamp(stop[0], 0, 1),
      'rgba(' + INK_COLOR.r + ',' + INK_COLOR.g + ',' + INK_COLOR.b + ',' + clamp(stop[1], 0, 1) + ')');
  });
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

/**
 * 文本框与图片位的相交区域
 * @param {object} box 文本框
 * @param {object} rect 图片位
 * @returns {object|null} 相交区域（画布坐标）
 */
function intersectBox(box, rect) {
  const left = Math.max(Number(box.x) || 0, Number(rect.x) || 0);
  const top = Math.max(Number(box.y) || 0, Number(rect.y) || 0);
  const right = Math.min((Number(box.x) || 0) + (Number(box.w) || 0), (Number(rect.x) || 0) + (Number(rect.w) || 0));
  const bottom = Math.min((Number(box.y) || 0) + (Number(box.h) || 0), (Number(rect.y) || 0) + (Number(rect.h) || 0));
  if (right - left < 8 || bottom - top < 8) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * 实测文字区亮度、标准差与对比度
 * @param {HTMLCanvasElement} canvas 烘焙后的图（仅图片位）
 * @param {object} slot 图片位
 * @param {Array} textBoxes 页面文本框 [{id,text,color,fontSize,x,y,w,h}]
 * @returns {object} 实测结果
 */
function measureContrast(canvas, slot, textBoxes) {
  const rect = slot.rect || { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const ctx = canvas.getContext('2d');
  const measurements = [];
  if (!ctx) {
    return { ok: true, measurements: measurements, minContrast: 99, maxMean: 0, maxStd: 0, sampled: 0 };
  }
  const scaleX = canvas.width / Math.max(1, rect.w);
  const scaleY = canvas.height / Math.max(1, rect.h);
  const boxes = Array.isArray(textBoxes) ? textBoxes : [];
  boxes.forEach(function (box) {
    if (!box || !box.text || !String(box.text).trim()) return;
    if (box.opacity != null && Number(box.opacity) < 0.5) return;
    const area = intersectBox(box, rect);
    if (!area) return;
    const px = Math.max(1, Math.floor((area.x - rect.x) * scaleX));
    const py = Math.max(1, Math.floor((area.y - rect.y) * scaleY));
    const pw = Math.max(1, Math.min(canvas.width - px, Math.round(area.w * scaleX)));
    const ph = Math.max(1, Math.min(canvas.height - py, Math.round(area.h * scaleY)));
    let data = null;
    try {
      data = ctx.getImageData(px, py, pw, ph).data;
    } catch (err) {
      return;
    }
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    const stepX = Math.max(1, Math.floor(pw / 48));
    const stepY = Math.max(1, Math.floor(ph / 32));
    for (let y = 0; y < ph; y += stepY) {
      for (let x = 0; x < pw; x += stepX) {
        const i = (y * pw + x) * 4;
        const lum = pixelLuminance(data, i);
        sum += lum;
        sumSq += lum * lum;
        count += 1;
      }
    }
    if (!count) return;
    const mean = sum / count;
    const variance = Math.max(0, sumSq / count - mean * mean);
    const std = Math.sqrt(variance);
    const colorLum = (function () {
      const value = String(box.color || '#fafafa').replace('#', '');
      const full = value.length === 3 ? value.split('').map(function (c) { return c + c; }).join('') : value;
      const rgb = [0, 2, 4].map(function (k) { return parseInt(full.slice(k, k + 2), 16) || 0; });
      return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
    })();
    const ratio = (Math.max(colorLum, mean) + 0.05) / (Math.min(colorLum, mean) + 0.05);
    const threshold = contrastThreshold(box.fontSize);
    const pass = ratio >= threshold && mean <= 0.02 && std <= 0.015;
    measurements.push({
      id: box.id || '',
      fontSize: Number(box.fontSize) || 0,
      color: box.color || '',
      mean: Math.round(mean * 10000) / 10000,
      std: Math.round(std * 10000) / 10000,
      contrast: Math.round(ratio * 100) / 100,
      threshold: threshold,
      pass: pass
    });
  });
  const failed = measurements.filter(function (item) { return !item.pass; });
  return {
    ok: failed.length === 0,
    measurements: measurements,
    minContrast: measurements.length ? Math.min.apply(null, measurements.map(function (m) { return m.contrast; })) : 99,
    maxMean: measurements.length ? Math.max.apply(null, measurements.map(function (m) { return m.mean; })) : 0,
    maxStd: measurements.length ? Math.max.apply(null, measurements.map(function (m) { return m.std; })) : 0,
    sampled: measurements.length,
    failed: failed.length
  };
}

/**
 * 判废检测：文字 / logo / 水印残留 / 肤色 / 主色偏离 / 高光
 * @param {HTMLCanvasElement} canvas 水印裁切后的图
 * @returns {{ok:boolean, reasons:string[], metrics:object}} 检测结果
 */
function analyzeImage(canvas) {
  const sampleW = 160;
  const sampleH = Math.max(24, Math.round(160 * (canvas.height / Math.max(1, canvas.width))));
  const small = document.createElement('canvas');
  small.width = sampleW;
  small.height = sampleH;
  const ctx = small.getContext('2d');
  if (!ctx) return { ok: true, reasons: [], metrics: {} };
  ctx.drawImage(canvas, 0, 0, sampleW, sampleH);
  let data = null;
  try {
    data = ctx.getImageData(0, 0, sampleW, sampleH).data;
  } catch (err) {
    return { ok: true, reasons: [], metrics: {} };
  }
  const total = sampleW * sampleH;
  const lum = new Float32Array(total);
  const edge = new Uint8Array(total);
  let skin = 0;
  let warm = 0;
  let magenta = 0;
  let neon = 0;
  let highlight = 0;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    lum[p] = pixelLuminance(data, i);
    if (lum[p] > 0.92) highlight += 1;
    // YCbCr 肤色区间
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (y > 60 && cb >= 77 && cb <= 135 && cr >= 133 && cr <= 180) skin += 1;
    // 主色偏离：暖橙 / 品红 / 荧光绿
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat > 0.42 && max > 60) {
      let hue = 0;
      const delta = Math.max(1, max - min);
      if (max === r) hue = 60 * (((g - b) / delta) % 6);
      else if (max === g) hue = 60 * ((b - r) / delta + 2);
      else hue = 60 * ((r - g) / delta + 4);
      if (hue < 0) hue += 360;
      if (hue >= 12 && hue <= 55) warm += 1;
      else if (hue >= 285 && hue <= 335) magenta += 1;
      else if (hue >= 85 && hue <= 165) neon += 1;
    }
  }
  // 边缘图（简化的梯度）
  let edgeCount = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    for (let x = 1; x < sampleW - 1; x++) {
      const p = y * sampleW + x;
      const gx = Math.abs(lum[p + 1] - lum[p - 1]);
      const gy = Math.abs(lum[p + sampleW] - lum[p - sampleW]);
      if (gx + gy > 0.16) {
        edge[p] = 1;
        edgeCount += 1;
      }
    }
  }
  // 连通域：小面积高对比块 → 疑似文字 / logo
  const seen = new Uint8Array(total);
  let glyphs = 0;
  const queue = [];
  for (let p = 0; p < total; p++) {
    if (!edge[p] || seen[p]) continue;
    queue.length = 0;
    queue.push(p);
    seen[p] = 1;
    let area = 0;
    let minX = sampleW;
    let maxX = 0;
    let minY = sampleH;
    let maxY = 0;
    while (queue.length) {
      const cur = queue.pop();
      const cx = cur % sampleW;
      const cy = (cur - cx) / sampleW;
      area += 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const neighbours = [cur - 1, cur + 1, cur - sampleW, cur + sampleW];
      neighbours.forEach(function (next) {
        if (next < 0 || next >= total) return;
        if (seen[next] || !edge[next]) return;
        if (Math.abs((next % sampleW) - cx) > 1) return;
        seen[next] = 1;
        queue.push(next);
      });
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const aspect = bw / Math.max(1, bh);
    if (area >= 2 && area <= 42 && bw >= 2 && bh >= 2 && aspect >= 0.2 && aspect <= 5) glyphs += 1;
  }
  // 水印残留：右下 12% 区域边缘密度
  const wr = Math.round(sampleW * 0.12);
  const hr = Math.round(sampleH * 0.12);
  let regionEdges = 0;
  let regionPixels = 0;
  for (let y = sampleH - hr; y < sampleH; y++) {
    for (let x = sampleW - wr; x < sampleW; x++) {
      regionPixels += 1;
      if (edge[y * sampleW + x]) regionEdges += 1;
    }
  }
  const regionRatio = regionEdges / Math.max(1, regionPixels);
  const globalRatio = edgeCount / total;
  const skinRatio = skin / total;
  const warmRatio = warm / total;
  const magentaRatio = magenta / total;
  const neonRatio = neon / total;
  const highlightRatio = highlight / total;
  const reasons = [];
  if (glyphs > 26) reasons.push('疑似文字 / logo（小面积高对比块 ' + glyphs + ' 个）');
  if (skinRatio > 0.1) reasons.push('疑似人脸 / 肤色块（占比 ' + Math.round(skinRatio * 100) + '%）');
  if (regionRatio > 0.16 && regionRatio > globalRatio * 2.2) {
    reasons.push('右下角疑似水印残留（边缘密度 ' + Math.round(regionRatio * 100) + '%）');
  }
  if (warmRatio + magentaRatio + neonRatio > 0.16) {
    reasons.push('主色偏离色板（暖橙/品红/荧光绿占比 ' +
      Math.round((warmRatio + magentaRatio + neonRatio) * 100) + '%）');
  }
  if (highlightRatio > 0.02) reasons.push('高光越界（>92% 亮度占比 ' + Math.round(highlightRatio * 100) + '%）');
  return {
    ok: reasons.length === 0,
    reasons: reasons,
    metrics: {
      glyphs: glyphs,
      skinRatio: Math.round(skinRatio * 1000) / 1000,
      warmRatio: Math.round(warmRatio * 1000) / 1000,
      magentaRatio: Math.round(magentaRatio * 1000) / 1000,
      neonRatio: Math.round(neonRatio * 1000) / 1000,
      highlightRatio: Math.round(highlightRatio * 1000) / 1000,
      watermarkRegion: Math.round(regionRatio * 1000) / 1000,
      edgeRatio: Math.round(globalRatio * 1000) / 1000
    }
  };
}

/**
 * 压缩到目标体积（WebP，必要时降尺寸）
 * @param {HTMLCanvasElement} canvas 烘焙结果
 * @param {number} maxBytes 目标体积
 * @returns {Promise<{src:string,width:number,height:number,bytes:number}>} 结果
 */
async function encodeBounded(canvas, maxBytes) {
  const budget = maxBytes || IMAGE_MAX_BYTES;
  const src = canvas.toDataURL('image/webp', 0.86);
  const sized = await downsampleDataUrl(src, canvas.width, canvas.height, budget);
  if (sized) return sized;
  return { src: src, width: canvas.width, height: canvas.height, bytes: Math.round(src.length * 0.75) };
}

/**
 * 完整后处理：裁水印 → 判废 → 蒙版烘焙（可自适应加压）→ 压缩
 * @param {string} src 原图 data URL
 * @param {object} slot 图片位
 * @param {Array} textBoxes 压图文本框
 * @param {object} [options] alphaScales
 * @returns {Promise<object>} 结果
 */
async function processImage(src, slot, textBoxes, options) {
  const opts = options || {};
  const img = await loadImageElement(src);
  if (!img || !img.naturalWidth) {
    return { ok: false, reasons: ['图片解码失败'], stage: 'decode', src: '', metrics: {} };
  }
  const cropped = cropWatermark(img);
  const analysis = analyzeImage(cropped.canvas);
  if (!analysis.ok) {
    return {
      ok: false,
      reasons: analysis.reasons,
      stage: 'judge',
      metrics: analysis.metrics,
      sourceSize: { width: img.naturalWidth, height: img.naturalHeight },
      croppedSize: { width: cropped.width, height: cropped.height }
    };
  }
  const scales = Array.isArray(opts.alphaScales) ? opts.alphaScales : [1, 1.18, 1.32];
  let last = null;
  for (let i = 0; i < scales.length; i++) {
    const params = maskParams(slot, scales[i]);
    const baked = bakeMask(cropped.canvas, slot, params);
    const measured = measureContrast(baked, slot, textBoxes);
    last = { baked: baked, params: params, measured: measured, alpha: scales[i] };
    if (measured.ok) break;
  }
  if (!last || !last.measured.ok) {
    return {
      ok: false,
      reasons: ['文字区压不下去（对比度 / 亮度不达标）'],
      stage: 'contrast',
      metrics: last ? last.measured : {},
      analysis: analysis.metrics,
      sourceSize: { width: img.naturalWidth, height: img.naturalHeight },
      croppedSize: { width: cropped.width, height: cropped.height }
    };
  }
  const encoded = await encodeBounded(last.baked);
  return {
    ok: true,
    src: encoded.src,
    width: encoded.width,
    height: encoded.height,
    bytes: encoded.bytes,
    alpha: last.alpha,
    mask: {
      stops: last.params.stops,
      ink: last.params.ink,
      direction: slot.textSide === 'right' ? '270deg' : '90deg'
    },
    contrast: last.measured,
    analysis: analysis.metrics,
    sourceSize: { width: img.naturalWidth, height: img.naturalHeight },
    croppedSize: { width: cropped.width, height: cropped.height }
  };
}

export {
  WATERMARK_KEEP, cropWatermark, coverCrop, bakeMask, intersectBox, measureContrast,
  analyzeImage, encodeBounded, processImage
};
