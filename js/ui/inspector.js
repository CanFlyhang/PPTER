/* ============================================================
 * 属性面板与属性条的构建
 * 模块：js/ui/inspector.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { BG_SWATCHES, FONT_FAMILIES, GRADIENTS } from '../core/constants.js';
import { el } from '../core/dom.js';
import { state } from '../core/state.js';
import { currentSlide, esc, round, selectedElements } from '../core/utils.js';
import { ddHtml } from './dropdown.js';

/* ============================================================
 * 十一、属性面板
 * ============================================================ */

/**
 * 渲染属性条（顶部横向）与完整属性浮层
 */
function renderInspector() {
  renderPropsBar();
  if (state.propsPopOpen) renderPropsPop();
}

/**
 * 渲染顶部属性条内容（按选中状态切换）
 */
function renderPropsBar() {
  const els = selectedElements();
  if (!els.length) {
    el.propsBar.innerHTML = buildSlidePropsBar();
    return;
  }
  if (els.length === 1) {
    el.propsBar.innerHTML = buildElementPropsBar(els[0]);
    return;
  }
  el.propsBar.innerHTML = buildMultiPropsBar(els.length);
}

/**
 * 渲染"更多"浮层中的完整属性面板
 */
function renderPropsPop() {
  const els = selectedElements();
  if (!els.length) {
    el.propsPop.innerHTML = buildSlideInspector();
    return;
  }
  if (els.length === 1) {
    el.propsPop.innerHTML = buildElementInspector(els[0]);
    return;
  }
  el.propsPop.innerHTML = buildMultiInspector();
}

/**
 * 属性条：数值输入控件
 */
function pbNumber(label, prop, value, step) {
  return '<div class="pb-field"><label>' + esc(label) + '</label>' +
    '<input type="number" data-prop="' + prop + '" step="' + (step || 1) + '" value="' +
    round(value, 1) + '" /></div>';
}

/**
 * 属性条：颜色选择控件
 */
function pbColor(label, prop, value) {
  return '<div class="pb-color"><label>' + esc(label) + '</label>' +
    '<input type="color" data-prop="' + prop + '" value="' + esc(value || '#000000') + '" /></div>';
}

/**
 * 属性条：图标按钮
 */
function pbIconBtn(act, icon, title, extraClass) {
  return '<button class="pb-icon' + (extraClass ? ' ' + extraClass : '') + '" data-act="' + act +
    '" title="' + esc(title) + '"><svg class="icon"><use href="#' + icon + '"/></svg></button>';
}

/**
 * 属性条：画布对齐按钮组
 */
function pbAlignGroup() {
  return '<div class="pb-icons">' +
    pbIconBtn('align-left', 'i-align-left', '左对齐') +
    pbIconBtn('align-center-h', 'i-align-center-h', '水平居中') +
    pbIconBtn('align-right', 'i-align-right', '右对齐') +
    pbIconBtn('align-top', 'i-align-top', '顶部对齐') +
    pbIconBtn('align-middle-v', 'i-align-middle-v', '垂直居中') +
    pbIconBtn('align-bottom', 'i-align-bottom', '底部对齐') +
    '</div>';
}

/**
 * 属性条：图层顺序按钮组
 */
function pbLayerGroup() {
  return '<div class="pb-icons">' +
    pbIconBtn('arrange-front', 'i-front', '置顶') +
    pbIconBtn('arrange-back', 'i-back', '置底') +
    '<button class="pb-icon" data-act="arrange-up" title="上移一层">↑</button>' +
    '<button class="pb-icon" data-act="arrange-down" title="下移一层">↓</button>' +
    '</div>';
}

/**
 * 属性条：复制与删除
 */
function pbActionGroup() {
  return '<div class="pb-icons">' +
    pbIconBtn('duplicate', 'i-copy', '复制') +
    pbIconBtn('delete', 'i-trash', '删除', 'danger') +
    '</div>';
}

/**
 * 属性条：未选中元素时的幻灯片设置
 */
