/* ============================================================
 * 自定义下拉框组件
 * 模块：js/ui/dropdown.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { $, $$ } from '../core/dom.js';
import { esc } from '../core/utils.js';

/* ---------- 自定义下拉框 ---------- */
const ddState = { root: null, active: -1 };

/**
 * 生成自定义下拉框标记
 * @param {object} cfg 配置项：id / prop / value / options / variant / ariaLabel
 * @returns {string} 下拉框 HTML
 */
function ddHtml(cfg) {
  const options = (cfg.options || []).map(function (opt) {
    return {
      value: String(opt.value),
      label: opt.label == null ? String(opt.value) : String(opt.label)
    };
  });
  const value = cfg.value == null ? '' : String(cfg.value);
  const matched = options.find(function (opt) { return opt.value === value; });
  const initial = matched ? matched.value : value || (options[0] ? options[0].value : '');
  const display = matched ? matched.label : (value || (options[0] ? options[0].label : '请选择'));
  const inputAttrs = (cfg.id ? ' id="' + esc(cfg.id) + '"' : '') +
    (cfg.prop ? ' data-prop="' + esc(cfg.prop) + '"' : '');
  return '<div class="cs' + (cfg.variant ? ' cs--' + cfg.variant : '') + '" data-cs>' +
    '<input type="hidden"' + inputAttrs + ' value="' + esc(initial) + '" />' +
    '<button type="button" class="cs-btn" aria-haspopup="listbox" aria-expanded="false"' +
      (cfg.ariaLabel ? ' aria-label="' + esc(cfg.ariaLabel) + '"' : '') + '>' +
      '<span class="cs-text">' + esc(display) + '</span>' +
      '<svg class="icon cs-caret"><use href="#i-caret"/></svg>' +
    '</button>' +
    '<div class="cs-menu" role="listbox" hidden>' +
      options.map(function (opt) {
        const on = matched && opt.value === matched.value;
        return '<button type="button" class="cs-opt' + (on ? ' on' : '') + '" role="option"' +
          ' aria-selected="' + (on ? 'true' : 'false') + '" data-value="' + esc(opt.value) + '">' +
          '<span class="cs-opt-label">' + esc(opt.label) + '</span>' +
          '<svg class="icon cs-check"><use href="#i-check"/></svg>' +
        '</button>';
      }).join('') +
    '</div>' +
  '</div>';
}

/**
 * 同步下拉框文案与选中态（以隐藏输入框的值为准）
 * @param {Element|null} root 下拉框根节点
 */
function syncDropdown(root) {
  if (!root) return;
  const input = $('input[type="hidden"]', root);
  if (!input) return;
  const value = String(input.value);
  let matched = null;
  $$('.cs-opt', root).forEach(function (opt) {
    const on = opt.dataset.value === value;
    opt.classList.toggle('on', on);
    opt.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on) matched = opt;
  });
  const text = $('.cs-text', root);
  if (text) text.textContent = matched ? $('.cs-opt-label', matched).textContent : value;
}

/**
 * 收起当前展开的下拉框
 * @param {boolean} [focusTrigger] 是否把焦点交还触发按钮
 */
function closeDropdown(focusTrigger) {
  const root = ddState.root;
  if (!root) return;
  const menu = $('.cs-menu', root);
  const btn = $('.cs-btn', root);
  if (menu) {
    menu.hidden = true;
    menu.classList.remove('up');
    menu.style.left = '';
    menu.style.top = '';
    menu.style.width = '';
  }
  root.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
  ddState.root = null;
  ddState.active = -1;
  if (focusTrigger && btn && btn.isConnected) btn.focus();
}

/**
 * 在下拉菜单内部滚动到指定选项（避免触发页面滚动导致菜单收起）
 * @param {Element} menu 菜单节点
 * @param {Element} opt 选项节点
 */
function scrollOptionIntoView(menu, opt) {
  if (!menu || !opt) return;
  const top = opt.offsetTop;
  const bottom = top + opt.offsetHeight;
  if (top < menu.scrollTop) menu.scrollTop = top;
  else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
}

/**
 * 展开下拉框并完成定位（自动避让视口边缘）
 * @param {Element} root 下拉框根节点
 */
