/* ============================================================
 * 版式族 L01–L12：锚点、槽位、选族规则
 * 模块：js/deck/skeletons.js（2.0-M2-1 重写，契约见 docs/SCHEMA-V2.md §7）
 *
 * 约束：
 * - 纯数据 + 纯函数：不依赖 DOM / state / localStorage；
 * - 坐标来自视觉规范 visual-spec v2.0 §7，单位 px，画布 1280×720，安全边距 64；
 * - 每个版式族声明 slots（id / box / kind / token），
 *   版式合成器只按 slots 落位，模型不再自由摆坐标；
 * - 选族满足 D9：同 layoutId ≤2 页，且不连续两页同族。
 * ============================================================ */

/** 画布尺寸与安全边距：与 core/constants.js、ai/design.js 保持一致 */
const CANVAS_W = 1280;
const CANVAS_H = 720;
const MARGIN = 64;

/** 页脚基准：右下页码 / 左下出血页页码 */
const PAGE_NUMBER_RIGHT = { x: CANVAS_W - MARGIN - 60, y: 664, w: 60, h: 20 };
const PAGE_NUMBER_LEFT = { x: MARGIN, y: 652, w: 60, h: 20 };

/**
 * 矩形简写
 * @param {number} x 左
 * @param {number} y 上
 * @param {number} w 宽
 * @param {number} h 高
 * @returns {{x:number,y:number,w:number,h:number}} 矩形
 */
function box(x, y, w, h) {
  return { x: x, y: y, w: w, h: h };
}

/**
 * 槽位简写
 * @param {string} id 槽位 id
 * @param {object} rect 矩形
 * @param {string} kind text | media | deco | card
 * @param {string} [token] 字号 token
 * @returns {object} 槽位
 */
function slot(id, rect, kind, token) {
  return { id: id, box: rect, kind: kind || 'text', token: token || null };
}

/**
 * 组装一个版式族
 * @param {object} def 定义
 * @returns {object} 版式族（兼容旧骨架字段 title/subtitle/body/media/pageNumber）
 */
function makeLayout(def) {
  const pageNumberSide = def.pageNumberSide || 'right';
  const pageNumber = pageNumberSide === 'none' ? null
    : (pageNumberSide === 'left' ? PAGE_NUMBER_LEFT : PAGE_NUMBER_RIGHT);
  return {
    id: def.layoutId,
    layoutId: def.layoutId,
    role: def.role,
    name: def.name,
    margin: MARGIN,
    canvas: { width: CANVAS_W, height: CANVAS_H },
    title: def.title,
    subtitle: def.subtitle || null,
    body: def.body || def.title,
    media: def.media || null,
    pageNumber: pageNumber,
    pageNumberSide: pageNumberSide,
    mediaBleed: !!def.mediaBleed,
    slots: def.slots || [],
    minUnits: def.minUnits == null ? 3 : def.minUnits,
    maxElements: def.maxElements == null ? 20 : def.maxElements,
    charMin: def.charMin == null ? 100 : def.charMin,
    composition: def.composition || ''
  };
}

