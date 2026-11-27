/* ============================================================
 * PPTX 导入与 8K 图片版导出
 * 模块：js/storage/pptx.js
 * 导入：JSZip 解包 + OOXML 解析，转换为编辑器原生元素
 * 导出：Canvas 逐页渲染 7680×4320，再由 PptxGenJS 打包
 * ============================================================ */
import { FONT_FAMILIES, SLIDE_H, SLIDE_W } from '../core/constants.js';
import { shared } from '../core/shared.js';
import { state } from '../core/state.js';
import { snapshot, updateHistoryButtons } from '../core/history.js';
import { applyZoom, renderAll } from '../render/dom.js';
import { toast, uid, download } from '../core/utils.js';
import { drawBackgroundToCanvas, drawElementToCanvas, normalizeElement } from './io.js';

/** 1 英寸 = 914400 EMU；96 DPI 下 1px = 9525 EMU */
const EMU_PER_PX = 9525;
const DEFAULT_SLIDE_W = 12192000;
const DEFAULT_SLIDE_H = 6858000;
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DEFAULT_FONT = FONT_FAMILIES[0].value;

/** Office 默认主题色，解析失败时兜底 */
const DEFAULT_THEME_COLORS = {
  dk1: '#000000', lt1: '#ffffff', dk2: '#44546a', lt2: '#e7e6e6',
  accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000',
  accent5: '#5b9bd5', accent6: '#70ad47', hlink: '#0563c1', folHlink: '#954f72',
  tx1: '#000000', bg1: '#ffffff', tx2: '#44546a', bg2: '#e7e6e6'
};

/** 常见预设颜色 */
const PRST_COLORS = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080'
};

/* ============================================================
 * 一、通用小工具
 * ============================================================ */

/**
 * 等待若干毫秒，让进度层有机会重绘
 * @param {number} ms 毫秒
 * @returns {Promise<void>}
 */
function tick(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms || 0); });
}

/**
 * 数值裁剪
 * @param {number} value 原值
 * @param {number} min 最小值
 * @param {number} max 最大值
 * @returns {number} 裁剪结果
 */
function clampNumber(value, min, max) {
  const n = Number(value);
  if (!isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

/**
 * 读取元素的直接子节点
 * @param {Element} node 父节点
 * @param {string} name 本地名
 * @returns {Element[]} 匹配的子节点
 */
function kids(node, name) {
  const out = [];
  if (!node || !node.children) return out;
  for (let i = 0; i < node.children.length; i++) {
    if (node.children[i].localName === name) out.push(node.children[i]);
  }
  return out;
}

/**
 * 读取第一个匹配的直接子节点
 * @param {Element} node 父节点
 * @param {string} name 本地名
 * @returns {Element|null} 子节点
 */
function kid(node, name) {
  return kids(node, name)[0] || null;
}

/**
 * 读取所有后代节点（忽略命名空间前缀）
 * @param {Element} node 根节点
 * @param {string} name 本地名
 * @returns {Element[]} 后代节点
 */
function desc(node, name) {
  if (!node || !node.getElementsByTagNameNS) return [];
  return Array.from(node.getElementsByTagNameNS('*', name));
}

/**
 * 读取第一个匹配的后代节点
 * @param {Element} node 根节点
 * @param {string} name 本地名
 * @returns {Element|null} 后代节点
 */
function descOne(node, name) {
  return desc(node, name)[0] || null;
}

/**
 * 读取关系属性（r:id / r:embed / r:link）
 * @param {Element} node 元素
 * @param {string} localName 属性本地名
 * @returns {string} 关系 id
 */
function relAttr(node, localName) {
  if (!node || !node.attributes) return '';
  for (let i = 0; i < node.attributes.length; i++) {
    const attr = node.attributes[i];
    if (attr.localName === localName && (attr.prefix === 'r' || attr.namespaceURI === REL_NS)) {
      return attr.value || '';
    }
  }
  return '';
}

/**
 * 读取关系 id（r:id），避免依赖固定命名空间前缀
 * @param {Element} node 元素
 * @returns {string} 关系 id
 */
function relId(node) {
  return relAttr(node, 'id');
}

/**
 * 读取图片关系（优先 r:embed，其次 r:link）
 * @param {Element} blip blip 节点
 * @returns {string} 关系 id
 */
function imageRelId(blip) {
  return relAttr(blip, 'embed') || relAttr(blip, 'link') || '';
}

/**
 * 读取数字属性
 * @param {Element} node 元素
 * @param {string} name 属性名
 * @param {number} fallback 默认值
 * @returns {number} 数值
 */
function numAttr(node, name, fallback) {
  if (!node || !node.getAttribute) return fallback;
  const raw = node.getAttribute(name);
  const n = Number(raw);
  return raw != null && isFinite(n) ? n : fallback;
}

/* ============================================================
 * 二、OPC 包读取
 * ============================================================ */

/**
 * 解析 XML，遇到损坏内容直接报错
 * @param {string} text XML 文本
 * @returns {Document} XML 文档
 */
function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('PPTX 内部 XML 结构损坏');
  }
  return doc;
}

/**
 * 从压缩包读取 XML
 * @param {object} zip JSZip 实例
 * @param {string} path 包内路径
 * @returns {Promise<Document|null>} XML 文档
 */
async function readXml(zip, path) {
  const file = zip.file(path);
  if (!file) return null;
  return parseXml(await file.async('string'));
}

/**
 * 计算部件所在目录
 * @param {string} path 包内路径
 * @returns {string} 目录
 */
function partDir(path) {
  const at = path.lastIndexOf('/');
  return at < 0 ? '' : path.slice(0, at);
}

