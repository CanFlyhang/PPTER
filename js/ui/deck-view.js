/* ============================================================
 * Deck 视图：缩略图网格、角色徽章、状态与卡片操作
 * 模块：js/ui/deck-view.js（2.0-M1 新增）
 *
 * 约束（AC-M1-11 / AC-M1-14）：
 * - 缩略图复用 render/dom.js 的 buildSlideDom，不另写渲染；
 * - 可视区懒渲染，30 卡片不全量构建；
 * - 只读 state，写入动作走 slides.js / history.js。
 * ============================================================ */
import { $, $$ } from '../core/dom.js';
import { commit, undo } from '../core/history.js';
import { state } from '../core/state.js';
import { esc, toast } from '../core/utils.js';
import { applyZoom, buildSlideDom, renderAll } from '../render/dom.js';
import { deleteSlide, duplicateSlide, goToSlide } from '../slides/slides.js';
import { bindDeckPanels, renderDeckPanels } from './deck-panels.js';

/** 视图偏好存储键 */
const VIEW_KEY = 'ppter.ui.view';

/** 角色展示名：与 schema 的 SLIDE_ROLES 一一对应 */
const ROLE_LABELS = {
  cover: '封面',
  agenda: '目录',
  section: '章节',
  content: '内容',
  data: '数据',
  end: '结尾',
  blank: '空白'
};

/** 状态展示名 */
const STATUS_LABELS = {
  planned: '已规划',
  generated: '已生成',
  applied: '已应用',
  failed: '失败',
  skipped: '已跳过'
};

/** 懒渲染观察器 */
let observer = null;

/** 已绑定标记 */
let bound = false;

/**
 * 取大纲项对应的标题与状态
 * @param {object} slide 页面
 * @param {number} index 页下标
 * @returns {{title:string, role:string, status:string}} 展示信息
 */
function describeSlide(slide, index) {
  const outline = state.deck && state.deck.outline;
  const items = outline && Array.isArray(outline.items) ? outline.items : [];
  const matched = items.find(function (entry) {
    return entry.slideId && slide && entry.slideId === slide.id;
  }) || null;
  const item = matched || items[index] || null;
  const statusMap = state.deckRun && state.deckRun.statuses ? state.deckRun.statuses : {};
  let status = 'applied';
  // 失败页不进入文档会让 statusMap 的下标与页面下标错位，命中 slideId 时以大纲项状态为准
  if (matched && matched.status) status = matched.status;
  else if (statusMap[index]) status = statusMap[index];
  else if (item && item.status) status = item.status;
  // 页面已存在但大纲仍是 planned 时，展示为已应用
  if (status === 'generated' || status === 'planned') status = 'applied';
  return {
    title: String((slide && slide.title) || (item && item.title) || ('第 ' + (index + 1) + ' 页')),
    role: String((slide && slide.role) || (item && item.role) || 'content'),
    status: status,
    error: String((item && item.error) || ''),
    outlineIndex: items.indexOf(item)
  };
}

/**
 * 构建单张卡片的缩略图（进入可视区时才调用）
 * @param {HTMLElement} card 卡片
 * @param {object} slide 页面数据
 */
function buildThumb(card, slide) {
  if (!card || !slide || card.dataset.thumb === '1') return;
  const holder = card.querySelector('.deck-thumb');
  if (!holder) return;
  card.dataset.thumb = '1';
  const surface = buildSlideDom(slide);
  surface.classList.add('deck-surface');
  holder.appendChild(surface);
  requestAnimationFrame(function () {
    const scale = holder.clientWidth / 1280;
    surface.style.transform = 'scale(' + scale + ')';
  });
}

/**
 * 为卡片注册懒渲染
 * @param {HTMLElement} card 卡片
 * @param {object} slide 页面数据
 */
function observeCard(card, slide) {
  if (!observer) {
    buildThumb(card, slide);
    return;
  }
  card._slide = slide;
  observer.observe(card);
}

/**
 * 渲染 Deck 网格
 */