/** 12 个版式族；角色配额 cover 2 / agenda 2 / section 2 / content 3 / data 2 / end 1 */
const SKELETONS = [
  // L01 封面·左对齐巨标题
  makeLayout({
    layoutId: 'L01', role: 'cover', name: '封面·左对齐巨标题', composition: '96px 两行标题压左，右侧一根竖线收边',
    pageNumberSide: 'none',
    title: box(96, 232, 940, 208),
    subtitle: box(96, 486, 900, 39),
    body: box(96, 592, 1088, 48),
    minUnits: 3, maxElements: 12, charMin: 28,
    slots: [
      slot('brand', box(96, 64, 360, 20), 'text', 'micro'),
      slot('metaTop', box(900, 64, 284, 20), 'text', 'micro'),
      slot('accentBar', box(96, 204, 48, 2), 'deco'),
      slot('title', box(96, 232, 940, 208), 'text', 'display'),
      slot('subtitle', box(96, 486, 900, 39), 'text', 'subtitle'),
      slot('rule', box(96, 592, 1088, 1), 'deco'),
      slot('meta', box(96, 612, 1088, 20), 'text', 'caption'),
      slot('motifLine', box(1096, 96, 1, 528), 'deco'),
      slot('motifSquare', box(1092, 92, 8, 8), 'deco')
    ]
  }),

  // L02 封面·右图出血
  makeLayout({
    layoutId: 'L02', role: 'cover', name: '封面·右图出血', composition: '左文右图，图满高出血',
    pageNumberSide: 'none', mediaBleed: true,
    title: box(64, 220, 520, 200),
    subtitle: box(64, 452, 480, 78),
    body: box(64, 576, 480, 44),
    media: box(664, 0, 616, 720),
    minUnits: 3, maxElements: 12, charMin: 28,
    slots: [
      slot('brand', box(64, 64, 360, 20), 'text', 'micro'),
      slot('accentBar', box(64, 188, 2, 64), 'deco'),
      slot('title', box(64, 220, 520, 200), 'text', 'display'),
      slot('subtitle', box(64, 452, 480, 78), 'text', 'subtitle'),
      slot('meta', box(64, 576, 480, 44), 'text', 'caption'),
      slot('media', box(664, 0, 616, 720), 'media')
    ]
  }),

  // L03 目录·纵向编号列表
  makeLayout({
    layoutId: 'L03', role: 'agenda', name: '目录·纵向编号列表', composition: '左侧 4–6 行编号列表，右侧衬底数字',
    title: box(64, 92, 420, 124),
    body: box(64, 260, 520, 340),
    media: box(704, 176, 512, 448),
    minUnits: 4, maxElements: 22, charMin: 90,
    slots: [
      slot('eyebrow', box(64, 64, 400, 16), 'text', 'micro'),
      slot('title', box(64, 92, 420, 124), 'text', 'title'),
      slot('list', box(64, 260, 520, 340), 'text', 'subtitle'),
      slot('ghost', box(712, 180, 300, 240), 'deco'),
      slot('divider', box(656, 260, 1, 304), 'deco')
    ]
  }),

  // L04 目录·2×2 说明卡
  makeLayout({
    layoutId: 'L04', role: 'agenda', name: '目录·2×2 说明卡', composition: '四张说明卡，一张高亮',
    title: box(64, 92, 700, 62),
    body: box(64, 216, 1152, 348),
    minUnits: 4, maxElements: 20, charMin: 90,
    slots: [
      slot('eyebrow', box(64, 64, 400, 16), 'text', 'micro'),
      slot('title', box(64, 92, 700, 62), 'text', 'title'),
      slot('accentBar', box(64, 172, 48, 2), 'deco'),
      slot('cardA', box(64, 216, 564, 164), 'card'),
      slot('cardB', box(652, 216, 564, 164), 'card'),
      slot('cardC', box(64, 400, 564, 164), 'card'),
      slot('cardD', box(652, 400, 564, 164), 'card')
    ]
  }),

  // L05 章节·超大数字
  makeLayout({
    layoutId: 'L05', role: 'section', name: '章节·超大数字', composition: '衬底数字 + 72px 标题',
    title: box(64, 384, 860, 82),
    subtitle: box(64, 494, 720, 78),
    body: box(64, 592, 700, 20),
    minUnits: 1, maxElements: 10, charMin: 36,
    slots: [
      slot('eyebrow', box(64, 92, 400, 16), 'text', 'micro'),
      slot('accentMark', box(64, 99, 24, 2), 'deco'),
      slot('ghost', box(48, 126, 420, 240), 'deco'),
      slot('title', box(64, 384, 860, 82), 'text', 'section'),
      slot('subtitle', box(64, 494, 720, 78), 'text', 'subtitle'),
      slot('facts', box(64, 592, 700, 20), 'text', 'caption'),
      slot('divider', box(1024, 96, 1, 528), 'deco'),
      slot('sideNote', box(900, 596, 316, 40), 'text', 'caption')
    ]
  }),

  // L06 章节·陈述 + 侧栏
  makeLayout({
    layoutId: 'L06', role: 'section', name: '章节·陈述 + 侧栏', composition: '左侧主张，右侧 40% 侧栏',
    pageNumberSide: 'left',
    title: box(64, 152, 660, 192),
    subtitle: null,
    body: box(64, 404, 660, 200),
    media: box(768, 0, 512, 720),
    minUnits: 1, maxElements: 14, charMin: 36,
    slots: [
      slot('eyebrow', box(64, 96, 400, 16), 'text', 'micro'),
      slot('title', box(64, 152, 660, 192), 'text', 'title'),
      slot('divider', box(64, 384, 660, 1), 'deco'),
      slot('items', box(64, 404, 660, 200), 'text', 'body'),
      slot('sidebar', box(768, 0, 512, 720), 'media'),
      slot('sidebarLine', box(768, 0, 1, 720), 'deco'),
      slot('ghost', box(800, 96, 300, 240), 'deco'),
      slot('accentBar', box(800, 540, 48, 2), 'deco'),
      slot('sideNote', box(800, 568, 300, 40), 'text', 'caption')
    ]
  }),

  // L07 内容·主张 + 三栏支撑
  makeLayout({
    layoutId: 'L07', role: 'content', name: '内容·主张 + 三栏支撑', composition: '52px 双行主张 + 三栏证据',
    title: box(64, 120, 1080, 140),
    subtitle: null,
    body: box(64, 378, 1152, 214),
    minUnits: 3, maxElements: 20, charMin: 120,
    slots: [
      slot('eyebrow', box(64, 64, 500, 16), 'text', 'micro'),
      slot('title', box(64, 120, 1080, 140), 'text', 'title'),
      slot('divider', box(64, 340, 1152, 1), 'deco'),
      slot('colA', box(64, 378, 344, 214), 'text'),
      slot('colB', box(456, 378, 344, 214), 'text'),
      slot('colC', box(848, 378, 344, 214), 'text'),
      slot('colD', box(64, 378, 1152, 214), 'text'),
      slot('bottomRule', box(64, 592, 1152, 1), 'deco'),
      slot('source', box(64, 612, 700, 20), 'text', 'caption')
    ]
  }),

  // L08 内容·编辑双栏
  makeLayout({
    layoutId: 'L08', role: 'content', name: '内容·编辑双栏', composition: '左窄栏标题 + 右宽栏多段',
    title: box(64, 124, 360, 190),
    subtitle: null,
    body: box(480, 96, 736, 528),
    minUnits: 3, maxElements: 14, charMin: 120,
    slots: [
      slot('eyebrow', box(64, 96, 300, 16), 'text', 'micro'),
      slot('accentBar', box(52, 124, 2, 64), 'deco'),
      slot('title', box(64, 124, 360, 190), 'text', 'title'),
      slot('meta', box(64, 560, 340, 60), 'text', 'caption'),
      slot('divider', box(448, 96, 1, 528), 'deco'),
      slot('blockA', box(480, 96, 736, 160), 'text'),
      slot('blockB', box(480, 290, 736, 160), 'text'),
      slot('blockC', box(480, 484, 736, 140), 'text'),
      slot('ruleA', box(480, 266, 736, 1), 'deco'),
      slot('ruleB', box(480, 460, 736, 1), 'deco')
    ]
  }),

  // L09 内容·右图出血（无图时用数据图形）
  makeLayout({
    layoutId: 'L09', role: 'content', name: '内容·右图出血', composition: '左文 560，右图满高 544（无图改数据图形）',
    pageNumberSide: 'left', mediaBleed: true,
    title: box(64, 160, 560, 150),
    subtitle: box(64, 346, 520, 78),
    body: box(64, 456, 560, 122),
    media: box(736, 0, 544, 720),
    minUnits: 2, maxElements: 14, charMin: 100,
    slots: [
      slot('eyebrow', box(64, 112, 400, 16), 'text', 'micro'),
      slot('accentBar', box(64, 132, 48, 2), 'deco'),
      slot('title', box(64, 160, 560, 150), 'text', 'title'),
      slot('subtitle', box(64, 346, 520, 78), 'text', 'subtitle'),
      slot('evidence', box(64, 456, 560, 122), 'text'),
      slot('media', box(736, 0, 544, 720), 'media')
    ]
  }),

  // L10 数据·单指标主视觉
  makeLayout({
    layoutId: 'L10', role: 'data', name: '数据·单指标主视觉', composition: '176px 主数字 + 3 个支撑指标',
    title: box(64, 92, 1000, 62),
    subtitle: null,
    body: box(64, 214, 1152, 330),
    minUnits: 3, maxElements: 18, charMin: 60,
    slots: [
      slot('eyebrow', box(64, 64, 500, 16), 'text', 'micro'),
      slot('title', box(64, 92, 1000, 62), 'text', 'title'),
      slot('hero', box(58, 214, 560, 176), 'text', 'numeral'),
      slot('accentBar', box(64, 404, 96, 2), 'deco'),
      slot('heroLabel', box(64, 424, 480, 35), 'text', 'subtitle'),
      slot('heroNote', box(64, 470, 480, 20), 'text', 'caption'),
      slot('divider', box(600, 214, 1, 308), 'deco'),
      slot('metricA', box(648, 214, 520, 84), 'text'),
      slot('metricB', box(648, 330, 520, 84), 'text'),
      slot('metricC', box(648, 446, 520, 84), 'text'),
      slot('conclusionBar', box(64, 588, 2, 22), 'deco'),
      slot('conclusion', box(80, 586, 1120, 24), 'text', 'body')
    ]
  }),

  // L11 数据·图表 + 结论
  makeLayout({
    layoutId: 'L11', role: 'data', name: '数据·图表 + 结论', composition: '左图右三条结论',
    title: box(64, 92, 620, 125),
    subtitle: null,
    body: box(64, 300, 480, 240),
    media: box(64, 300, 480, 240),
    minUnits: 3, maxElements: 24, charMin: 60,
    slots: [
      slot('eyebrow', box(64, 64, 500, 16), 'text', 'micro'),
      slot('title', box(64, 92, 620, 125), 'text', 'title'),
      slot('chartTitle', box(64, 248, 400, 18), 'text', 'caption'),
      slot('chart', box(64, 300, 480, 240), 'media'),
      slot('divider', box(664, 212, 1, 404), 'deco'),
      slot('conclusionA', box(704, 212, 512, 110), 'text'),
      slot('conclusionB', box(704, 356, 512, 110), 'text'),
      slot('conclusionC', box(704, 500, 512, 110), 'text'),
      slot('source', box(704, 606, 512, 16), 'text', 'micro')
    ]
  }),

  // L12 结尾·联络栏
  makeLayout({
    layoutId: 'L12', role: 'end', name: '结尾·联络栏', composition: '左致谢，右三条联系方式',
    pageNumberSide: 'none',
    title: box(64, 200, 760, 166),
    subtitle: box(64, 392, 600, 39),
    body: box(64, 472, 600, 44),
    minUnits: 3, maxElements: 12, charMin: 24,
    slots: [
      slot('eyebrow', box(64, 64, 400, 16), 'text', 'micro'),
      slot('title', box(64, 200, 760, 166), 'text', 'section'),
      slot('subtitle', box(64, 392, 600, 39), 'text', 'subtitle'),
      slot('accentBar', box(64, 472, 96, 2), 'deco'),
      slot('contactA', box(760, 196, 456, 104), 'text'),
      slot('contactB', box(760, 320, 456, 104), 'text'),
      slot('contactC', box(760, 444, 456, 104), 'text'),
      slot('bottomRule', box(64, 624, 1152, 1), 'deco'),
      slot('footer', box(64, 644, 1152, 16), 'text', 'micro')
    ]
  })
];