/**
 * 把相对 Target 解析为包内绝对路径
 * @param {string} basePart 关系源部件
 * @param {string} target 关系目标
 * @returns {string} 包内路径
 */
function resolvePart(basePart, target) {
  if (!target) return '';
  if (target.charAt(0) === '/') return target.slice(1);
  const parts = (partDir(basePart) + '/' + target).split('/');
  const out = [];
  parts.forEach(function (part) {
    if (!part || part === '.') return;
    if (part === '..') out.pop();
    else out.push(part);
  });
  return out.join('/');
}

/**
 * 计算部件的 rels 文件路径
 * @param {string} partPath 部件路径
 * @returns {string} rels 路径
 */
function relsPathOf(partPath) {
  const dir = partDir(partPath);
  const name = partPath.slice(partPath.lastIndexOf('/') + 1);
  return (dir ? dir + '/' : '') + '_rels/' + name + '.rels';
}

/**
 * 读取部件的关系表
 * @param {object} zip JSZip 实例
 * @param {string} partPath 部件路径
 * @returns {Promise<Map<string, object>>} id → 关系
 */
async function readRels(zip, partPath) {
  const doc = await readXml(zip, relsPathOf(partPath));
  const map = new Map();
  if (!doc) return map;
  desc(doc, 'Relationship').forEach(function (rel) {
    const target = rel.getAttribute('Target');
    const mode = rel.getAttribute('TargetMode');
    if (!target || mode === 'External') return;
    map.set(rel.getAttribute('Id'), {
      type: rel.getAttribute('Type') || '',
      path: resolvePart(partPath, target)
    });
  });
  return map;
}

/* ============================================================
 * 三、主题、颜色与长度
 * ============================================================ */

/**
 * 读取主题颜色与字体
 * @param {object} zip JSZip 实例
 * @returns {Promise<object>} 主题
 */
async function readTheme(zip) {
  let path = 'ppt/theme/theme1.xml';
  if (!zip.file(path)) {
    const hit = Object.keys(zip.files).filter(function (key) {
      return /^ppt\/theme\/theme\d+\.xml$/.test(key);
    })[0];
    path = hit || '';
  }
  const doc = path ? await readXml(zip, path) : null;
  const colors = Object.assign({}, DEFAULT_THEME_COLORS);
  const fonts = { major: '', minor: '', majorEa: '', minorEa: '' };
  if (doc) {
    const scheme = descOne(doc, 'clrScheme');
    if (scheme) {
      Array.from(scheme.children).forEach(function (slot) {
        const srgb = descOne(slot, 'srgbClr');
        const sys = descOne(slot, 'sysClr');
        const value = srgb ? srgb.getAttribute('val') : sys ? sys.getAttribute('lastClr') : null;
        if (value) colors[slot.localName] = '#' + String(value).replace('#', '');
      });
    }
    const major = descOne(doc, 'majorFont');
    const minor = descOne(doc, 'minorFont');
    if (major) {
      fonts.major = (kid(major, 'latin') || {}).getAttribute
        ? kid(major, 'latin').getAttribute('typeface') || '' : '';
      fonts.majorEa = kid(major, 'ea') ? kid(major, 'ea').getAttribute('typeface') || '' : '';
    }
    if (minor) {
      fonts.minor = kid(minor, 'latin') ? kid(minor, 'latin').getAttribute('typeface') || '' : '';
      fonts.minorEa = kid(minor, 'ea') ? kid(minor, 'ea').getAttribute('typeface') || '' : '';
    }
  }
  colors.tx1 = colors.dk1 || colors.tx1;
  colors.bg1 = colors.lt1 || colors.bg1;
  colors.tx2 = colors.dk2 || colors.tx2;
  colors.bg2 = colors.lt2 || colors.bg2;
  return { colors: colors, fonts: fonts };
}

/**
 * 解析主题字体引用
 * @param {string} name 字体名或 +mn-lt 引用
 * @param {object} fonts 主题字体
 * @returns {string} 真实字体名
 */
function resolveThemeFont(name, fonts) {
  if (!name) return fonts.minor || '';
  if (name.indexOf('+') !== 0) return name;
  const ea = name.indexOf('ea') >= 0;
  if (name.indexOf('mj') >= 0) return ea ? (fonts.majorEa || fonts.major) : fonts.major;
  return ea ? (fonts.minorEa || fonts.minor) : fonts.minor;
}

/**
 * 解析颜色节点
 * @param {Element} node 含颜色节点的元素
 * @param {object} theme 主题
 * @returns {string|null} #RRGGBB
 */
function parseColorNode(node, theme) {
  if (!node) return null;
  const names = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr'];
  let colorNode = null;
  for (let i = 0; i < names.length && !colorNode; i++) {
    colorNode = descOne(node, names[i]);
  }
  if (!colorNode) return null;
  if (colorNode.localName === 'srgbClr') {
    const val = colorNode.getAttribute('val');
    return val ? '#' + val.replace('#', '') : null;
  }
  if (colorNode.localName === 'sysClr') {
    return '#' + (colorNode.getAttribute('lastClr') || '000000');
  }
  if (colorNode.localName === 'schemeClr') {
    const val = colorNode.getAttribute('val');
    return theme.colors[val] || null;
  }
  if (colorNode.localName === 'prstClr') {
    return PRST_COLORS[colorNode.getAttribute('val')] || null;
  }
  return null;
}

/**
 * 读取颜色透明度
 * @param {Element} node 颜色节点
 * @returns {number} 0~1
 */
function colorAlpha(node) {
  const alpha = descOne(node, 'alpha');
  if (!alpha) return 1;
  return clampNumber(Number(alpha.getAttribute('val')) / 100000, 0, 1);
}

/* ============================================================
 * 四、文本解析
 * ============================================================ */

