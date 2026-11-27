/* ============================================================
 * 缩略图与元素右键菜单
 * 模块：js/ui/context-menu.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $$, el } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { currentSlide, findElement, toast } from '../core/utils.js';
import { renderSelection, updateStatus } from '../render/dom.js';
import { alignSelection, applyProperty, arrangeSelection, deleteSelection, duplicateSelection, pasteClipboard, stashSelection } from '../render/elements.js';
import { enterTextEdit } from '../render/text-edit.js';
import { addSlide, deleteSlide, duplicateSlide, goToSlide } from '../slides/slides.js';
import { exportPng } from '../storage/io.js';
import { renderInspector } from './inspector.js';

/* ============================================================
 * 十九、缩略图右键菜单
 * ============================================================ */
const thumbMenuState = { index: -1 };

/**
 * 设置菜单项可用状态
 */
function setCtxDisabled(act, disabled) {
  $$('[data-ctx-act="' + act + '"]', el.thumbCtxMenu).forEach(function (node) {
    node.disabled = disabled;
  });
}

/**
 * 在鼠标位置显示右键菜单，并保证不超出视口
 * @param {HTMLElement} menu 菜单节点
 * @param {number} x 视口横坐标
 * @param {number} y 视口纵坐标
 */
function placeCtxMenu(menu, x, y) {
  menu.classList.add('open');
  menu.style.left = '0px';
  menu.style.top = '0px';
  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

/**
 * 在鼠标位置打开缩略图右键菜单
 */
function openThumbMenu(index, x, y) {
  thumbMenuState.index = index;
  const total = state.slides.length;
  setCtxDisabled('up', index === 0);
  setCtxDisabled('down', index === total - 1);
  setCtxDisabled('del', total <= 1);

  closeElMenu();
  placeCtxMenu(el.thumbCtxMenu, x, y);
}

/**
 * 关闭缩略图右键菜单
 */
function closeThumbMenu() {
  el.thumbCtxMenu.classList.remove('open');
  thumbMenuState.index = -1;
}

/**
 * 调整幻灯片顺序
 * @param {number} index 当前页序号
 * @param {number} delta -1 上移 / 1 下移
 */
function moveSlide(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= state.slides.length) return;
  const moved = state.slides.splice(index, 1)[0];
  state.slides.splice(target, 0, moved);
  state.current = target;
  commit();
}

/**
 * 执行右键菜单动作
 */
function handleThumbMenuAction(act) {
  const index = thumbMenuState.index;
  if (index < 0 || !state.slides[index]) return;
  closeThumbMenu();

  switch (act) {
    case 'new':
      goToSlide(index);
      addSlide();
      break;
    case 'dup':
      duplicateSlide(index);
      break;
    case 'del':
      deleteSlide(index);
      break;
    case 'up':
      moveSlide(index, -1);
      break;
    case 'down':
      moveSlide(index, 1);
      break;
    case 'bg-white':
      goToSlide(index);
      applyProperty('bg.color', '#ffffff', true);
      toast('背景已更新');
      break;
    case 'bg-dark':
      goToSlide(index);
      applyProperty('bg.gradient', 'graphite', true);
      toast('渐变背景已应用');
      break;
    case 'bg-gray':
      goToSlide(index);
      applyProperty('bg.color', '#f4f4f5', true);
      toast('背景已更新');
      break;
    case 'png':
      goToSlide(index);
      setTimeout(exportPng, 80);
      break;
    default:
      break;
  }
}

/**
 * 绑定缩略图右键菜单事件
 */
function bindThumbMenu() {
  el.slideList.addEventListener('contextmenu', function (e) {
    const item = e.target.closest('.thumb-item');
    if (!item) return;
    e.preventDefault();
    const index = Number(item.dataset.index);
    goToSlide(index);
    openThumbMenu(index, e.clientX, e.clientY);
  });

  el.thumbCtxMenu.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-ctx-act]');
    if (!btn || btn.disabled) return;
    handleThumbMenuAction(btn.dataset.ctxAct);
  });

  document.addEventListener('click', function (e) {
    if (!el.thumbCtxMenu.classList.contains('open')) return;
    const target = e.target;
    if (target && target.closest && target.closest('#thumbCtxMenu')) return;
    closeThumbMenu();
  });

  document.addEventListener('contextmenu', function (e) {
    if (!el.thumbCtxMenu.classList.contains('open')) return;
    const target = e.target;
    if (target && target.closest && target.closest('#thumbCtxMenu')) return;
    closeThumbMenu();
  }, true);

  el.slideList.addEventListener('scroll', closeThumbMenu);
  window.addEventListener('resize', closeThumbMenu);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeThumbMenu();
  });
}

/* ============================================================
 * 二十、元素右键菜单
 * ============================================================ */
const elMenuState = { id: null };

/**
 * 设置元素菜单项的可用状态
 * @param {string} act 动作名
 * @param {boolean} disabled 是否禁用
 */
function setElCtxDisabled(act, disabled) {
  $$('[data-el-act="' + act + '"]', el.elCtxMenu).forEach(function (node) {
    node.disabled = disabled;
  });
}

