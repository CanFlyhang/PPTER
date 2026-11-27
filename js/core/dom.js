/* ============================================================
 * DOM 引用与选择器快捷方法
 * 模块：js/core/dom.js（拆分自 index.html，可继续迭代）
 * ============================================================ */

/* ============================================================
 * 三、DOM 引用
 * ============================================================ */
const $ = (sel, root) => (root || document).querySelector(sel);

const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const el = {
  slideList: $('#slideList'),
  slideCount: $('#slideCount'),
  thumbCtxMenu: $('#thumbCtxMenu'),
  elCtxMenu: $('#elCtxMenu'),
  stage: $('#stage'),
  stageInner: $('#stageInner'),
  settingsPage: $('#settingsPage'),
  modelModal: $('#modelModal'),
  zoomBar: $('#zoomBar'),
  slideWrap: $('#slideWrap'),
  slide: $('#slide'),
  slideBg: $('#slideBg'),
  elements: $('#elementsLayer'),
  guides: $('#guidesLayer'),
  selection: $('#selectionLayer'),
  propsBar: $('#propsBar'),
  propsPop: $('#propsPop'),
  aiScroll: $('#aiScroll'),
  aiWelcome: $('#aiWelcome'),
  aiMessages: $('#aiMessages'),
  aiInput: $('#aiInput'),
  aiConfig: $('#aiConfig'),
  aiFileInput: $('#aiFileInput'),
  zoomValue: $('#zoomValue'),
  statusHint: $('#statusHint'),
  statusElems: $('#statusElems'),
  statusZoom: $('#statusZoom'),
  statusSave: $('#statusSave'),
  presenter: $('#presenter'),
  presenterStage: $('#presenterStage'),
  presenterPage: $('#presenterPage'),
  toastWrap: $('#toastWrap'),
  fileInput: $('#fileInput'),
  imageInput: $('#imageInput'),
  shapeDD: $('#shapeDD'),
  shapeMenu: $('#shapeMenu'),
  btnUndo: $('#btnUndo'),
  btnRedo: $('#btnRedo')
};

export { $, $$, el };