/**
 * 读取字体族
 * @param {Element} rPr 文本属性节点
 * @param {object} theme 主题
 * @returns {string} CSS 字体族
 */
function readFontFamily(rPr, theme) {
  let name = '';
  if (rPr) {
    const ea = kid(rPr, 'ea');
    const latin = kid(rPr, 'latin');
    name = (ea && ea.getAttribute('typeface')) || (latin && latin.getAttribute('typeface')) || '';
  }
  name = resolveThemeFont(name, theme.fonts);
  if (!name) return DEFAULT_FONT;
  return '"' + String(name).replace(/"/g, '') + '", ' + DEFAULT_FONT;
}

/**
 * 读取单个 run 的文本样式
 * @param {Element} rPr 文本属性节点
 * @param {object} ctx 解析上下文
 * @param {string} fallbackColor 兜底颜色
 * @returns {object} 样式
 */
function readRunStyle(rPr, ctx, fallbackColor) {
  const size = rPr ? Number(rPr.getAttribute('sz') || 1800) / 100 : 18;
  const b = rPr ? rPr.getAttribute('b') : null;
  const i = rPr ? rPr.getAttribute('i') : null;
  const u = rPr ? rPr.getAttribute('u') : null;
  let color = fallbackColor || (ctx.theme.colors.tx1 || '#1a1a1a');
  if (rPr) {
    const solid = kid(rPr, 'solidFill');
    const parsed = solid ? parseColorNode(solid, ctx.theme) : null;
    if (parsed) color = parsed;
  }
  return {
    size: size > 0 && isFinite(size) ? size : 18,
    bold: b === '1' || b === 'true',
    italic: i === '1' || i === 'true',
    underline: !!u && u !== 'none' && u !== '0',
    color: color,
    fontFamily: readFontFamily(rPr, ctx.theme),
    spacing: rPr ? Number(rPr.getAttribute('spc') || 0) / 100 : 0
  };
}

/**
 * 读取文本框内边距
 * @param {Element} bodyPr 文本框属性
 * @param {object} ctx 解析上下文
 * @returns {object} 四边内边距（px）
 */
function readTextInsets(bodyPr, ctx) {
  const scale = ctx.view.fit * ctx.group.sx;
  const l = numAttr(bodyPr, 'lIns', 91440);
  const r = numAttr(bodyPr, 'rIns', 91440);
  const t = numAttr(bodyPr, 'tIns', 45720);
  const b = numAttr(bodyPr, 'bIns', 45720);
  return {
    left: l / EMU_PER_PX * scale,
    right: r / EMU_PER_PX * scale,
    top: t / EMU_PER_PX * scale,
    bottom: b / EMU_PER_PX * scale
  };
}

/**
 * 读取文本垂直锚点
 * @param {Element} bodyPr 文本框属性
 * @param {string} fallback 缺省锚点（t / ctr / b）
 * @returns {string} top / middle / bottom
 */
function readAnchor(bodyPr, fallback) {
  const anchor = bodyPr && bodyPr.getAttribute('anchor') ? bodyPr.getAttribute('anchor') : fallback;
  if (anchor === 'ctr') return 'middle';
  if (anchor === 'b') return 'bottom';
  return 'top';
}

/**
 * 提取形状中的文本与样式
 * @param {Element} sp 形状节点
 * @param {object} ctx 解析上下文
 * @param {string} fallbackColor 样式兜底色
 * @param {string} defaultAnchor 缺省垂直锚点
 * @returns {object|null} 文本信息
 */
function extractText(sp, ctx, fallbackColor, defaultAnchor) {
  const txBody = kid(sp, 'txBody');
  if (!txBody) return null;
  const bodyPr = kid(txBody, 'bodyPr');
  const paragraphs = kids(txBody, 'p');
  const lines = [];
  let best = null;
  let align = '';
  let lineHeight = 1.25;

  paragraphs.forEach(function (p, index) {
    const pPr = kid(p, 'pPr');
    if (!align && pPr && pPr.getAttribute('algn')) align = pPr.getAttribute('algn');
    if (index === 0 && pPr) {
      const pct = descOne(pPr, 'spcPct');
      if (pct) lineHeight = clampNumber(Number(pct.getAttribute('val')) / 100000, 0.8, 2.5);
    }

    let line = '';
    let localBest = null;
    Array.from(p.children || []).forEach(function (node) {
      if (node.localName === 'br') {
        line += '\n';
        return;
      }
      if (node.localName !== 'r' && node.localName !== 'fld') return;
      const textNode = kid(node, 't');
      const value = textNode ? textNode.textContent : '';
      line += value;
      let rPr = kid(node, 'rPr');
      if (!rPr && pPr) rPr = kid(pPr, 'defRPr');
      if (!value.trim()) return;
      const style = readRunStyle(rPr, ctx, fallbackColor);
      if (!localBest || value.length > localBest.len) {
        localBest = Object.assign({}, style, { len: value.length });
      }
    });

    if (line.trim() && pPr && (kid(pPr, 'buChar') || kid(pPr, 'buAutoNum')) &&
      !/^[•·▪-]\s/.test(line.trim())) {
      line = '• ' + line;
    }
    lines.push(line);
    if (localBest && (!best || localBest.len > best.len)) best = localBest;
  });

  const text = lines.join('\n').replace(/^\n+|\n+$/g, '');
  if (!text.trim()) return null;
  if (!best) best = readRunStyle(null, ctx, fallbackColor);

  const scale = ctx.view.fit * Math.sqrt(ctx.group.sx * ctx.group.sy);
  return {
    text: text,
    fontSize: Math.max(6, best.size * 4 / 3 * scale),
    fontFamily: best.fontFamily,
    fontWeight: best.bold ? 700 : 400,
    italic: best.italic,
    underline: best.underline,
    color: best.color,
    align: align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left',
    valign: readAnchor(bodyPr, defaultAnchor),
    lineHeight: lineHeight,
    letterSpacing: best.spacing * 4 / 3 * scale,
    insets: readTextInsets(bodyPr, ctx)
  };
}

/* ============================================================
 * 五、形状、图片与组合解析
 * ============================================================ */

/**
 * 几何预设映射到编辑器形状
 * @param {string} prst OOXML 预设名
 * @returns {string} 编辑器形状名
 */
function mapGeometry(prst) {
  const map = {
    rect: 'rect', roundRect: 'rect', ellipse: 'ellipse',
    triangle: 'triangle', rtTriangle: 'triangle', diamond: 'diamond',
    star5: 'star', rightArrow: 'arrow', line: 'line',
    straightConnector1: 'line', flowChartProcess: 'rect',
    flowChartDecision: 'diamond', flowChartTerminator: 'rect'
  };
  return map[prst] || 'rect';
}

/**
 * 读取圆角矩形的半径
 * @param {Element} geom 几何节点
 * @param {number} w 宽度
 * @param {number} h 高度
 * @returns {number} 半径
 */
function readRoundRadius(geom, w, h) {
  let adj = 16667;
  desc(geom, 'gd').forEach(function (gd) {
    if (gd.getAttribute('name') !== 'adj') return;
    const match = /val\s+(-?\d+)/.exec(gd.getAttribute('fmla') || '');
    if (match) adj = Number(match[1]);
  });
  return Math.max(0, Math.min(w, h) * adj / 100000);
}

/**
 * 读取形状样式引用
 * @param {Element} sp 形状节点
 * @param {object} theme 主题
 * @returns {object|null} 样式
 */
function readShapeStyle(sp, theme) {
  const style = kid(sp, 'style');
  if (!style) return null;
  const out = { fill: null, line: null, fontColor: null };
  const fillRef = kid(style, 'fillRef');
  if (fillRef) {
    const idx = Number(fillRef.getAttribute('idx') || 0);
    const color = idx === 0 ? null : parseColorNode(fillRef, theme);
    out.fill = color ? { color: color, opacity: colorAlpha(fillRef) } : { color: 'none', opacity: 1 };
  }
  const lnRef = kid(style, 'lnRef');
  if (lnRef) {
    const color = parseColorNode(lnRef, theme);
    out.line = color ? { color: color, width: 1, opacity: colorAlpha(lnRef) } : null;
  }
  const fontRef = kid(style, 'fontRef');
  if (fontRef) out.fontColor = parseColorNode(fontRef, theme);
  return out;
}

/**
 * 解析形状填充
 * @param {Element} spPr 形状属性
 * @param {object} theme 主题
 * @param {object|null} style 样式引用
 * @returns {object|null} 填充
 */
function parseFill(spPr, theme, style) {
  if (!spPr) return null;
  if (kid(spPr, 'noFill')) return { color: 'none', opacity: 1 };
  const solid = kid(spPr, 'solidFill');
  if (solid) {
    const color = parseColorNode(solid, theme);
    if (color) return { color: color, opacity: colorAlpha(solid) };
  }
  const grad = kid(spPr, 'gradFill');
  if (grad) {
    const gs = desc(grad, 'gs')[0];
    const color = parseColorNode(gs, theme);
    if (color) return { color: color, opacity: colorAlpha(gs) };
  }
  if (style && style.fill) return style.fill;
  return null;
}

/**
 * 解析形状描边
 * @param {Element} spPr 形状属性
 * @param {object} theme 主题
 * @param {object|null} style 样式引用
 * @returns {object} 描边
 */
function parseLine(spPr, theme, style) {
  const ln = spPr ? kid(spPr, 'ln') : null;
  if (ln) {
    if (kid(ln, 'noFill')) return { color: 'none', width: 0, opacity: 1 };
    const solid = kid(ln, 'solidFill');
    const color = solid ? parseColorNode(solid, theme) : null;
    if (color) {
      return {
        color: color,
        width: Math.max(0.75, numAttr(ln, 'w', 12700) / EMU_PER_PX),
        opacity: colorAlpha(solid)
      };
    }
  }
  if (style && style.line) return style.line;
  return { color: 'none', width: 0, opacity: 1 };
}

/**
 * 创建根组合变换
 * @returns {object} 组合上下文
 */
function rootGroup() {
  return { sx: 1, sy: 1, tx: 0, ty: 0 };
}

/**
 * 组合形状的坐标变换
 * @param {Element} xfrm 组合变换节点
 * @param {object} ctx 解析上下文
 * @returns {object} 组合上下文
 */
function composeGroup(xfrm, ctx) {
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  const chOff = kid(xfrm, 'chOff');
  const chExt = kid(xfrm, 'chExt');
  if (!off || !ext || !chOff || !chExt) return ctx.group;
  const cx = Math.max(1, numAttr(chExt, 'cx', 1));
  const cy = Math.max(1, numAttr(chExt, 'cy', 1));
  const rx = numAttr(ext, 'cx', 0) / cx;
  const ry = numAttr(ext, 'cy', 0) / cy;
  const g = ctx.group;
  return {
    sx: g.sx * rx,
    sy: g.sy * ry,
    tx: g.tx + g.sx * (numAttr(off, 'x', 0) - numAttr(chOff, 'x', 0) * rx),
    ty: g.ty + g.sy * (numAttr(off, 'y', 0) - numAttr(chOff, 'y', 0) * ry)
  };
}

/**
 * 把 OOXML 变换转换为编辑器坐标
 * @param {Element} xfrm 变换节点
 * @param {object} ctx 解析上下文
 * @returns {object|null} 位置与尺寸
 */
function boxFromXfrm(xfrm, ctx) {
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  if (!off || !ext) return null;
  const g = ctx.group;
  const view = ctx.view;
  const xEmu = numAttr(off, 'x', 0) * g.sx + g.tx;
  const yEmu = numAttr(off, 'y', 0) * g.sy + g.ty;
  const wEmu = numAttr(ext, 'cx', 0) * g.sx;
  const hEmu = numAttr(ext, 'cy', 0) * g.sy;
  return {
    x: xEmu / EMU_PER_PX * view.fit + view.offX,
    y: yEmu / EMU_PER_PX * view.fit + view.offY,
    w: wEmu / EMU_PER_PX * view.fit,
    h: hEmu / EMU_PER_PX * view.fit,
    rotation: numAttr(xfrm, 'rot', 0) / 60000
  };
}

/**
 * 读取图片资源为 data URL
 * @param {object} ctx 解析上下文
 * @param {string} id 关系 id
 * @returns {Promise<string>} data URL
 */
async function loadImageData(ctx, id) {
  if (!id) return '';
  const rel = ctx.rels.get(id);
  if (!rel || !rel.path) return '';
  if (ctx.images.has(rel.path)) return ctx.images.get(rel.path);
  const file = ctx.zip.file(rel.path);
  if (!file) return '';
  const ext = rel.path.split('.').pop().toLowerCase();
  const mimeMap = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff'
  };
  const mime = mimeMap[ext] || 'image/png';
  const base64 = await file.async('base64');
  const url = 'data:' + mime + ';base64,' + base64;
  ctx.images.set(rel.path, url);
  return url;
}

