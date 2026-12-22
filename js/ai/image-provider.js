/* ============================================================
 * 图片生成 provider：可灵（真实） / Mock（测试） / 程序化兜底
 * 模块：js/ai/image-provider.js（2.0-M2-2 新增）
 *
 * 约束：
 * - API Key 只存在浏览器 localStorage（ppter.image.config），不进入文稿、导出、日志；
 * - 无幂等键：网络失败 / 5xx / 超时视为「可能已扣费」，不自动重试；
 *   只有服务端明确 4xx 拒绝才允许重试；
 * - 相同 prompt + 图片位的并发生成会合并为一个请求，避免重复扣费；
 * - Mock provider 不联网，e2e 与本地演示使用。
 * ============================================================ */
import { IMAGE_SLOTS } from '../deck/image-spec.js';

/** 配置键：只保存在浏览器本地 */
const IMAGE_CONFIG_KEY = 'ppter.image.config';

/** 默认配置：可灵 kling-image-o1 */
const DEFAULT_IMAGE_CONFIG = {
  enabled: true,
  provider: 'kling',
  endpoint: 'https://ai.cerintl.com/api/v1/images/generations',
  key: '',
  model: 'kling-image-o1',
  resolution: '1k',
  size: '1024x1024',
  timeout: 200000
};

/** 运行期配置 */
let imageConfig = Object.assign({}, DEFAULT_IMAGE_CONFIG);

/** 并发生成去重：同一 prompt + 图片位只发一次请求 */
const inflight = new Map();

/** 成功结果缓存：同稿重跑不重复扣费 */
const resultCache = new Map();

/**
 * 读取本地图片配置
 * @returns {object} 配置
 */
function loadImageConfig() {
  try {
    const raw = localStorage.getItem(IMAGE_CONFIG_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      imageConfig = Object.assign({}, DEFAULT_IMAGE_CONFIG, data && typeof data === 'object' ? data : {});
    }
  } catch (err) {
    imageConfig = Object.assign({}, DEFAULT_IMAGE_CONFIG);
  }
  return imageConfig;
}

/**
 * 保存图片配置（仅本地）
 * @param {object} patch 增量
 * @returns {object} 保存后的配置
 */
function saveImageConfig(patch) {
  imageConfig = Object.assign({}, imageConfig, patch && typeof patch === 'object' ? patch : {});
  try {
    localStorage.setItem(IMAGE_CONFIG_KEY, JSON.stringify(imageConfig));
  } catch (err) {
    /* 忽略存储失败 */
  }
  return imageConfig;
}

/**
 * 当前配置（只读副本）
 * @returns {object} 配置
 */
function getImageConfig() {
  return Object.assign({}, imageConfig);
}

/**
 * 是否具备真实出图能力（或 Mock 已开启）
 * @returns {boolean} 是否可用
 */
function hasImageApi() {
  if (typeof window !== 'undefined' && window.__PPTER_IMAGE_MOCK__) return true;
  return !!(imageConfig && imageConfig.enabled !== false && imageConfig.key && imageConfig.endpoint);
}

/**
 * 是否 Mock 模式
 * @returns {boolean} 是否 Mock
 */
function isMockMode() {
  return (typeof window !== 'undefined' && !!window.__PPTER_IMAGE_MOCK__) || imageConfig.provider === 'mock';
}

/**
 * 简单哈希（用于请求去重与 Mock 种子）
 * @param {string} text 文本
 * @returns {number} 32 位无符号
 */
function hash32(text) {
  let hash = 0x811c9dc5;
  const raw = String(text || '');
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash >>> 0;
}

/**
 * 构造请求体：平台实际按 aspect_ratio + resolution 出图，size 作为兼容字段保留
 * @param {string} prompt 提示词
 * @param {object} slot 图片位
 * @returns {object} 请求体
 */