function openDropdown(root) {
  if (!root) return;
  const menu = $('.cs-menu', root);
  const btn = $('.cs-btn', root);
  if (!menu || !btn) return;
  if (ddState.root && ddState.root !== root) closeDropdown(false);

  root.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  menu.hidden = false;
  menu.classList.remove('up');
  ddState.root = root;

  // 先以自然宽度测量，再与触发按钮宽度取较大值
  menu.style.width = 'auto';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const naturalW = menu.offsetWidth;
  const menuH = menu.offsetHeight;
  const rect = btn.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const width = Math.min(Math.max(rect.width, naturalW, 132), Math.max(160, vw - 16));
  menu.style.width = Math.round(width) + 'px';

  let left = root.classList.contains('cs--settings') ? rect.right - width : rect.left;
  if (left + width > vw - 8) left = vw - 8 - width;
  left = Math.max(8, left);

  let top = rect.bottom + 6;
  if (top + menuH > vh - 8) {
    const above = rect.top - 6 - menuH;
    if (above >= 8) {
      top = above;
      menu.classList.add('up');
    } else {
      top = Math.max(8, vh - 8 - menuH);
    }
  }
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';

  // 键盘导航默认落在当前选中项
  const opts = $$('.cs-opt', root);
  ddState.active = opts.findIndex(function (opt) { return opt.classList.contains('on'); });
  opts.forEach(function (opt, i) { opt.classList.toggle('active', i === ddState.active); });
  if (ddState.active >= 0) scrollOptionIntoView(menu, opts[ddState.active]);
}

/**
 * 选中选项：写回隐藏输入框，并派发 input / change 复用原有属性逻辑
 * @param {Element} root 下拉框根节点
 * @param {Element} opt 被点击的选项节点
 */
function applyDropdownOption(root, opt) {
  if (!root || !opt) return;
  const input = $('input[type="hidden"]', root);
  if (!input) return;
  const changed = input.value !== opt.dataset.value;
  input.value = opt.dataset.value;
  syncDropdown(root);
  closeDropdown(true);
  if (!changed) return;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * 绑定自定义下拉框的全局事件（展开 / 选择 / 关闭 / 键盘操作）
 */
function bindDropdowns() {
  document.addEventListener('click', function (e) {
    const opt = e.target.closest ? e.target.closest('.cs-opt') : null;
    if (opt) {
      const root = opt.closest('[data-cs]');
      if (root) applyDropdownOption(root, opt);
      return;
    }
    const btn = e.target.closest ? e.target.closest('.cs-btn') : null;
    if (btn) {
      const root = btn.closest('[data-cs]');
      if (!root) return;
      if (ddState.root === root) closeDropdown(true);
      else openDropdown(root);
      return;
    }
    // 点击下拉框以外的区域时收起
    if (ddState.root && !e.target.closest('.cs-menu')) closeDropdown(false);
  });

  document.addEventListener('keydown', function (e) {
    if (!ddState.root) {
      const btn = e.target.closest ? e.target.closest('.cs-btn') : null;
      if (btn && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        openDropdown(btn.closest('[data-cs]'));
      }
      return;
    }
    const root = ddState.root;
    if (!root.isConnected) {
      ddState.root = null;
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown(true);
      return;
    }
    if (e.key === 'Tab') {
      closeDropdown(false);
      return;
    }
    const opts = $$('.cs-opt', root);
    if (!opts.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let next = ddState.active + step;
      if (ddState.active < 0) next = step > 0 ? 0 : opts.length - 1;
      if (next < 0) next = opts.length - 1;
      if (next >= opts.length) next = 0;
      ddState.active = next;
      opts.forEach(function (opt, i) { opt.classList.toggle('active', i === next); });
      scrollOptionIntoView($('.cs-menu', root), opts[next]);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (ddState.active >= 0 && opts[ddState.active]) {
        e.preventDefault();
        applyDropdownOption(root, opts[ddState.active]);
      }
    }
  });

  // 滚动或窗口尺寸变化时收起，避免菜单与触发器脱节
  window.addEventListener('scroll', function (e) {
    if (!ddState.root) return;
    const target = e.target;
    if (target && target.closest && target.closest('.cs-menu')) return;
    closeDropdown(false);
  }, true);
  window.addEventListener('resize', function () { closeDropdown(false); });
}

export { ddState, ddHtml, syncDropdown, closeDropdown, scrollOptionIntoView, openDropdown, applyDropdownOption, bindDropdowns };
