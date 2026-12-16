/* ============================================================
 * 图片层规范：图片位、配额、风格锁提示词、蒙版参数与对比度口径
 * 模块：js/deck/image-spec.js（2.0-M2-2 新增）
 *
 * 依据：visual-spec/image-layer.md v1.0
 * - 纯数据 + 纯函数：不依赖 DOM / state / 网络；
 * - 图片位比例、裁切锚点、蒙版 stop、ink 取值范围全部来自规范；
 * - 配额：12 页基准 4 张，封面必出，每 3 页 ≤1 张、不连续、数据页不出图。
 * ============================================================ */

/** 单张成本与耗时基准（可灵 kling-image-o1 · 1024×1024） */
const IMAGE_UNIT_COST = 0.2;
const IMAGE_UNIT_SECONDS = 85;

/** 单张生成图体积上限（规范 §6：≤350KB，这里留 50KB 余量） */
const IMAGE_MAX_BYTES = 400 * 1024;

/** 图片张数配额：12 页 3–5 张，基准 4 张 */
const IMAGE_QUOTA_MIN = 3;
const IMAGE_QUOTA_MAX = 5;

/** 数据页版式：永不出图 */
const NO_IMAGE_LAYOUTS = ['L10', 'L11'];

/** 需要 t3 永不上图的文本色（规范 §2.3 规则 1） */
const IMAGE_FORBIDDEN_TEXT = '#7c7c89';

/** 中文负面清单（§4.3） */
const NEGATIVE_PROMPT_CN = '不要：文字、字母、数字、水印、平台角标、logo、UI 截图、正脸、人群、手部、' +
  '卡通、3D 渲染、低多边形、霓虹、彩虹色、暖橙色调、HDR、过饱和、密集纹理、硬闪光、' +
  '镜头光斑星芒、边框、拼贴、分屏、可辨认的品牌物件。';

/** 英文负面清单（§4.1 STYLE LOCK 尾部） */
const NEGATIVE_PROMPT_EN = 'NEGATIVE: no text, no letters, no numbers, no logos, no watermarks, no UI, no faces, ' +
  'no hands, no people, no crowds, no neon, no rainbow colors, no HDR, no oversaturation, ' +
  'no busy patterns, no hard flash, no cartoon, no 3D render, no low-poly, no lens flare stars, ' +
  'no border, no frame, no split screen, no collage, no warm orange cast.';

/**
 * 统一风格后缀（§4.1），按文字区方向替换留白侧
 * @param {string} side left | right | center
 * @returns {string} 风格锁
 */
function styleLock(side) {
  const negative = side === 'center' ? 'LEFT 45-60' : (side === 'right' ? 'LEFT 55-70' : 'RIGHT 55-70');
  const subject = side === 'right' ? 'LEFT' : 'RIGHT';
  return 'STYLE LOCK — "Dark Editorial":\n' +
    'cinematic low-key photography, near-black environment (#0A0A0D), graphite surfaces (#1B1B21),\n' +
    'one restrained cobalt accent (#2F6BFF) as practical light or reflection,\n' +
    'single cool key light at 5600K, soft volumetric haze, fine 35mm film grain, matte finish,\n' +
    'deep but unclipped shadows, highlights capped at 88% luminance,\n' +
    'large continuous negative space on the ' + negative + '% of the frame,\n' +
    'subject anchored in the ' + subject + ' third, shallow depth of field (f/2-f/4),\n' +
    '35mm lens perspective, minimal composition, calm and expensive mood.\n' +
    NEGATIVE_PROMPT_EN;
}

