/* ============================================================
 * 大纲面板：卡片渲染、内联编辑、拖拽排序、角色切换与生成确认
 * 模块：js/ui/outline-panel.js（2.0-M1 新增）
 *
 * 约束（AC-M1-02 / AC-M1-07）：
 * - 编辑结果写回 state.deck.outline 并 commit()，随保存持久化；
 * - 页数 6–30，items.length 是唯一页数来源；
 * - 生成前必须经过 U-08 确认条；默认追加，替换需显式选择。
 * ============================================================ */
import { $, $$ } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { esc, toast } from '../core/utils.js';
import { estimateDeckCalls, MIN_DECK_PAGES, MAX_DECK_PAGES, ROLE_LABELS } from '../ai/deck-planner.js';

/** 大纲编辑防抖（毫秒） */
const EDIT_DELAY = 400;

/**
 * 按内容自动增高，超过上限后内部滚动，避免半行裁切
 * @param {HTMLElement} node textarea
 * @param {number} maxLines 最多显示行数
 * @param {number} lineHeight 行高
 * @param {number} extra 上下内边距与边框
 */
function autoGrow(node, maxLines, lineHeight, extra) {
  if (!node) return;
  node.style.height = 'auto';
  const max = Math.round(maxLines * lineHeight + extra);
  node.style.height = Math.min(max, Math.max(28, node.scrollHeight + 2)) + 'px';
  node.style.overflowY = node.scrollHeight > max ? 'auto' : 'hidden';
}

/**
 * 批量重置当前列表里的标题与要点高度
 * @param {HTMLElement} scope 容器
 */
function growOutlineFields(scope) {
  if (!scope) return;
  $$('.outline-points', scope).forEach(function (node) { autoGrow(node, 7, 19.2, 14); });
  $$('.outline-card-title', scope).forEach(function (node) { autoGrow(node, 2, 18, 10); });
}

/** 当前标签：chat | outline */
let activeTab = 'chat';

/** 生成按钮回调，由 app/main.js 注入，避免 UI ↔ 执行器循环依赖 */
let generateHandler = null;

/** 编辑防抖计时器：按 卡片下标 + 字段 独立计时，避免互相清除 */
const editTimers = new Map();

/** 是否已绑定 */
let bound = false;

/** 运行中禁用生成 */
let busy = false;

/**
 * 取大纲对象
 * @returns {object|null} outline
 */
function currentOutline() {
  return state.deck && state.deck.outline && Array.isArray(state.deck.outline.items)
    ? state.deck.outline
    : null;
}

/**
 * 同步 pageCount 字段（items.length 是唯一来源）
 * @param {object} outline 大纲
 */
function syncPageCount(outline) {
  if (outline) outline.pageCount = outline.items.length;
}

/**
 * 切换 AI 面板标签
 * @param {string} tab chat | outline
 */
