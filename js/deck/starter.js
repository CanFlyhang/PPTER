/* ============================================================
 * 示例演示文稿
 * 模块：js/deck/starter.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { FONT_FAMILIES } from '../core/constants.js';
import { uid } from '../core/utils.js';

/* ============================================================
 * 十五、示例演示文稿
 * ============================================================ */

/**
 * 创建初始示例幻灯片
 */
function createStarterDeck() {
  const fHead = FONT_FAMILIES[1].value;
  const fDefault = FONT_FAMILIES[0].value;

  // 第 1 页：封面
  const cover = {
    id: uid('slide'),
    background: { type: 'gradient', value: 'graphite' },
    elements: [
      {
        id: uid('s'), type: 'shape', shape: 'ellipse',
        x: 830, y: -180, w: 560, h: 560, rotation: 0,
        fill: '#ffffff', fillOpacity: 0.07, stroke: '#ffffff', strokeWidth: 0,
        strokeOpacity: 1, radius: 0, opacity: 1
      },
      {
        id: uid('s'), type: 'shape', shape: 'ellipse',
        x: 980, y: 400, w: 320, h: 320, rotation: 0,
        fill: '#ffffff', fillOpacity: 0.05, stroke: '#ffffff', strokeWidth: 0,
        strokeOpacity: 1, radius: 0, opacity: 1
      },
      {
        id: uid('t'), type: 'text',
        x: 118, y: 176, w: 720, h: 210, rotation: 0,
        text: '用浏览器\n重新想象演示',
        fontSize: 78, fontFamily: fHead, fontWeight: 800,
        italic: false, underline: false, color: '#ffffff',
        align: 'left', valign: 'top', lineHeight: 1.16, letterSpacing: 0, opacity: 1
      },
      {
        id: uid('t'), type: 'text',
        x: 122, y: 410, w: 660, h: 44, rotation: 0,
        text: 'PPTER · 一个轻量的网页版 PPT 编辑器',
        fontSize: 24, fontFamily: fDefault, fontWeight: 400,
        italic: false, underline: false, color: '#ffffff',
        align: 'left', valign: 'top', lineHeight: 1.4, letterSpacing: 0.5, opacity: 0.82
      },
      {
        id: uid('s'), type: 'shape', shape: 'rect',
        x: 122, y: 486, w: 64, h: 5, rotation: 0,
        fill: '#ffffff', fillOpacity: 0.9, stroke: '#ffffff', strokeWidth: 0,
        strokeOpacity: 1, radius: 3, opacity: 1
      },
      {
        id: uid('t'), type: 'text',
        x: 122, y: 520, w: 660, h: 34, rotation: 0,
        text: '双击文字即可编辑 · 右侧面板调整样式 · 按 F5 全屏演示',
        fontSize: 16, fontFamily: fDefault, fontWeight: 400,
        italic: false, underline: false, color: '#ffffff',
        align: 'left', valign: 'top', lineHeight: 1.5, letterSpacing: 0.4, opacity: 0.62
      }
    ]
  };

  // 第 2 页：核心能力
  const cards = [
    { no: '01', title: '自由排版', desc: '拖拽、缩放、旋转，配合吸附与辅助线，快速搭出专业版式。' },
    { no: '02', title: '属性可控', desc: '字体、色彩、描边、圆角、透明度，一切细节都能精确调节。' },
    { no: '03', title: '即刻交付', desc: '支持 JSON 存档与 PNG 导出，作品可以随时带走、随时分享。' }
  ];
  const content = {
    id: uid('slide'),
    background: { type: 'color', value: '#f5f5f6' },
    elements: []
  };
  content.elements.push({
    id: uid('t'), type: 'text',
    x: 120, y: 82, w: 620, h: 60, rotation: 0,
    text: '核心能力',
    fontSize: 42, fontFamily: fHead, fontWeight: 700,
    italic: false, underline: false, color: '#18181b',
    align: 'left', valign: 'top', lineHeight: 1.3, letterSpacing: 0, opacity: 1
  });
  content.elements.push({
    id: uid('s'), type: 'shape', shape: 'rect',
    x: 122, y: 156, w: 56, h: 6, rotation: 0,
    fill: '#27272a', fillOpacity: 1, stroke: '#27272a', strokeWidth: 0,
    strokeOpacity: 1, radius: 3, opacity: 1
  });
  cards.forEach(function (card, i) {
    const x = 120 + i * 360;
    content.elements.push({
      id: uid('s'), type: 'shape', shape: 'rect',
      x: x, y: 224, w: 320, h: 316, rotation: 0,
      fill: '#ffffff', fillOpacity: 1, stroke: '#e4e4e7', strokeWidth: 2,
      strokeOpacity: 1, radius: 24, opacity: 1
    });
    content.elements.push({
      id: uid('t'), type: 'text',
      x: x + 32, y: 258, w: 120, h: 56, rotation: 0,
      text: card.no,
      fontSize: 40, fontFamily: fDefault, fontWeight: 800,
      italic: false, underline: false, color: '#a1a1aa',
      align: 'left', valign: 'top', lineHeight: 1.2, letterSpacing: 1, opacity: 1
    });
    content.elements.push({
      id: uid('t'), type: 'text',
      x: x + 32, y: 340, w: 256, h: 40, rotation: 0,
      text: card.title,
      fontSize: 24, fontFamily: fHead, fontWeight: 700,
      italic: false, underline: false, color: '#18181b',
      align: 'left', valign: 'top', lineHeight: 1.3, letterSpacing: 0, opacity: 1
    });
    content.elements.push({
      id: uid('t'), type: 'text',
      x: x + 32, y: 394, w: 256, h: 120, rotation: 0,
      text: card.desc,
      fontSize: 15, fontFamily: fDefault, fontWeight: 400,
      italic: false, underline: false, color: '#71717a',
      align: 'left', valign: 'top', lineHeight: 1.75, letterSpacing: 0.2, opacity: 1
    });
  });
  content.elements.push({
    id: uid('t'), type: 'text',
    x: 120, y: 600, w: 900, h: 44, rotation: 0,
    text: '提示：选中元素后，右侧面板可精确调整位置、尺寸与样式。',
    fontSize: 15, fontFamily: fDefault, fontWeight: 400,
    italic: false, underline: false, color: '#a1a1aa',
    align: 'left', valign: 'top', lineHeight: 1.5, letterSpacing: 0.2, opacity: 1
  });

  // 第 3 页：结尾
  const end = {
    id: uid('slide'),
    background: { type: 'gradient', value: 'ink' },
    elements: [
      {
        id: uid('s'), type: 'shape', shape: 'ellipse',
        x: 760, y: 120, w: 620, h: 620, rotation: 0,
        fill: '#ffffff', fillOpacity: 0.08, stroke: '#ffffff', strokeWidth: 0,
        strokeOpacity: 1, radius: 0, opacity: 1
      },
      {
        id: uid('t'), type: 'text',
        x: 140, y: 268, w: 1000, h: 110, rotation: 0,
        text: '开始你的创作',
        fontSize: 84, fontFamily: fHead, fontWeight: 800,
        italic: false, underline: false, color: '#ffffff',
        align: 'left', valign: 'top', lineHeight: 1.2, letterSpacing: 1, opacity: 1
      },
      {
        id: uid('t'), type: 'text',
        x: 144, y: 392, w: 900, h: 90, rotation: 0,
        text: '所有内容都在浏览器本地运行，无需安装任何软件。\n做完后可按 F5 演示，或导出 PNG 分享。',
        fontSize: 20, fontFamily: fDefault, fontWeight: 400,
        italic: false, underline: false, color: '#d4d4d8',
        align: 'left', valign: 'top', lineHeight: 1.8, letterSpacing: 0.3, opacity: 1
      }
    ]
  };

  return [cover, content, end];
}

export { createStarterDeck };
