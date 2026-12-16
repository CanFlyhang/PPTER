/* ============================================================
 * 图片层编排：确认 → 并发生成（2）→ 判废 / 重生成 → 三级兜底 → 贴回页面
 * 模块：js/ai/image-layer.js（2.0-M2-2 新增）
 *
 * 兜底阶梯（规范 §5.1）：
 * 1) 判废后用简化提示词重生成 1 次；
 * 2) 仍不合格 → 程序化抽象背景；
 * 3) 程序化也失败 → 退回无图版式（保留 M2-1 的数据图形 / 纯排版）。
 *
 * 成本保护：
 * - provider 层对同 prompt 做并发合并与结果缓存；
 * - 网络失败 / 超时 / 5xx 不自动重试（可能已扣费），直接进入兜底；
 * - 只有「图片质量不合格」才会主动重生成一次，并在统计里记 2 次计费。
 * ============================================================ */
import {
  IMAGE_SLOTS, buildImagePrompt, estimateImageRun, planImageSlots, validateImagePlan
} from '../deck/image-spec.js';
import { processImage } from '../deck/image-bake.js';
import { generateImage, hasImageApi, proceduralBackground } from './image-provider.js';
import { idbPutAssets } from '../storage/idb.js';
import { assetIdFor, dataUrlToBlob } from '../storage/assets.js';
import { state } from '../core/state.js';

/** 并发上限：规范要求 2 */
const IMAGE_CONCURRENCY = 2;

/** 等待用户确认的超时（毫秒），超时按取消处理 */
const CONFIRM_TIMEOUT = 10 * 60 * 1000;

/**
 * 把图片结果写入 IndexedDB 资源表（后续保存直接复用，无需重复编码）
 * @param {string} src data URL
 * @param {object} meta {width,height,bytes}
 */
async function persistAsset(src, meta) {
  try {
    const blob = dataUrlToBlob(src);
    if (!blob) return;
    await idbPutAssets([{
      id: assetIdFor(src),
      blob: blob,
      mime: 'image/webp',
      width: meta && meta.width ? meta.width : 0,
      height: meta && meta.height ? meta.height : 0,
      bytes: blob.size,
      createdAt: Date.now()
    }]);
  } catch (err) {
    /* 资源落库失败不阻断出图，保存时会再写一次 */
  }
}

/**
 * 从页面元素里取压图文本框（用于对比度实测）
 * text-3 会在贴图时提升为 text-2，这里先按提升后的颜色实测。
 * @param {Array} elements 页面元素
 * @param {object} slot 图片位
 * @param {object} [theme] 主题
 * @returns {Array} 文本框
 */
function textBoxesOf(elements, slot, theme) {
  const rect = slot.rect || { x: 0, y: 0, w: 1280, h: 720 };
  const palette = theme && theme.palette ? theme.palette : {};
  const t3 = String((palette.neutrals && palette.neutrals[4]) || '#7c7c89').toLowerCase();
  const t2 = palette.secondary || '#a1a1aa';
  return (Array.isArray(elements) ? elements : []).filter(function (element) {
    if (!element || element.type !== 'text') return false;
    if (!String(element.text || '').trim()) return false;
    const left = Math.max(Number(element.x) || 0, rect.x);
    const top = Math.max(Number(element.y) || 0, rect.y);
    const right = Math.min((Number(element.x) || 0) + (Number(element.w) || 0), rect.x + rect.w);
    const bottom = Math.min((Number(element.y) || 0) + (Number(element.h) || 0), rect.y + rect.h);
    return right - left >= 8 && bottom - top >= 8;
  }).map(function (element) {
    const color = String(element.color || '').toLowerCase() === t3 ? t2 : element.color;
    return {
      id: element.id,
      text: element.text,
      color: color,
      fontSize: element.fontSize,
      opacity: element.opacity,
      x: element.x,
      y: element.y,
      w: element.w,
      h: element.h
    };
  });
}

/**
 * 构造待生成任务
 * @param {object} plan 图片计划
 * @param {Array} tasks 页任务
 * @param {object} deckInfo {topic, style, palette}
 * @returns {Array} 任务列表
 */
function buildImageJobs(plan, tasks, deckInfo) {
  const slots = plan && Array.isArray(plan.slots) ? plan.slots : [];
  return slots.map(function (slot) {
    const task = tasks[slot.index] || {};
    const definition = IMAGE_SLOTS[slot.slotId] || IMAGE_SLOTS.content;
    return {
      index: slot.index,
      slotId: slot.slotId,
      slot: definition,
      task: task,
      layoutId: definition.layoutId,
      prompt: buildImagePrompt(task, slot.slotId, deckInfo, null),
      retryPrompt: buildImagePrompt(task, slot.slotId, deckInfo, { simple: true }),
      status: 'planned',
      stage: '',
      reasons: [],
      src: '',
      metrics: null,
      billed: 0,
      durationMs: 0
    };
  });
}

