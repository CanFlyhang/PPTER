/* ============================================================
 * 画布、列表、属性、演示、快捷键等事件绑定
 * 模块：js/app/bindings.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $, el } from '../core/dom.js';
import { setAiScope } from '../ai/chat.js';
import { commit, redo, undo } from '../core/history.js';
import { state } from '../core/state.js';
import { clamp, currentSlide, findElement, isTypingTarget, selectedElements, toast } from '../core/utils.js';
import { bindDeckView } from '../ui/deck-view.js';
import { bindOutlinePanel, setOutlineTab } from '../ui/outline-panel.js';
import { bindThemePanel } from '../ui/theme-panel.js';
import { presentNext, renderPresentSlide, startPresent, stopPresent } from '../present/present.js';
import { applyZoom, renderCanvas, renderSelection, renderThumbnails, updateStatus } from '../render/dom.js';
import { addText, checkImageFileSize, deleteSelection, duplicateSelection, insertImageFile, pasteClipboard, setSlideBackground, stashSelection } from '../render/elements.js';
import { onSlidePointerDown } from '../render/interaction.js';
import { enterTextEdit } from '../render/text-edit.js';
import { deleteSlide, duplicateSlide, goToSlide } from '../slides/slides.js';
import { saveToStorage } from '../storage/io.js';
import { onInspectorChange, onInspectorClick, onInspectorInput } from '../ui/inspector-events.js';
import { renderInspector, renderPropsPop } from '../ui/inspector.js';

/**
 * 绑定画布事件
 */
function bindCanvas() {
  el.slide.addEventListener('pointerdown', onSlidePointerDown);

  el.elements.addEventListener('dblclick', function (e) {
    const node = e.target.closest('.el');
    if (!node) return;
    const element = findElement(node.dataset.id);
    if (!element || element.type !== 'text') return;
    enterTextEdit(element);
  });

  // 鼠标滚轮 + Ctrl 缩放
  el.stage.addEventListener('wheel', function (e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.08 : 0.08;
    state.zoom = clamp(state.scale + delta, 0.2, 3);
    applyZoom();
    renderSelection();
  }, { passive: false });

  // 拖拽图片文件到画布
  el.slide.addEventListener('dragover', function (e) {
    e.preventDefault();
  });
  el.slide.addEventListener('drop', function (e) {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && /^image\//.test(file.type)) insertImageFile(file);
  });

  // 窗口尺寸变化时重新适配
  window.addEventListener('resize', function () {
    if (state.presenting) {
      renderPresentSlide();
    } else if (state.activeTab === 'canvas') {
      applyZoom();
      renderSelection();
    }
  });
}

/**
 * 绑定左侧缩略图区域事件（事件委托）
 */
function bindSlideList() {
  el.slideList.addEventListener('click', function (e) {
    const action = e.target.closest('.mini-btn');
    if (action) {
      e.stopPropagation();
      const item = action.closest('.thumb-item');
      const index = Number(item.dataset.index);
      if (action.dataset.act === 'dup') duplicateSlide(index);
      else if (action.dataset.act === 'del') deleteSlide(index);
      return;
    }
    const item = e.target.closest('.thumb-item');
    if (item) goToSlide(Number(item.dataset.index));
  });
}

/**
 * 绑定属性条与完整属性浮层事件
 */
function bindInspector() {
  [el.propsBar, el.propsPop].forEach(function (root) {
    root.addEventListener('input', onInspectorInput);
    root.addEventListener('change', onInspectorChange);
    root.addEventListener('click', onInspectorClick);
  });

  // 背景图片上传：转换为 data URL 后写入当前页背景
  const bgInput = $('#bgImageInput');
  if (bgInput) {
    bgInput.addEventListener('change', function () {
      const file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      if (!checkImageFileSize(file)) return;
      const reader = new FileReader();
      reader.onload = function () {
        const slide = currentSlide();
        if (!slide) return;
        const overlay = slide.background && slide.background.type === 'image'
          ? slide.background.overlay || null : null;
        setSlideBackground({
          type: 'image',
          value: String(reader.result || ''),
          fit: 'cover',
          overlay: overlay
        }, true);
        toast('背景图片已更新');
      };
      reader.readAsDataURL(file);
    });
  }

  const moreBtn = $('#btnMoreProps');
  moreBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    state.propsPopOpen = !state.propsPopOpen;
    el.propsPop.classList.toggle('open', state.propsPopOpen);
    moreBtn.classList.toggle('on', state.propsPopOpen);
    if (state.propsPopOpen) renderPropsPop();
  });

  // 点击浮层与按钮以外的区域时收起
  document.addEventListener('click', function (e) {
    if (!state.propsPopOpen) return;
    if (e.target.closest('#propsPop') || e.target.closest('#btnMoreProps')) return;
    state.propsPopOpen = false;
    el.propsPop.classList.remove('open');
    moreBtn.classList.remove('on');
  });
}

/**
 * 绑定演示模式事件
 */
