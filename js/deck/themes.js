/* ============================================================
 * 内置主题包：8 套主题、查询与规范化
 * 模块：js/deck/themes.js（2.0-M1 新增，契约见 docs/SCHEMA-V2.md §6）
 *
 * 约束（AC-M1-03 / AC-M1-13）：
 * - 纯数据 + 纯函数：不读写 localStorage、不依赖 DOM / state；
 * - 主题形状与 core/schema.js 的 theme 完全一致，只允许增加可选字段；
 * - 字体只从 core/constants.js 的 FONT_FAMILIES 白名单中选择；
 * - 换主题只影响后续生成与校验，不回改既有元素。
 * ============================================================ */
import { FONT_FAMILIES } from '../core/constants.js';
import { createDefaultTheme, isHexColor, mergeTheme } from '../core/schema.js';

/** 白名单字体查询：不引入任何新字体文件 */
const FONT_VALUES = FONT_FAMILIES.map(function (item) { return item.value; });

/** 取白名单字体值，找不到时回退默认字体 */
function pickFont(value) {
  return FONT_VALUES.indexOf(value) >= 0 ? value : FONT_FAMILIES[0].value;
}

/**
 * 8 套内置主题
 * 每套都满足 schema 的 theme 形状：palette / typeScale / lineHeight / radius / decoration / image
 */
const THEMES = [
  {
    id: 'academic',
    name: '学术严谨',
    preview: { bg: '#fbfaf7', primary: '#1f2933', accent: '#8a5a2b', fontFamily: FONT_FAMILIES[2].value },
    fontFamily: FONT_FAMILIES[2].value,
    palette: {
      primary: '#1f2933',
      secondary: '#52606d',
      accent: '#8a5a2b',
      neutrals: ['#fbfaf7', '#efece5', '#c9c4b8', '#616a73', '#1f2933']
    },
    typeScale: { display: 56, title: 36, subtitle: 22, body: 16, caption: 12 },
    lineHeight: 1.45,
    radius: 6,
    decoration: { budget: 2, style: 'rule' },
    image: { radius: 4, saturation: 0.9, overlay: 'none' }
  },
  {
    id: 'tech-dark',
    name: '科技深色',
    preview: { bg: '#0b1220', primary: '#e6f1ff', accent: '#38bdf8', fontFamily: FONT_FAMILIES[0].value },
    fontFamily: FONT_FAMILIES[0].value,
    palette: {
      primary: '#e6f1ff',
      secondary: '#93a4b8',
      accent: '#38bdf8',
      neutrals: ['#0b1220', '#111a2b', '#1e293b', '#93a4b8', '#e2e8f0']
    },
    typeScale: { display: 68, title: 42, subtitle: 24, body: 16, caption: 12 },
    lineHeight: 1.4,
    radius: 14,
    decoration: { budget: 5, style: 'glow' },
    image: { radius: 12, saturation: 1.05, overlay: 'ink' }
  },
  {
    id: 'minimal-white',
    name: '极简白',
    preview: { bg: '#ffffff', primary: '#111111', accent: '#6b7280', fontFamily: FONT_FAMILIES[0].value },
    fontFamily: FONT_FAMILIES[0].value,
    palette: {
      primary: '#111111',
      secondary: '#6b7280',
      accent: '#111111',
      neutrals: ['#ffffff', '#f5f5f5', '#e5e5e5', '#737373', '#111111']
    },
    typeScale: { display: 72, title: 44, subtitle: 24, body: 16, caption: 12 },
    lineHeight: 1.3,
    radius: 4,
    decoration: { budget: 2, style: 'minimal' },
    image: { radius: 0, saturation: 1, overlay: 'none' }
  },
  {
    id: 'business-blue',
    name: '商务蓝',
    preview: { bg: '#f7f9fc', primary: '#0f2a4a', accent: '#1d6feb', fontFamily: FONT_FAMILIES[1].value },
    fontFamily: FONT_FAMILIES[1].value,
    palette: {
      primary: '#0f2a4a',
      secondary: '#334e68',
      accent: '#1d6feb',
      neutrals: ['#f7f9fc', '#e3ebf5', '#b7c6d9', '#486581', '#0f2a4a']
    },
    typeScale: { display: 60, title: 38, subtitle: 24, body: 16, caption: 12 },
    lineHeight: 1.38,
    radius: 10,
    decoration: { budget: 4, style: 'block' },
    image: { radius: 8, saturation: 1, overlay: 'none' }
  },
  {
    id: 'vivid-orange',
    name: '活力橙',
    preview: { bg: '#fffdf8', primary: '#1a1a1a', accent: '#f97316', fontFamily: FONT_FAMILIES[1].value },
    fontFamily: FONT_FAMILIES[1].value,
    palette: {
      primary: '#1a1a1a',
      secondary: '#57534e',
      accent: '#f97316',
      neutrals: ['#fffdf8', '#fef0e2', '#f5c99b', '#78716c', '#1a1a1a']
    },
    typeScale: { display: 66, title: 42, subtitle: 26, body: 17, caption: 12 },
    lineHeight: 1.4,
    radius: 16,
    decoration: { budget: 6, style: 'bold' },
    image: { radius: 14, saturation: 1.08, overlay: 'none' }
  },
  {
    id: 'humanist-serif',
    name: '人文衬线',
    preview: { bg: '#fbf8f2', primary: '#2b2118', accent: '#9a6b3f', fontFamily: FONT_FAMILIES[2].value },
    fontFamily: FONT_FAMILIES[2].value,
    palette: {
      primary: '#2b2118',
      secondary: '#6b5b4b',
      accent: '#9a6b3f',
      neutrals: ['#fbf8f2', '#f0e9dc', '#cfc1ab', '#7a6a58', '#2b2118']
    },
    typeScale: { display: 58, title: 38, subtitle: 24, body: 17, caption: 13 },
    lineHeight: 1.5,
    radius: 8,
    decoration: { budget: 3, style: 'rule' },
    image: { radius: 6, saturation: 0.92, overlay: 'stone' }
  },
  {
    id: 'data-dense',
    name: '数据密集',
    preview: { bg: '#f8fafc', primary: '#0f172a', accent: '#0ea5e9', fontFamily: FONT_FAMILIES[6].value },
    fontFamily: FONT_FAMILIES[6].value,
    palette: {
      primary: '#0f172a',
      secondary: '#475569',
      accent: '#0ea5e9',
      neutrals: ['#f8fafc', '#e2e8f0', '#94a3b8', '#475569', '#0f172a']
    },
    typeScale: { display: 52, title: 32, subtitle: 20, body: 14, caption: 11 },
    lineHeight: 1.25,
    radius: 4,
    decoration: { budget: 2, style: 'grid' },
    image: { radius: 2, saturation: 1, overlay: 'none' }
  },
  {
    id: 'launch-big',
    name: '发布会大字',
    preview: { bg: '#0a0a0a', primary: '#ffffff', accent: '#f43f5e', fontFamily: FONT_FAMILIES[7].value },
    fontFamily: FONT_FAMILIES[7].value,
    palette: {
      primary: '#ffffff',
      secondary: '#d4d4d8',
      accent: '#f43f5e',
      neutrals: ['#0a0a0a', '#18181b', '#3f3f46', '#a1a1aa', '#ffffff']
    },
    typeScale: { display: 104, title: 64, subtitle: 28, body: 18, caption: 12 },
    lineHeight: 1.15,
    radius: 6,
    decoration: { budget: 3, style: 'bold' },
    image: { radius: 0, saturation: 1, overlay: 'ink' }
  }
];

