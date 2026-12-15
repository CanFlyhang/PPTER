/* ============================================================
 * 版式合成器：按 L01–L12 的槽位把文案落成可编辑元素
 * 模块：js/deck/layout-compose.js（2.0-M2-1 新增）
 *
 * 约束：
 * - 纯函数：只接收 layout / theme / copy，不读 DOM、不读 state；
 * - 坐标与字号全部来自 skeletons.js + themes.js 的令牌，模型不再自由摆坐标；
 * - 装饰只用三种图元：1px 发丝线、2px 强调条、超大衬底数字（6% 白）；
 * - 输出元素带完整字段，可直接进入 schema 校验与渲染。
 * ============================================================ */
import { CANVAS_W, CANVAS_H, MARGIN } from './skeletons.js';
import { typeSpec } from './themes.js';

/** 发丝线 / 强调条 / 表面用色 */
function paletteOf(theme) {
  const palette = theme && theme.palette ? theme.palette : {};
  const neutrals = Array.isArray(palette.neutrals) ? palette.neutrals : [];
  return {
    t1: palette.primary || '#fafafa',
    t2: palette.secondary || '#a1a1aa',
    t3: neutrals[4] || '#7c7c89',
    accent: palette.accent || '#2f6bff',
    bg: neutrals[0] || '#0a0a0d',
    surface1: neutrals[1] || '#121216',
    surface2: neutrals[2] || '#17171d',
    surface3: neutrals[3] || '#232329',
    cardStroke: '#232329',
    hairline: '#ffffff',
    hairlineStrong: '#ffffff'
  };
}

/**
 * 估算单个字符的宽度（em）
 * @param {string} ch 字符
 * @returns {number} 宽度
 */
function charEm(ch) {
  if (/\s/.test(ch)) return 0.32;
  if (/[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\u3000-\u303f]/.test(ch)) return 1;
  if (/[A-Za-z0-9%@×+\-]/.test(ch)) return 0.56;
  return 0.5;
}

/**
 * 估算文本占用的行数
 * @param {string} text 文本
 * @param {number} size 字号
 * @param {number} width 文本框宽
 * @returns {number} 行数
 */
function wrapLines(text, size, width) {
  const paragraphs = String(text == null ? '' : text).split('\n');
  // 0.94：给字距、标点与字体实际宽度留余量，避免估算行数偏少导致 DOM 溢出
  const perLine = Math.max(1, (width / Math.max(1, size)) * 0.94);
  let total = 0;
  paragraphs.forEach(function (line) {
    let used = 0;
    let rows = 1;
    for (let i = 0; i < line.length; i++) {
      const w = charEm(line[i]);
      if (used + w > perLine && used > 0) {
        rows += 1;
        used = 0;
      }
      used += w;
    }
    total += rows;
  });
  return Math.max(1, total);
}

/**
 * 按行数截断，保留省略号
 * @param {string} text 文本
 * @param {number} size 字号
 * @param {number} width 宽度
 * @param {number} maxLines 最大行数
 * @returns {string} 截断后的文本
 */
function truncateToLines(text, size, width, maxLines) {
  const perLine = Math.max(1, (width / Math.max(1, size)) * 0.94);
  const budget = Math.max(1, perLine * maxLines - 1);
  let out = '';
  let used = 0;
  const source = String(text == null ? '' : text);
  for (let i = 0; i < source.length; i++) {
    const w = charEm(source[i]);
    if (used + w > budget) break;
    out += source[i];
    used += w;
  }
  return out.replace(/[，。；、,.;\s]+$/, '') + '…';
}

/**
 * 生成文本元素并按框高约束行数与溢出
 * @param {string} id 元素 id
 * @param {string} value 文本
 * @param {object} rect 目标框
 * @param {string} token 字号 token
 * @param {object} theme 主题
 * @param {object} colors 颜色表
 * @param {object} [opts] color / weight / align / valign / opacity / lineHeight
 * @returns {object} 文本元素
 */
function makeText(id, value, rect, token, theme, colors, opts) {
  const opt = opts || {};
  const spec = typeSpec(theme, token);
  const lineHeight = opt.lineHeight == null ? spec.lineHeight : opt.lineHeight;
  const width = Math.max(24, rect.w - 2);
  let content = String(value == null ? '' : value).trim();
  let lines = wrapLines(content, spec.size, width);
  const maxLines = Math.max(1, Math.floor((rect.h + 4) / (spec.size * lineHeight)));
  if (lines > maxLines) {
    content = truncateToLines(content, spec.size, width, maxLines);
    lines = wrapLines(content, spec.size, width);
  }
  const needed = Math.ceil(lines * spec.size * lineHeight) + 2;
  // 数字层与大字标题的 line-height 接近 1，字体上下沿会多出几像素，需要留安全量
  const safety = lineHeight < 1.3 ? Math.ceil(spec.size * 0.06) + 2 : 0;
  const boxH = Math.max(Math.ceil(spec.size * lineHeight) + 2 + safety, Math.min(needed + safety, rect.h + 12));
  return {
    id: id,
    type: 'text',
    text: content,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: boxH,
    rotation: 0,
    fontSize: spec.size,
    fontFamily: theme.fontFamily,
    fontWeight: opt.weight || spec.weight,
    italic: false,
    underline: false,
    color: colors[opt.color || 't1'],
    align: opt.align || 'left',
    valign: opt.valign || 'top',
    lineHeight: lineHeight,
    letterSpacing: Math.round(spec.tracking * spec.size * 10) / 10,
    opacity: opt.opacity == null ? 1 : opt.opacity
  };
}