function renderDeckView() {
  const grid = $('#deckGrid');
  const empty = $('#deckEmpty');
  const view = $('#deckView');
  if (!grid || !view) return;

  const preview = state.deckRun && Array.isArray(state.deckRun.preview) ? state.deckRun.preview : [];
  const slides = Array.isArray(state.slides) ? state.slides : [];
  const app = document.querySelector('.app');
  if (app) app.classList.toggle('no-slides', slides.length === 0);
  const outline = state.deck && state.deck.outline;
  const outlineItems = outline && Array.isArray(outline.items) ? outline.items : [];
  const failedItems = outlineItems.map(function (item, index) {
    return { item: item, index: index };
  }).filter(function (entry) {
    return entry.item.status === 'failed' && !entry.item.slideId;
  });
  const total = slides.length + preview.length + failedItems.length;

  const count = $('#deckCount');
  if (count) {
    const planned = failedItems.length ? (outlineItems.length || total) : total;
    count.textContent = failedItems.length
      ? planned + ' 页 · ' + failedItems.length + ' 页失败'
      : planned + ' 页';
  }
  const title = $('#deckTitle');
  if (title) title.textContent = (state.deck && state.deck.title) || '整套演示';

  if (observer) observer.disconnect();
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        buildThumb(entry.target, entry.target._slide);
        observer.unobserve(entry.target);
      });
    }, { root: grid, rootMargin: '100% 0px' });
  } else {
    observer = null;
  }

  grid.innerHTML = '';
  const slideCards = slides.map(function (slide, index) {
    const info = describeSlide(slide, index);
    return buildCard(info, index, slide, false);
  });
  // 失败页：不进入文档，但在 Deck 视图保留可重试的失败卡片（U-11）
  // 位置与左栏占位同规则：插到「大纲中它后面第一张已有页」之前
  let lastIndex = -1;
  const failedPlacements = [];
  outlineItems.forEach(function (item, ordinal) {
    const found = item.slideId ? slides.findIndex(function (slide) { return slide.id === item.slideId; }) : -1;
    if (found >= 0) lastIndex = found;
    else if (item.status === 'failed') {
      failedPlacements.push({ item: item, ordinal: ordinal, pos: Math.max(0, lastIndex + 1) });
    }
  });
  const buildFailedCard = function (placement) {
    const card = buildCard({
      title: placement.item.title || '第 ' + (placement.ordinal + 1) + ' 页',
      role: placement.item.role || 'content',
      status: 'failed',
      error: placement.item.error || '',
      pageNo: placement.ordinal + 1
    }, placement.ordinal, null, true);
    card.dataset.failed = '1';
    return card;
  };
  if (preview.length) {
    // 生成中的网格以预览页为主，失败占位先排在预览之后
    slideCards.forEach(function (card) { grid.appendChild(card); });
    failedPlacements.forEach(function (placement) { grid.appendChild(buildFailedCard(placement)); });
  } else {
    let cursor = 0;
    slideCards.forEach(function (card, index) {
      while (cursor < failedPlacements.length && failedPlacements[cursor].pos <= index) {
        grid.appendChild(buildFailedCard(failedPlacements[cursor]));
        cursor += 1;
      }
      grid.appendChild(card);
    });
    while (cursor < failedPlacements.length) {
      grid.appendChild(buildFailedCard(failedPlacements[cursor]));
      cursor += 1;
    }
  }
  preview.forEach(function (page, offset) {
    const info = {
      title: page.title || '第 ' + (page.index + 1) + ' 页',
      role: page.role || 'content',
      status: page.status || 'generated'
    };
    grid.appendChild(buildCard(info, slides.length + offset, page.slide, true));
  });

  if (!total && empty) empty.hidden = false;
  else if (empty) empty.hidden = true;

  // 兜底：观察器不可用时按视口分批构建
  if (!observer) {
    $$('.deck-card', grid).forEach(function (card) { buildThumb(card, card._slide); });
  }
  // M3：变更预演与体检面板跟随 Deck 视图刷新
  renderDeckPanels();
}

/**
 * 生成一张卡片节点
 * @param {object} info 展示信息
 * @param {number} index 页下标
 * @param {object} slide 页面数据
 * @param {boolean} isPreview 是否为未应用预览
 * @returns {HTMLElement} 卡片
 */