/** 主题索引，避免每次线性查找 */
const THEME_INDEX = THEMES.reduce(function (map, theme) {
  map[theme.id] = theme;
  return map;
}, Object.create(null));

/**
 * 按 id 取主题；未知 id 回退默认主题
 * @param {string} id 主题 id
 * @returns {object} 主题对象
 */
function getTheme(id) {
  return THEME_INDEX[String(id || '')] || mergeTheme(createDefaultTheme());
}

/**
 * 列出主题卡片所需的轻量信息
 * @returns {Array} [{id, name, preview}]
 */
function listThemes() {
  return THEMES.map(function (theme) {
    return {
      id: theme.id,
      name: theme.name,
      preview: Object.assign({}, theme.preview)
    };
  });
}

/**
 * 规范化主题：字段补齐、非法颜色回退、字阶夹取
 * @param {object} input 任意主题
 * @returns {object} 字段齐全的主题
 */
function normalizeTheme(input) {
  const merged = mergeTheme(input);
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = Object.assign({}, merged);
  out.id = typeof src.id === 'string' && src.id ? src.id : merged.id;
  out.name = typeof src.name === 'string' && src.name ? src.name : merged.name;
  out.fontFamily = pickFont(src.fontFamily || merged.fontFamily);

  ['primary', 'secondary', 'accent'].forEach(function (key) {
    if (!isHexColor(out.palette[key])) out.palette[key] = createDefaultTheme().palette[key];
  });
  out.palette.neutrals = (Array.isArray(out.palette.neutrals) ? out.palette.neutrals : [])
    .filter(isHexColor).slice(0, 5);
  while (out.palette.neutrals.length < 5) {
    out.palette.neutrals.push(createDefaultTheme().palette.neutrals[out.palette.neutrals.length]);
  }

  ['display', 'title', 'subtitle', 'body', 'caption'].forEach(function (key) {
    const value = Number(out.typeScale[key]);
    out.typeScale[key] = isFinite(value) ? Math.min(200, Math.max(8, Math.round(value))) : createDefaultTheme().typeScale[key];
  });
  const lineHeight = Number(out.lineHeight);
  out.lineHeight = isFinite(lineHeight) ? Math.min(2.2, Math.max(1, lineHeight)) : 1.35;
  const radius = Number(out.radius);
  out.radius = isFinite(radius) ? Math.min(48, Math.max(0, Math.round(radius))) : 12;
  const budget = Number(out.decoration.budget);
  out.decoration.budget = isFinite(budget) ? Math.min(8, Math.max(0, Math.round(budget))) : 4;
  return out;
}

/**
 * 主题字阶去重列表，供生成与校验共用
 * @param {object} theme 主题
 * @returns {number[]} 5 级字阶
 */
function themeScale(theme) {
  const t = normalizeTheme(theme);
  return ['display', 'title', 'subtitle', 'body', 'caption'].map(function (key) {
    return t.typeScale[key];
  });
}

export { THEMES, getTheme, listThemes, normalizeTheme, themeScale };
