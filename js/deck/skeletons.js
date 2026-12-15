/* ============================================================
 * 页角色骨架：6 类角色 × 2 套，只定义锚点与安全区
 * 模块：js/deck/skeletons.js（2.0-M1 新增，契约见 docs/SCHEMA-V2.md §7）
 *
 * 约束（AC-M1-05）：
 * - 纯数据 + 纯函数：不依赖 DOM / state / localStorage；
 * - 骨架只锁标题锚点、正文区、图区、页码区与留白，不锁内容排布；
 * - 同一角色 + 同一骨架的标题锚点必须完全一致。
 * ============================================================ */

/** 画布尺寸与安全边距：与 core/constants.js、ai/design.js 保持一致 */
const CANVAS_W = 1280;
const CANVAS_H = 720;
const MARGIN = 64;

/**
 * 生成一套骨架；center 为 true 时标题居中
 * @param {string} role 页角色
 * @param {string} variant 变体标识
 * @param {object} anchors 锚点
 * @returns {object} 骨架
 */
function makeSkeleton(role, variant, anchors) {
  const pageNumber = anchors.pageNumber || { x: CANVAS_W - MARGIN - 60, y: CANVAS_H - MARGIN - 24, w: 60, h: 24 };
  return {
    id: role + '-' + variant,
    role: role,
    name: anchors.name || variant,
    margin: MARGIN,
    canvas: { width: CANVAS_W, height: CANVAS_H },
    title: anchors.title,
    subtitle: anchors.subtitle || null,
    body: anchors.body,
    media: anchors.media || null,
    pageNumber: pageNumber
  };
}

/** 6 类角色 × 2 套骨架；坐标全部落在 64px 安全边距内 */
const SKELETONS = [
  // cover：封面
  makeSkeleton('cover', 'center', {
    name: '居中大标题',
    title: { x: 160, y: 248, w: 960, h: 120 },
    subtitle: { x: 260, y: 388, w: 760, h: 56 },
    body: { x: 260, y: 470, w: 760, h: 120 },
    media: null
  }),
  makeSkeleton('cover', 'split', {
    name: '左文右图',
    title: { x: MARGIN, y: 220, w: 620, h: 140 },
    subtitle: { x: MARGIN, y: 380, w: 620, h: 56 },
    body: { x: MARGIN, y: 456, w: 560, h: 140 },
    media: { x: 720, y: 120, w: 496, h: 480 }
  }),

  // agenda：目录
  makeSkeleton('agenda', 'list', {
    name: '左侧列表',
    title: { x: MARGIN, y: 64, w: 640, h: 72 },
    subtitle: null,
    body: { x: MARGIN, y: 176, w: 640, h: 420 },
    media: { x: 760, y: 176, w: 456, h: 420 }
  }),
  makeSkeleton('agenda', 'columns', {
    name: '双栏目录',
    title: { x: MARGIN, y: 64, w: 900, h: 72 },
    subtitle: null,
    body: { x: MARGIN, y: 180, w: 1152, h: 420 },
    media: null
  }),

  // section：章节过渡
  makeSkeleton('section', 'center', {
    name: '居中章节号',
    title: { x: 140, y: 272, w: 1000, h: 120 },
    subtitle: { x: 140, y: 412, w: 1000, h: 48 },
    body: { x: 140, y: 480, w: 1000, h: 80 },
    media: null
  }),
  makeSkeleton('section', 'side', {
    name: '左侧章节号',
    title: { x: MARGIN, y: 248, w: 720, h: 120 },
    subtitle: { x: MARGIN, y: 392, w: 720, h: 48 },
    body: { x: MARGIN, y: 460, w: 620, h: 120 },
    media: { x: 840, y: 96, w: 376, h: 528 }
  }),

  // content：正文
  makeSkeleton('content', 'standard', {
    name: '标准正文',
    title: { x: MARGIN, y: 72, w: 1152, h: 80 },
    subtitle: { x: MARGIN, y: 160, w: 900, h: 40 },
    body: { x: MARGIN, y: 224, w: 1152, h: 380 },
    media: null
  }),
  makeSkeleton('content', 'media-right', {
    name: '左文右图',
    title: { x: MARGIN, y: 72, w: 760, h: 80 },
    subtitle: { x: MARGIN, y: 160, w: 640, h: 40 },
    body: { x: MARGIN, y: 224, w: 600, h: 380 },
    media: { x: 728, y: 160, w: 488, h: 432 }
  }),

  // data：数据页
  makeSkeleton('data', 'metrics', {
    name: '指标卡',
    title: { x: MARGIN, y: 64, w: 900, h: 76 },
    subtitle: { x: MARGIN, y: 150, w: 900, h: 36 },
    body: { x: MARGIN, y: 216, w: 1152, h: 380 },
    media: { x: MARGIN, y: 216, w: 1152, h: 380 }
  }),
  makeSkeleton('data', 'chart-left', {
    name: '左图右数据',
    title: { x: MARGIN, y: 64, w: 800, h: 76 },
    subtitle: null,
    body: { x: 720, y: 168, w: 496, h: 432 },
    media: { x: MARGIN, y: 168, w: 608, h: 432 }
  }),

  // end：结尾
  makeSkeleton('end', 'center', {
    name: '居中致谢',
    title: { x: 180, y: 272, w: 920, h: 110 },
    subtitle: { x: 280, y: 400, w: 720, h: 48 },
    body: { x: 280, y: 470, w: 720, h: 100 },
    media: null
  }),
  makeSkeleton('end', 'contact', {
    name: '致谢与联系',
    title: { x: MARGIN, y: 200, w: 760, h: 110 },
    subtitle: { x: MARGIN, y: 336, w: 760, h: 48 },
    body: { x: MARGIN, y: 404, w: 620, h: 180 },
    media: { x: 800, y: 160, w: 416, h: 400 }
  })
];

/** 角色 → 骨架列表 */
const SKELETON_INDEX = SKELETONS.reduce(function (map, item) {
  if (!map[item.role]) map[item.role] = [];
  map[item.role].push(item);
  return map;
}, Object.create(null));

/**
 * 列出全部骨架
 * @returns {Array} 骨架列表
 */
function listSkeletons() {
  return SKELETONS.slice();
}

/**
 * 取某角色的骨架列表
 * @param {string} role 页角色
 * @returns {Array} 骨架列表
 */
function skeletonsForRole(role) {
  return (SKELETON_INDEX[String(role || '')] || SKELETON_INDEX.content).slice();
}

/**
 * 按角色与种子确定性选取一套骨架
 * @param {string} role 页角色
 * @param {number|string} seed 种子（页码、大纲 id 等）
 * @returns {object} 骨架
 */
function pickSkeleton(role, seed) {
  const list = skeletonsForRole(role);
  const raw = typeof seed === 'number' ? seed : String(seed == null ? 0 : seed);
  let hash = 0;
  if (typeof raw === 'number') {
    hash = Math.abs(Math.trunc(raw));
  } else {
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) % 100000;
  }
  return list[hash % list.length];
}

/**
 * 按 id 取骨架
 * @param {string} id 骨架 id
 * @returns {object|null} 骨架
 */
function getSkeleton(id) {
  return SKELETONS.find(function (item) { return item.id === id; }) || null;
}

export { CANVAS_W, CANVAS_H, MARGIN, SKELETONS, listSkeletons, skeletonsForRole, pickSkeleton, getSkeleton };
