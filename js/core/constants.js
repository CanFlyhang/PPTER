/* ============================================================
 * 常量：画布尺寸、存储键、字体、渐变、形状、手柄
 * 模块：js/core/constants.js（拆分自 index.html，可继续迭代）
 * ============================================================ */

/* ============================================================
 * 一、常量与配置
 * ============================================================ */
const SLIDE_W = 1280;

const SLIDE_H = 720;

const STORAGE_KEY = 'ppter.deck.v1';

const HISTORY_LIMIT = 60;

const SNAP_THRESHOLD = 6;

const MIN_SIZE = 8;

const AUTOSAVE_DELAY = 900;

/** 单张图片上限：base64 写入 localStorage 后约膨胀 1/3，2MB 源文件仍在安全范围 */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** 可选字体列表 */
const FONT_FAMILIES = [
  { name: '默认', value: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { name: '黑体', value: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif' },
  { name: '宋体', value: '"Songti SC", "SimSun", "Noto Serif SC", serif' },
  { name: '楷体', value: '"Kaiti SC", "KaiTi", "STKaiti", serif' },
  { name: '等宽', value: '"Consolas", "Courier New", monospace' },
  { name: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { name: 'Impact', value: 'Impact, "Arial Black", sans-serif' },
  { name: 'Arial', value: 'Arial, Helvetica, sans-serif' }
];

/** 背景渐变预设（灰白中性色系，深浅交错便于预览） */
const GRADIENTS = [
  { id: 'graphite', angle: 135, stops: [[0.0, '#18181b'], [0.55, '#3f3f46'], [1.0, '#71717a']] },
  { id: 'silver', angle: 135, stops: [[0.0, '#fafafa'], [1.0, '#d4d4d8']] },
  { id: 'slate', angle: 145, stops: [[0.0, '#3f3f46'], [1.0, '#a1a1aa']] },
  { id: 'fog', angle: 135, stops: [[0.0, '#ffffff'], [1.0, '#e4e4e7']] },
  { id: 'ink', angle: 160, stops: [[0.0, '#0a0a0a'], [0.6, '#27272a'], [1.0, '#52525b']] },
  { id: 'stone', angle: 135, stops: [[0.0, '#e4e4e7'], [0.5, '#f4f4f5'], [1.0, '#d4d4d8']] }
];

/** 背景色板（灰阶） */
const BG_SWATCHES = [
  '#ffffff', '#fafafa', '#f4f4f5', '#e4e4e7',
  '#d4d4d8', '#a1a1aa', '#71717a', '#52525b',
  '#3f3f46', '#27272a', '#18181b', '#0a0a0a'
];

/** 形状定义：图标 path + 默认尺寸 */
const SHAPES = [
  { type: 'rect', name: '矩形', path: 'M4 5h16v14H4z', w: 320, h: 200 },
  { type: 'ellipse', name: '圆形', path: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', w: 240, h: 240 },
  { type: 'triangle', name: '三角', path: 'M12 4l8 15H4z', w: 240, h: 210 },
  { type: 'diamond', name: '菱形', path: 'M12 3l8 9-8 9-8-9z', w: 220, h: 220 },
  { type: 'star', name: '星形', path: 'M12 3l2.6 5.6 6.1.8-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.4l6.1-.8z', w: 210, h: 210 },
  { type: 'arrow', name: '箭头', path: 'M3 9h11V5l7 7-7 7v-4H3z', w: 300, h: 170 },
  { type: 'line', name: '直线', path: 'M4 19L20 5', w: 300, h: 8 },
  { type: 'roundrect', name: '圆角框', path: 'M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', w: 320, h: 200 }
];

/** 缩放手柄方向定义 */
const HANDLE_DIRS = [
  { d: 'nw', x: 0, y: 0 }, { d: 'n', x: 50, y: 0 }, { d: 'ne', x: 100, y: 0 },
  { d: 'e', x: 100, y: 50 }, { d: 'se', x: 100, y: 100 }, { d: 's', x: 50, y: 100 },
  { d: 'sw', x: 0, y: 100 }, { d: 'w', x: 0, y: 50 }
];

export { SLIDE_W, SLIDE_H, STORAGE_KEY, HISTORY_LIMIT, SNAP_THRESHOLD, MIN_SIZE, AUTOSAVE_DELAY, MAX_IMAGE_BYTES, FONT_FAMILIES, GRADIENTS, BG_SWATCHES, SHAPES, HANDLE_DIRS };