/**
 * 解析普通形状与文本
 * @param {Element} sp 形状节点
 * @param {object} ctx 解析上下文
 * @param {Array} out 输出元素
 */
async function parseSp(sp, ctx, out) {
  const spPr = kid(sp, 'spPr');
  const xfrm = spPr ? kid(spPr, 'xfrm') : null;
  if (!xfrm) {
    ctx.skipped++;
    return;
  }
  const box = boxFromXfrm(xfrm, ctx);
  if (!box || box.w < 1 || box.h < 1) return;

  const style = readShapeStyle(sp, ctx.theme);
  const fillProbe = parseFill(spPr, ctx.theme, style);
  const lineProbe = parseLine(spPr, ctx.theme, style);
  const isAutoshape = !!(fillProbe && fillProbe.color && fillProbe.color !== 'none') ||
    !!(lineProbe && lineProbe.width > 0 && lineProbe.color && lineProbe.color !== 'none');
  const textInfo = extractText(sp, ctx, style ? style.fontColor : null, isAutoshape ? 'ctr' : 't');
  const geom = spPr ? kid(spPr, 'prstGeom') : null;
  const prst = geom ? geom.getAttribute('prst') || 'rect' : 'rect';
  const shapeType = mapGeometry(prst);
  let fill = fillProbe;
  const line = lineProbe;
  if (!fill && !textInfo) fill = { color: '#e7e6e6', opacity: 1 };

  const hasFill = !!(fill && fill.color && fill.color !== 'none');
  const hasLine = !!(line && line.width > 0 && line.color && line.color !== 'none');
  const scale = ctx.view.fit * Math.sqrt(ctx.group.sx * ctx.group.sy);

  if (hasFill || hasLine) {
    out.push({
      id: uid('s'),
      type: 'shape',
      shape: shapeType,
      x: box.x, y: box.y, w: Math.max(2, box.w), h: Math.max(2, box.h),
      rotation: box.rotation,
      opacity: 1,
      fill: hasFill ? fill.color : 'none',
      fillOpacity: hasFill ? (fill.opacity == null ? 1 : fill.opacity) : 1,
      stroke: hasLine ? line.color : 'none',
      strokeWidth: hasLine ? Math.max(0.5, line.width * scale) : 0,
      strokeOpacity: hasLine ? (line.opacity == null ? 1 : line.opacity) : 1,
      radius: shapeType === 'rect' && prst === 'roundRect'
        ? readRoundRadius(geom, box.w, box.h) : 0
    });
  }

  if (textInfo) {
    const ins = textInfo.insets;
    const w = Math.max(12, box.w - ins.left - ins.right);
    const h = Math.max(12, box.h - ins.top - ins.bottom);
    out.push({
      id: uid('t'),
      type: 'text',
      x: box.x + ins.left,
      y: box.y + ins.top,
      w: w, h: h,
      rotation: box.rotation,
      opacity: 1,
      text: textInfo.text,
      fontSize: textInfo.fontSize,
      fontFamily: textInfo.fontFamily,
      fontWeight: textInfo.fontWeight,
      italic: textInfo.italic,
      underline: textInfo.underline,
      color: textInfo.color,
      align: textInfo.align,
      valign: textInfo.valign,
      lineHeight: textInfo.lineHeight,
      letterSpacing: textInfo.letterSpacing
    });
  }

  if (!hasFill && !hasLine && !textInfo) ctx.skipped++;
}