/** 角色 → 版式族列表 */
const LAYOUT_INDEX = SKELETONS.reduce(function (map, item) {
  if (!map[item.role]) map[item.role] = [];
  map[item.role].push(item);
  return map;
}, Object.create(null));

/** 角色 → 首选版式顺序（内容页按内容形态再调整） */
const ROLE_PREFERENCE = {
  cover: ['L01', 'L02'],
  agenda: ['L03', 'L04'],
  section: ['L05', 'L06'],
  content: ['L07', 'L08', 'L09'],
  data: ['L10', 'L11'],
  end: ['L12']
};

/**
 * 列出全部版式族
 * @returns {Array} 版式族列表
 */
function listSkeletons() {
  return SKELETONS.slice();
}

/**
 * 取某角色的版式族
 * @param {string} role 页角色
 * @returns {Array} 版式族列表
 */
function skeletonsForRole(role) {
  return (LAYOUT_INDEX[String(role || '')] || LAYOUT_INDEX.content).slice();
}

/**
 * 按 id / layoutId 取版式族
 * @param {string} id 版式 id
 * @returns {object|null} 版式族
 */
function getSkeleton(id) {
  const key = String(id || '');
  return SKELETONS.find(function (item) { return item.id === key || item.layoutId === key; }) || null;
}

