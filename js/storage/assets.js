/* ============================================================
 * 图片资源：下采样、内容哈希、文档内图片与 IndexedDB 资源的互转
 * 模块：js/storage/assets.js（2.0-M2-2 新增）
 *
 * 设计：
 * - 运行期元素与背景仍保存 data URL，渲染 / Canvas 导出 / PPTX 导出零改动；
 * - 落盘时把 data URL 换成 `idb:<id>` 引用，图片 Blob 存 IndexedDB；
 * - 本地降级副本同样只保留引用，加载时按引用回填 data URL；
 * - 下采样按显示尺寸 ×2，编码 WebP，单张目标 ≤400KB。
 * ============================================================ */
import { idbGetAsset } from './idb.js';
import { IMAGE_MAX_BYTES } from '../deck/image-spec.js';

/** data URL 前缀 */
const DATA_URL_RE = /^data:([^;,]+)?(;base64)?,/i;

/** 资源引用前缀 */
const REF_PREFIX = 'idb:';

/** data URL → 资源 id 的内存缓存（避免重复哈希） */
const srcToId = new Map();

/** 资源 id → data URL 的内存缓存（避免重复读库与编码） */
const idToSrc = new Map();

/**
 * 是否 data URL
 * @param {*} value 值
 * @returns {boolean} 是否
 */
function isDataUrl(value) {
  return typeof value === 'string' && DATA_URL_RE.test(value);
}

/**
 * 是否资源引用
 * @param {*} value 值
 * @returns {boolean} 是否
 */
function isAssetRef(value) {
  return typeof value === 'string' && value.indexOf(REF_PREFIX) === 0;
}

/**
 * 读取 data URL 的 MIME
 * @param {string} src data URL
 * @returns {string} MIME
 */
function dataUrlMime(src) {
  const match = DATA_URL_RE.exec(String(src || ''));
  return match && match[1] ? match[1] : 'image/png';
}

/**
 * 估算 data URL 解码后的字节数
 * @param {string} src data URL
 * @returns {number} 字节
 */
function dataUrlBytes(src) {
  const raw = String(src || '');
  const at = raw.indexOf(',');
  if (at < 0) return 0;
  const body = raw.slice(at + 1);
  const padding = (body.match(/=+$/) || [''])[0].length;
  return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
}

/**
 * data URL 转 Blob
 * @param {string} src data URL
 * @returns {Blob|null} Blob
 */
function dataUrlToBlob(src) {
  try {
    const raw = String(src || '');
    const at = raw.indexOf(',');
    if (at < 0) return null;
    const meta = raw.slice(0, at);
    const body = raw.slice(at + 1);
    const mime = dataUrlMime(raw);
    if (!/;base64/i.test(meta)) {
      return new Blob([decodeURIComponent(body)], { type: mime });
    }
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch (err) {
    return null;
  }
}

/**
 * Blob 转 data URL
 * @param {Blob} blob 图片
 * @returns {Promise<string>} data URL
 */
function blobToDataUrl(blob) {
  return new Promise(function (resolve) {
    if (!blob) {
      resolve('');
      return;
    }
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { resolve(''); };
    reader.readAsDataURL(blob);
  });
}

/**
 * FNV-1a 32 位哈希（同步、稳定、足够做内容寻址）
 * @param {string} text 文本
 * @returns {string} 8 位十六进制
 */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  const raw = String(text || '');
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * data URL 对应资源 id（含长度，降低碰撞）
 * @param {string} src data URL
 * @returns {string} 资源 id
 */
function assetIdFor(src) {
  const key = String(src || '');
  if (srcToId.has(key)) return srcToId.get(key);
  const id = 'img_' + fnv1a(key) + '_' + key.length.toString(36);
  srcToId.set(key, id);
  return id;
}

/**
 * 加载图片元素
 * @param {string} src 图片地址
 * @returns {Promise<HTMLImageElement|null>} 图片
 */
function loadImageElement(src) {
  return new Promise(function (resolve) {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () { resolve(img); };
    img.onerror = function () { resolve(null); };
    img.src = src;
  });
}

/**
 * 按显示尺寸下采样并压到目标体积
 * @param {string} src 原图 data URL
 * @param {number} maxW 最大宽（显示宽 ×2）
 * @param {number} maxH 最大高
 * @param {number} [maxBytes] 目标字节
 * @returns {Promise<{src:string,width:number,height:number,bytes:number}|null>} 结果
 */
async function downsampleDataUrl(src, maxW, maxH, maxBytes) {
  const budget = maxBytes || IMAGE_MAX_BYTES;
  if (!isDataUrl(src)) return null;
  const img = await loadImageElement(src);
  if (!img || !img.naturalWidth) return null;
  const natural = { w: img.naturalWidth, h: img.naturalHeight };
  const limitW = Math.max(64, Math.round(Number(maxW) || natural.w));
  const limitH = Math.max(64, Math.round(Number(maxH) || natural.h));
  let scale = Math.min(1, limitW / natural.w, limitH / natural.h);
  let width = Math.max(1, Math.round(natural.w * scale));
  let height = Math.max(1, Math.round(natural.h * scale));
  if (dataUrlBytes(src) <= budget && width === natural.w && height === natural.h) {
    return { src: src, width: width, height: height, bytes: dataUrlBytes(src) };
  }
  for (let round = 0; round < 5; round++) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    const qualities = [0.85, 0.78, 0.7, 0.62, 0.55];
    for (let i = 0; i < qualities.length; i++) {
      let out = '';
      try {
        out = canvas.toDataURL('image/webp', qualities[i]);
      } catch (err) {
        out = '';
      }
      if (!out) continue;
      const bytes = dataUrlBytes(out);
      if (bytes <= budget) {
        return { src: out, width: width, height: height, bytes: bytes };
      }
    }
    // 质量降到底仍超预算：尺寸缩到 85% 再试
    width = Math.max(64, Math.round(width * 0.85));
    height = Math.max(64, Math.round(height * 0.85));
  }
  return null;
}