/**
 * 解析图片
 * @param {Element} pic 图片节点
 * @param {object} ctx 解析上下文
 * @param {Array} out 输出元素
 */
async function parsePic(pic, ctx, out) {
  const spPr = kid(pic, 'spPr');
  const xfrm = spPr ? kid(spPr, 'xfrm') : null;
  if (!xfrm) {
    ctx.skipped++;
    return;
  }
  const box = boxFromXfrm(xfrm, ctx);
  if (!box || box.w < 1 || box.h < 1) return;
  const blip = descOne(pic, 'blip');
  const src = await loadImageData(ctx, blip ? imageRelId(blip) : '');
  if (!src) {
    ctx.skipped++;
    return;
  }
  out.push({
    id: uid('img'),
    type: 'image',
    src: src,
    x: box.x, y: box.y, w: box.w, h: box.h,
    rotation: box.rotation,
    opacity: 1,
    fit: 'cover',
    radius: 0,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    grayscale: 0,
    blur: 0
  });
}

/**
 * 解析连接线
 * @param {Element} cxn 连接线节点
 * @param {object} ctx 解析上下文
 * @param {Array} out 输出元素
 */
function parseConnector(cxn, ctx, out) {
  const spPr = kid(cxn, 'spPr');
  const xfrm = spPr ? kid(spPr, 'xfrm') : null;
  if (!xfrm) {
    ctx.skipped++;
    return;
  }
  const box = boxFromXfrm(xfrm, ctx);
  if (!box) return;
  const line = parseLine(spPr, ctx.theme, readShapeStyle(cxn, ctx.theme));
  const scale = ctx.view.fit * Math.sqrt(ctx.group.sx * ctx.group.sy);
  out.push({
    id: uid('s'),
    type: 'shape',
    shape: 'line',
    x: box.x, y: box.y,
    w: Math.max(2, box.w), h: Math.max(2, box.h),
    rotation: box.rotation,
    opacity: 1,
    fill: 'none',
    fillOpacity: 1,
    stroke: line.color && line.color !== 'none' ? line.color : '#000000',
    strokeWidth: line.width > 0 ? Math.max(0.5, line.width * scale) : 1,
    strokeOpacity: line.opacity == null ? 1 : line.opacity,
    radius: 0
  });
}