/** 四个版位的固定场景描述（§4.2） */
const SCENE_BY_SLOT = {
  cover: 'Background image for the cover of a dark editorial product deck, 16:9, no text. ' +
    'Monumental concrete architecture at night, one thin cobalt-blue light strip grazing a curved ' +
    'wall on the right, faint atmospheric haze, immense empty dark space on the left 60%.',
  section: 'Section divider image, vertical 9:16, no text. ' +
    'Abstract dark texture: folded matte metal sheet catching a single raking blue light, ' +
    'fine grain, minimal, subject slightly above center, lower third almost black.',
  content: 'Background image for a key content slide, vertical 3:4, no text. ' +
    'Macro view of layered frosted glass panels with brushed metal edges floating in a void, ' +
    'cool blue rim light along the edges, soft bokeh falloff, subject in the right half.',
  end: 'Closing slide background, 16:9, no text. ' +
    'Almost-dark abstract: soft blue gradient haze dissolving into black, one faint horizon line, ' +
    'no recognizable object, extremely low contrast, 85% empty.'
};

/**
 * 图片位定义：尺寸、比例、裁切、蒙版、兜底版式
 * textSide 决定渐变方向：left 表示文字在左，梯度从左向右衰减
 */
const IMAGE_SLOTS = {
  cover: {
    id: 'cover',
    layoutId: 'L02',
    role: 'cover',
    mode: 'background',
    rect: { x: 0, y: 0, w: 1280, h: 720 },
    ratio: '16:9',
    aspect: 16 / 9,
    gen: { w: 2560, h: 1440 },
    requestAspect: '16:9',
    objectPosition: '66% 42%',
    textSide: 'left',
    // 文字区 0–45% 保持 0.97 平台，随后衰减到主体区 0.10
    scrim: [[0.00, 0.97], [0.30, 0.94], [0.45, 0.86], [0.62, 0.58], [0.80, 0.24], [1.00, 0.10]],
    ink: 0.10,
    fallbackLayoutId: 'L01'
  },
  content: {
    id: 'content',
    layoutId: 'L09',
    role: 'content',
    mode: 'background',
    rect: { x: 0, y: 0, w: 1280, h: 720 },
    ratio: '16:9',
    aspect: 16 / 9,
    gen: { w: 2560, h: 1440 },
    requestAspect: '16:9',
    objectPosition: '70% 50%',
    textSide: 'left',
    scrim: [[0.00, 0.97], [0.30, 0.94], [0.45, 0.86], [0.62, 0.58], [0.80, 0.24], [1.00, 0.14]],
    ink: 0.10,
    fallbackLayoutId: 'L07'
  },
  section: {
    id: 'section',
    layoutId: 'L06',
    role: 'section',
    mode: 'sidebar',
    rect: { x: 768, y: 0, w: 512, h: 720 },
    ratio: '9:16',
    aspect: 512 / 720,
    gen: { w: 1440, h: 2026 },
    requestAspect: '9:16',
    objectPosition: '50% 35%',
    textSide: 'right',
    // 文字不在图上：仅左缘 80px 过渡带 + 统一 ink
    scrim: [[0.00, 0.95], [0.16, 0.55], [0.30, 0.10], [1.00, 0.00]],
    ink: 0.10,
    transition: 80,
    fallbackLayoutId: 'L05'
  },
  end: {
    id: 'end',
    layoutId: 'L12',
    role: 'end',
    mode: 'background',
    rect: { x: 0, y: 0, w: 1280, h: 720 },
    ratio: '16:9',
    aspect: 16 / 9,
    gen: { w: 2560, h: 1440 },
    requestAspect: '16:9',
    objectPosition: '50% 50%',
    textSide: 'left',
    // 结尾整体低可见度（16–22%）：均匀重蒙版
    scrim: [[0.00, 0.96], [0.45, 0.90], [1.00, 0.72]],
    ink: 0.45,
    fallbackLayoutId: null
  }
};

/**
 * 版式 id 反查图片位
 * @param {string} layoutId 版式 id
 * @returns {string} 图片位 id
 */
function slotIdForLayout(layoutId) {
  const key = String(layoutId || '');
  if (key === 'L02') return 'cover';
  if (key === 'L09') return 'content';
  if (key === 'L06') return 'section';
  if (key === 'L12') return 'end';
  return '';
}

/**
 * 夹取范围
 * @param {number} value 原值
 * @param {number} min 最小
 * @param {number} max 最大
 * @returns {number} 结果
 */