/**
 * 确认弹窗：张数 / 花费 / 耗时，等待用户决定
 * @param {Array} jobs 任务列表
 * @param {object} [options] autoConfirm
 * @returns {Promise<boolean>} 是否继续
 */
function confirmImageGeneration(jobs, options) {
  const opts = options || {};
  const list = Array.isArray(jobs) ? jobs : [];
  const estimate = estimateImageRun(list.length);
  if (typeof window !== 'undefined' && (window.__PPTER_IMAGE_AUTO_CONFIRM__ === true || opts.autoConfirm === true)) {
    return Promise.resolve(true);
  }
  if (typeof document === 'undefined') return Promise.resolve(false);
  return new Promise(function (resolve) {
    const mask = document.createElement('div');
    mask.className = 'image-confirm';
    mask.setAttribute('role', 'dialog');
    mask.setAttribute('aria-modal', 'true');
    mask.innerHTML =
      '<div class="image-confirm-card">' +
      '<h3 class="image-confirm-title">图片层生成确认</h3>' +
      '<p class="image-confirm-line">将生成 <b>' + estimate.count + '</b> 张图片（封面 / 章节 / 内容 / 结尾），' +
      '预计花费 <b>¥' + estimate.cost.toFixed(2) + '</b>，耗时约 <b>' + Math.round(estimate.seconds / 60) + ' 分钟</b>。</p>' +
      '<ul class="image-confirm-list">' +
      list.map(function (job) {
        return '<li>第 ' + (job.index + 1) + ' 页 · ' + job.slotId + ' · ' +
          (job.slot.ratio || '16:9') + ' · ' + (job.task && job.task.title ? job.task.title : '') + '</li>';
      }).join('') +
      '</ul>' +
      '<p class="image-confirm-hint">判废会先重生成 1 次（会计费），仍不合格用程序化抽象背景兜底；' +
      '网络超时或 5xx 不自动重试，避免重复扣费。API Key 只保存在本机浏览器。</p>' +
      '<div class="image-confirm-actions">' +
      '<button type="button" class="btn btn-ghost" data-image-act="cancel">跳过图片</button>' +
      '<button type="button" class="btn btn-primary" data-image-act="ok">确认生成</button>' +
      '</div>' +
      '</div>';
    const timer = setTimeout(function () {
      cleanup(false);
    }, CONFIRM_TIMEOUT);
    /**
     * 关闭并返回结果
     * @param {boolean} value 是否继续
     */
    function cleanup(value) {
      clearTimeout(timer);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      resolve(value);
    }
    mask.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-image-act]');
      if (!btn) return;
      cleanup(btn.dataset.imageAct === 'ok');
    });
    mask.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') cleanup(false);
    });
    document.body.appendChild(mask);
    const okBtn = mask.querySelector('[data-image-act="ok"]');
    if (okBtn) okBtn.focus();
  });
}

/**
 * 单张任务：生成 → 裁切判废 → 蒙版实测 → 失败重生成一次 → 程序化兜底
 * @param {object} job 任务
 * @param {Array} textBoxes 压图文本框
 * @param {object} card 任务卡
 * @param {number} position 进度序号
 * @param {number} total 总数
 * @returns {Promise<object>} 任务结果
 */