function buildSlidePropsBar() {
  const slide = currentSlide();
  if (!slide) return '';
  const bg = slide.background || { type: 'color', value: '#ffffff' };
  const colorValue = bg.type === 'color' ? bg.value : '#ffffff';

  return '' +
    '<span class="pb-tag">幻灯片</span>' +
    '<span class="pb-note">1280 × 720 · 16:9</span>' +
    '<span class="pb-sep"></span>' +
    '<span class="pb-label">背景</span>' +
    '<div class="pb-swatches">' +
      BG_SWATCHES.map(function (c) {
        return '<button class="pb-sw" data-bg-color="' + c + '" title="' + c + '" style="background:' + c + '"></button>';
      }).join('') +
    '</div>' +
    '<div class="pb-color"><label>自定义</label>' +
      '<input type="color" data-bg-picker title="选择画布背景色" value="' + esc(colorValue) + '" /></div>' +
    '<span class="pb-sep"></span>' +
    '<span class="pb-label">渐变</span>' +
    '<div class="pb-grads">' +
      GRADIENTS.map(function (g) {
        const css = 'linear-gradient(' + g.angle + 'deg, ' +
          g.stops.map(function (s) { return s[1] + ' ' + (s[0] * 100) + '%'; }).join(', ') + ')';
        return '<button class="pb-grad" data-bg-gradient="' + g.id + '" title="' + esc(g.id) +
          '" style="background:' + css + '"></button>';
      }).join('') +
    '</div>' +
    '<span class="pb-sep"></span>' +
    '<button class="pb-icon" data-act="bg-image" title="上传背景图片">' +
      '<svg class="icon"><use href="#i-image"/></svg>' +
    '</button>';
}

/**
 * 属性条：单个元素的高频属性
 */
function buildElementPropsBar(element) {
  const isText = element.type === 'text';
  const isShape = element.type === 'shape';
  const isImage = element.type === 'image';
  const tag = isText ? '文本' : isShape ? '形状 · ' + shapeName(element.shape) : '图片';

  let html = '<span class="pb-tag">' + esc(tag) + '</span><span class="pb-sep"></span>';
  html += pbNumber('X', 'x', element.x) + pbNumber('Y', 'y', element.y);
  html += pbNumber('宽', 'w', element.w, 1) + pbNumber('高', 'h', element.h, 1);
  html += pbNumber('旋转', 'rotation', element.rotation || 0, 1);
  html += '<span class="pb-sep"></span>';

  if (isText) {
    html += pbColor('颜色', 'color', element.color) +
      pbNumber('字号', 'fontSize', element.fontSize, 1) +
      '<div class="pb-icons">' +
        '<button class="pb-icon' + ((element.fontWeight || 400) >= 600 ? ' on' : '') + '" data-act="bold" title="加粗">B</button>' +
        '<button class="pb-icon' + (element.italic ? ' on' : '') + '" data-act="italic" title="斜体" style="font-style:italic">I</button>' +
        '<button class="pb-icon' + (element.underline ? ' on' : '') + '" data-act="underline" title="下划线" style="text-decoration:underline">U</button>' +
      '</div>';
  } else if (isShape) {
    if (element.shape !== 'line') html += pbColor('填充', 'fill', element.fill);
    html += pbColor('描边', 'stroke', element.stroke);
    html += pbNumber('描边', 'strokeWidth', element.strokeWidth || 0, 1);
    html += pbNumber('圆角', 'radius', element.radius || 0, 1);
  } else if (isImage) {
    html += pbNumber('圆角', 'radius', element.radius || 0, 1);
    html += ddHtml({
      prop: 'fit',
      value: element.fit || 'cover',
      variant: 'pb',
      ariaLabel: '图片填充方式',
      options: [
        { value: 'cover', label: '裁剪填满' },
        { value: 'contain', label: '完整显示' }
      ]
    });
    html += '<button class="pb-icon" data-act="replace-image" title="替换图片">' +
      '<svg class="icon"><use href="#i-image"/></svg></button>';
  }

  html += '<span class="pb-sep"></span>' + pbAlignGroup();
  html += '<span class="pb-sep"></span>' + pbLayerGroup() + pbActionGroup();
  return html;
}

/**
 * 属性条：多选状态
 */
function buildMultiPropsBar(count) {
  return '<span class="pb-tag">已选 ' + count + ' 个元素</span>' +
    '<span class="pb-sep"></span>' + pbAlignGroup() +
    '<span class="pb-sep"></span>' + pbActionGroup();
}

/**
 * 幻灯片属性面板（未选中元素时）
 */
