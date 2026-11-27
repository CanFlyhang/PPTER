/* ============================================================
 * PPTER 介绍页交互
 * 使用普通脚本（defer）加载，保证 file:// 直接打开也能运行。
 * 只处理导航、提示词填充、复制命令与滚动出现，不依赖工作台模块。
 * ============================================================ */
(function () {
  'use strict';

  /**
   * 顶栏滚动状态：滚动后增加阴影与分隔线
   */
  function initHeaderScroll() {
    var header = document.getElementById('siteHeader');
    if (!header) return;
    /**
     * 根据滚动距离切换顶栏样式
     */
    function sync() {
      header.classList.toggle('is-scrolled', window.scrollY > 8);
    }
    sync();
    window.addEventListener('scroll', sync, { passive: true });
  }

  /**
   * 移动端导航：展开、收起、Esc 与点击外部关闭
   */
  function initNav() {
    var header = document.getElementById('siteHeader');
    var toggle = document.getElementById('navToggle');
    var nav = document.getElementById('siteNav');
    if (!header || !toggle || !nav) return;

    /**
     * 设置导航开合状态
     * @param {boolean} open 是否展开
     */
    function setOpen(open) {
      header.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
      document.body.classList.toggle('nav-open', open);
    }

    toggle.addEventListener('click', function () {
      setOpen(!header.classList.contains('nav-open'));
    });

    nav.addEventListener('click', function (event) {
      if (event.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setOpen(false);
    });

    document.addEventListener('click', function (event) {
      if (!header.classList.contains('nav-open')) return;
      if (!header.contains(event.target)) setOpen(false);
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 960) setOpen(false);
    });
  }

  /**
   * 示例提示词：点击胶囊填入输入框，方便直接改写
   */
  function initPromptDemo() {
    var input = document.getElementById('promptInput');
    var chips = document.getElementById('promptChips');
    if (!input || !chips) return;

    /**
     * 把示例需求写入输入框并聚焦
     * @param {string} text 示例文本
     */
    function fill(text) {
      if (!text) return;
      input.value = text;
      input.focus();
      input.setSelectionRange(text.length, text.length);
    }

    chips.addEventListener('click', function (event) {
      var chip = event.target.closest('.chip');
      if (chip) fill(chip.getAttribute('data-prompt'));
    });
  }

  /**
   * 复制命令：优先使用剪贴板 API，file:// 下回退到 execCommand
   */
  function initCopyButtons() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-copy]'));
    if (!buttons.length) return;

    /**
     * 执行复制并给出短暂的成功反馈
     * @param {HTMLButtonElement} button 复制按钮
     * @param {string} text 待复制文本
     */
    function copy(button, text) {
      /**
       * 复制成功后的按钮状态切换
       */
      function done() {
        var label = button.querySelector('span');
        var old = label ? label.textContent : '';
        button.classList.add('is-done');
        if (label) label.textContent = '已复制';
        window.setTimeout(function () {
          button.classList.remove('is-done');
          if (label) label.textContent = old;
        }, 1600);
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {
          fallbackCopy(text, done);
        });
        return;
      }
      fallbackCopy(text, done);
    }

    /**
     * 旧环境下的文本复制回退方案
     * @param {string} text 待复制文本
     * @param {Function} done 成功回调
     */
    function fallbackCopy(text, done) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        if (document.execCommand('copy')) done();
      } catch (err) {
        /* 静默失败，不影响页面其它交互 */
      }
      document.body.removeChild(area);
    }

    buttons.forEach(function (button) {
      button.addEventListener('click', function () {
        copy(button, button.getAttribute('data-copy') || '');
      });
    });
  }

  /**
   * 滚动出现动画：进入视口后加上 in 类
   */
  function initReveal() {
    var items = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
    if (!items.length) return;

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof IntersectionObserver !== 'function') {
      items.forEach(function (item) { item.classList.add('in'); });
      return;
    }

    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });

    items.forEach(function (item, index) {
      item.style.transitionDelay = Math.min(index % 4, 3) * 40 + 'ms';
      observer.observe(item);
    });
  }

  /**
   * 页脚年份自动更新
   */
  function initYear() {
    var year = document.getElementById('year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  initHeaderScroll();
  initNav();
  initPromptDemo();
  initCopyButtons();
  initReveal();
  initYear();
})();