function bindPresenter() {
  $('#presenterPrev').addEventListener('click', function () { presentNext(-1); });
  $('#presenterNext').addEventListener('click', function () { presentNext(1); });
  $('#btnPresentExit').addEventListener('click', stopPresent);

  // 浏览器退出全屏（例如按下 Esc）时同步结束演示
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && state.presenting) stopPresent();
  });
}

/**
 * 全局快捷键
 */
function bindShortcuts() {
  window.addEventListener('keydown', function (e) {
    // 演示模式独立处理
    if (state.presenting) {
      if (e.key === 'Escape') { e.preventDefault(); stopPresent(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault(); presentNext(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault(); presentNext(-1);
      } else if (e.key === 'Home') { e.preventDefault(); state.presentIndex = 0; renderPresentSlide(); }
      else if (e.key === 'End') {
        e.preventDefault();
        state.presentIndex = state.slides.length - 1;
        renderPresentSlide();
      }
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    const typing = isTypingTarget(e.target);

    if (typing) {
      if (e.key === 'Escape' && e.target.isContentEditable) e.target.blur();
      if (e.key === 's' && mod) {
        e.preventDefault();
        saveToStorage(false);
      }
      return;
    }

    if (e.key === 'Escape') {
      state.selection = [];
      renderSelection();
      renderInspector();
      return;
    }

    if (e.key === 'F5') {
      e.preventDefault();
      startPresent();
      return;
    }

    // 撤销 / 重做
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      redo();
      return;
    }

    // 保存
    if (mod && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      saveToStorage(false);
      return;
    }

    // 复制 / 粘贴（内部元素剪贴板）
    if (mod && (e.key === 'c' || e.key === 'C')) {
      const count = stashSelection();
      if (count) toast('已复制 ' + count + ' 个元素');
      return;
    }
    if (mod && (e.key === 'v' || e.key === 'V')) {
      if (!state.clipboard.length) return;
      pasteClipboard();
      return;
    }

    // 快速复制
    if (mod && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      duplicateSelection();
      return;
    }

    // 全选
    if (mod && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      const slide = currentSlide();
      state.selection = slide.elements.map(function (x) { return x.id; });
      renderSelection();
      renderInspector();
      updateStatus();
      return;
    }

    // 删除
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!state.selection.length) return;
      e.preventDefault();
      deleteSelection();
      return;
    }

    // 方向键微调
    if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
      const els = selectedElements();
      if (!els.length) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      els.forEach(function (element) {
        if (e.key === 'ArrowLeft') element.x -= step;
        if (e.key === 'ArrowRight') element.x += step;
        if (e.key === 'ArrowUp') element.y -= step;
        if (e.key === 'ArrowDown') element.y += step;
      });
      renderCanvas();
      renderThumbnails();
      commit();
      return;
    }

    // 快速插入文本
    if (e.key === 't' || e.key === 'T') {
      const element = addText();
      if (element) enterTextEdit(element);
    }
  });
}

/**
 * 全局粘贴：支持图片
 */
function bindPaste() {
  window.addEventListener('paste', function (e) {
    if (isTypingTarget(e.target)) return;
    const items = e.clipboardData ? Array.from(e.clipboardData.items) : [];
    const imageItem = items.find(function (item) { return item.type.indexOf('image/') === 0; });
    if (imageItem) {
      e.preventDefault();
      const file = imageItem.getAsFile();
      if (file) insertImageFile(file);
    }
  });
}

/**
 * 绑定 Deck Core 相关界面：视图切换、Deck 卡片、大纲与主题面板
 */
function bindDeckUi() {
  bindDeckView();
  bindOutlinePanel();
  bindThemePanel();

  // 视图切换时同步作用域默认值（本页 / 整稿）
  window.addEventListener('ppter:view-changed', function (e) {
    const mode = e && e.detail ? e.detail.mode : 'canvas';
    setAiScope(mode === 'deck' ? 'deck' : 'page');
  });

  // Deck 空态入口
  window.addEventListener('ppter:open-outline', function () { setOutlineTab('outline'); });
  window.addEventListener('ppter:focus-deck-input', function () {
    setAiScope('deck');
    if (el.aiInput) el.aiInput.focus();
  });

  // 失败页单页重试（Deck 视图与任务卡共用）
  window.addEventListener('ppter:retry-page', function (e) {
    const index = e && e.detail ? Number(e.detail.index) : -1;
    if (!isFinite(index) || index < 0) return;
    import('../ai/deck-run.js').then(function (mod) {
      mod.retryDeckPage(index);
    }).catch(function (err) {
      toast('单页重试失败：' + (err && err.message ? err.message : '未知错误'), 'warn');
    });
  });

  // 整稿生成中的「停止」入口：只设置取消标记，已生成页不会写入文档
  window.addEventListener('ppter:deck-stop', function () {
    import('../ai/deck-run.js').then(function (mod) {
      mod.cancelDeckRun();
      toast('已停止生成，本次未修改文稿');
    }).catch(function () {
      toast('停止失败，请稍后重试', 'warn');
    });
  });
}

export { bindCanvas, bindSlideList, bindInspector, bindPresenter, bindShortcuts, bindPaste, bindDeckUi };