/**
 * 按角色与种子确定性选取一套版式族（单页 / 兼容入口）
 * @param {string} role 页角色
 * @param {number|string} seed 种子（页码、大纲 id 等）
 * @returns {object} 版式族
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
 * 按内容形态给内容页排首选顺序
 * @param {object} item 大纲项
 * @returns {string[]} 首选 layoutId 顺序
 */
function contentPreference(item) {
  const points = item && Array.isArray(item.points) ? item.points : [];
  const hasMedia = !!(item && (item.media || item.image));
  const longForm = points.length >= 4;
  if (hasMedia) return ['L09', 'L07', 'L08'];
  if (longForm) return ['L08', 'L07', 'L09'];
  return ['L07', 'L08', 'L09'];
}

/**
 * 整稿选族：尊重大纲给出的 layout，但保证同族 ≤2 且不连续
 * @param {Array} items 大纲项 [{role, layout, points}]
 * @returns {Array} 与 items 等长的版式族
 */
function assignLayouts(items) {
  const list = Array.isArray(items) ? items : [];
  const counts = Object.create(null);
  const roleTotals = Object.create(null);
  list.forEach(function (item) {
    const role = item && item.role ? item.role : 'content';
    roleTotals[role] = (roleTotals[role] || 0) + 1;
  });
  // 12 页时同族 ≤2；内容页多于 6 时按 ceil(n/3) 放宽，避免长稿无族可选
  const capFor = function (role) {
    return role === 'content'
      ? Math.max(2, Math.ceil((roleTotals.content || 0) / 3))
      : 2;
  };
  let prev = '';
  return list.map(function (item) {
    const role = item && item.role ? item.role : 'content';
    const candidates = skeletonsForRole(role);
    const preference = role === 'content'
      ? contentPreference(item)
      : (ROLE_PREFERENCE[role] || candidates.map(function (l) { return l.layoutId; }));
    const requested = item && item.layout ? String(item.layout) : '';
    const rank = function (layout) {
      const at = preference.indexOf(layout.layoutId);
      return at < 0 ? preference.length : at;
    };
    const cap = capFor(role);
    const usable = candidates.filter(function (layout) {
      return (counts[layout.layoutId] || 0) < cap;
    });
    const pool = usable.length ? usable : candidates.slice();
    // 优先请求的版式，其次按「用得少 + 内容形态偏好」排序
    let pick = pool.filter(function (layout) {
      return layout.layoutId === requested && layout.layoutId !== prev;
    })[0];
    if (!pick) {
      const sorted = pool.slice().sort(function (a, b) {
        const gap = (counts[a.layoutId] || 0) - (counts[b.layoutId] || 0);
        return gap || rank(a) - rank(b);
      });
      pick = sorted.filter(function (layout) { return layout.layoutId !== prev; })[0] || sorted[0];
    }
    counts[pick.layoutId] = (counts[pick.layoutId] || 0) + 1;
    prev = pick.layoutId;
    return pick;
  });
}

export {
  CANVAS_W, CANVAS_H, MARGIN, SKELETONS, ROLE_PREFERENCE,
  listSkeletons, skeletonsForRole, pickSkeleton, getSkeleton, assignLayouts
};