function buildCard(info, index, slide, isPreview) {
  const isFailed = info.status === 'failed';
  const pageNo = Number(info.pageNo) || index + 1;
  const card = document.createElement('article');
  card.className = 'deck-card role-' + info.role + (isPreview ? ' is-preview' : '') +
    (isFailed ? ' is-failed' : '');
  card.dataset.index = String(index);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', '第 ' + pageNo + ' 页 ' + info.title +
    (isFailed ? '，生成失败' : ''));
  card.innerHTML =
    '<div class="deck-thumb">' +
      (isFailed
        ? '<span class="deck-fail-tag">第 ' + pageNo + ' 页 · 失败</span>' +
          '<div class="deck-fail">' +
            '<p class="deck-reason" title="' + esc(info.error || '生成失败') + '">' + esc(info.error || '生成失败') + '</p>' +
            '<button type="button" class="deck-retry" data-deck-act="retry">重试</button>' +
          '</div>'
        : '') +
    '</div>' +
    '<div class="deck-meta">' +
      '<span class="deck-no">' + String(pageNo).padStart(2, '0') + '</span>' +
      '<span class="role-badge">' + esc(ROLE_LABELS[info.role] || info.role) + '</span>' +
      (info.status === 'applied'
        ? '<span class="deck-ok" title="已应用" aria-label="已应用"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 5.2l2.2 2.2 4.8-4.8"/></svg></span>'
        : '<span class="deck-status st-' + esc(info.status) + '">' + esc(STATUS_LABELS[info.status] || '已应用') + '</span>') +
    '</div>' +
    '<div class="deck-name" title="' + esc(info.title) + '">' + esc(info.title) + '</div>' +
    '<div class="deck-ops">' +
      (isFailed
        ? ''
        : '<button type="button" data-deck-act="edit" title="编辑" aria-label="编辑"><svg class="icon"><use href="#i-edit"/></svg></button>' +
          '<button type="button" data-deck-act="dup" title="复制" aria-label="复制"><svg class="icon"><use href="#i-copy"/></svg></button>' +
          '<button type="button" data-deck-act="del" title="删除" aria-label="删除"><svg class="icon"><use href="#i-trash"/></svg></button>') +
    '</div>';
  card._slide = slide;
  observeCard(card, slide);
  return card;
}

/**
 * 切换视图模式
 * @param {string} mode canvas | deck
 * @param {object} [options] silent 不写偏好
 */