/**
 * 形状元素
 * @param {string} id 元素 id
 * @param {object} rect 位置
 * @param {object} style fill / fillOpacity / stroke / strokeWidth / strokeOpacity / radius / shape
 * @returns {object} 形状元素
 */
function makeShape(id, rect, style) {
  const s = style || {};
  return {
    id: id,
    type: 'shape',
    shape: s.shape || 'rect',
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    rotation: 0,
    fill: s.fill || '#ffffff',
    fillOpacity: s.fillOpacity == null ? 1 : s.fillOpacity,
    stroke: s.stroke || s.fill || '#ffffff',
    strokeWidth: s.strokeWidth == null ? 0 : s.strokeWidth,
    strokeOpacity: s.strokeOpacity == null ? 1 : s.strokeOpacity,
    radius: s.radius == null ? 0 : s.radius,
    opacity: s.opacity == null ? 1 : s.opacity
  };
}

/**
 * 1px 发丝线（8% / 16% 白）
 * @param {string} id 元素 id
 * @param {object} rect 位置
 * @param {boolean} strong 是否强线
 * @returns {object} 形状元素
 */
function hairline(id, rect, strong) {
  return makeShape(id, rect, {
    fill: '#ffffff',
    fillOpacity: strong ? 0.16 : 0.08,
    strokeWidth: 0
  });
}

/**
 * 2px 强调条
 * @param {string} id 元素 id
 * @param {object} rect 位置
 * @param {object} colors 颜色表
 * @returns {object} 形状元素
 */
function accentBar(id, rect, colors) {
  return makeShape(id, rect, { fill: colors.accent, fillOpacity: 1, strokeWidth: 0 });
}

/**
 * 表面块（同色系微差 + 1px 描边，不用阴影）
 * @param {string} id 元素 id
 * @param {object} rect 位置
 * @param {object} colors 颜色表
 * @param {object} [opts] fill / stroke / radius
 * @returns {object} 形状元素
 */
function surface(id, rect, colors, opts) {
  const opt = opts || {};
  return makeShape(id, rect, {
    fill: opt.fill || colors.surface1,
    fillOpacity: 1,
    stroke: opt.stroke || colors.cardStroke,
    strokeWidth: opt.strokeWidth == null ? 1 : opt.strokeWidth,
    strokeOpacity: opt.strokeOpacity == null ? 1 : opt.strokeOpacity,
    radius: opt.radius == null ? 8 : opt.radius
  });
}

/**
 * 版式文案兜底：保证任何字段缺失时也能成页
 * @param {object} copy 原始文案
 * @param {object} layout 版式族
 * @returns {object} 补齐后的文案
 */
function normalizeCopy(copy, layout) {
  const src = copy && typeof copy === 'object' ? copy : {};
  const out = Object.assign({}, src);
  out.eyebrow = src.eyebrow || '';
  out.title = src.title || '未命名页面';
  out.subtitle = src.subtitle || '';
  out.claim = src.claim || src.title || '';
  out.units = Array.isArray(src.units) ? src.units.slice(0, 4) : [];
  while (out.units.length < Math.min(4, layout.minUnits || 3)) {
    out.units.push({ label: '关键要点', evidence: out.subtitle || out.claim || out.title });
  }
  out.meta = Array.isArray(src.meta) ? src.meta.slice(0, 3) : [];
  out.facts = Array.isArray(src.facts) ? src.facts.slice(0, 3) : [];
  out.agenda = Array.isArray(src.agenda) ? src.agenda.slice(0, 6) : [];
  out.contacts = Array.isArray(src.contacts) ? src.contacts.slice(0, 3) : [];
  out.metrics = Array.isArray(src.metrics) ? src.metrics.slice(0, 3) : [];
  out.conclusions = Array.isArray(src.conclusions) ? src.conclusions.slice(0, 3) : [];
  out.chart = src.chart && typeof src.chart === 'object' ? src.chart : {};
  out.source = src.source || '';
  return out;
}

/**
 * 封面标题分两行：先按标点断，再按每行容量等分
 * @param {string} title 标题
 * @param {number} perLine 每行最大字数
 * @returns {string[]} 两行以内
 */