async function runJob(job, textBoxes, card, position, total) {
  const slot = job.slot;
  const started = Date.now();
  /**
   * 处理一次生成结果
   * @param {object} generated provider 结果
   * @param {string} stage 阶段标记
   * @returns {Promise<object>} 处理结果
   */
  const handle = async function (generated, stage) {
    if (!generated || !generated.ok) {
      return {
        ok: false,
        stage: stage + '-failed',
        reasons: [generated && generated.error ? generated.error : '生成失败'],
        billed: generated && generated.billed ? 1 : 0
      };
    }
    const processed = await processImage(generated.src, slot, textBoxes);
    return Object.assign({}, processed, {
      billed: generated.billed === false ? 0 : 1,
      cached: !!generated.cached,
      provider: generated,
      stage: stage
    });
  };

  if (card) card.setProgress('图片 ' + position + '/' + total + ' · 第 ' + (job.index + 1) + ' 页');
  let outcome = await handle(await generateImage(job.prompt, slot), 'generate');
  job.billed += outcome.billed || 0;

  if (!outcome.ok && outcome.stage === 'generate-failed') {
    // 网络 / 服务端失败：不自动重试，直接兜底
    job.reasons = outcome.reasons.slice();
  } else if (!outcome.ok) {
    job.reasons = outcome.reasons.slice();
    // 质量不合格：允许重生成一次（简化提示词，只保留光与材质）
    const retry = await handle(await generateImage(job.retryPrompt, slot, { force: true }), 'retry');
    job.billed += retry.billed || 0;
    outcome = retry;
    job.regenerated = true;
    if (!outcome.ok) job.reasons = job.reasons.concat(outcome.reasons);
  }

  if (outcome.ok) {
    job.status = 'generated';
    job.src = outcome.src;
    job.metrics = outcome;
    await persistAsset(outcome.src, outcome);
    job.durationMs = Date.now() - started;
    return job;
  }

  // 第二级：程序化抽象背景（不联网、不花钱）
  const procedural = proceduralBackground(job.index, slot);
  const baked = procedural.src
    ? await processImage(procedural.src, slot, textBoxes, { alphaScales: [1, 1.2] })
    : { ok: false, reasons: ['程序化背景生成失败'] };
  if (baked.ok) {
    job.status = 'procedural';
    job.src = baked.src;
    job.metrics = baked;
    job.reasons.push('已降级为程序化抽象背景');
    await persistAsset(baked.src, baked);
  } else {
    // 第三级：退回无图版式
    job.status = 'none';
    job.reasons.push('退回无图版式');
  }
  job.durationMs = Date.now() - started;
  return job;
}

/**
 * 并发生成（并发 2），保持任务顺序
 * @param {Array} jobs 任务
 * @param {Array} tasks 页任务
 * @param {object} card 任务卡
 * @returns {Promise<{jobs:Array, stats:object}>} 结果
 */
async function runImageLayer(jobs, card, theme, pages) {
  const list = Array.isArray(jobs) ? jobs.slice() : [];
  const stats = {
    planned: list.length,
    generated: 0,
    regenerated: 0,
    procedural: 0,
    none: 0,
    billed: 0,
    cost: 0,
    durationMs: 0,
    perSlot: []
  };
  const started = Date.now();
  let cursor = 0;
  let done = 0;

  /**
   * 取下一个任务
   * @returns {object|null} 任务
   */
  const next = function () {
    if (cursor >= list.length) return null;
    const job = list[cursor];
    cursor += 1;
    return job;
  };

  /**
   * 单 worker
   * @returns {Promise<void>}
   */
  const worker = async function () {
    while (true) {
      if (state.deckRun && state.deckRun.cancelled) return;
      const job = next();
      if (!job) return;
      const page = (Array.isArray(pages) ? pages : []).filter(function (item) { return item.index === job.index; })[0];
      const elements = page && Array.isArray(page.elements) ? page.elements : [];
      const boxes = textBoxesOf(elements, job.slot, theme);
      try {
        await runJob(job, boxes, card, done + 1, list.length);
      } catch (err) {
        job.status = 'none';
        job.reasons = [err && err.message ? err.message : '图片生成异常'];
      }
      done += 1;
      stats.billed += job.billed || 0;
      if (job.status === 'generated') stats.generated += 1;
      else if (job.status === 'procedural') stats.procedural += 1;
      else stats.none += 1;
      if (job.regenerated) stats.regenerated += 1;
      stats.perSlot.push({
        index: job.index,
        slotId: job.slotId,
        status: job.status,
        reasons: job.reasons,
        billed: job.billed,
        durationMs: job.durationMs,
        contrast: job.metrics && job.metrics.contrast ? {
          minContrast: job.metrics.contrast.minContrast,
          maxMean: job.metrics.contrast.maxMean,
          maxStd: job.metrics.contrast.maxStd,
          sampled: job.metrics.contrast.sampled,
          failed: job.metrics.contrast.failed,
          measurements: job.metrics.contrast.measurements
        } : null,
        analysis: job.metrics && job.metrics.analysis ? job.metrics.analysis : null,
        sourceSize: job.metrics ? job.metrics.sourceSize : null,
        bytes: job.metrics ? job.metrics.bytes : 0,
        alpha: job.metrics ? job.metrics.alpha : 1,
        mask: job.metrics ? job.metrics.mask : null
      });
      if (card) card.setProgress('图片 ' + done + '/' + list.length);
    }
  };

  const workers = [];
  for (let i = 0; i < Math.min(IMAGE_CONCURRENCY, list.length); i++) workers.push(worker());
  await Promise.all(workers);
  stats.durationMs = Date.now() - started;
  stats.cost = Math.round(stats.billed * 0.2 * 100) / 100;
  return { jobs: list, stats: stats };
}

/**
 * 把图片贴回页面：背景模式或侧栏模式
 * @param {object} page 页面结果 {elements, background}
 * @param {object} job 图片任务
 * @param {object} theme 主题
 * @returns {object} 页面
 */