function buildSlideInspector() {
  const slide = currentSlide();
  if (!slide) return '';
  const bg = slide.background || { type: 'color', value: '#ffffff' };
  const colorValue = bg.type === 'color' ? bg.value : '#ffffff';

  return '' +
    '<div class="insp-group">' +
      '<div class="insp-title">画布</div>' +
      '<div class="insp-note">1280 × 720 px · 16:9 宽屏</div>' +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">背景色</span></div>' +
      '<div class="swatches">' +
        BG_SWATCHES.map(function (c) {
          return '<button class="sw" data-bg-color="' + c + '" title="' + c + '" ' +
            'style="background:' + c + '"></button>';
        }).join('') +
      '</div>' +
      '<div style="margin-top:10px">' +
        '<div class="field-color" style="height:32px">' +
          '<label>自定义颜色</label>' +
          '<input type="color" data-bg-picker title="点击色块选择画布背景色" value="' + esc(colorValue) + '" />' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">渐变背景</span></div>' +
      '<div class="grad-list">' +
        GRADIENTS.map(function (g) {
          const css = 'linear-gradient(' + g.angle + 'deg, ' +
            g.stops.map(function (s) { return s[1] + ' ' + (s[0] * 100) + '%'; }).join(', ') + ')';
          return '<button class="grad-item" data-bg-gradient="' + g.id + '" title="' +
            esc(g.id) + '" style="background:' + css + '"></button>';
        }).join('') +
      '</div>' +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">背景图片</span></div>' +
      '<button class="btn btn-ghost btn-block" data-act="bg-image" style="height:30px;font-size:11.5px">' +
        '<svg class="icon"><use href="#i-image"/></svg>上传背景图片' +
      '</button>' +
      (bg.type === 'image'
        ? '<div class="insp-note" style="margin-top:8px">当前已使用背景图片；点击色块或渐变可替换，下面可直接叠加 80% 渐变遮罩。</div>' +
          '<div class="grad-list" style="margin-top:8px">' +
            GRADIENTS.map(function (g) {
              const css = 'linear-gradient(' + g.angle + 'deg, ' +
                g.stops.map(function (s) { return s[1] + ' ' + (s[0] * 100) + '%'; }).join(', ') + ')';
              return '<button class="grad-item" data-bg-overlay="' + g.id + '" title="80% ' +
                esc(g.id) + ' 遮罩" style="background:' + css + '"></button>';
            }).join('') +
          '</div>' +
          '<button class="btn btn-ghost btn-block" data-bg-overlay="none" style="height:28px;font-size:11px;margin-top:8px">移除遮罩</button>'
        : '') +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="section-note">' +
        '<svg class="icon"><use href="#i-info"/></svg>' +
        '<span>在画布中选中一个元素后，这里会显示位置、大小、颜色与文字等详细属性。</span>' +
      '</div>' +
    '</div>';
}

/**
 * 单个元素的属性面板
 */
