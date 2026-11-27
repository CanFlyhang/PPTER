/* ============================================================
 * 首次打开工作台的新手指引
 * 模块：js/app/onboarding.js
 * 仅首次自动出现；可跳过；顶部 ? 按钮可随时重看。
 * ============================================================ */

const ONBOARD_KEY = 'ppter.onboarding.v1';

/** 引导步骤：target 为空时显示居中的欢迎/结束卡片 */
const STEPS = [
  {
    title: '欢迎使用 PPTER',
    body: '左侧管理幻灯片，中间是编辑画布，右侧由 AI Agent 帮你完成页面。花 30 秒熟悉一下，之后就能直接用一句话开始设计。',
    target: null,
    placement: 'center',
    welcome: true
  },
  {
    title: '左侧：幻灯片列表',
    body: '新建、复制、删除或切换页面；缩略图会随编辑实时更新。可以先从一页开始，也可以导入现成的 PPTX。',
    target: '.panel-left',
    placement: 'right'
  },
  {
    title: '中间：画布与工具',
    body: '双击文字直接编辑；顶部可以插入文字、形状和图片。拖拽移动、缩放旋转、撤销重做，都在画布周围完成。',
    target: '#stage',
    placement: 'inside-bottom'
  },
  {
    title: '右侧：AI Agent',
    body: '在右侧描述你想要的页面。总控 Agent 会调度内容、素材和排版专家；没有明确要求时，不会删除你的元素。',
    target: '.panel-ai',
    placement: 'left'
  },
  {
    title: '导入、导出与演示',
    body: '顶部支持导入 PPTX / JSON，导出 PNG / JSON 和 8K 图片版 PPTX；右上角「演示」进入全屏放映。',
    target: '.topbar',
    placement: 'bottom'
  }
];

let root = null;
let card = null;
let spotlight = null;
let blocker = null;
let kickerNode = null;
let titleNode = null;
let bodyNode = null;
let dotsNode = null;
let backBtn = null;
let nextBtn = null;
let skipBtn = null;
let stepIndex = 0;
let lastFocus = null;
let resizeTimer = 0;
let spotlightPlaced = false;

/**
 * 数值裁剪
 * @param {number} value 原值
 * @param {number} min 最小值
 * @param {number} max 最大值
 * @returns {number} 结果
 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * 是否已经完成或跳过过引导
 * @returns {boolean} 是否已看过
 */
function hasSeenGuide() {
  try {
    return localStorage.getItem(ONBOARD_KEY) === '1';
  } catch (err) {
    return false;
  }
}

/**
 * 记录引导已完成，后续不再自动出现
 */
function markSeen() {
  try {
    localStorage.setItem(ONBOARD_KEY, '1');
  } catch (err) {
    // localStorage 不可用时只影响下次自动展示
  }
}

/**
 * 是否处于自动化环境（避免测试被引导遮挡）
 * @returns {boolean} 是否自动化
 */
function isAutomated() {
  return !!(navigator && navigator.webdriver);
}

/**
 * 构建引导所需的 DOM
 */
function buildDom() {
  root = document.createElement('div');
  root.className = 'onboard-root';
  root.dataset.onboarding = 'active';
  root.innerHTML =
    '<div class="onboard-blocker"></div>' +
    '<div class="onboard-spotlight" aria-hidden="true"></div>' +
    '<section class="onboard-card" role="dialog" aria-modal="true" aria-labelledby="onboardTitle" aria-describedby="onboardBody">' +
    '<button class="onboard-skip" type="button">跳过</button>' +
    '<span class="onboard-logo" aria-hidden="true"><img src="logo-mark.png" alt="" /></span>' +
    '<p class="onboard-kicker"></p>' +
    '<h2 class="onboard-title" id="onboardTitle"></h2>' +
    '<p class="onboard-body" id="onboardBody"></p>' +
    '<p class="onboard-hint">约 30 秒 · 之后可以点顶部的 ? 重新查看</p>' +
    '<div class="onboard-dots" aria-hidden="true"></div>' +
    '<div class="onboard-foot">' +
    '<button class="onboard-back" type="button">上一步</button>' +
    '<button class="onboard-next" type="button">下一步</button>' +
    '</div>' +
    '</section>';
  document.body.appendChild(root);
  card = root.querySelector('.onboard-card');
  spotlight = root.querySelector('.onboard-spotlight');
  blocker = root.querySelector('.onboard-blocker');
  kickerNode = root.querySelector('.onboard-kicker');
  titleNode = root.querySelector('.onboard-title');
  bodyNode = root.querySelector('.onboard-body');
  dotsNode = root.querySelector('.onboard-dots');
  backBtn = root.querySelector('.onboard-back');
  nextBtn = root.querySelector('.onboard-next');
  skipBtn = root.querySelector('.onboard-skip');

  skipBtn.addEventListener('click', finishGuide);
  backBtn.addEventListener('click', function () {
    if (stepIndex <= 0) return;
    stepIndex -= 1;
    renderStep();
  });
  nextBtn.addEventListener('click', function () {
    if (stepIndex >= STEPS.length - 1) {
      finishGuide();
      return;
    }
    stepIndex += 1;
    renderStep();
  });
  blocker.addEventListener('click', function (event) {
    event.stopPropagation();
  });
}

/**
 * 渲染当前步骤的文案、按钮和进度
 */