/**
 * 打开元素右键菜单
 * @param {string} elementId 被右键的元素 id
 * @param {number} x 视口横坐标
 * @param {number} y 视口纵坐标
 */
function openElMenu(elementId, x, y) {
  const slide = currentSlide();
  const element = findElement(elementId);
  if (!slide || !element) return;
  elMenuState.id = elementId;

  // 层级项：处在最上层/最下层时禁用对应操作
  const index = slide.elements.findIndex(function (item) { return item.id === elementId; });
  const last = slide.elements.length - 1;
  setElCtxDisabled('arrange-front', index === last);
  setElCtxDisabled('arrange-up', index === last);
  setElCtxDisabled('arrange-back', index === 0);
  setElCtxDisabled('arrange-down', index === 0);
  setElCtxDisabled('paste', !state.clipboard.length);

  // 按元素类型显示专属操作
  const isText = element.type === 'text';
  const isImage = element.type === 'image';
  $$('[data-el-act="edit-text"]', el.elCtxMenu).forEach(function (node) { node.hidden = !isText; });
  $$('[data-el-act="replace-image"]', el.elCtxMenu).forEach(function (node) { node.hidden = !isImage; });
  $$('[data-el-sep="type"]', el.elCtxMenu).forEach(function (node) {
    node.hidden = !isText && !isImage;
  });

  closeThumbMenu();
  placeCtxMenu(el.elCtxMenu, x, y);
}

/**
 * 关闭元素右键菜单
 */
function closeElMenu() {
  el.elCtxMenu.classList.remove('open');
  elMenuState.id = null;
}

/**
 * 执行元素右键菜单动作
 * @param {string} act 动作名
 */
function handleElMenuAction(act) {
  const id = elMenuState.id;
  closeElMenu();
  const element = findElement(id);
  if (!element) return;

  switch (act) {
    case 'cut': {
      const count = stashSelection();
      if (count) {
        deleteSelection();
        toast('已剪切 ' + count + ' 个元素');
      }
      break;
    }
    case 'copy': {
      const count = stashSelection();
      if (count) toast('已复制 ' + count + ' 个元素');
      break;
    }
    case 'paste':
      pasteClipboard();
      break;
    case 'duplicate':
      duplicateSelection();
      break;
    case 'delete':
      deleteSelection();
      break;
    case 'arrange-front':
    case 'arrange-back':
    case 'arrange-up':
    case 'arrange-down':
      arrangeSelection(act.replace('arrange-', ''));
      break;
    case 'align-center-h':
      alignSelection('center-h');
      break;
    case 'align-middle-v':
      alignSelection('middle-v');
      break;
    case 'edit-text':
      enterTextEdit(element);
      break;
    case 'replace-image':
      // 替换图片沿用属性条的替换流程，需先确保该元素处于选中态
      state.selection = [element.id];
      renderSelection();
      renderInspector();
      el.imageInput.dataset.mode = 'replace';
      el.imageInput.value = '';
      el.imageInput.click();
      break;
    case 'export-png':
      exportPng();
      break;
  }
}

/**
 * 绑定元素右键菜单事件
 */
function bindElMenu() {
  el.slide.addEventListener('contextmenu', function (e) {
    // 文本编辑中保留系统菜单，便于复制粘贴文字
    if (state.editingId) return;
    const node = e.target.closest ? e.target.closest('.el') : null;
    let id = node ? node.dataset.id : '';
    // 右键落在选中框/手柄上时，视为对当前唯一选中元素的操作
    if (!id && state.selection.length === 1 &&
        e.target.closest && e.target.closest('#selectionLayer')) {
      id = state.selection[0];
    }
    if (!id) {
      closeElMenu();
      return;
    }
    e.preventDefault();
    if (state.selection.indexOf(id) < 0) {
      state.selection = [id];
      renderSelection();
      renderInspector();
      updateStatus();
    }
    openElMenu(id, e.clientX, e.clientY);
  });

  el.elCtxMenu.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-el-act]');
    if (!btn || btn.disabled) return;
    handleElMenuAction(btn.dataset.elAct);
  });

  document.addEventListener('click', function (e) {
    if (!el.elCtxMenu.classList.contains('open')) return;
    const target = e.target;
    if (target && target.closest && target.closest('#elCtxMenu')) return;
    closeElMenu();
  });

  document.addEventListener('contextmenu', function (e) {
    if (!el.elCtxMenu.classList.contains('open')) return;
    const target = e.target;
    if (target && target.closest && target.closest('#elCtxMenu')) return;
    closeElMenu();
  }, true);

  el.stage.addEventListener('scroll', closeElMenu, true);
  window.addEventListener('resize', closeElMenu);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeElMenu();
  });
}

export { thumbMenuState, setCtxDisabled, placeCtxMenu, openThumbMenu, closeThumbMenu, moveSlide, handleThumbMenuAction, bindThumbMenu, elMenuState, setElCtxDisabled, openElMenu, closeElMenu, handleElMenuAction, bindElMenu };