function buildElementInspector(element) {
  const isText = element.type === 'text';
  const isShape = element.type === 'shape';
  const isImage = element.type === 'image';
  let html = '';

  html += '<div class="insp-group">' +
    '<div class="insp-head">' +
      '<span class="tag">' +
        (isText ? '文本' : isShape ? '形状 · ' + shapeName(element.shape) : '图片') +
      '</span>' +
      '<button class="mini-btn" data-act="delete" title="删除元素" style="width:24px;height:24px">' +
        '<svg class="icon"><use href="#i-trash"/></svg></button>' +
    '</div>' +
    '<div class="grid2">' +
      fieldNumber('X', 'x', element.x) +
      fieldNumber('Y', 'y', element.y) +
    '</div>' +
    '<div class="grid2">' +
      fieldNumber('宽', 'w', element.w, 1) +
      fieldNumber('高', 'h', element.h, 1) +
    '</div>' +
    '<div class="grid2">' +
      fieldNumber('旋转', 'rotation', element.rotation || 0, 1) +
      '<div class="field"><label>透明</label>' +
        '<input type="number" data-prop="opacity" min="0" max="100" step="5" value="' +
        Math.round((element.opacity == null ? 1 : element.opacity) * 100) + '" /><span class="suffix">%</span></div>' +
    '</div>' +
  '</div>';

  if (isText) {
    html += '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">文字样式</span></div>' +
      '<div class="field"><label>字体</label>' +
        ddHtml({
          prop: 'fontFamily',
          value: element.fontFamily,
          variant: 'bare',
          ariaLabel: '字体',
          options: FONT_FAMILIES.map(function (f) { return { value: f.value, label: f.name }; })
        }) +
      '</div>' +
      '<div class="grid2" style="margin-top:6px">' +
        fieldNumber('字号', 'fontSize', element.fontSize, 1) +
        '<div class="field"><label>行高</label>' +
          '<input type="number" data-prop="lineHeight" step="0.05" min="0.6" max="4" value="' +
          (element.lineHeight || 1.35) + '" /></div>' +
      '</div>' +
      '<div class="grid2" style="margin-top:6px">' +
        '<div class="field"><label>字距</label>' +
          '<input type="number" data-prop="letterSpacing" step="0.5" value="' +
          (element.letterSpacing || 0) + '" /><span class="suffix">px</span></div>' +
        '<div class="field-color" style="height:30px;padding:0 8px">' +
          '<label>颜色</label><input type="color" data-prop="color" value="' + esc(element.color || '#1a1a1a') + '" />' +
        '</div>' +
      '</div>' +
      '<div class="btn-row" style="margin-top:8px">' +
        '<button class="toggle' + ((element.fontWeight || 400) >= 600 ? ' on' : '') + '" data-act="bold" title="加粗">B</button>' +
        '<button class="toggle' + (element.italic ? ' on' : '') + '" data-act="italic" title="斜体" style="font-style:italic">I</button>' +
        '<button class="toggle' + (element.underline ? ' on' : '') + '" data-act="underline" title="下划线" style="text-decoration:underline">U</button>' +
      '</div>' +
      '<div class="insp-title" style="margin:10px 0 6px">水平对齐</div>' +
      '<div class="seg" data-group="align">' +
        segBtn('left', element.align === 'left', '#i-align-left', '左') +
        segBtn('center', element.align === 'center', '#i-align-center-h', '中') +
        segBtn('right', element.align === 'right', '#i-align-right', '右') +
      '</div>' +
      '<div class="insp-title" style="margin:10px 0 6px">垂直对齐</div>' +
      '<div class="seg" data-group="valign">' +
        segBtn('top', element.valign === 'top' || !element.valign, '#i-align-top', '上') +
        segBtn('middle', element.valign === 'middle', '#i-align-middle-v', '中') +
        segBtn('bottom', element.valign === 'bottom', '#i-align-bottom', '下') +
      '</div>' +
    '</div>';
  }

  if (isShape) {
    const isLine = element.shape === 'line';
    html += '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">外观</span></div>' +
      (isLine ? '' :
        '<div class="field-color"><label>填充颜色</label>' +
          '<input type="color" data-prop="fill" value="' + esc(element.fill || '#3f3f46') + '" /></div>' +
        '<div class="range-field" style="margin-top:6px">' +
          '<label>填充</label><input type="range" data-prop="fillOpacity" min="0" max="1" step="0.01" value="' +
          (element.fillOpacity == null ? 1 : element.fillOpacity) + '" />' +
          '<span class="val">' + Math.round((element.fillOpacity == null ? 1 : element.fillOpacity) * 100) + '%</span>' +
        '</div>') +
      '<div class="field-color" style="margin-top:6px"><label>描边颜色</label>' +
        '<input type="color" data-prop="stroke" value="' + esc(element.stroke || '#3f3f46') + '" /></div>' +
      '<div class="grid2" style="margin-top:6px">' +
        fieldNumber('描边', 'strokeWidth', element.strokeWidth || 0, 1) +
        fieldNumber('圆角', 'radius', element.radius || 0, 1) +
      '</div>' +
    '</div>';
  }

  if (isImage) {
    html += '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">图片</span></div>' +
      '<div class="field"><label>填充方式</label>' +
        ddHtml({
          prop: 'fit',
          value: element.fit || 'cover',
          variant: 'bare',
          ariaLabel: '图片填充方式',
          options: [
            { value: 'cover', label: '裁剪填满' },
            { value: 'contain', label: '完整显示' }
          ]
        }) +
      '</div>' +
      '<div class="grid2" style="margin-top:6px">' +
        fieldNumber('圆角', 'radius', element.radius || 0, 1) +
        '<button class="btn btn-ghost" data-act="replace-image" style="height:30px;font-size:11.5px">替换图片</button>' +
      '</div>' +
    '</div>';
  }

  html += '<div class="insp-group">' +
    '<div class="insp-head"><span class="insp-title">对齐画布</span></div>' +
    '<div class="btn-grid cols6">' +
      '<button data-act="align-left" title="左对齐"><svg class="icon"><use href="#i-align-left"/></svg></button>' +
      '<button data-act="align-center-h" title="水平居中"><svg class="icon"><use href="#i-align-center-h"/></svg></button>' +
      '<button data-act="align-right" title="右对齐"><svg class="icon"><use href="#i-align-right"/></svg></button>' +
      '<button data-act="align-top" title="顶部对齐"><svg class="icon"><use href="#i-align-top"/></svg></button>' +
      '<button data-act="align-middle-v" title="垂直居中"><svg class="icon"><use href="#i-align-middle-v"/></svg></button>' +
      '<button data-act="align-bottom" title="底部对齐"><svg class="icon"><use href="#i-align-bottom"/></svg></button>' +
    '</div>' +
  '</div>';

  html += '<div class="insp-group">' +
    '<div class="insp-head"><span class="insp-title">图层与操作</span></div>' +
    '<div class="btn-grid">' +
      '<button data-act="arrange-front"><svg class="icon"><use href="#i-front"/></svg>置顶</button>' +
      '<button data-act="arrange-back"><svg class="icon"><use href="#i-back"/></svg>置底</button>' +
      '<button data-act="arrange-up">上移一层</button>' +
      '<button data-act="arrange-down">下移一层</button>' +
      '<button data-act="duplicate"><svg class="icon"><use href="#i-copy"/></svg>复制</button>' +
      '<button data-act="delete" class="danger"><svg class="icon"><use href="#i-trash"/></svg>删除</button>' +
    '</div>' +
  '</div>';

  return html;
}