function setViewMode(mode, options) {
  const opts = options || {};
  const next = mode === 'deck' ? 'deck' : 'canvas';
  state.viewMode = next;
  if (!opts.silent) {
    try { localStorage.setItem(VIEW_KEY, next); } catch (err) { /* 忽略存储失败 */ }
  }
  const deck = $('#deckView');
  const stage = $('#stage');
  const tabs = document.querySelector('.stage-tabs');
  const zoom = $('#zoomBar');
  const app = document.querySelector('.app');
  if (app) app.classList.toggle('deck-mode', next === 'deck');
  if (deck) deck.hidden = next !== 'deck';
  if (stage) stage.style.display = next === 'deck' ? 'none' : '';
  if (tabs) tabs.style.display = next === 'deck' ? 'none' : '';
  if (zoom) zoom.style.display = next === 'deck' ? 'none' : '';
  $$('#viewSwitch .tb-seg-btn').forEach(function (btn) {
    const on = btn.dataset.view === next;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
  if (next === 'deck') renderDeckView();
  else {
    syncStageCrumb();
    // 从整套视图切回时画布刚恢复显示，等布局完成后再按可见尺寸重算缩放
    requestAnimationFrame(function () { applyZoom(); });
    setTimeout(function () { applyZoom(); }, 0);
  }
  window.dispatchEvent(new CustomEvent('ppter:view-changed', { detail: { mode: next } }));
}

/**
 * 恢复上次视图偏好
 */
function restoreViewMode() {
  let saved = 'canvas';
  try { saved = localStorage.getItem(VIEW_KEY) || 'canvas'; } catch (err) { saved = 'canvas'; }
  setViewMode(saved === 'deck' ? 'deck' : 'canvas', { silent: true });
}

/**
 * 删除当前卡片并提供 5 秒撤销
 * @param {number} index 页下标
 */
function deleteCardWithUndo(index) {
  const label = '已删除第 ' + (index + 1) + ' 页';
  deleteSlide(index, { quiet: true });
  const node = document.createElement('div');
  node.className = 'deck-undo';
  node.innerHTML = '<span>' + esc(label) + '</span><button type="button">撤销</button>';
  document.body.appendChild(node);
  requestAnimationFrame(function () { node.classList.add('on'); });
  let closed = false;
  const timer = setTimeout(close, 5000);
  const btn = node.querySelector('button');
  if (btn) {
    btn.addEventListener('click', function () {
      undo();
      close();
    });
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    node.classList.remove('on');
    setTimeout(function () { node.remove(); }, 200);
  }
}

/**
 * 同步单页视图左上角的 deck 标题与当前页角色（U-09）
 */
function syncStageCrumb() {
  const deckNode = $('#crumbDeck');
  const roleNode = $('#crumbRole');
  if (!deckNode || !roleNode) return;
  const slide = state.slides[state.current];
  deckNode.textContent = (state.deck && state.deck.title) || '未命名演示';
  roleNode.value = slide && slide.role ? slide.role : 'content';
  roleNode.disabled = !slide;
}

/**
 * 修改当前页角色（只改元数据，不重排既有元素）
 * @param {string} role 角色
 */
function changeCurrentRole(role) {
  const slide = state.slides[state.current];
  if (!slide || !role || slide.role === role) return;
  slide.role = role;
  commit();
  renderAll();
  syncStageCrumb();
  toast('页角色已更新');
}

function bindDeckView() {
  if (bound) return;
  bound = true;

  const roleNode = $('#crumbRole');
  if (roleNode) {
    roleNode.addEventListener('change', function () { changeCurrentRole(roleNode.value); });
  }
  syncStageCrumb();
  window.addEventListener('ppter:slide-changed', syncStageCrumb);

  const switcher = $('#viewSwitch');
  if (switcher) {
    switcher.addEventListener('click', function (e) {
      const btn = e.target.closest('.tb-seg-btn');
      if (!btn) return;
      setViewMode(btn.dataset.view === 'deck' ? 'deck' : 'canvas');
    });
  }

  const grid = $('#deckGrid');
  if (grid) {
    grid.addEventListener('click', function (e) {
      const card = e.target.closest('.deck-card');
      if (!card) return;
      const action = e.target.closest('[data-deck-act]');
      const index = Number(card.dataset.index);
      if (action) {
        e.stopPropagation();
        const act = action.dataset.deckAct;
        if (act === 'retry') window.dispatchEvent(new CustomEvent('ppter:retry-page', { detail: { index: index } }));
        else if (act === 'dup') duplicateSlide(index);
        else if (act === 'del') deleteCardWithUndo(index);
        else if (act === 'edit') openCard(index);
        renderDeckView();
        return;
      }
      if (card.dataset.failed === '1') {
        window.dispatchEvent(new CustomEvent('ppter:retry-page', { detail: { index: index } }));
        return;
      }
      // 预览页尚未写入文档，不进入单页
      if (card.classList.contains('is-preview')) return;
      openCard(index);
    });
    grid.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.deck-card');
      if (!card) return;
      e.preventDefault();
      openCard(Number(card.dataset.index));
    });
  }

  window.addEventListener('ppter:deck-changed', function () {
    syncStageCrumb();
    if (state.viewMode === 'deck') renderDeckView();
  });

  // M3：暂存变更后切到整套视图并刷新预演面板
  window.addEventListener('ppter:deck-staged', function () {
    setViewMode('deck');
    renderDeckView();
  });

  // M3：体检问题定位到画布
  window.addEventListener('ppter:locate-slide', function (e) {
    const detail = e && e.detail ? e.detail : {};
    const index = Number(detail.index);
    if (!isFinite(index) || index < 0 || index >= state.slides.length) return;
    setViewMode('canvas');
    goToSlide(index);
    state.selection = detail.elementId ? [String(detail.elementId)] : [];
    renderAll();
  });

  bindDeckPanels();

  const fromTheme = $('#btnDeckFromTheme');
  if (fromTheme) {
    fromTheme.addEventListener('click', function () {
      window.dispatchEvent(new CustomEvent('ppter:focus-deck-input'));
    });
  }
  const writeOutline = $('#btnDeckWriteOutline');
  if (writeOutline) {
    writeOutline.addEventListener('click', function () {
      window.dispatchEvent(new CustomEvent('ppter:open-outline'));
    });
  }
}

/**
 * 打开某页：切回单页视图并定位
 * @param {number} index 页下标
 */
function openCard(index) {
  setViewMode('canvas');
  goToSlide(index);
}

export { VIEW_KEY, ROLE_LABELS, STATUS_LABELS, setViewMode, restoreViewMode, renderDeckView, bindDeckView, openCard };