function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * 规划整稿图片位（只看角色与页序，不看模型版式）
 * 规则：封面必出；每 3 页 ≤1 张、不连续、数据页与目录页不出图；
 * 在满足间距的前提下优先凑满配额，并尽量覆盖 章节 / 内容 / 结尾 三种图片位。
 * @param {Array} items 大纲项 [{role, points}]
 * @returns {{slots:Array, pageCount:number, errors:string[]}} 计划
 */
function planImageSlots(items) {
  const list = Array.isArray(items) ? items : [];
  const errors = [];
  const total = list.length;
  const target = clampNumber(Math.round(total / 3), IMAGE_QUOTA_MIN, IMAGE_QUOTA_MAX);
  const gap = 3;
  const bitOf = { cover: 1, section: 2, content: 4, end: 8 };

  /**
   * 该页能否放图（排除目录与数据页）
   * @param {number} index 页下标
   * @returns {boolean} 是否可用
   */
  const usable = function (index) {
    const role = list[index] && list[index].role;
    return !!role && role !== 'data' && role !== 'agenda' && !!bitOf[role];
  };

  const coverAt = list.findIndex(function (item) { return item && item.role === 'cover'; });
  if (coverAt < 0) errors.push('缺少封面页，无法落实「封面必出图」');

  let best = { path: [], mask: 0, score: -Infinity };
  const roleBonus = { cover: 0, section: 3, content: 2, end: 8 };
  /**
   * 深度优先搜索满足间距的图片位组合
   * @param {number} from 起始下标
   * @param {Array} path 已选下标
   * @param {number} mask 角色位掩码
   */
  const walk = function (from, path, mask) {
    if (path.length) {
      const distinct = mask.toString(2).replace(/0/g, '').length;
      const mixed = path.reduce(function (sum, n) { return sum + (roleBonus[list[n].role] || 0); }, 0);
      const score = path.length * 100 + distinct * 12 + mixed -
        path.reduce(function (sum, n) { return sum + n; }, 0) * 0.01;
      if (score > best.score) best = { path: path.slice(), mask: mask, score: score };
    }
    if (path.length >= target) return;
    for (let i = from; i < total; i++) {
      if (!usable(i)) continue;
      if (!path.length && i !== coverAt) continue;
      const role = list[i].role;
      path.push(i);
      walk(i + gap, path, mask | bitOf[role]);
      path.pop();
    }
  };
  if (coverAt >= 0) walk(coverAt + gap, [coverAt], bitOf.cover);

  const picked = best.path.map(function (index) {
    return { index: index, slotId: list[index].role, role: list[index].role };
  });
  return { slots: picked, pageCount: total, errors: errors };
}

/**
 * 版式覆盖：图片位需要对应版式（封面 L01→L02、章节 L05→L06、内容 L07/L08→L09）
 * @param {Array} items 大纲项
 * @param {object} plan 图片计划
 * @returns {Array} [{index, layoutId, from, to}]
 */
function layoutOverrides(items, plan) {
  const list = Array.isArray(items) ? items : [];
  const slots = plan && Array.isArray(plan.slots) ? plan.slots : [];
  return slots.map(function (slot) {
    const definition = IMAGE_SLOTS[slot.slotId];
    const from = list[slot.index] && list[slot.index].layout ? String(list[slot.index].layout) : '';
    return {
      index: slot.index,
      slotId: slot.slotId,
      layoutId: definition.layoutId,
      from: from,
      to: definition.layoutId
    };
  }).filter(function (item) {
    return !item.from || item.from !== item.layoutId;
  });
}

/**
 * 校验图片配额（供 e2e 与运行期自检）
 * @param {object} plan 图片计划
 * @param {Array} items 大纲项
 * @returns {{ok:boolean, errors:string[], metrics:object}} 结果
 */