/**
 * 递归解析形状树
 * @param {Element} node 形状树节点
 * @param {object} ctx 解析上下文
 * @param {Array} out 输出元素
 */
async function parseTree(node, ctx, out) {
  const children = Array.from(node.children || []);
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.localName === 'sp') await parseSp(child, ctx, out);
    else if (child.localName === 'pic') await parsePic(child, ctx, out);
    else if (child.localName === 'cxnSp') parseConnector(child, ctx, out);
    else if (child.localName === 'grpSp') {
      const xfrm = kid(kid(child, 'grpSpPr'), 'xfrm');
      const group = xfrm ? composeGroup(xfrm, ctx) : ctx.group;
      const childCtx = Object.assign({}, ctx, { group: group });
      await parseTree(child, childCtx, out);
    } else if (child.localName === 'graphicFrame') {
      ctx.skipped++;
    } else if (child.localName === 'AlternateContent') {
      const fallback = kid(child, 'Fallback') || kid(child, 'Choice');
      if (fallback) await parseTree(fallback, ctx, out);
    }
  }
}

/**
 * 解析页面显式背景
 * @param {Element} cSld 页面节点
 * @param {object} ctx 解析上下文
 * @returns {Promise<object|null>} 背景配置
 */
async function readExplicitBackground(cSld, ctx) {
  const bg = kid(cSld, 'bg');
  if (!bg) return null;
  const bgPr = kid(bg, 'bgPr');
  if (bgPr) {
    if (kid(bgPr, 'noFill')) return null;
    const blipFill = kid(bgPr, 'blipFill');
    if (blipFill) {
      const blip = descOne(blipFill, 'blip');
      const src = await loadImageData(ctx, blip ? imageRelId(blip) : '');
      if (src) return { type: 'image', value: src, fit: 'cover' };
      return null;
    }
    const solid = kid(bgPr, 'solidFill');
    if (solid) {
      const color = parseColorNode(solid, ctx.theme);
      if (color) return { type: 'color', value: color };
    }
    const grad = kid(bgPr, 'gradFill');
    if (grad) {
      const color = parseColorNode(desc(grad, 'gs')[0], ctx.theme);
      if (color) return { type: 'color', value: color };
    }
  }
  const bgRef = kid(bg, 'bgRef');
  if (bgRef) {
    const color = parseColorNode(bgRef, ctx.theme);
    if (color) return { type: 'color', value: color };
  }
  return null;
}

/**
 * 递归解析页面、版式、母版背景
 * @param {Document} xml 当前部件 XML
 * @param {Map<string, object>} rels 当前部件关系
 * @param {object} ctx 解析上下文
 * @param {number} depth 层级，0 页面 / 1 版式 / 2 母版
 * @returns {Promise<object|null>} 背景
 */
async function resolveBackgroundPart(xml, rels, ctx, depth) {
  const cSld = descOne(xml, 'cSld') || xml.documentElement;
  const localCtx = Object.assign({}, ctx, { rels: rels });
  const explicit = await readExplicitBackground(cSld, localCtx);
  if (explicit) return explicit;
  if (depth >= 2) return null;
  const parent = findRel(rels, depth === 0 ? '/slideLayout' : '/slideMaster');
  if (!parent || !parent.path) return null;
  if (ctx.bgCache.has(parent.path)) return ctx.bgCache.get(parent.path);
  const parentXml = await readXml(ctx.zip, parent.path);
  if (!parentXml) return null;
  const parentRels = await readRels(ctx.zip, parent.path);
  const background = await resolveBackgroundPart(parentXml, parentRels, ctx, depth + 1);
  ctx.bgCache.set(parent.path, background);
  return background;
}

/**
 * 解析页面最终背景（含版式与母版继承）
 * @param {Document} xml 页面 XML
 * @param {object} ctx 解析上下文
 * @returns {Promise<object>} 背景配置
 */
async function resolveBackground(xml, ctx) {
  const key = ctx.partPath || 'slide';
  if (ctx.bgCache.has(key)) return ctx.bgCache.get(key);
  const background = await resolveBackgroundPart(xml, ctx.rels, ctx, 0);
  const result = background || { type: 'color', value: '#ffffff' };
  ctx.bgCache.set(key, result);
  return result;
}