function applyImageToPage(page, job, theme) {
  const slot = job.slot || IMAGE_SLOTS.content;
  if (!job.src) return page;
  const palette = theme && theme.palette ? theme.palette : {};
  const t3 = (palette.neutrals && palette.neutrals[4]) || '#7c7c89';
  const t2 = palette.secondary || '#a1a1aa';
  const rect = slot.rect;
  const elements = Array.isArray(page.elements) ? page.elements.slice() : [];
  const onImage = function (element) {
    const left = Math.max(Number(element.x) || 0, rect.x);
    const top = Math.max(Number(element.y) || 0, rect.y);
    const right = Math.min((Number(element.x) || 0) + (Number(element.w) || 0), rect.x + rect.w);
    const bottom = Math.min((Number(element.y) || 0) + (Number(element.h) || 0), rect.y + rect.h);
    return right - left >= 8 && bottom - top >= 8;
  };

  if (slot.mode === 'sidebar') {
    const cleaned = elements.filter(function (element) {
      if (!element) return false;
      if (element.id === 'sidebar' || element.id === 'ghost' ||
        element.id === 'sideNote' || element.id === 'accentBar') return false;
      return true;
    });
    cleaned.unshift({
      id: 'image_' + slot.id,
      type: 'image',
      src: job.src,
      x: rect.x, y: rect.y, w: rect.w, h: rect.h,
      rotation: 0,
      opacity: 1,
      fit: 'cover',
      radius: 0,
      brightness: 1,
      contrast: 1,
      saturation: 1,
      grayscale: 0,
      blur: 0
    });
    page.elements = cleaned;
  } else {
    const removed = /^(media|mediaEdge|mediaBar\d+|mediaValue\d+|mediaLabel\d+|mediaBase)$/;
    page.elements = elements.filter(function (element) {
      return !(element && removed.test(String(element.id || '')));
    });
    page.background = {
      type: 'image',
      value: job.src,
      fit: 'cover',
      overlay: null
    };
  }

  // 规范 §2.3：text-3 永不上图，允许提升为 text-2（不靠改字色凑对比度）
  if (slot.mode === 'background') {
    page.elements.forEach(function (element) {
      if (!element || element.type !== 'text') return;
      if (!onImage(element)) return;
      if (String(element.color || '').toLowerCase() === String(t3).toLowerCase()) {
        element.color = t2;
        element.colorPromoted = true;
      }
    });
  }

  page.image = {
    slotId: slot.id,
    layoutId: slot.layoutId,
    status: job.status,
    ratio: slot.ratio,
    objectPosition: slot.objectPosition,
    mask: job.metrics && job.metrics.mask ? job.metrics.mask : null,
    alpha: job.metrics ? job.metrics.alpha : 1,
    contrast: job.metrics && job.metrics.contrast ? {
      minContrast: job.metrics.contrast.minContrast,
      maxMean: job.metrics.contrast.maxMean,
      maxStd: job.metrics.contrast.maxStd,
      sampled: job.metrics.contrast.sampled,
      failed: job.metrics.contrast.failed
    } : null,
    rejectReasons: job.reasons || [],
    billed: job.billed || 0
  };
  return page;
}

/**
 * 构造计划（页面生成前就能确定张数与花费）
 * @param {Array} items 大纲项
 * @param {Array} tasks 页任务
 * @param {object} deckInfo 主题与主题目
 * @returns {{plan:object, jobs:Array, overrides:Array, estimate:object, valid:object}} 计划
 */
function prepareImagePlan(items, tasks, deckInfo) {
  const plan = planImageSlots(items);
  const jobs = buildImageJobs(plan, tasks, deckInfo);
  const valid = validateImagePlan(plan, items);
  return {
    plan: plan,
    jobs: jobs,
    estimate: estimateImageRun(jobs.length),
    valid: valid,
    enabled: hasImageApi()
  };
}

/**
 * 把结果贴回页面集合
 * @param {Array} pages 页面结果
 * @param {Array} jobs 图片任务
 * @param {object} theme 主题
 * @returns {Array} 页面结果
 */
function attachImagesToPages(pages, jobs, theme) {
  const byIndex = Object.create(null);
  (Array.isArray(jobs) ? jobs : []).forEach(function (job) { byIndex[job.index] = job; });
  return (Array.isArray(pages) ? pages : []).map(function (page) {
    const job = byIndex[page.index];
    if (!job || !job.src) return page;
    return applyImageToPage(page, job, theme);
  });
}

export {
  IMAGE_CONCURRENCY, buildImageJobs, confirmImageGeneration, runImageLayer,
  applyImageToPage, attachImagesToPages, prepareImagePlan, textBoxesOf
};