function validateImagePlan(plan, items) {
  const errors = [];
  const list = Array.isArray(items) ? items : [];
  const slots = plan && Array.isArray(plan.slots) ? plan.slots.slice() : [];
  const total = list.length;
  const target = clampNumber(Math.round(total / 3), IMAGE_QUOTA_MIN, IMAGE_QUOTA_MAX);
  if (slots.length < Math.min(IMAGE_QUOTA_MIN, target) || slots.length > IMAGE_QUOTA_MAX) {
    errors.push('图片张数 ' + slots.length + ' 超出配额 3–5');
  }
  if (total >= 3 && !slots.some(function (item) { return item.slotId === 'cover'; })) {
    errors.push('封面必出图');
  }
  slots.forEach(function (item, index) {
    const role = list[item.index] && list[item.index].role;
    if (role === 'data' || NO_IMAGE_LAYOUTS.indexOf(item.slotId) >= 0) {
      errors.push('第 ' + (item.index + 1) + ' 页是数据页，不能出图');
    }
    if (role === 'agenda') errors.push('目录页不出图');
    if (index > 0) {
      const gap = item.index - slots[index - 1].index;
      if (gap < 3) errors.push('第 ' + (item.index + 1) + ' 页与前一张间隔 ' + gap + ' 页，违反每 3 页 ≤1 张');
      if (gap === 1) errors.push('第 ' + (item.index + 1) + ' 页与前一页连续出图');
    }
  });
  const ratios = slots.map(function (item) {
    return item.index + 1;
  });
  return {
    ok: errors.length === 0,
    errors: errors,
    metrics: {
      count: slots.length,
      pages: ratios,
      target: target,
      quotaOk: slots.length >= 3 && slots.length <= 5
    }
  };
}

/**
 * 从页面文案里抽取主题意象词（只做气氛提示，不生成可读信息）
 * @param {object} item 大纲项
 * @returns {string} 意象提示
 */