/**
 * 解析单页
 * @param {Document} xml 页面 XML
 * @param {object} ctx 解析上下文
 * @returns {Promise<object>} 页面数据
 */
async function parseSlide(xml, ctx) {
  const cSld = descOne(xml, 'cSld') || xml.documentElement;
  const background = await resolveBackground(xml, ctx);
  const spTree = descOne(cSld, 'spTree');
  const elements = [];
  if (spTree) await parseTree(spTree, ctx, elements);
  return {
    id: uid('slide'),
    background: background,
    elements: elements.map(function (element) { return normalizeElement(element); })
  };
}

/**
 * 查找指定类型的关系
 * @param {Map<string, object>} rels 关系表
 * @param {string} suffix 类型后缀，例如 /slideLayout
 * @returns {object|null} 关系
 */
function findRel(rels, suffix) {
  let found = null;
  rels.forEach(function (rel) {
    if (!found && rel.type && rel.type.slice(-suffix.length) === suffix) found = rel;
  });
  return found;
}

/* ============================================================
 * 六、页面尺寸与导入入口
 * ============================================================ */

/**
 * 读取演示尺寸
 * @param {Document} doc presentation.xml
 * @returns {object} 尺寸（EMU）
 */
function readSlideSize(doc) {
  const size = descOne(doc, 'sldSz');
  return {
    cx: size ? numAttr(size, 'cx', DEFAULT_SLIDE_W) : DEFAULT_SLIDE_W,
    cy: size ? numAttr(size, 'cy', DEFAULT_SLIDE_H) : DEFAULT_SLIDE_H
  };
}

/**
 * 计算页面到 1280×720 画布的映射
 * @param {number} cx 宽（EMU）
 * @param {number} cy 高（EMU）
 * @returns {object} 映射参数
 */
function makeView(cx, cy) {
  const w = Math.max(1, cx / EMU_PER_PX);
  const h = Math.max(1, cy / EMU_PER_PX);
  const fit = Math.min(SLIDE_W / w, SLIDE_H / h);
  return {
    fit: fit,
    offX: (SLIDE_W - w * fit) / 2,
    offY: (SLIDE_H - h * fit) / 2
  };
}

/**
 * 收集页面顺序
 * @param {object} zip JSZip 实例
 * @param {Document} pres presentation.xml
 * @returns {Promise<string[]>} 页面路径
 */
async function collectSlidePaths(zip, pres) {
  const rels = await readRels(zip, 'ppt/presentation.xml');
  const paths = [];
  desc(pres, 'sldId').forEach(function (item) {
    const id = relId(item);
    const rel = id ? rels.get(id) : null;
    if (rel && rel.path && rel.path.indexOf('slides/') >= 0) paths.push(rel.path);
  });
  if (paths.length) return paths;
  return Object.keys(zip.files)
    .filter(function (key) { return /^ppt\/slides\/slide\d+\.xml$/.test(key); })
    .sort(function (a, b) {
      const na = Number((a.match(/slide(\d+)\.xml$/) || [0, 0])[1]);
      const nb = Number((b.match(/slide(\d+)\.xml$/) || [0, 0])[1]);
      return na - nb;
    });
}

/**
 * 导入 PPTX 文件
 * @param {File} file PPTX 文件
 * @returns {Promise<object|null>} 导入结果
 */
async function importPptx(file) {
  if (!window.JSZip) {
    toast('PPTX 导入失败：缺少 JSZip 依赖', 'warn');
    return null;
  }
  const progress = createProgress('正在导入 PPTX', '文本、形状与图片会转换为可编辑元素');
  try {
    const zip = await window.JSZip.loadAsync(file);
    const presXml = await readXml(zip, 'ppt/presentation.xml');
    if (!presXml) throw new Error('不是有效的 PPTX 文件');
    const theme = await readTheme(zip);
    const size = readSlideSize(presXml);
    const view = makeView(size.cx, size.cy);
    const paths = await collectSlidePaths(zip, presXml);
    if (!paths.length) throw new Error('没有找到幻灯片');
    const images = new Map();
    const bgCache = new Map();
    const slides = [];
    let skipped = 0;

    for (let i = 0; i < paths.length; i++) {
      progress.update('正在解析幻灯片', (i + 1) + ' / ' + paths.length, i / paths.length);
      const xml = await readXml(zip, paths[i]);
      if (!xml) {
        skipped++;
        continue;
      }
      const rels = await readRels(zip, paths[i]);
      const ctx = {
        zip: zip, rels: rels, theme: theme, view: view,
        group: rootGroup(), skipped: 0, images: images,
        partPath: paths[i], bgCache: bgCache
      };
      const slide = await parseSlide(xml, ctx);
      slides.push(slide);
      skipped += ctx.skipped;
      await tick(0);
    }

    if (!slides.length) throw new Error('没有可导入的页面');
    progress.update('正在应用', '共 ' + slides.length + ' 页', 0.96);
    state.slides = slides;
    state.current = 0;
    state.selection = [];
    state.history.past.length = 0;
    state.history.future.length = 0;
    shared.lastSnapshot = snapshot();
    renderAll();
    applyZoom();
    updateHistoryButtons();
    progress.update('导入完成', slides.length + ' 页', 1);
    await tick(160);
    toast('已导入 PPTX：' + slides.length + ' 页' +
      (skipped ? '，跳过 ' + skipped + ' 个暂不支持的对象' : ''));
    return { pages: slides.length, skipped: skipped };
  } catch (err) {
    toast('PPTX 导入失败：' + (err && err.message ? err.message : '文件无法解析'), 'warn');
    return null;
  } finally {
    progress.close();
  }
}