function renderStep() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.classList.toggle('is-welcome', !!step.welcome);
  kickerNode.textContent = step.welcome
    ? '首次使用指引'
    : '第 ' + (stepIndex + 1) + ' / ' + STEPS.length + ' 步';
  titleNode.textContent = step.title;
  bodyNode.textContent = step.body;
  dotsNode.innerHTML = STEPS.map(function (item, index) {
    return '<i class="' + (index === stepIndex ? 'on' : '') + '"></i>';
  }).join('');
  backBtn.hidden = stepIndex === 0;
  nextBtn.textContent = stepIndex === STEPS.length - 1
    ? '开始使用'
    : stepIndex === 0 ? '开始了解' : '下一步';

  // 等卡片尺寸更新后再定位，保证欢迎卡片和普通卡片居中都准确
  requestAnimationFrame(function () {
    if (!root) return;
    placeCard(step);
    root.classList.add('is-visible');
    nextBtn.focus({ preventScroll: true });
  });
}

/**
 * 把聚光灯和卡片放到目标附近
 * @param {object} step 当前步骤
 */
function placeCard(step) {
  if (!card || !root) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 16;
  const target = step.target ? document.querySelector(step.target) : null;
  const rect = target ? target.getBoundingClientRect() : null;
  const validTarget = !!rect && rect.width > 0 && rect.height > 0 &&
    rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh;

  const cardWidth = card.offsetWidth;
  const cardHeight = card.offsetHeight;
  let left = (vw - cardWidth) / 2;
  let top = (vh - cardHeight) / 2;

  if (validTarget) {
    const pad = 6;
    const sx = clamp(rect.left - pad, 0, vw);
    const sy = clamp(rect.top - pad, 0, vh);
    const sw = Math.max(0, Math.min(rect.right + pad, vw) - sx);
    const sh = Math.max(0, Math.min(rect.bottom + pad, vh) - sy);
    // 第一次出现聚光灯时直接定位，避免从左上角滑动过来
    if (!spotlightPlaced) {
      spotlight.style.transition = 'none';
      spotlightPlaced = true;
    }
    spotlight.style.left = sx + 'px';
    spotlight.style.top = sy + 'px';
    spotlight.style.width = sw + 'px';
    spotlight.style.height = sh + 'px';
    root.classList.add('has-spotlight');
    if (spotlight.style.transition === 'none') {
      requestAnimationFrame(function () {
        if (spotlight) spotlight.style.transition = '';
      });
    }

    if (step.placement === 'right') {
      left = rect.right + 18;
      top = rect.top + 20;
      if (left + cardWidth > vw - margin) left = rect.left - cardWidth - 18;
    } else if (step.placement === 'left') {
      left = rect.left - cardWidth - 18;
      top = rect.top + 20;
      if (left < margin) left = rect.right + 18;
    } else if (step.placement === 'bottom') {
      left = rect.left;
      top = rect.bottom + 16;
      if (top + cardHeight > vh - margin) top = rect.top - cardHeight - 16;
    } else if (step.placement === 'inside-bottom') {
      left = rect.left + (rect.width - cardWidth) / 2;
      top = rect.bottom - cardHeight - 40;
      if (top < margin) top = rect.bottom + 16;
    }
  } else {
    root.classList.remove('has-spotlight');
  }

  left = clamp(left, margin, Math.max(margin, vw - cardWidth - margin));
  top = clamp(top, margin, Math.max(margin, vh - cardHeight - margin));
  card.style.left = left + 'px';
  card.style.top = top + 'px';
}

/**
 * 窗口尺寸变化时重新定位
 */
function handleResize() {
  if (!root) return;
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(function () {
    if (root) placeCard(STEPS[stepIndex]);
  }, 80);
}

/**
 * 键盘操作：Esc 跳过，Tab 在卡片内循环
 * @param {KeyboardEvent} event 键盘事件
 */
function handleKeydown(event) {
  if (!root) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    finishGuide();
    return;
  }
  if (event.key !== 'Tab' || !card) return;
  const focusables = Array.prototype.slice.call(card.querySelectorAll('button')).filter(function (node) {
    return !node.hidden && node.offsetParent !== null;
  });
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const activeInside = card.contains(document.activeElement);
  if (event.shiftKey && (!activeInside || document.activeElement === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!activeInside || document.activeElement === last)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * 关闭引导并记录完成
 */
function finishGuide() {
  if (!root) return;
  markSeen();
  root.classList.remove('is-visible');
  root.remove();
  root = null;
  card = null;
  spotlight = null;
  blocker = null;
  document.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('resize', handleResize);
  const target = lastFocus && document.contains(lastFocus) && lastFocus !== document.body
    ? lastFocus : document.getElementById('btnGuide');
  if (target && target.focus) target.focus({ preventScroll: true });
  lastFocus = null;
}

/**
 * 手动或自动开始引导
 * @param {boolean} manual 是否手动触发
 */
function startGuide(manual) {
  if (root) return;
  if (manual) {
    // 手动重看时如果停在设置页，先切回画布，保证聚光灯目标可见
    const canvasTab = document.querySelector('.stage-tab[data-tab="canvas"]');
    if (canvasTab && !canvasTab.classList.contains('on')) canvasTab.click();
  }
  lastFocus = document.activeElement;
  stepIndex = 0;
  spotlightPlaced = false;
  buildDom();
  renderStep();
  document.addEventListener('keydown', handleKeydown);
  window.addEventListener('resize', handleResize);
}

/**
 * 初始化：绑定顶部 ? 按钮；首次打开且未看过时自动展示
 */
function initOnboarding() {
  const guideBtn = document.getElementById('btnGuide');
  if (guideBtn) {
    guideBtn.addEventListener('click', function () {
      startGuide(true);
    });
  }

  const params = new URLSearchParams(window.location.search);
  const force = params.get('onboard') === '1';
  const suppress = params.get('onboard') === '0';
  if (suppress || root) return;
  if (!force && (hasSeenGuide() || isAutomated())) return;
  window.setTimeout(function () {
    if (!root) startGuide(false);
  }, 700);
}

export { initOnboarding, startGuide };