/**
 * 多选元素面板
 */
function buildMultiInspector() {
  return '' +
    '<div class="insp-group">' +
      '<div class="section-note">' +
        '<svg class="icon"><use href="#i-info"/></svg><span>已选中多个元素，可整体移动或执行对齐操作。</span>' +
      '</div>' +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">相对整体对齐</span></div>' +
      '<div class="btn-grid cols6">' +
        '<button data-act="align-left" title="左对齐"><svg class="icon"><use href="#i-align-left"/></svg></button>' +
        '<button data-act="align-center-h" title="水平居中"><svg class="icon"><use href="#i-align-center-h"/></svg></button>' +
        '<button data-act="align-right" title="右对齐"><svg class="icon"><use href="#i-align-right"/></svg></button>' +
        '<button data-act="align-top" title="顶部对齐"><svg class="icon"><use href="#i-align-top"/></svg></button>' +
        '<button data-act="align-middle-v" title="垂直居中"><svg class="icon"><use href="#i-align-middle-v"/></svg></button>' +
        '<button data-act="align-bottom" title="底部对齐"><svg class="icon"><use href="#i-align-bottom"/></svg></button>' +
      '</div>' +
    '</div>' +
    '<div class="insp-group">' +
      '<div class="insp-head"><span class="insp-title">操作</span></div>' +
      '<div class="btn-grid">' +
        '<button data-act="duplicate"><svg class="icon"><use href="#i-copy"/></svg>复制</button>' +
        '<button data-act="delete" class="danger"><svg class="icon"><use href="#i-trash"/></svg>删除</button>' +
      '</div>' +
    '</div>';
}

/**
 * 生成数值输入字段
 */
function fieldNumber(label, prop, value, step) {
  return '<div class="field"><label>' + esc(label) + '</label>' +
    '<input type="number" data-prop="' + prop + '" step="' + (step || 1) + '" value="' + round(value, 1) + '" /></div>';
}

/**
 * 生成分段控件按钮
 */
function segBtn(value, active, icon, title) {
  return '<button data-value="' + value + '" class="' + (active ? 'on' : '') + '" title="' +
    esc(title) + '"><svg class="icon"><use href="' + icon + '"/></svg></button>';
}

/**
 * 形状名称映射
 */
function shapeName(type) {
  const map = {
    rect: '矩形', ellipse: '圆形', triangle: '三角形',
    diamond: '菱形', star: '星形', arrow: '箭头', line: '直线'
  };
  return map[type] || '形状';
}

export { renderInspector, renderPropsBar, renderPropsPop, pbNumber, pbColor, pbIconBtn, pbAlignGroup, pbLayerGroup, pbActionGroup, buildSlidePropsBar, buildElementPropsBar, buildMultiPropsBar, buildSlideInspector, buildElementInspector, buildMultiInspector, fieldNumber, segBtn, shapeName };