/* ============================================================
 * 七、8K 渲染与 PPTX 导出
 * ============================================================ */

/**
 * Blob 转 Data URL
 * @param {Blob} blob 图片数据
 * @returns {Promise<string>} data URL
 */
function blobToDataUrl(blob) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result)); };
    reader.onerror = function () { reject(new Error('图片编码失败')); };
    reader.readAsDataURL(blob);
  });
}

/**
 * 把单页渲染为高清图片（JPEG，兼顾 8K 编码速度与文件体积）
 * @param {object} slide 页面数据
 * @param {number} scale 相对 1280×720 的倍率
 * @returns {Promise<string>} JPEG data URL
 */
async function renderSlideToDataUrl(slide, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(SLIDE_W * scale);
  canvas.height = Math.round(SLIDE_H * scale);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('浏览器无法创建画布');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  await drawBackgroundToCanvas(ctx, slide.background);
  const elements = slide.elements || [];
  for (let i = 0; i < elements.length; i++) {
    await drawElementToCanvas(ctx, elements[i]);
  }
  const blob = await new Promise(function (resolve) {
    canvas.toBlob(resolve, 'image/jpeg', 0.94);
  });
  canvas.width = 1;
  canvas.height = 1;
  if (!blob) throw new Error('图片生成失败，可能内存不足');
  return blobToDataUrl(blob);
}

/**
 * 生成导出文件名中的时间戳
 * @returns {string} YYYYMMDD-HHmm
 */
function timeStamp() {
  const d = new Date();
  const pad = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
    pad(d.getHours()) + pad(d.getMinutes());
}

/**
 * 导出全部页面为 8K 图片版 PPTX
 */
async function exportPptx() {
  if (!window.PptxGenJS) {
    toast('PPTX 导出失败：缺少 PptxGenJS 依赖', 'warn');
    return;
  }
  const total = state.slides.length;
  if (!total) {
    toast('当前没有可导出的页面', 'warn');
    return;
  }
  const ok = window.confirm('将把 ' + total + ' 页导出为 8K 图片（7680×4320）并打包成 PPTX。\n\n' +
    '这是图片版 PPTX，文字不可再编辑；导出耗时较长、文件较大，确定继续吗？');
  if (!ok) return;

  const progress = createProgress('正在导出 PPTX', '8K 图片较大，导出期间请勿关闭页面');
  try {
    const pptx = new window.PptxGenJS();
    pptx.defineLayout({ name: 'PPTER_WIDE', width: 13.333, height: 7.5 });
    pptx.layout = 'PPTER_WIDE';
    for (let i = 0; i < total; i++) {
      progress.update('正在渲染 8K 图片', (i + 1) + ' / ' + total, i / total);
      await tick(20);
      let dataUrl;
      try {
        dataUrl = await renderSlideToDataUrl(state.slides[i], 6);
      } catch (err) {
        throw new Error('第 ' + (i + 1) + ' 页渲染失败：' + (err.message || '未知错误'));
      }
      const page = pptx.addSlide();
      page.addImage({ data: dataUrl, x: 0, y: 0, w: 13.333, h: 7.5 });
      progress.update('正在渲染 8K 图片', (i + 1) + ' / ' + total, (i + 1) / total * 0.94);
    }
    progress.update('正在打包 PPTX', '共 ' + total + ' 页', 0.96);
    await tick(40);
    const fileName = 'ppter-8k-' + timeStamp() + '.pptx';
    const blob = await pptx.write({ outputType: 'blob' });
    download(blob instanceof Blob ? blob : new Blob([blob], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    }), fileName);
    progress.update('导出完成', fileName, 1);
    await tick(200);
    toast('已导出 PPTX：' + total + ' 页 · 8K 图片');
  } catch (err) {
    toast('PPTX 导出失败：' + (err && err.message ? err.message : '未知错误'), 'warn');
  } finally {
    progress.close();
  }
}

/* ============================================================
 * 八、进度浮层
 * ============================================================ */

/**
 * 创建导入/导出进度浮层
 * @param {string} title 标题
 * @param {string} hint 提示
 * @returns {object} 进度控制器
 */
function createProgress(title, hint) {
  const mask = document.createElement('div');
  mask.className = 'pptx-progress';
  mask.setAttribute('role', 'status');
  mask.setAttribute('aria-live', 'polite');
  mask.innerHTML =
    '<div class="pptx-progress-card">' +
    '<div class="pptx-progress-title"></div>' +
    '<div class="pptx-progress-text"></div>' +
    '<div class="pptx-progress-bar"><i></i></div>' +
    '<div class="pptx-progress-hint"></div>' +
    '</div>';
  const titleNode = mask.querySelector('.pptx-progress-title');
  const textNode = mask.querySelector('.pptx-progress-text');
  const bar = mask.querySelector('.pptx-progress-bar i');
  const hintNode = mask.querySelector('.pptx-progress-hint');
  titleNode.textContent = title || '处理中';
  textNode.textContent = '准备中…';
  hintNode.textContent = hint || '';
  document.body.appendChild(mask);
  return {
    /**
     * 更新进度
     * @param {string} text 主文案
     * @param {string} detail 明细
     * @param {number} ratio 0~1
     */
    update: function (text, detail, ratio) {
      if (text) textNode.textContent = text;
      if (detail) titleNode.textContent = title + ' · ' + detail;
      if (ratio != null) {
        bar.style.width = (clampNumber(ratio, 0, 1) * 100).toFixed(1) + '%';
      }
    },
    /**
     * 关闭浮层
     */
    close: function () {
      mask.remove();
    }
  };
}

export { importPptx, exportPptx };