function subjectHint(item) {
  const src = item && typeof item === 'object' ? item : {};
  const parts = [src.title, src.keyMessage]
    .concat(Array.isArray(src.points) ? src.points : [])
    .map(function (value) {
      return String(value == null ? '' : value)
        .replace(/[，。；、,.;:：""'']/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter(Boolean);
  const text = parts.join(' / ').slice(0, 80);
  if (!text) return '';
  return 'Symbolic subject hint (atmosphere only, never rendered as readable content): ' + text + '.';
}

/**
 * 生成图片提示词：页面意象 + 版位场景 + deck 级风格锁 + 负面清单
 * @param {object} task 页任务（含 title / keyMessage / points / role）
 * @param {string} slotId 图片位
 * @param {object} [deck] {topic, style, palette}
 * @param {object} [variant] {simple:boolean} 重生成时只保留光与材质
 * @returns {string} 提示词
 */
function buildImagePrompt(task, slotId, deck, variant) {
  const definition = IMAGE_SLOTS[slotId] || IMAGE_SLOTS.content;
  const info = deck && typeof deck === 'object' ? deck : {};
  const simple = !!(variant && variant.simple);
  const normalizedSlot = simple ? (slotId === 'cover' ? 'cover' : slotId) : slotId;
  const scene = SCENE_BY_SLOT[normalizedSlot] || SCENE_BY_SLOT.content;
  const side = definition.textSide === 'right' ? 'right' : 'left';
  const hint = simple ? '' : subjectHint(task);
  const palette = info.palette
    ? 'Deck palette: near-black ' + (info.palette.bg || '#0A0A0D') +
      ', graphite ' + (info.palette.surface || '#1B1B21') +
      ', single accent ' + (info.palette.accent || '#2F6BFF') + '.'
    : '';
  const style = simple
    ? 'STYLE LOCK — "Dark Editorial": cinematic low-key photography, near-black environment (#0A0A0D), ' +
      'one restrained cobalt accent (#2F6BFF), single cool key light at 5600K, soft volumetric haze, ' +
      'fine 35mm film grain, matte finish, large continuous negative space on the ' +
      (side === 'right' ? 'LEFT 55-70' : 'RIGHT 55-70') + '%, subject in the ' +
      (side === 'right' ? 'LEFT' : 'RIGHT') + ' third, minimal composition.\n' + NEGATIVE_PROMPT_EN
    : styleLock(side);
  const topic = info.topic ? 'Deck topic (symbolic atmosphere only): ' + String(info.topic).slice(0, 40) + '.' : '';
  return [scene, hint, topic, palette, style].filter(Boolean).join('\n');
}

/**
 * sRGB 通道转线性亮度
 * @param {number} channel 0–255
 * @returns {number} 0–1
 */
function linearChannel(channel) {
  const c = clampNumber(Number(channel) / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * 十六进制颜色转相对亮度
 * @param {string} hex 颜色
 * @returns {number} 0–1
 */
function relativeLuminance(hex) {
  const value = String(hex || '').replace('#', '');
  const full = value.length === 3 ? value.split('').map(function (c) { return c + c; }).join('') : value;
  const rgb = [0, 2, 4].map(function (i) { return parseInt(full.slice(i, i + 2), 16) || 0; });
  return 0.2126 * linearChannel(rgb[0]) + 0.7152 * linearChannel(rgb[1]) + 0.0722 * linearChannel(rgb[2]);
}

/**
 * 两亮度对比度（WCAG）
 * @param {number} a 亮度 1
 * @param {number} b 亮度 2
 * @returns {number} 对比度
 */
function contrastRatio(a, b) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 按字号取对比度阈值：≥52px 按大文本 3:1，其余 4.5:1
 * @param {number} fontSize 字号
 * @returns {number} 阈值
 */
function contrastThreshold(fontSize) {
  return Number(fontSize) >= 52 ? 3 : 4.5;
}

/**
 * 取渐变在归一化位置的 alpha（线性插值）
 * @param {Array} stops [[pos, alpha]]
 * @param {number} t 0–1
 * @returns {number} alpha
 */
function scrimAlphaAt(stops, t) {
  const list = Array.isArray(stops) ? stops : [];
  if (!list.length) return 0;
  const x = clampNumber(Number(t) || 0, 0, 1);
  if (x <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (x <= list[i][0]) {
      const prev = list[i - 1];
      const span = Math.max(1e-6, list[i][0] - prev[0]);
      const k = (x - prev[0]) / span;
      return prev[1] + (list[i][1] - prev[1]) * k;
    }
  }
  return list[list.length - 1][1];
}

/**
 * 蒙版参数（含自适应加压）：alphaScale 越大越暗，上限 0.98 / ink 0.45
 * @param {object} slot 图片位
 * @param {number} alphaScale 加压系数 0–1
 * @returns {{stops:Array, ink:number}} 参数
 */
function maskParams(slot, alphaScale) {
  const definition = slot || IMAGE_SLOTS.content;
  // alphaScale=1 保持规范原值；>1 时向 0.98 抬升（上限 1.35）
  const lift = clampNumber(Number(alphaScale) == null ? 1 : Number(alphaScale), 1, 1.35) - 1;
  const stops = (definition.scrim || []).map(function (stop) {
    return [stop[0], Math.min(0.98, stop[1] + (0.98 - stop[1]) * lift * 2.2)];
  });
  const ink = Math.min(0.45, (definition.ink || 0) + lift * 0.5);
  return { stops: stops, ink: ink };
}

/**
 * 估算图片层运行数据
 * @param {number} count 张数
 * @returns {{count:number, cost:number, seconds:number}} 估算
 */
function estimateImageRun(count) {
  const n = Math.max(0, Math.trunc(Number(count) || 0));
  return { count: n, cost: Math.round(n * IMAGE_UNIT_COST * 100) / 100, seconds: n * IMAGE_UNIT_SECONDS };
}

export {
  IMAGE_UNIT_COST, IMAGE_UNIT_SECONDS, IMAGE_MAX_BYTES, IMAGE_QUOTA_MIN, IMAGE_QUOTA_MAX,
  NO_IMAGE_LAYOUTS, IMAGE_FORBIDDEN_TEXT, NEGATIVE_PROMPT_CN, NEGATIVE_PROMPT_EN,
  SCENE_BY_SLOT, IMAGE_SLOTS, styleLock, slotIdForLayout, planImageSlots, layoutOverrides,
  validateImagePlan, subjectHint, buildImagePrompt, relativeLuminance, contrastRatio,
  contrastThreshold, scrimAlphaAt, maskParams, estimateImageRun
};