function coverTitleLines(title, perLine) {
  const raw = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (raw.length <= perLine) return [raw];
  const punct = raw.search(/[：:，,。；;」】）]/);
  if (punct > 0 && punct <= perLine) {
    const rest = raw.slice(punct + 1).trim();
    if (rest) return [raw.slice(0, punct + 1), rest];
  }
  const mid = Math.ceil(raw.length / 2);
  const spaces = [];
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] === ' ' && i <= perLine + 2) spaces.push(i);
  }
  if (spaces.length) {
    spaces.sort(function (a, b) { return Math.abs(a - mid) - Math.abs(b - mid); });
    const cut = spaces[0];
    const first = raw.slice(0, cut).trim();
    const second = raw.slice(cut + 1).trim();
    if (first && second && second.length <= perLine + 4) return [first, second];
  }
  // 没有标点与空格时按 55% 均分，避免贪心切出只剩 1–2 字的尾巴
  if (raw.length <= perLine * 2) {
    const cut = Math.min(perLine, Math.round(raw.length * 0.55));
    const first = raw.slice(0, cut).trim();
    const second = raw.slice(cut).trim();
    if (first && second) return [first, second];
  }
  const lines = [];
  for (let i = 0; i < raw.length && lines.length < 2; i += perLine) {
    lines.push(raw.slice(i, i + perLine));
  }
  return lines;
}