/**
 * 遍历文档中的图片（背景 + image 元素）
 * @param {object} doc v2 文档
 * @param {Function} visit 访问器 (holder, key, value, meta)
 */
function eachImage(doc, visit) {
  const slides = doc && Array.isArray(doc.slides) ? doc.slides : [];
  slides.forEach(function (slide, slideIndex) {
    if (!slide || typeof slide !== 'object') return;
    const bg = slide.background;
    if (bg && bg.type === 'image' && typeof bg.value === 'string') {
      visit(bg, 'value', bg.value, { slideIndex: slideIndex, kind: 'background', w: 1280, h: 720 });
    }
    const elements = Array.isArray(slide.elements) ? slide.elements : [];
    elements.forEach(function (element) {
      if (!element || element.type !== 'image') return;
      if (typeof element.src !== 'string') return;
      visit(element, 'src', element.src, {
        slideIndex: slideIndex,
        kind: 'element',
        w: Number(element.w) || 640,
        h: Number(element.h) || 360
      });
    });
  });
}

/**
 * 文档内图片转资源引用（同步部分：替换 + 收集待写入 Blob）
 * @param {object} doc v2 文档
 * @param {object} [options] downsample: 是否下采样
 * @returns {Promise<{doc:object, assets:Array, refs:Array, bytes:number}>} 结果
 */
async function prepareDocImages(doc, options) {
  const opts = options || {};
  const clone = JSON.parse(JSON.stringify(doc || {}));
  const assets = [];
  const refs = [];
  const seen = Object.create(null);
  let bytes = 0;

  eachImage(clone, function (holder, key, value, meta) {
    if (isAssetRef(value)) {
      refs.push(value.slice(REF_PREFIX.length));
      return;
    }
    if (!isDataUrl(value)) return;
    const id = assetIdFor(value);
    holder[key] = REF_PREFIX + id;
    refs.push(id);
    if (seen[id]) return;
    seen[id] = true;
    const blob = dataUrlToBlob(value);
    if (!blob) return;
    bytes += blob.size;
    assets.push({
      id: id,
      blob: blob,
      mime: dataUrlMime(value),
      width: meta.w,
      height: meta.h,
      bytes: blob.size,
      createdAt: Date.now()
    });
  });

  if (!opts.downsample) return { doc: clone, assets: assets, refs: refs, bytes: bytes };

  // 下采样需要回填 data URL 再编码，按元素显示尺寸 ×2 限制
  const work = clone;
  const tasks = [];
  eachImage(work, function (holder, key, value, meta) {
    const id = String(value).slice(REF_PREFIX.length);
    if (!isAssetRef(value)) return;
    const assetIndex = assets.findIndex(function (item) { return item.id === id; });
    if (assetIndex < 0) return;
    tasks.push({ holder: holder, key: key, meta: meta, assetIndex: assetIndex });
  });
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const asset = assets[task.assetIndex];
    if (!asset || !asset.blob) continue;
    const original = await blobToDataUrl(asset.blob);
    const maxW = task.meta.kind === 'background' ? 2560 : Math.min(2560, Math.round(task.meta.w * 2));
    const maxH = task.meta.kind === 'background' ? 1440 : Math.min(2560, Math.round(task.meta.h * 2));
    if (asset.bytes <= IMAGE_MAX_BYTES) continue;
    const small = await downsampleDataUrl(original, maxW, maxH);
    if (!small) continue;
    const nextBlob = dataUrlToBlob(small.src);
    if (!nextBlob) continue;
    const nextId = assetIdFor(small.src);
    task.holder[task.key] = REF_PREFIX + nextId;
    refs.push(nextId);
    if (!seen[nextId]) {
      seen[nextId] = true;
      assets.push({
        id: nextId,
        blob: nextBlob,
        mime: dataUrlMime(small.src),
        width: small.width,
        height: small.height,
        bytes: nextBlob.size,
        createdAt: Date.now()
      });
    }
  }

  return { doc: clone, assets: assets, refs: refs, bytes: bytes };
}

/**
 * 资源引用回填为 data URL
 * @param {object} doc v2 文档
 * @returns {Promise<{doc:object, missing:string[]}>} 结果
 */
async function resolveDocImages(doc) {
  const clone = JSON.parse(JSON.stringify(doc || {}));
  const missing = [];
  const jobs = [];
  eachImage(clone, function (holder, key, value) {
    if (!isAssetRef(value)) return;
    jobs.push({ holder: holder, key: key, id: value.slice(REF_PREFIX.length) });
  });
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (idToSrc.has(job.id)) {
      job.holder[job.key] = idToSrc.get(job.id);
      continue;
    }
    const asset = await idbGetAsset(job.id);
    if (!asset || !asset.blob) {
      missing.push(job.id);
      continue;
    }
    const src = await blobToDataUrl(asset.blob);
    if (!src) {
      missing.push(job.id);
      continue;
    }
    idToSrc.set(job.id, src);
    srcToId.set(src, job.id);
    job.holder[job.key] = src;
  }
  return { doc: clone, missing: missing };
}

export {
  REF_PREFIX, isDataUrl, isAssetRef, dataUrlMime, dataUrlBytes, dataUrlToBlob,
  blobToDataUrl, fnv1a, assetIdFor, loadImageElement, downsampleDataUrl,
  prepareDocImages, resolveDocImages, eachImage
};
