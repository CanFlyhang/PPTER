/* ============================================================
 * 文本就地编辑
 * 模块：js/render/text-edit.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { el } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { renderCanvas, renderThumbnails } from './dom.js';
import { renderInspector } from '../ui/inspector.js';

/* ============================================================
 * 九、文本就地编辑
 * ============================================================ */

/**
 * 进入文本编辑状态
 */
function enterTextEdit(element) {
  const node = el.elements.querySelector('[data-id="' + element.id + '"]');
  if (!node) return;
  const txt = node.querySelector('.txt');
  if (!txt) return;

  state.editingId = element.id;
  txt.contentEditable = 'true';
  txt.spellcheck = false;
  txt.textContent = element.text || '';
  txt.focus();

  // 全选文本，便于直接替换
  const range = document.createRange();
  range.selectNodeContents(txt);
  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /**
   * 结束编辑并写回数据
   */
  function finish(apply) {
    txt.removeEventListener('blur', onBlur);
    txt.removeEventListener('keydown', onKey);
    // 先重置编辑态，保证任何异常都不会让画布卡在不可交互状态
    state.editingId = null;
    txt.contentEditable = 'false';
    if (apply) {
      const raw = typeof txt.innerText === 'string' ? txt.innerText : (txt.textContent || '');
      const value = raw.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
      if (value !== element.text) {
        element.text = value;
        commit();
        renderThumbnails();
      }
    }
    renderCanvas();
    renderInspector();
  }

  function onBlur() { finish(true); }

  function onKey(ev) {
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(true);
    }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      finish(true);
    }
  }

  txt.addEventListener('blur', onBlur);
  txt.addEventListener('keydown', onKey);
}

export { enterTextEdit };