/** 封面：L01 左对齐巨标题 */
function composeL01(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  const brand = copy.brand || 'PPTER 2.0';
  const category = copy.category || copy.meta[0] || '演示文稿';
  els.push(makeShape('brandSquare', { x: 96, y: 70, w: 8, h: 8 }, { fill: colors.accent }));
  els.push(makeText('brand', brand, { x: 112, y: 64, w: 140, h: 18 }, 'micro', theme, colors, { color: 't2' }));
  els.push(makeShape('brandDivider', { x: 258, y: 69, w: 1, h: 12 }, { fill: '#ffffff', fillOpacity: 0.16 }));
  els.push(makeText('brandCategory', category, { x: 270, y: 64, w: 300, h: 18 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('metaTop', copy.meta[1] || copy.period || '', { x: 860, y: 64, w: 324, h: 18 }, 'micro', theme, colors, { color: 't3', align: 'right' }));
  els.push(accentBar('accentBar', { x: 96, y: 204, w: 48, h: 2 }, colors));

  const spec = typeSpec(theme, 'display');
  const perLine = Math.max(4, Math.floor((940 / spec.size) * 0.94));
  const lines = coverTitleLines(copy.title, perLine);
  const lineH = Math.ceil(spec.size * 1.14);
  lines.forEach(function (line, index) {
    els.push(makeText('title' + (index + 1), line,
      { x: 96, y: 232 + index * lineH, w: 940, h: lineH }, 'display', theme, colors,
      { color: index === 0 ? 't1' : 't2', lineHeight: 1.08 }));
  });
  els.push(makeText('subtitle', copy.subtitle, { x: 96, y: 486, w: 900, h: 39 }, 'subtitle', theme, colors, { color: 't2' }));
  els.push(hairline('rule', { x: 96, y: 592, w: 1088, h: 1 }));
  els.push(makeText('meta', copy.meta.join('　｜　'), { x: 96, y: 610, w: 1088, h: 22 }, 'caption', theme, colors, { color: 't3' }));
  els.push(makeShape('motifLine', { x: 1096, y: 96, w: 1, h: 528 }, { fill: '#ffffff', fillOpacity: 0.08 }));
  els.push(makeShape('motifSquare', { x: 1092, y: 92, w: 8, h: 8 }, { fill: colors.accent }));
  return els;
}

/** 封面：L02 右图出血（无图时用数据图形） */
function composeL02(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('brand', copy.brand || 'PPTER 2.0', { x: 64, y: 64, w: 360, h: 18 }, 'micro', theme, colors, { color: 't2' }));
  els.push(accentBar('accentBar', { x: 52, y: 188, w: 2, h: 64 }, colors));
  const titleLen = String(copy.title || '').length;
  const titleToken = titleLen <= 10 ? 'display' : (titleLen <= 12 ? 'section' : 'title');
  const spec = typeSpec(theme, titleToken);
  const perLine = Math.max(4, Math.floor((520 / spec.size) * 0.94));
  const lines = coverTitleLines(copy.title, perLine);
  const lineH = Math.ceil(spec.size * 1.14);
  lines.forEach(function (line, index) {
    els.push(makeText('title' + (index + 1), line, { x: 64, y: 220 + index * lineH, w: 520, h: lineH }, titleToken, theme, colors, { color: index === 0 ? 't1' : 't2', lineHeight: 1.1 }));
  });
  els.push(makeText('subtitle', copy.subtitle, { x: 64, y: 452, w: 480, h: 78 }, 'subtitle', theme, colors, { color: 't2' }));
  els.push(makeText('meta', copy.meta.join('　｜　'), { x: 64, y: 576, w: 480, h: 44 }, 'caption', theme, colors, { color: 't3' }));
  // 右侧出血图区：暂无图片层，用数据图形占位（3 根柱 + 数值），不允许空色块
  els.push(makeShape('media', { x: 664, y: 0, w: 616, h: 720 }, { fill: colors.surface1, fillOpacity: 1, strokeWidth: 0, radius: 0 }));
  els.push(makeShape('mediaEdge', { x: 664, y: 0, w: 1, h: 720 }, { fill: '#ffffff', fillOpacity: 0.08 }));
  const bars = (copy.metrics.length ? copy.metrics : [{ value: '92', unit: '%' }, { value: '3', unit: '×' }, { value: '12', unit: '页' }]).slice(0, 3);
  bars.forEach(function (metric, index) {
    const h = 120 + index * 64;
    const x = 760 + index * 136;
    els.push(makeShape('mediaBar' + index, { x: x, y: 560 - h, w: 72, h: h }, {
      fill: index === bars.length - 1 ? colors.accent : colors.surface3,
      fillOpacity: 1,
      strokeWidth: 0,
      radius: 0
    }));
    els.push(makeText('mediaValue' + index, metric.value + (metric.unit || ''), { x: x - 12, y: 520 - h, w: 96, h: 34 }, 'subtitle', theme, colors, { color: 't1', weight: 600, align: 'center' }));
    els.push(makeText('mediaLabel' + index, metric.label || ('指标 ' + (index + 1)), { x: x - 12, y: 574, w: 96, h: 20 }, 'caption', theme, colors, { color: 't3', align: 'center' }));
  });
  els.push(hairline('mediaBase', { x: 760, y: 560, w: 408, h: 1 }, true));
  return els;
}

/** 目录：L03 纵向编号列表 */
function composeL03(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || '目录 / CONTENTS', { x: 64, y: 64, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.title, { x: 64, y: 92, w: 420, h: 124 }, 'title', theme, colors, { color: 't1' }));
  const rows = copy.agenda.length ? copy.agenda : copy.units;
  rows.slice(0, 6).forEach(function (row, index) {
    const y = 260 + index * 76;
    els.push(makeText('rowNo' + index, String(index + 1).padStart(2, '0'), { x: 64, y: y + 2, w: 32, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('rowTitle' + index, row.title || row.label || ('第 ' + (index + 1) + ' 部分'), { x: 104, y: y, w: 416, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
    // 目录说明固定单行：超长先按 22 字收敛，避免浏览器字体度量与估算不一致时压到下一行
    const desc = String(row.desc || row.evidence || '');
    const shortDesc = desc.length > 22 ? desc.slice(0, 21).replace(/[，。；、,.;\s]+$/, '') + '…' : desc;
    els.push(makeText('rowDesc' + index, shortDesc, { x: 104, y: y + 42, w: 416, h: 21 }, 'caption', theme, colors, { color: 't3' }));
    els.push(hairline('rowRule' + index, { x: 64, y: y + 68, w: 520, h: 1 }));
    if (index === 0) els.push(accentBar('rowActive', { x: 52, y: y + 8, w: 2, h: 36 }, colors));
  });
  els.push(hairline('divider', { x: 656, y: 260, w: 1, h: 304 }));
  els.push(makeText('ghost', String(rows.length || 4).padStart(2, '0'), { x: 712, y: 180, w: 300, h: 240 }, 'numeral', theme, colors, { color: 't1', opacity: 0.06 }));
  els.push(hairline('ghostBase', { x: 712, y: 436, w: 300, h: 1 }));
  return els;
}

/** 目录：L04 2×2 说明卡 */
function composeL04(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || '目录 / CONTENTS', { x: 64, y: 64, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.title, { x: 64, y: 92, w: 700, h: 62 }, 'title', theme, colors, { color: 't1' }));
  els.push(accentBar('accentBar', { x: 64, y: 172, w: 48, h: 2 }, colors));
  const rects = [
    { x: 64, y: 216 }, { x: 652, y: 216 },
    { x: 64, y: 400 }, { x: 652, y: 400 }
  ];
  const rows = copy.agenda.length ? copy.agenda : copy.units;
  rects.forEach(function (rect, index) {
    const row = rows[index];
    if (!row) return;
    const highlight = index === 0;
    els.push(surface('card' + index, { x: rect.x, y: rect.y, w: 564, h: 164 }, colors, {
      stroke: highlight ? colors.accent : colors.cardStroke,
      strokeOpacity: highlight ? 0.42 : 1,
      fill: highlight ? colors.surface2 : colors.surface1
    }));
    if (highlight) els.push(accentBar('cardBar' + index, { x: rect.x - 1, y: rect.y + 24, w: 2, h: 56 }, colors));
    els.push(makeText('cardNo' + index, String(index + 1).padStart(2, '0'), { x: rect.x + 32, y: rect.y + 26, w: 32, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('cardTitle' + index, row.title || row.label || '', { x: rect.x + 32, y: rect.y + 54, w: 500, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
    els.push(makeText('cardDesc' + index, row.desc || row.evidence || '', { x: rect.x + 32, y: rect.y + 100, w: 500, h: 56 }, 'body', theme, colors, { color: 't2', lineHeight: 1.5 }));
  });
  return els;
}

/** 章节：L05 超大数字 */
function composeL05(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || 'PART 01 / 04', { x: 64, y: 92, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(accentBar('accentMark', { x: 64, y: 114, w: 24, h: 2 }, colors));
  els.push(makeText('ghost', copy.partNo || '01', { x: 48, y: 126, w: 420, h: 240 }, 'numeral', theme, colors, { color: 't1', opacity: 0.06 }));
  els.push(makeText('title', copy.title, { x: 64, y: 384, w: 860, h: 82 }, 'section', theme, colors, { color: 't1' }));
  els.push(makeText('subtitle', copy.subtitle, { x: 64, y: 494, w: 720, h: 78 }, 'subtitle', theme, colors, { color: 't2' }));
  els.push(makeText('facts', copy.facts.map(function (fact) {
    return String(fact).split(/[·:：]/)[0].trim();
  }).join('　｜　'), { x: 64, y: 592, w: 700, h: 22 }, 'caption', theme, colors, { color: 't3' }));
  els.push(hairline('divider', { x: 1024, y: 96, w: 1, h: 528 }));
  els.push(makeText('sideNote', copy.sideNote || copy.meta[0] || '', { x: 900, y: 596, w: 316, h: 42 }, 'caption', theme, colors, { color: 't3', align: 'right' }));
  return els;
}

/** 章节：L06 陈述 + 侧栏 */
function composeL06(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || 'PART 01 / 04', { x: 64, y: 96, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.claim || copy.title, { x: 64, y: 152, w: 660, h: 192 }, 'title', theme, colors, { color: 't1' }));
  els.push(hairline('divider', { x: 64, y: 384, w: 660, h: 1 }));
  copy.facts.slice(0, 3).forEach(function (fact, index) {
    const y = 404 + index * 68;
    els.push(makeText('factNo' + index, String(index + 1).padStart(2, '0'), { x: 64, y: y, w: 24, h: 18 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('factText' + index, fact, { x: 96, y: y - 4, w: 600, h: 64 }, 'body', theme, colors, { color: 't2', lineHeight: 1.6 }));
  });
  els.push(makeShape('sidebar', { x: 768, y: 0, w: 512, h: 720 }, { fill: colors.surface1, fillOpacity: 1, strokeWidth: 0, radius: 0 }));
  els.push(hairline('sidebarLine', { x: 768, y: 0, w: 1, h: 720 }));
  els.push(makeText('ghost', copy.partNo || '01', { x: 800, y: 96, w: 300, h: 240 }, 'numeral', theme, colors, { color: 't1', opacity: 0.06 }));
  els.push(accentBar('accentBar', { x: 800, y: 540, w: 48, h: 2 }, colors));
  els.push(makeText('sideNote', copy.sideNote || '', { x: 800, y: 568, w: 300, h: 42 }, 'caption', theme, colors, { color: 't3' }));
  return els;
}

/** 内容：L07 主张 + 三栏支撑 */
function composeL07(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  const units = copy.units.slice(0, 4);
  els.push(makeText('eyebrow', copy.eyebrow || '', { x: 64, y: 64, w: 500, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.claim, { x: 64, y: 120, w: 1080, h: 140 }, 'title', theme, colors, { color: 't1' }));
  els.push(hairline('divider', { x: 64, y: 340, w: 1152, h: 1 }));
  els.push(accentBar('focus', { x: 64, y: 352, w: 24, h: 2 }, colors));
  const columns = units.length >= 4
    ? [{ x: 64, w: 264 }, { x: 344, w: 264 }, { x: 624, w: 264 }, { x: 904, w: 264 }]
    : [{ x: 64, w: 344 }, { x: 456, w: 344 }, { x: 848, w: 344 }];
  units.forEach(function (unit, index) {
    const col = columns[index];
    if (!col) return;
    els.push(hairline('colRule' + index, { x: col.x, y: 378, w: 24, h: 1 }, true));
    els.push(makeText('colNo' + index, String(index + 1).padStart(2, '0'), { x: col.x, y: 398, w: 32, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('colLabel' + index, unit.label, { x: col.x, y: 424, w: col.w, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
    els.push(makeText('colText' + index, unit.evidence, { x: col.x, y: 470, w: col.w, h: 108 }, 'body', theme, colors, { color: 't2' }));
  });
  els.push(hairline('bottomRule', { x: 64, y: 592, w: 1152, h: 1 }));
  els.push(makeText('source', copy.source, { x: 64, y: 612, w: 900, h: 22 }, 'caption', theme, colors, { color: 't3' }));
  return els;
}

/** 内容：L08 编辑双栏 */
function composeL08(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || '', { x: 64, y: 96, w: 300, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(accentBar('accentBar', { x: 52, y: 124, w: 2, h: 64 }, colors));
  els.push(makeText('title', copy.claim || copy.title, { x: 64, y: 124, w: 360, h: 190 }, 'title', theme, colors, { color: 't1' }));
  els.push(makeText('meta', copy.meta.join('\n'), { x: 64, y: 560, w: 340, h: 60 }, 'caption', theme, colors, { color: 't3' }));
  els.push(hairline('divider', { x: 448, y: 96, w: 1, h: 528 }));
  const blocks = [{ y: 96, rule: 266, bodyH: 108 }, { y: 290, rule: 460, bodyH: 108 }, { y: 484, rule: null, bodyH: 92 }];
  copy.units.slice(0, 3).forEach(function (unit, index) {
    const block = blocks[index];
    if (!block) return;
    els.push(makeText('blockLabel' + index, unit.label, { x: 480, y: block.y, w: 736, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
    els.push(makeText('blockBody' + index, unit.evidence, { x: 480, y: block.y + 46, w: 736, h: block.bodyH }, 'body', theme, colors, { color: 't2' }));
    if (block.rule) els.push(hairline('blockRule' + index, { x: 480, y: block.rule, w: 736, h: 1 }));
  });
  return els;
}

/** 内容：L09 右图出血（无图改数据图形） */
function composeL09(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || '', { x: 64, y: 112, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(accentBar('accentBar', { x: 64, y: 132, w: 48, h: 2 }, colors));
  els.push(makeText('title', copy.claim || copy.title, { x: 64, y: 160, w: 560, h: 150 }, 'title', theme, colors, { color: 't1' }));
  if (copy.subtitle && copy.subtitle !== copy.claim) {
    els.push(makeText('subtitle', copy.subtitle, { x: 64, y: 346, w: 520, h: 78 }, 'subtitle', theme, colors, { color: 't2' }));
  }
  copy.units.slice(0, 2).forEach(function (unit, index) {
    const y = 456 + index * 68;
    els.push(makeText('evNo' + index, String(index + 1).padStart(2, '0'), { x: 64, y: y, w: 28, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('evText' + index, unit.evidence, { x: 96, y: y - 4, w: 480, h: 66 }, 'body', theme, colors, { color: 't2' }));
  });
  const sourceText = copy.source + (copy.units[2] ? '　' + copy.units[2].evidence : '');
  els.push(makeText('source', sourceText, { x: 64, y: 600, w: 560, h: 24 }, 'caption', theme, colors, { color: 't3' }));
  // 右侧出血图形：底板 + 3 根柱（最后一根强调色）+ 数值
  els.push(makeShape('media', { x: 736, y: 0, w: 544, h: 720 }, { fill: colors.surface1, fillOpacity: 1, strokeWidth: 0, radius: 0 }));
  els.push(hairline('mediaEdge', { x: 736, y: 0, w: 1, h: 720 }));
  const bars = (copy.metrics.length ? copy.metrics : copy.units.slice(0, 3).map(function (unit) {
    return { value: '—', unit: '', label: unit.label || '证据' };
  })).slice(0, 3);
  const baseline = 560;
  const maxValue = Math.max(1, Math.max.apply(null, bars.map(function (metric) {
    return Number(String(metric.value).replace(/[^\d.]/g, '')) || 1;
  })));
  const accentAt = bars.reduce(function (best, metric, index) {
    const value = Number(String(metric.value).replace(/[^\d.]/g, '')) || 0;
    return value > best.value ? { index: index, value: value } : best;
  }, { index: 0, value: -1 }).index;
  bars.forEach(function (metric, index) {
    const value = Number(String(metric.value).replace(/[^\d.]/g, '')) || 0;
    const height = Math.max(56, Math.round((value / maxValue) * 300));
    const x = 800 + index * 128;
    els.push(makeShape('mediaBar' + index, { x: x, y: baseline - height, w: 72, h: height }, {
      fill: index === accentAt ? colors.accent : colors.surface3,
      fillOpacity: 1,
      strokeWidth: 0,
      radius: 0
    }));
    els.push(makeText('mediaValue' + index, String(metric.value) + (metric.unit || ''), { x: x - 16, y: baseline - height - 36, w: 104, h: 34 }, 'subtitle', theme, colors, { color: 't1', weight: 600, align: 'center' }));
    els.push(makeText('mediaLabel' + index, metric.label || ('指标 ' + (index + 1)), { x: x - 16, y: baseline + 10, w: 104, h: 20 }, 'caption', theme, colors, { color: 't3', align: 'center' }));
  });
  els.push(hairline('mediaBase', { x: 780, y: baseline, w: 436, h: 1 }, true));
  return els;
}

/** 数据：L10 单指标主视觉 */
function composeL10(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  const hero = copy.metrics[0] || { value: '12', unit: '页', label: '核心指标', note: '' };
  const support = copy.metrics.slice(1, 4);
  els.push(makeText('eyebrow', copy.eyebrow || '', { x: 64, y: 64, w: 500, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.title, { x: 64, y: 92, w: 1000, h: 62 }, 'title', theme, colors, { color: 't1' }));
  els.push(makeText('hero', String(hero.value) + (hero.unit || ''), { x: 58, y: 214, w: 560, h: 180 }, 'numeral', theme, colors, { color: 't1' }));
  els.push(accentBar('accentBar', { x: 64, y: 412, w: 96, h: 2 }, colors));
  els.push(makeText('heroLabel', hero.label || '', { x: 64, y: 430, w: 480, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
  els.push(makeText('heroNote', hero.note || '', { x: 64, y: 478, w: 480, h: 22 }, 'caption', theme, colors, { color: 't3' }));
  els.push(hairline('divider', { x: 600, y: 214, w: 1, h: 308 }));
  const ys = [214, 330, 446];
  while (support.length < 3) support.push({ value: '', unit: '', label: '' });
  support.slice(0, 3).forEach(function (metric, index) {
    const y = ys[index];
    if (!String(metric.value || '').trim() && !String(metric.label || '').trim()) return;
    if (String(metric.value || '').trim()) {
      els.push(makeText('metricValue' + index, String(metric.value) + (metric.unit || ''), { x: 648, y: y, w: 520, h: 62 }, 'title', theme, colors, { color: 't1', weight: 600 }));
    }
    els.push(makeText('metricLabel' + index, metric.label || '', { x: 648, y: y + (String(metric.value || '').trim() ? 68 : 8), w: 520, h: 22 }, 'caption', theme, colors, { color: 't3' }));
  });
  els.push(accentBar('conclusionBar', { x: 64, y: 588, w: 2, h: 22 }, colors));
  els.push(makeText('conclusion', copy.conclusion || copy.claim || '', { x: 80, y: 586, w: 1120, h: 26 }, 'body', theme, colors, { color: 't2' }));
  return els;
}

/** 数据：L11 图表 + 结论 */
function composeL11(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || '', { x: 64, y: 64, w: 500, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  els.push(makeText('title', copy.title, { x: 64, y: 92, w: 620, h: 125 }, 'title', theme, colors, { color: 't1' }));
  els.push(makeText('chartTitle', copy.chart.title || '关键指标对比', { x: 64, y: 248, w: 400, h: 20 }, 'caption', theme, colors, { color: 't3' }));
  const bars = (copy.chart.bars && copy.chart.bars.length ? copy.chart.bars : copy.metrics).slice(0, 3);
  const baseline = 540;
  const maxValue = Math.max(1, Math.max.apply(null, bars.map(function (bar) {
    return Number(String(bar.value).replace(/[^\d.]/g, '')) || 1;
  })));
  const accentAt = bars.reduce(function (best, bar, index) {
    const value = Number(String(bar.value).replace(/[^\d.]/g, '')) || 0;
    return value > best.value ? { index: index, value: value } : best;
  }, { index: 0, value: -1 }).index;
  bars.forEach(function (bar, index) {
    const value = Number(String(bar.value).replace(/[^\d.]/g, '')) || 1;
    const height = Math.max(32, Math.round((value / maxValue) * 200));
    const x = 96 + index * 152;
    els.push(makeShape('bar' + index, { x: x, y: baseline - height, w: 72, h: height }, {
      fill: index === accentAt ? colors.accent : colors.surface3,
      fillOpacity: 1,
      strokeWidth: 0,
      radius: 0
    }));
    els.push(makeText('barValue' + index, String(bar.value) + (bar.unit || ''), { x: x - 16, y: baseline - height - 38, w: 104, h: 34 }, 'subtitle', theme, colors, { color: 't1', weight: 600, align: 'center' }));
    els.push(makeText('barLabel' + index, bar.label || ('Q' + (index + 1)), { x: x - 16, y: baseline + 10, w: 104, h: 22 }, 'caption', theme, colors, { color: 't3', align: 'center' }));
  });
  els.push(hairline('baseline', { x: 80, y: baseline, w: 464, h: 1 }, true));
  els.push(hairline('divider', { x: 664, y: 212, w: 1, h: 404 }));
  const conclusions = copy.conclusions.length ? copy.conclusions : copy.units;
  conclusions.slice(0, 3).forEach(function (item, index) {
    const y = 212 + index * 144;
    els.push(makeText('conNo' + index, String(index + 1).padStart(2, '0'), { x: 704, y: y, w: 24, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('conTitle' + index, item.title || item.label || '', { x: 732, y: y - 2, w: 484, h: 40 }, 'subtitle', theme, colors, { color: 't1', weight: 600 }));
    els.push(makeText('conDesc' + index, item.desc || item.evidence || '', { x: 732, y: y + 40, w: 484, h: 66 }, 'body', theme, colors, { color: 't2' }));
    if (index < 2) els.push(hairline('conRule' + index, { x: 704, y: y + 116, w: 512, h: 1 }));
  });
  els.push(makeText('source', copy.source || '', { x: 704, y: 606, w: 512, h: 18 }, 'micro', theme, colors, { color: 't3', align: 'right' }));
  return els;
}

/** 结尾：L12 联络栏 */
function composeL12(layout, theme, copy) {
  const colors = paletteOf(theme);
  const els = [];
  els.push(makeText('eyebrow', copy.eyebrow || 'THANK YOU', { x: 64, y: 64, w: 400, h: 16 }, 'micro', theme, colors, { color: 't3' }));
  // 致谢 72px 单行放不下时按标点等分两行，避免最后一个字被挤成孤行
  const spec = typeSpec(theme, 'section');
  const perLine = Math.max(4, Math.floor((676 / spec.size) * 0.94));
  const titleLines = coverTitleLines(copy.title || '谢谢', perLine).slice(0, 2);
  const lineH = Math.ceil(spec.size * 1.14);
  titleLines.forEach(function (line, index) {
    els.push(makeText('title' + (index + 1), line,
      { x: 64, y: 200 + index * lineH, w: 680, h: lineH }, 'section', theme, colors,
      { color: 't1', lineHeight: 1.14 }));
  });
  els.push(makeText('subtitle', copy.subtitle, { x: 64, y: 392, w: 600, h: 39 }, 'subtitle', theme, colors, { color: 't2' }));
  els.push(accentBar('accentBar', { x: 64, y: 472, w: 96, h: 2 }, colors));
  const contacts = copy.contacts.length ? copy.contacts : copy.units.slice(0, 3).map(function (unit) {
    return { label: unit.label, value: unit.evidence };
  });
  while (contacts.length < 3) contacts.push({ label: '联系方式', value: '待补充' });
  contacts.slice(0, 3).forEach(function (item, index) {
    const y = 196 + index * 124;
    els.push(hairline('contactRule' + index, { x: 760, y: y, w: 456, h: 1 }));
    els.push(makeText('contactLabel' + index, item.label, { x: 760, y: y + 18, w: 200, h: 20 }, 'caption', theme, colors, { color: 't3' }));
    els.push(makeText('contactValue' + index, item.value, { x: 760, y: y + 44, w: 456, h: 68 }, 'body', theme, colors, { color: 't1' }));
  });
  els.push(hairline('bottomRule', { x: 64, y: 624, w: 1152, h: 1 }));
  els.push(makeText('footer', copy.footer || copy.meta.join('　｜　'), { x: 64, y: 642, w: 1152, h: 18 }, 'micro', theme, colors, { color: 't3' }));
  return els;
}

/** 版式 id → 合成函数 */
const COMPOSERS = {
  L01: composeL01, L02: composeL02, L03: composeL03, L04: composeL04,
  L05: composeL05, L06: composeL06, L07: composeL07, L08: composeL08,
  L09: composeL09, L10: composeL10, L11: composeL11, L12: composeL12
};

/**
 * 合成一页：按版式族槽位产出元素，并附页码
 * @param {object} layout 版式族
 * @param {object} theme 主题
 * @param {object} copy 文案
 * @param {object} [options] pageNumber / role
 * @returns {Array} 元素数组
 */
function composePage(layout, theme, copy, options) {
  const opts = options || {};
  const fill = normalizeCopy(copy, layout);
  const run = COMPOSERS[layout && layout.layoutId] || composeL07;
  const elements = run(layout, theme, fill).filter(function (element) {
    // 清掉空文本，避免不可见图层
    return element.type !== 'text' || String(element.text || '').trim().length > 0;
  });
  if (opts.pageNumber != null && layout && layout.pageNumber) {
    const colors = paletteOf(theme);
    elements.push(makeText('pagenum_' + opts.pageNumber, String(opts.pageNumber).padStart(2, '0'), layout.pageNumber,
      'caption', theme, colors, {
        color: 't3',
        weight: 500,
        align: layout.pageNumberSide === 'left' ? 'left' : 'right',
        lineHeight: 1.2
      }));
  }
  return elements;
}

export { composePage, paletteOf, makeText, makeShape, hairline, accentBar, surface, wrapLines };
