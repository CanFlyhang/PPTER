/* ============================================================
 * 工具栏与形状菜单
 * 模块：js/app/toolbar.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { shared } from '../core/shared.js';
import { SHAPES } from '../core/constants.js';
import { $, el } from '../core/dom.js';
import { commit, redo, snapshot, undo, updateHistoryButtons } from '../core/history.js';
import { state } from '../core/state.js';
import { clamp, currentSlide, selectedElements, toast, uid } from '../core/utils.js';
import { startPresent } from '../present/present.js';
import { applyZoom, renderAll, renderSelection } from '../render/dom.js';
import { addShape, addText, insertImageFile, replaceImageFile } from '../render/elements.js';
import { enterTextEdit } from '../render/text-edit.js';
import { addSlide } from '../slides/slides.js';
import { exportJson, exportPng, importJson, saveToStorage } from '../storage/io.js';
import { exportPptx, importPptx } from '../storage/pptx.js';

/* ============================================================
 * 二十一、事件绑定与初始化
 * ============================================================ */

/**
 * 构建形状下拉菜单
 */
function buildShapeMenu() {
  el.shapeMenu.innerHTML = SHAPES.map(function (shape) {
    return '<button class="shape-item" data-shape="' + shape.type + '">' +
      '<svg viewBox="0 0 24 24"><path d="' + shape.path + '"/></svg>' +
      '<span>' + shape.name + '</span></button>';
  }).join('');

  el.shapeMenu.addEventListener('click', function (e) {
    const item = e.target.closest('[data-shape]');
    if (!item) return;
    const def = SHAPES.find(function (s) { return s.type === item.dataset.shape; });
    if (def) addShape(def);
    el.shapeDD.classList.remove('open');
  });

  document.addEventListener('click', function (e) {
    if (!el.shapeDD.contains(e.target)) el.shapeDD.classList.remove('open');
  });
}

/**
 * 绑定工具栏事件
 */
function bindToolbar() {
  $('#btnAddText').addEventListener('click', function () {
    const element = addText();
    if (element) enterTextEdit(element);
  });

  $('#btnShape').addEventListener('click', function (e) {
    e.stopPropagation();
    el.shapeDD.classList.toggle('open');
  });

  $('#btnAddImage').addEventListener('click', function () {
    el.imageInput.click();
  });

  $('#btnNew').addEventListener('click', function () {
    if (!confirm('新建演示将清空当前内容（本地存档也会被覆盖），确定继续吗？')) return;
    state.slides = [{
      id: uid('slide'),
      background: { type: 'color', value: '#ffffff' },
      elements: []
    }];
    state.current = 0;
    state.selection = [];
    // 新建文档作为新的历史起点
    state.history.past.length = 0;
    state.history.future.length = 0;
    shared.lastSnapshot = snapshot();
    window.dispatchEvent(new CustomEvent('ppter:document-reset'));
    renderAll();
    applyZoom();
    updateHistoryButtons();
    toast('已新建空白演示');
  });

  $('#btnImport').addEventListener('click', function () {
    el.fileInput.value = '';
    el.fileInput.click();
  });

  $('#btnSave').addEventListener('click', function () {
    saveToStorage(false);
  });

  $('#btnExportJson').addEventListener('click', exportJson);
  $('#btnExportPng').addEventListener('click', exportPng);
  $('#btnExportPptx').addEventListener('click', exportPptx);

  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);

  $('#btnAddSlide').addEventListener('click', addSlide);

  $('#btnClearPage').addEventListener('click', function () {
    const slide = currentSlide();
    if (!slide || !slide.elements.length) return;
    if (!confirm('确定清空当前页的所有元素吗？')) return;
    slide.elements = [];
    state.selection = [];
    commit();
    renderAll();
    toast('已清空当前页');
  });

  $('#btnPresent').addEventListener('click', startPresent);

  $('#btnZoomIn').addEventListener('click', function () {
    state.zoom = clamp(state.scale + 0.1, 0.2, 3);
    applyZoom();
    renderSelection();
  });
  $('#btnZoomOut').addEventListener('click', function () {
    state.zoom = clamp(state.scale - 0.1, 0.2, 3);
    applyZoom();
    renderSelection();
  });
  $('#btnZoomFit').addEventListener('click', function () {
    state.zoom = 0;
    applyZoom();
    renderSelection();
  });
  el.zoomValue.addEventListener('click', function () {
    state.zoom = 0;
    applyZoom();
    renderSelection();
  });

  el.fileInput.addEventListener('change', function (e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const name = String(file.name || '').toLowerCase();

    if (name.endsWith('.pptx')) {
      const hasContent = state.slides.some(function (slide) {
        return slide.elements && slide.elements.length;
      });
      if (hasContent && !confirm('导入 PPTX 会替换当前演示（共 ' + state.slides.length +
        ' 页），是否继续？')) return;
      importPptx(file);
      return;
    }

    if (name.endsWith('.ppt')) {
      toast('.ppt 旧格式暂不支持，请先在 PowerPoint 中另存为 .pptx', 'warn');
      return;
    }

    importJson(file);
  });

  el.imageInput.addEventListener('change', function (e) {
    const file = e.target.files && e.target.files[0];
    if (file) {
      if (el.imageInput.dataset.mode === 'replace') {
        const element = selectedElements()[0];
        if (element && element.type === 'image') replaceImageFile(element, file);
        else insertImageFile(file);
      } else {
        insertImageFile(file);
      }
    }
    delete el.imageInput.dataset.mode;
    e.target.value = '';
  });
}

export { buildShapeMenu, bindToolbar };