function buildImageBody(prompt, slot) {
  const definition = slot || IMAGE_SLOTS.content;
  const aspect = definition.requestAspect || '16:9';
  const resolution = String(imageConfig.resolution || '1k');
  return {
    model: imageConfig.model || DEFAULT_IMAGE_CONFIG.model,
    prompt: prompt,
    n: 1,
    size: imageConfig.size || DEFAULT_IMAGE_CONFIG.size,
    aspect_ratio: aspect,
    resolution: resolution
  };
}

/**
 * 从响应中提取图片地址或 base64
 * @param {object} data 响应 JSON
 * @returns {{url:string, b64:string}} 结果
 */
function parseImageResponse(data) {
  const out = { url: '', b64: '' };
  if (!data || typeof data !== 'object') return out;
  const pick = function (item) {
    if (!item) return;
    if (typeof item === 'string') {
      if (/^https?:\/\//i.test(item)) out.url = out.url || item;
      else if (/^[A-Za-z0-9+/=]{200,}$/.test(item)) out.b64 = out.b64 || item;
      return;
    }
    if (typeof item !== 'object') return;
    if (!out.url) {
      out.url = item.url || item.image_url || item.imageUrl || item.output_url || '';
    }
    if (!out.b64) {
      out.b64 = item.b64_json || item.base64 || item.image_base64 || item.b64 || '';
    }
    if (item.image && typeof item.image === 'object') pick(item.image);
  };
  const buckets = [data.data, data.images, data.output, data.result, data.artifacts, data.results];
  buckets.forEach(function (bucket) {
    if (Array.isArray(bucket)) bucket.forEach(pick);
    else if (bucket) pick(bucket);
  });
  if (!out.url && !out.b64) pick(data);
  return out;
}

/**
 * 图片地址转 data URL（保证 Canvas 导出不跨域污染）
 * @param {string} url 图片地址
 * @param {number} timeout 超时
 * @returns {Promise<string>} data URL
 */
async function urlToDataUrl(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, timeout || 60000);
  try {
    const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise(function (resolve) {
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { resolve(''); };
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 读取图片实际尺寸
 * @param {string} src 图片
 * @returns {Promise<{width:number,height:number}>} 尺寸
 */
function readImageSize(src) {
  return new Promise(function (resolve) {
    if (!src) {
      resolve({ width: 0, height: 0 });
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () { resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 }); };
    img.onerror = function () { resolve({ width: 0, height: 0 }); };
    img.src = src;
  });
}

/**
 * Mock 生成：只用令牌色的程序化抽象图，完全不联网
 * @param {string} prompt 提示词
 * @param {object} slot 图片位
 * @returns {{src:string,width:number,height:number,bytes:number}} 结果
 */
function mockGenerate(prompt, slot) {
  const definition = slot || IMAGE_SLOTS.content;
  const seed = hash32(prompt + '|' + definition.id);
  const width = definition.mode === 'sidebar' ? 768 : 1280;
  const height = 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { src: '', width: 0, height: 0, bytes: 0 };
  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, '#0a0a0d');
  base.addColorStop(1, '#121216');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  const glowX = 0.62 + ((seed % 17) / 17) * 0.24;
  const glowY = 0.18 + ((seed % 11) / 11) * 0.3;
  const glow = ctx.createRadialGradient(width * glowX, height * glowY, 12, width * glowX, height * glowY, width * 0.5);
  glow.addColorStop(0, 'rgba(47,107,255,0.34)');
  glow.addColorStop(0.45, 'rgba(47,107,255,0.10)');
  glow.addColorStop(1, 'rgba(10,10,13,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  // 金属折面：两条低对比斜带
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = 'rgba(255,255,255,' + (0.018 + i * 0.012) + ')';
    ctx.beginPath();
    ctx.moveTo(width * (0.52 + i * 0.12), 0);
    ctx.lineTo(width * (0.66 + i * 0.12), 0);
    ctx.lineTo(width * (0.42 + i * 0.12), height);
    ctx.lineTo(width * (0.3 + i * 0.12), height);
    ctx.closePath();
    ctx.fill();
  }
  // 1px 光带
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(Math.round(width * 0.72), 64, 1, height - 128);
  // 颗粒
  for (let i = 0; i < 1400; i++) {
    const x = (seed * (i + 3) * 9301 + 49297) % width;
    const y = (seed * (i + 7) * 233 + 17) % height;
    ctx.fillStyle = 'rgba(255,255,255,' + (0.012 + (i % 5) * 0.004) + ')';
    ctx.fillRect(x, y, 1, 1);
  }
  const src = canvas.toDataURL('image/webp', 0.82);
  return { src: src, width: width, height: height, bytes: Math.round(src.length * 0.75) };
}

/**
 * 程序化抽象背景（§5.2）：四变体，全部用令牌色
 * @param {number} pageIndex 页下标
 * @param {object} slot 图片位
 * @returns {{src:string,width:number,height:number,bytes:number}} 结果
 */
function proceduralBackground(pageIndex, slot) {
  const definition = slot || IMAGE_SLOTS.content;
  const width = definition.rect.w >= 1280 ? 1280 : Math.max(512, definition.rect.w);
  const height = 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { src: '', width: 0, height: 0, bytes: 0 };
  const variants = [
    { x: 0.78, y: -0.10 }, { x: -0.10, y: -0.10 }, { x: 0.82, y: 1.10 }, { x: 0.12, y: 1.08 }
  ];
  const variant = variants[Math.abs(Math.trunc(Number(pageIndex) || 0)) % variants.length];
  const base = ctx.createLinearGradient(0, 0, width * 0.8, height);
  base.addColorStop(0, '#0b0b0f');
  base.addColorStop(1, '#08080a');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  const radius = 760 + (Math.abs(Math.trunc(Number(pageIndex) || 0)) % 3) * 90;
  const glow = ctx.createRadialGradient(width * variant.x, height * variant.y, 10, width * variant.x, height * variant.y, radius);
  glow.addColorStop(0, 'rgba(47,107,255,0.16)');
  glow.addColorStop(0.62, 'rgba(10,10,13,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  // 结构线 + 8px 方块（复用封面母题）
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(Math.round(width * 0.86), 96, 1, 528);
  ctx.fillStyle = 'rgba(47,107,255,0.9)';
  ctx.fillRect(Math.round(width * 0.86) - 4, 92, 8, 8);
  // 颗粒：SVG 噪声的等价实现，5% 叠加
  const seed = 11 + Math.abs(Math.trunc(Number(pageIndex) || 0)) * 7;
  for (let i = 0; i < 2600; i++) {
    const x = (seed * (i + 5) * 7919 + 104729) % width;
    const y = (seed * (i + 3) * 6271 + 7919) % height;
    ctx.fillStyle = 'rgba(255,255,255,' + (0.02 + (i % 4) * 0.006) + ')';
    ctx.fillRect(x, y, 1, 1);
  }
  const src = canvas.toDataURL('image/webp', 0.82);
  return { src: src, width: width, height: height, bytes: Math.round(src.length * 0.75) };
}

/**
 * 真实调用（可灵 / OpenAI 兼容图片接口）
 * @param {string} prompt 提示词
 * @param {object} slot 图片位
 * @returns {Promise<object>} 结果
 */
async function klingGenerate(prompt, slot) {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = Number(imageConfig.timeout) || DEFAULT_IMAGE_CONFIG.timeout;
  const timer = setTimeout(function () { controller.abort(); }, timeout);
  try {
    const res = await fetch(imageConfig.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + imageConfig.key
      },
      signal: controller.signal,
      body: JSON.stringify(buildImageBody(prompt, slot))
    });
    const durationMs = Date.now() - started;
    if (!res.ok) {
      let detail = '';
      try {
        detail = String(await res.text()).slice(0, 240);
      } catch (err) {
        detail = '';
      }
      // 4xx 为服务端明确拒绝，通常不扣费；5xx / 429 视为可能已扣费
      const definitive = res.status >= 400 && res.status < 500 && res.status !== 429;
      return {
        ok: false,
        billed: !definitive,
        definitive: definitive,
        error: 'HTTP ' + res.status + (detail ? '：' + detail : ''),
        durationMs: durationMs,
        requestId: 'kling_' + hash32(prompt + Date.now())
      };
    }
    const data = await res.json();
    const parsed = parseImageResponse(data);
    let src = '';
    if (parsed.b64) {
      src = /^data:/i.test(parsed.b64) ? parsed.b64 : 'data:image/png;base64,' + parsed.b64;
    } else if (parsed.url) {
      src = await urlToDataUrl(parsed.url, Math.min(90000, timeout));
    }
    if (!src) {
      return {
        ok: false,
        billed: true,
        definitive: false,
        error: '响应中没有可用图片地址',
        durationMs: Date.now() - started,
        requestId: 'kling_' + hash32(prompt + Date.now())
      };
    }
    const size = await readImageSize(src);
    return {
      ok: true,
      billable: true,
      billed: true,
      src: src,
      width: size.width,
      height: size.height,
      bytes: Math.round(src.length * 0.75),
      durationMs: Date.now() - started,
      requestId: 'kling_' + hash32(prompt + Date.now()),
      request: buildImageBody(prompt, slot)
    };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    // 超时 / 网络中断可能已经出图并扣费，禁止自动重试
    return {
      ok: false,
      billed: true,
      definitive: false,
      error: aborted ? '请求超时（' + Math.round(timeout / 1000) + ' 秒）' : (err && err.message ? err.message : '请求失败'),
      durationMs: Date.now() - started,
      requestId: 'kling_' + hash32(prompt + Date.now())
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 生成一张图：Mock / 真实 provider，并做并发去重与结果缓存
 * @param {string} prompt 提示词
 * @param {object} slot 图片位
 * @param {object} [options] {force:boolean}
 * @returns {Promise<object>} 生成结果
 */
function generateImage(prompt, slot, options) {
  const opts = options || {};
  const definition = slot || IMAGE_SLOTS.content;
  const key = definition.id + '|' + hash32(prompt);
  if (!opts.force && resultCache.has(key)) {
    const cached = resultCache.get(key);
    return Promise.resolve(Object.assign({}, cached, { cached: true, billed: false, durationMs: 0 }));
  }
  if (inflight.has(key)) return inflight.get(key);
  const task = (async function () {
    if (isMockMode()) {
      const started = Date.now();
      await new Promise(function (resolve) { setTimeout(resolve, 30); });
      const mock = mockGenerate(prompt, definition);
      return {
        ok: !!mock.src,
        billable: false,
        billed: false,
        src: mock.src,
        width: mock.width,
        height: mock.height,
        bytes: mock.bytes,
        durationMs: Date.now() - started,
        requestId: 'mock_' + key,
        request: buildImageBody(prompt, definition)
      };
    }
    if (!imageConfig.key || !imageConfig.endpoint) {
      return {
        ok: false,
        billed: false,
        definitive: true,
        error: '未配置图片接口：请在「设置 → 图像生成」填写接口地址与 API Key',
        durationMs: 0,
        requestId: 'kling_' + hash32(prompt)
      };
    }
    return klingGenerate(prompt, definition);
  })();
  inflight.set(key, task);
  task.then(function (result) {
    inflight.delete(key);
    if (result && result.ok) resultCache.set(key, result);
  }, function () {
    inflight.delete(key);
  });
  return task;
}

/**
 * 清空结果缓存（换主题 / 换稿时使用）
 */
function clearImageCache() {
  inflight.clear();
  resultCache.clear();
}

export {
  IMAGE_CONFIG_KEY, DEFAULT_IMAGE_CONFIG, loadImageConfig, saveImageConfig, getImageConfig,
  hasImageApi, isMockMode, buildImageBody, parseImageResponse, readImageSize,
  mockGenerate, proceduralBackground, generateImage, clearImageCache
};
