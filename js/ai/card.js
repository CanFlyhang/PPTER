/* ============================================================
 * Agent 群链任务卡 UI
 * 模块：js/ai/card.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { hideAiWelcome, scrollAiToBottom } from './chat.js';
import { el } from '../core/dom.js';
import { esc } from '../core/utils.js';

/**
 * 创建 Agent 编排任务卡，步骤由总控动态追加
 * @returns {object} 任务卡控制器
 */
function createAgentCard() {
  const node = document.createElement('div');
  node.className = 'ai-msg assistant';
  node.innerHTML =
    '<div class="ai-msg-avatar"><img src="logo-mark.png" alt="" /></div>' +
    '<div class="ai-msg-body"><div class="pipe-card">' +
      '<div class="pipe-head"><span class="pipe-title">Agent 编排</span>' +
        '<span class="pipe-badge">进行中</span></div>' +
      '<div class="pipe-summary" hidden>' +
        '<div class="pipe-summary-line"><span class="pipe-summary-text"></span>' +
          '<button class="pipe-stop" type="button">停止</button></div>' +
        '<div class="pipe-summary-bar" role="progressbar" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></div>' +
      '</div>' +
      '<div class="pipe-steps"></div>' +
      '<div class="pipe-result" hidden></div>' +
      '<div class="pipe-foot"></div>' +
    '</div></div>';
  const stepsWrap = node.querySelector('.pipe-steps');
  const head = node.querySelector('.pipe-head');
  const badge = node.querySelector('.pipe-badge');
  const result = node.querySelector('.pipe-result');
  const foot = node.querySelector('.pipe-foot');
  const summary = node.querySelector('.pipe-summary');
  const summaryText = node.querySelector('.pipe-summary-text');
  const summaryBar = node.querySelector('.pipe-summary-bar');
  const stopBtn = node.querySelector('.pipe-stop');
  let lastStreamScroll = 0;
  let stepSeq = 0;
  let privacyNode = null;
  let currentPage = null;
  let pageTotal = 0;
  const pageStats = {};

  /**
   * 按总页数重建分段进度条
   * @param {number} total 总页数
   */
  function ensureSegments(total) {
    if (!summaryBar) return;
    const count = Math.max(0, Number(total) || 0);
    if (!count || summaryBar.children.length === count) return;
    summaryBar.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const seg = document.createElement('i');
      seg.className = 'pipe-seg';
      seg.dataset.page = String(i + 1);
      summaryBar.appendChild(seg);
    }
  }

  /**
   * 按页状态刷新分段进度条
   * @param {number} index 第几页
   * @param {string} status running | done | failed | skipped
   */
  function markSegment(index, status) {
    if (!summaryBar) return;
    const seg = summaryBar.children[Number(index) - 1];
    if (!seg) return;
    const map = { running: 'is-running', done: 'is-done', generated: 'is-done', failed: 'is-failed', skipped: 'is-skipped' };
    seg.className = 'pipe-seg ' + (map[status] || '');
  }

  /**
   * 汇总逐页进度：已完成 / 失败 / 进行中 / 待生成
   */
  function updateSummary() {
    if (!summary || !pageTotal) return;
    summary.hidden = false;
    ensureSegments(pageTotal);
    const values = Object.keys(pageStats).map(function (key) { return pageStats[key]; });
    const count = function (status) {
      return values.filter(function (item) { return item === status; }).length;
    };
    const done = count('done') + count('generated');
    const failed = count('failed');
    const skipped = count('skipped');
    const running = count('running');
    const finished = done + failed + skipped;
    let text = '已完成 ' + done + ' / ' + pageTotal + ' · 失败 ' + failed + ' · 进行中 ' + running;
    if (summaryText) summaryText.textContent = text;
    if (summaryBar) {
      summaryBar.setAttribute('aria-valuemax', String(pageTotal));
      summaryBar.setAttribute('aria-valuenow', String(finished));
    }
  }

  if (stopBtn) {
    stopBtn.addEventListener('click', function () {
      stopBtn.disabled = true;
      stopBtn.textContent = '停止中…';
      window.dispatchEvent(new CustomEvent('ppter:deck-stop'));
    });
  }

  /**
   * 当前步骤应挂载的容器：页组存在时挂到页组内
   * @returns {HTMLElement} 容器
   */
  function stepHost() {
    return currentPage && currentPage.body ? currentPage.body : stepsWrap;
  }

  hideAiWelcome();
  el.aiMessages.appendChild(node);
  scrollAiToBottom();

  /**
   * 追加一个动态步骤
   * @param {string} name 步骤名
   * @param {string} reason 总控选择该步骤的原因
   * @param {*} decision 总控原始决策
   * @returns {object} 步骤控制器
   */
  function beginStep(name, reason, decision) {
    stepSeq += 1;
    const step = document.createElement('div');
    step.className = 'pipe-step running';
    step.dataset.step = String(stepSeq);
    step.innerHTML =
      '<span class="pipe-dot"></span>' +
      '<div class="pipe-step-body">' +
        '<div class="pipe-step-line">' +
          '<span class="pipe-step-name">' + esc(name) + '</span>' +
          '<button class="pipe-view" hidden></button>' +
          '<span class="pipe-step-state">进行中</span>' +
        '</div>' +
        '<p class="pipe-step-reason"></p>' +
        '<p class="pipe-step-summary"></p>' +
        '<div class="pipe-stream" hidden>' +
          '<div class="pipe-stream-head"><span>思考流</span><span class="pipe-stream-state">实时</span></div>' +
          '<pre class="pipe-stream-body"></pre>' +
        '</div>' +
        '<pre class="pipe-artifact" hidden></pre>' +
      '</div>';
    const view = step.querySelector('.pipe-view');
    const artifact = step.querySelector('.pipe-artifact');
    const reasonNode = step.querySelector('.pipe-step-reason');
    const summaryNode = step.querySelector('.pipe-step-summary');
    const stream = step.querySelector('.pipe-stream');
    const streamBody = step.querySelector('.pipe-stream-body');
    const streamState = step.querySelector('.pipe-stream-state');
    const stateNode = step.querySelector('.pipe-step-state');
    reasonNode.textContent = reason ? '总控：' + reason : '';

    /**
     * 写入步骤产物
     * @param {*} data 产物
     * @param {string} label 按钮文案
     */
    function setStepArtifact(data, label) {
      let text = '';
      try { text = JSON.stringify(data, null, 2); } catch (err) { text = String(data); }
      if (!text) return;
      artifact.textContent = text.length > 12000 ? text.slice(0, 12000) + '\n…（已截断展示）' : text;
      view.hidden = false;
      view.dataset.label = label || '查看产物';
      view.textContent = label || '查看产物';
    }

    view.addEventListener('click', function () {
      const show = artifact.hidden;
      artifact.hidden = !show;
      view.textContent = show ? '收起' : (view.dataset.label || '查看产物');
      scrollAiToBottom();
    });

    if (decision != null) setStepArtifact(decision, '查看决策');
    stepHost().appendChild(step);
    scrollAiToBottom();

    return {
      root: step,
      /**
       * 更新运行中摘要
       * @param {string} text 摘要
       */
      run: function (text) {
        summaryNode.textContent = text || '';
        scrollAiToBottom();
      },
      /**
       * 追加思考流
       * @param {string} delta 增量文本
       */
      stream: function (delta) {
        if (!delta) return;
        stream.hidden = false;
        stream.classList.add('live');
        let text = streamBody.textContent + delta;
        if (text.length > 5000) text = '…' + text.slice(-5000);
        streamBody.textContent = text;
        streamBody.scrollTop = streamBody.scrollHeight;
        const now = Date.now();
        if (now - lastStreamScroll > 120) {
          lastStreamScroll = now;
          scrollAiToBottom();
        }
      },
      /**
       * 标记完成
       * @param {string} text 摘要
       * @param {*} data 产物
       */
      done: function (text, data) {
        step.className = 'pipe-step done';
        stateNode.textContent = '完成';
        summaryNode.textContent = text || '';
        if (streamBody.textContent) {
          stream.classList.remove('live');
          streamState.textContent = '完成';
        }
        if (data != null) setStepArtifact(data, '查看产物');
        scrollAiToBottom();
      },
      /**
       * 标记失败
       * @param {string} text 错误说明
       * @param {*} data 产物
       */
      error: function (text, data) {
        step.className = 'pipe-step error';
        stateNode.textContent = '失败';
        summaryNode.textContent = text || '';
        if (streamBody.textContent) {
          stream.classList.remove('live');
          streamState.textContent = '已停止';
        }
        if (data != null) setStepArtifact(data, '查看产物');
        scrollAiToBottom();
      }
    };
  }

  /**
   * 开始一个页组：整稿任务按页折叠
   * @param {number} index 第几页（从 1 开始）
   * @param {number} total 总页数
   * @param {string} role 页角色展示名
   * @returns {object} 页组控制器
   */
  function beginPage(index, total, role) {
    stepSeq += 1;
    const node = document.createElement('div');
    node.className = 'pipe-page on running';
    node.dataset.page = String(index);
    node.innerHTML =
      '<div class="pipe-page-head">' +
        '<span class="pipe-page-no">第 ' + esc(index) + '/' + esc(total) + ' 页</span>' +
        '<span class="pipe-page-role">' + esc(role || '内容') + '</span>' +
        '<span class="pipe-page-status">生成中</span>' +
      '</div>' +
      '<div class="pipe-page-body"></div>';
    stepsWrap.appendChild(node);
    currentPage = {
      node: node,
      index: index,
      body: node.querySelector('.pipe-page-body'),
      status: node.querySelector('.pipe-page-status')
    };
    pageTotal = Math.max(pageTotal, Number(total) || 0);
    pageStats[index] = 'running';
    ensureSegments(pageTotal);
    markSegment(index, 'running');
    updateSummary();
    badge.textContent = '逐页生成';
    scrollAiToBottom();
    // 让当前页组进入可视区，避免长任务里「第 N/M 页 · 生成中」被挤出屏幕
    node.scrollIntoView({ block: 'nearest' });
    return {
      node: node,
      /**
       * 更新当前页状态文案
       * @param {string} text 文案
       */
      setStatus: function (text) {
        if (currentPage && text) currentPage.status.textContent = text;
      }
    };
  }

  /**
   * 结束当前页组
   * @param {string} status done | failed | skipped
   * @param {string} reason 失败或跳过原因
   */
  function endPage(status, reason) {
    if (!currentPage) return;
    const map = {
      done: ['完成', 'done'],
      generated: ['完成', 'done'],
      failed: ['失败', 'error'],
      skipped: ['跳过', 'skip']
    };
    const hit = map[status] || map.done;
    pageStats[currentPage.index] = status === 'skipped' ? 'skipped' : (status === 'failed' ? 'failed' : 'done');
    // 页结束时收尾未完成步骤，避免最后一格残留「进行中」
    const runningSteps = currentPage.body ? currentPage.body.querySelectorAll('.pipe-step.running') : [];
    Array.prototype.forEach.call(runningSteps, function (step) {
      step.className = 'pipe-step ' + (status === 'failed' ? 'error' : 'skipped');
      const stateText = step.querySelector('.pipe-step-state');
      if (stateText) stateText.textContent = status === 'failed' ? '失败' : '已跳过';
    });
    markSegment(currentPage.index, pageStats[currentPage.index]);
    updateSummary();
    currentPage.node.classList.remove('running', 'on');
    currentPage.node.classList.add(hit[1]);
    currentPage.status.textContent = hit[0];
    if (reason) {
      const line = document.createElement('p');
      line.className = 'pipe-page-reason';
      line.textContent = String(reason).slice(0, 160);
      currentPage.node.appendChild(line);
    }
    currentPage = null;
    scrollAiToBottom();
  }

  return {
    node: node,
    beginStep: beginStep,
    beginPage: beginPage,
    endPage: endPage,
    /**
     * 更新任务卡进度文案
     * @param {string} text 进度文案
     */
    setProgress: function (text) {
      badge.textContent = text ? String(text).slice(0, 24) : '进行中';
    },
    /**
     * 展示发送范围摘要（只描述请求元数据，不含密钥与图片像素）
     * @param {string} line 摘要文案
     */
    setPrivacy: function (line) {
      const text = String(line || '').trim();
      if (!text) return;
      if (!privacyNode) {
        privacyNode = document.createElement('p');
        privacyNode.className = 'pipe-privacy';
        head.insertAdjacentElement('afterend', privacyNode);
      }
      privacyNode.textContent = text;
    },
    /**
     * 开始流式展示问答结果
     */
    answerStart: function () {
      result.hidden = false;
      result.textContent = '';
      badge.textContent = '回答中';
      scrollAiToBottom();
    },
    /**
     * 追加问答结果
     * @param {string} delta 增量文本
     */
    answerDelta: function (delta) {
      if (!delta) return;
      result.hidden = false;
      let text = result.textContent + delta;
      if (text.length > 6000) text = '…' + text.slice(-6000);
      result.textContent = text;
      badge.textContent = '回答中';
      scrollAiToBottom();
    },
    /**
     * 展示最终回答
     * @param {string} answer 回答文本
     */
    answer: function (answer) {
      result.hidden = false;
      result.textContent = answer;
      badge.textContent = '已回答';
      scrollAiToBottom();
    },
    /**
     * 任务完成
     * @param {string} text 结果说明
     * @param {boolean} canUndo 是否显示撤销
     * @param {Function} undoHandler 撤销处理
     */
    finish: function (text, canUndo, undoHandler) {
      badge.textContent = '已完成';
      if (stopBtn) stopBtn.hidden = true;
      result.hidden = false;
      result.textContent = text || '已完成';
      if (canUndo && undoHandler) {
        const btn = document.createElement('button');
        btn.className = 'pipe-btn';
        btn.textContent = '撤销上一步';
        btn.addEventListener('click', function () {
          undoHandler();
          btn.textContent = '已撤销';
          btn.disabled = true;
        });
        foot.appendChild(btn);
      }
      scrollAiToBottom();
    },
    /**
     * 任务失败
     * @param {string} text 错误说明
     * @param {Function} retryHandler 重试处理
     */
    fail: function (text, retryHandler) {
      badge.textContent = '未完成';
      if (stopBtn) stopBtn.hidden = true;
      result.hidden = false;
      result.textContent = text || '执行失败';
      if (retryHandler) {
        const btn = document.createElement('button');
        btn.className = 'pipe-btn primary';
        btn.textContent = '重试';
        btn.addEventListener('click', function () {
          btn.disabled = true;
          btn.textContent = '重试中…';
          retryHandler();
        });
        foot.appendChild(btn);
      }
      scrollAiToBottom();
    }
  };
}

export { createAgentCard };