function setOutlineTab(tab) {
  const next = tab === 'outline' ? 'outline' : 'chat';
  activeTab = next;
  const outline = $('#aiOutline');
  const scroll = $('#aiScroll');
  if (outline) outline.hidden = next !== 'outline';
  if (scroll) scroll.style.display = next === 'outline' ? 'none' : '';
  $$('#aiTabs .ai-tab').forEach(function (btn) {
    const on = btn.dataset.aiTab === next;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
  if (next === 'outline') renderOutlinePanel();
}

/**
 * 当前标签
 * @returns {string} chat | outline
 */
function getOutlineTab() {
  return activeTab;
}

/**
 * 渲染角色下拉
 * @param {string} role 当前角色
 * @returns {string} HTML
 */
function roleOptions(role) {
  return ['cover', 'agenda', 'section', 'content', 'data', 'end'].map(function (key) {
    return '<option value="' + key + '"' + (key === role ? ' selected' : '') + '>' +
      esc(ROLE_LABELS[key] || key) + '</option>';
  }).join('');
}

/**
 * 渲染大纲卡片列表
 */
function renderOutlinePanel() {
  const list = $('#outlineList');
  const empty = $('#outlineEmpty');
  const count = $('#outlineCount');
  const hint = $('#outlineHint');
  const generate = $('#btnOutlineGenerate');
  if (!list) return;
  const outline = currentOutline();
  const items = outline ? outline.items : [];

  if (count) count.textContent = outline ? ('大纲 ' + items.length + ' 页') : '暂无大纲';
  if (empty) empty.hidden = !!outline;
  if (generate) generate.disabled = busy || !outline || items.length < MIN_DECK_PAGES || items.length > MAX_DECK_PAGES;
  if (hint) {
    if (!outline) hint.textContent = '先在对话里描述主题，生成大纲后再逐页生成。';
    else if (items.length < MIN_DECK_PAGES) hint.textContent = '至少需要 ' + MIN_DECK_PAGES + ' 页，当前 ' + items.length + ' 页。';
    else if (items.length > MAX_DECK_PAGES) hint.textContent = '最多 ' + MAX_DECK_PAGES + ' 页，请拆除多余页面。';
    else hint.textContent = '确认大纲后生成；生成期间不改动文稿，完成后一次应用，一次撤销可回退。';
  }

  list.innerHTML = items.map(function (item, index) {
    const points = (item.points || []).join('\n');
    return '<div class="outline-card" draggable="true" data-index="' + index + '">' +
      '<div class="outline-card-head">' +
        '<span class="outline-drag" title="拖拽排序" aria-hidden="true">⋮⋮</span>' +
        '<span class="outline-no">' + String(index + 1).padStart(2, '0') + '</span>' +
        '<select class="outline-role" data-outline-field="role" aria-label="第 ' + (index + 1) + ' 页角色">' +
          roleOptions(item.role) +
        '</select>' +
        '<button type="button" class="outline-del" data-outline-act="del" title="删除这一页">×</button>' +
      '</div>' +
      '<div class="outline-title-row">' +
        '<textarea class="outline-card-title" data-outline-field="title" rows="1" maxlength="60" ' +
          'aria-label="第 ' + (index + 1) + ' 页标题">' + esc(item.title) + '</textarea>' +
        '<span class="outline-title-count' + (String(item.title || '').length > 54 ? ' is-warn' : '') +
          '" aria-hidden="true">' + String(item.title || '').length + '/60</span>' +
      '</div>' +
      '<textarea class="outline-points" data-outline-field="points" rows="3" ' +
        'aria-label="第 ' + (index + 1) + ' 页要点，每行一条">' + esc(points) + '</textarea>' +
      '<div class="outline-card-foot">' +
        '<button type="button" class="outline-add" data-outline-act="add">在此后新增一页</button>' +
        '<span class="outline-status st-' + esc(item.status || 'planned') + '">' +
          (item.status === 'generated' ? '已生成' : item.status === 'failed' ? '失败' : item.status === 'skipped' ? '已跳过' : '待生成') +
        '</span>' +
      '</div>' +
    '</div>';
  }).join('');

  growOutlineFields(list);
  updateConfirmLine();
}

/**
 * 更新确认条的页数 / 调用数
 */
function updateConfirmLine() {
  const line = $('#deckConfirmLine');
  if (!line) return;
  const outline = currentOutline();
  const pages = outline ? outline.items.length : 0;
  const existing = Array.isArray(state.slides) ? state.slides.length : 0;
  const mode = confirmMode();
  line.textContent = mode === 'replace'
    ? '将生成 ' + pages + ' 页，替换现有 ' + existing + ' 页（可撤销一次）'
    : '将生成 ' + pages + ' 页，追加到现有 ' + existing + ' 页之后（共 ' + (existing + pages) + ' 页）';
  const calls = $('#deckConfirmCalls');
  if (calls) calls.textContent = '约 ' + estimateDeckCalls(pages) + ' 次模型调用（含意图与大纲各 1 次）';
  const replaceHint = $('#deckReplaceHint');
  if (replaceHint) replaceHint.textContent = '将删除现有 ' + existing + ' 页（可撤销一次）';
  const confirm = $('#btnDeckGenerate');
  if (confirm) confirm.textContent = mode === 'replace' ? '替换并生成' : '生成并追加';
}

/**
 * 显示生成前确认条（U-08）
 */
function showDeckConfirm() {
  const bar = $('#deckConfirm');
  if (!bar) return;
  updateConfirmLine();
  bar.hidden = false;
  const generate = $('#btnOutlineGenerate');
  if (generate) generate.hidden = true;
  const append = bar.querySelector('input[name="deckMode"][value="append"]');
  if (append) append.checked = true;
}

/**
 * 隐藏确认条
 */
function hideDeckConfirm() {
  const bar = $('#deckConfirm');
  if (bar) bar.hidden = true;
  const generate = $('#btnOutlineGenerate');
  if (generate) generate.hidden = false;
}

/**
 * 读取确认条上的模式
 * @returns {string} append | replace
 */
function confirmMode() {
  const hit = document.querySelector('input[name="deckMode"]:checked');
  return hit && hit.value === 'replace' ? 'replace' : 'append';
}

/**
 * 是否显示确认条
 * @returns {boolean} 是否可见
 */
function isConfirmOpen() {
  const bar = $('#deckConfirm');
  return !!bar && !bar.hidden;
}

/**
 * 注入生成回调
 * @param {Function} handler ({mode}) => Promise
 */
function setGenerateHandler(handler) {
  generateHandler = typeof handler === 'function' ? handler : null;
}

/**
 * 设置运行中状态
 * @param {boolean} running 是否运行中
 */
function setOutlineBusy(running) {
  busy = !!running;
  renderOutlinePanel();
}

/**
 * 取大纲项
 * @param {number} index 下标
 * @returns {object|null} 项
 */
function outlineItem(index) {
  const outline = currentOutline();
  if (!outline) return null;
  return outline.items[index] || null;
}

/**
 * 更新一项的字段并提交
 * @param {number} index 下标
 * @param {string} field title | points | role
 * @param {*} value 值
 */
function updateOutlineItem(index, field, value) {
  const outline = currentOutline();
  const item = outline ? outline.items[index] : null;
  if (!item) return;
  if (field === 'title') item.title = String(value || '').slice(0, 60);
  else if (field === 'role') item.role = String(value || 'content');
  else if (field === 'points') {
    item.points = String(value || '').split('\n').map(function (line) {
      return line.trim().slice(0, 80);
    }).filter(Boolean).slice(0, 5);
  }
  syncPageCount(outline);
  commit();
}

/**
 * 防抖应用文本编辑，避免每次按键都写历史
 * @param {number} index 下标
 * @param {string} field 字段
 * @param {*} value 值
 */
function scheduleEdit(index, field, value) {
  const key = index + ':' + field;
  clearTimeout(editTimers.get(key));
  editTimers.set(key, setTimeout(function () {
    editTimers.delete(key);
    updateOutlineItem(index, field, value);
  }, EDIT_DELAY));
}

/**
 * 删除一页
 * @param {number} index 下标
 */
function deleteOutlineItem(index) {
  const outline = currentOutline();
  if (!outline) return;
  if (outline.items.length <= MIN_DECK_PAGES) {
    toast('至少保留 ' + MIN_DECK_PAGES + ' 页', 'warn');
    return;
  }
  outline.items.splice(index, 1);
  outline.items.forEach(function (item, i) { item.id = 'oi_' + (i + 1); });
  syncPageCount(outline);
  commit();
  renderOutlinePanel();
}

/**
 * 在当前页之后新增一页
 * @param {number} index 下标
 */
function addOutlineItem(index) {
  const outline = currentOutline();
  if (!outline) return;
  if (outline.items.length >= MAX_DECK_PAGES) {
    toast('最多 ' + MAX_DECK_PAGES + ' 页', 'warn');
    return;
  }
  const next = {
    id: 'oi_new',
    role: 'content',
    title: '新增页面',
    keyMessage: '这一页只讲一个重点',
    points: ['要点一：待补充', '要点二：待补充'],
    status: 'planned',
    slideId: null,
    error: null
  };
  outline.items.splice(index + 1, 0, next);
  outline.items.forEach(function (item, i) { item.id = 'oi_' + (i + 1); });
  syncPageCount(outline);
  commit();
  renderOutlinePanel();
  const cards = $$('.outline-card', $('#outlineList'));
  const target = cards[index + 1];
  if (target) {
    const input = target.querySelector('.outline-card-title');
    if (input) { input.focus(); input.select(); }
  }
}

/**
 * 拖拽排序：把 from 移到 to
 * @param {number} from 原下标
 * @param {number} to 目标下标
 */
function moveOutlineItem(from, to) {
  const outline = currentOutline();
  if (!outline) return;
  const a = Math.max(0, Math.min(from, outline.items.length - 1));
  const b = Math.max(0, Math.min(to, outline.items.length - 1));
  if (a === b) return;
  const moved = outline.items.splice(a, 1)[0];
  outline.items.splice(b, 0, moved);
  outline.items.forEach(function (item, i) { item.id = 'oi_' + (i + 1); });
  syncPageCount(outline);
  commit();
  renderOutlinePanel();
}

/** 拖拽源下标 */
let dragFrom = -1;

/**
 * 绑定大纲面板事件
 */
function bindOutlinePanel() {
  if (bound) return;
  bound = true;

  const tabs = $('#aiTabs');
  if (tabs) {
    tabs.addEventListener('click', function (e) {
      const btn = e.target.closest('.ai-tab');
      if (btn) setOutlineTab(btn.dataset.aiTab);
    });
  }

  const list = $('#outlineList');
  if (list) {
    list.addEventListener('input', function (e) {
      const card = e.target.closest('.outline-card');
      const field = e.target.dataset.outlineField;
      if (!card || !field || field === 'role') return;
      if (field === 'points') autoGrow(e.target, 7, 19.2, 14);
      if (field === 'title') {
        autoGrow(e.target, 2, 18, 10);
        const counter = card.querySelector('.outline-title-count');
        if (counter) {
          counter.textContent = e.target.value.length + '/60';
          counter.classList.toggle('is-warn', e.target.value.length > 54);
        }
      }
      scheduleEdit(Number(card.dataset.index), field, e.target.value);
    });
    list.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.target.dataset.outlineField !== 'title') return;
      e.preventDefault();
      e.target.blur();
    });
    list.addEventListener('change', function (e) {
      const card = e.target.closest('.outline-card');
      if (!card || e.target.dataset.outlineField !== 'role') return;
      updateOutlineItem(Number(card.dataset.index), 'role', e.target.value);
      renderOutlinePanel();
    });
    list.addEventListener('click', function (e) {
      const action = e.target.closest('[data-outline-act]');
      const card = e.target.closest('.outline-card');
      if (!action || !card) return;
      const index = Number(card.dataset.index);
      if (action.dataset.outlineAct === 'del') deleteOutlineItem(index);
      else if (action.dataset.outlineAct === 'add') addOutlineItem(index);
    });
    list.addEventListener('dragstart', function (e) {
      const card = e.target.closest('.outline-card');
      if (!card) return;
      dragFrom = Number(card.dataset.index);
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (err) { /* 忽略 */ }
      }
    });
    list.addEventListener('dragend', function () {
      $$('.outline-card.dragging', list).forEach(function (card) { card.classList.remove('dragging'); });
      $$('.outline-card.drop-target', list).forEach(function (card) { card.classList.remove('drop-target'); });
      dragFrom = -1;
    });
    list.addEventListener('dragover', function (e) {
      const card = e.target.closest('.outline-card');
      if (!card) return;
      e.preventDefault();
      $$('.outline-card.drop-target', list).forEach(function (item) { item.classList.remove('drop-target'); });
      card.classList.add('drop-target');
    });
    list.addEventListener('drop', function (e) {
      const card = e.target.closest('.outline-card');
      if (!card) return;
      e.preventDefault();
      const to = Number(card.dataset.index);
      const from = dragFrom >= 0 ? dragFrom : Number(e.dataTransfer && e.dataTransfer.getData('text/plain'));
      card.classList.remove('drop-target');
      if (isFinite(from) && from >= 0) moveOutlineItem(from, to);
      dragFrom = -1;
    });
  }

  const generate = $('#btnOutlineGenerate');
  if (generate) {
    generate.addEventListener('click', function () {
      const outline = currentOutline();
      if (!outline) {
        toast('先描述主题生成大纲', 'warn');
        return;
      }
      if (outline.items.length < MIN_DECK_PAGES) {
        toast('至少需要 ' + MIN_DECK_PAGES + ' 页', 'warn');
        return;
      }
      showDeckConfirm();
    });
  }

  const back = $('#btnDeckBack');
  if (back) back.addEventListener('click', hideDeckConfirm);

  const bar = $('#deckConfirm');
  if (bar) {
    bar.addEventListener('change', function (e) {
      if (e.target && e.target.name === 'deckMode') updateConfirmLine();
    });
  }

  const confirm = $('#btnDeckGenerate');
  if (confirm) {
    confirm.addEventListener('click', function () {
      const outline = currentOutline();
      if (!outline) return;
      if (outline.items.length > MAX_DECK_PAGES) {
        toast('最多 ' + MAX_DECK_PAGES + ' 页，请先删除多余页面', 'warn');
        return;
      }
      const mode = confirmMode();
      if (mode === 'replace' && !window.confirm('替换当前文稿：生成成功后会删除现有页面。确定继续？')) {
        return;
      }
      hideDeckConfirm();
      if (generateHandler) generateHandler({ mode: mode });
    });
  }
}

export {
  EDIT_DELAY, setOutlineTab, getOutlineTab, renderOutlinePanel, updateConfirmLine,
  showDeckConfirm, hideDeckConfirm, confirmMode, isConfirmOpen, setGenerateHandler, setOutlineBusy,
  currentOutline, updateOutlineItem, deleteOutlineItem, addOutlineItem, moveOutlineItem, bindOutlinePanel
};
