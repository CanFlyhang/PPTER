/* ============================================================
 * 工作台面板：变更预演 + 整稿一致性体检
 * 模块：js/ui/deck-panels.js（2.0-M3 新增）
 *
 * 约束：
 * - 只读 state，写入走 ai/deck-stage.js 与 history.commit；
 * - 体检入口固定在 Deck 视图头部，结果可导出 TXT / JSON；
 * - 一键修复只产生 1 个撤销节点，修复后自动复检。
 * ============================================================ */
import { $ } from '../core/dom.js';
import { commit } from '../core/history.js';
import { state } from '../core/state.js';
import { esc, toast } from '../core/utils.js';
import { renderAll } from '../render/dom.js';
import { normalizeTheme } from '../deck/themes.js';
import { RULE_ORDER, RULE_LABELS, auditDeck, auditToText, auditToJson } from '../deck/audit.js';
import { repairDeck } from '../ai/deck-repair.js';
import {
  acceptStagedChange, getLastApplied, getStagedChange, rejectStagedChange,
  rollbackLastApplied, setStageItemAccept
} from '../ai/deck-stage.js';

/** 是否已绑定 */
let bound = false;

/** 体检面板是否展开 */
let auditOpen = false;

/** 体检规则筛选（空表示全部） */
let auditFilter = '';

/** 最近一次体检结果（导出用） */
let lastAudit = null;

/**
 * 当前文稿的体检结果
 * @returns {object} 体检结果
 */
function runAuditNow() {
  lastAudit = auditDeck({
    slides: state.slides,
    deck: state.deck,
    theme: state.deck ? state.deck.theme : null
  });
  return lastAudit;
}

/**
 * 单侧摘要 HTML
 * @param {object|null} summary 页面摘要
 * @returns {string} HTML
 */
function sideHtml(summary) {
  if (!summary) return '<p class="diff-empty">（无）</p>';
  const texts = summary.texts && summary.texts.length ? summary.texts.join(' / ') : '—';
  return '<p class="diff-line"><b>' + esc(summary.title) + '</b>' +
    '<span class="diff-meta">' + esc(summary.roleLabel) + ' · ' + summary.elements + ' 元素</span></p>' +
    '<p class="diff-texts">' + esc(texts) + '</p>';
}

/**
 * 变更预演面板 HTML
 * @param {object} stage 暂存变更
 * @returns {string} HTML
 */
function diffHtml(stage) {
  const items = stage.diff && Array.isArray(stage.diff.items) ? stage.diff.items : [];
  const stats = stage.diff && stage.diff.stats ? stage.diff.stats : { add: 0, modify: 0, delete: 0, total: 0 };
  const scope = stage.scope === 'page' ? '单页' : '整稿';
  const accepted = items.filter(function (item) { return item.accept !== false; }).length;
  const rows = items.map(function (item) {
    const checked = item.accept !== false;
    const pageNo = item.outlineIndex >= 0 ? '第 ' + (item.outlineIndex + 1) + ' 页 · ' : '';
    return '<article class="diff-item op-' + esc(item.op) + (checked ? '' : ' is-off') + '" data-diff-key="' + esc(item.key) + '">' +
      '<label class="diff-check">' +
        '<input type="checkbox" data-diff-toggle="' + esc(item.key) + '"' + (checked ? ' checked' : '') + ' />' +
        '<span class="diff-badge">' + esc({ add: '新增', modify: '修改', delete: '删除' }[item.op] || item.op) + '</span>' +
        '<span class="diff-title">' + pageNo + esc(item.title) + '</span>' +
      '</label>' +
      '<div class="diff-compare">' +
        '<div class="diff-side before"><span class="diff-side-label">修改前</span>' + sideHtml(item.before) + '</div>' +
        '<div class="diff-side after"><span class="diff-side-label">修改后</span>' + sideHtml(item.after) + '</div>' +
      '</div>' +
    '</article>';
  }).join('');
  return '<section class="deck-panel deck-diff" data-panel="diff">' +
    '<div class="deck-panel-head">' +
      '<div class="deck-panel-title">变更预演' +
        '<span class="deck-panel-sub">' + scope + ' · 新增 ' + stats.add + ' · 修改 ' + stats.modify +
          ' · 删除 ' + stats.delete + '</span>' +
      '</div>' +
      '<span class="deck-panel-hint">应用前确认；拒绝后文稿与生成前完全一致</span>' +
    '</div>' +
    '<div class="diff-list">' + rows + '</div>' +
    '<div class="deck-panel-foot">' +
      '<span class="diff-count" data-diff-count>已选 ' + accepted + ' / ' + items.length + '</span>' +
      '<button type="button" class="deck-panel-btn" data-diff-act="reject">拒绝全部</button>' +
      '<button type="button" class="deck-panel-btn" data-diff-act="accept-selected">应用选中</button>' +
      '<button type="button" class="deck-panel-btn primary" data-diff-act="accept">接受全部</button>' +
    '</div>' +
  '</section>';
}

/**
 * 体检面板 HTML
 * @param {object} result 体检结果
 * @returns {string} HTML
 */
function auditHtml(result) {
  const r = result || {};
  const findings = (Array.isArray(r.findings) ? r.findings : []).filter(function (item) {
    return !auditFilter || item.rule === auditFilter;
  });
  const chips = RULE_ORDER.map(function (rule) {
    const count = (r.counts && r.counts[rule]) || 0;
    return '<button type="button" class="audit-chip' + (auditFilter === rule ? ' on' : '') +
      (count ? '' : ' is-empty') + '" data-audit-act="filter" data-rule="' + rule + '">' +
      esc(RULE_LABELS[rule]) + '<em>' + count + '</em></button>';
  }).join('');
  const rows = findings.length ? findings.map(function (item) {
    const sev = item.severity === 'error' ? '错误' : '提醒';
    return '<li class="audit-item sev-' + esc(item.severity) + (item.autoFixable ? ' is-fixable' : ' is-manual') + '">' +
      '<button type="button" class="audit-locate" data-audit-act="locate" data-slide="' + item.slideIndex +
        '" data-element="' + esc(item.elementId) + '" title="定位到这一页">' +
        '<span class="audit-rule">' + esc(item.ruleLabel) + '</span>' +
        '<span class="audit-page">第 ' + (item.slideIndex + 1) + ' 页「' + esc(item.pageTitle) + '」</span>' +
        '<span class="audit-msg">' + esc(item.message) + '</span>' +
      '</button>' +
      '<span class="audit-tag">' + sev + ' · ' + (item.autoFixable ? '可自动修复' : '需人工') + '</span>' +
    '</li>';
  }).join('') : '<li class="audit-empty">未发现' + (auditFilter ? '该类' : '') + '问题。</li>';
  return '<section class="deck-panel deck-audit" data-panel="audit">' +
    '<div class="deck-panel-head">' +
      '<div class="deck-panel-title">整稿一致性体检' +
        '<span class="deck-panel-sub">' + (r.pages || 0) + ' 页 · 问题 ' + (r.total || 0) +
          '（错误 ' + (r.errorCount || 0) + ' / 提醒 ' + (r.warnCount || 0) + '）· 可自动修复 ' +
          (r.fixable || 0) + ' · 需人工 ' + (r.manual || 0) + '</span>' +
      '</div>' +
      '<button type="button" class="deck-panel-close" data-audit-act="close" title="关闭体检">×</button>' +
    '</div>' +
    '<div class="audit-chips">' + chips + '</div>' +
    '<ul class="audit-list">' + rows + '</ul>' +
    '<div class="deck-panel-foot">' +
      '<button type="button" class="deck-panel-btn primary" data-audit-act="repair"' +
        ((r.fixable || 0) ? '' : ' disabled') + '>一键修复（' + (r.fixable || 0) + '）</button>' +
      '<button type="button" class="deck-panel-btn" data-audit-act="export-txt">导出 TXT</button>' +
      '<button type="button" class="deck-panel-btn" data-audit-act="export-json">导出 JSON</button>' +
    '</div>' +
  '</section>';
}

/**
 * 最近一次应用记录条
 * @returns {string} HTML
 */
function lastAppliedHtml() {
  const last = getLastApplied();
  if (!last) return '';
  return '<div class="deck-last-apply">' +
    '<span>已应用「' + esc(last.label) + '」· 新增 ' + (last.adds || 0) + ' / 删除 ' + (last.deletes || 0) + '</span>' +
    '<button type="button" class="deck-panel-btn" data-diff-act="rollback">回滚本次生成</button>' +
  '</div>';
}

/**
 * 渲染工作台面板
 */
function renderDeckPanels() {
  const box = $('#deckPanels');
  if (!box) return;
  const stage = getStagedChange();
  let html = '';
  if (stage) html += diffHtml(stage);
  if (auditOpen) html += auditHtml(runAuditNow());
  if (!stage) html += lastAppliedHtml();
  box.innerHTML = html;
  box.hidden = !html;
}

/**
 * 下载文本文件
 * @param {string} filename 文件名
 * @param {string} text 内容
 * @param {string} type MIME
 */
function downloadText(filename, text, type) {
  try {
    const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  } catch (err) {
    toast('导出失败：' + (err && err.message ? err.message : '浏览器不支持'), 'warn');
  }
}

/**
 * 文件名安全化
 * @param {string} name 标题
 * @param {string} ext 扩展名
 * @returns {string} 文件名
 */
function safeName(name, ext) {
  const base = String(name || '未命名演示').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40);
  return 'PPTER-体检-' + base + '-' + Date.now() + '.' + ext;
}

/**
 * 一键修复并复检
 */
function doRepair() {
  const before = runAuditNow();
  const result = repairDeck(state.slides, state.deck, normalizeTheme(state.deck && state.deck.theme));
  if (!result.changed) {
    toast('没有可自动修复的问题', 'warn');
    renderDeckPanels();
    return { ok: true, changed: false, before: before, after: before };
  }
  state.slides = result.slides;
  commit();
  renderAll();
  const after = runAuditNow();
  renderDeckPanels();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ppter:deck-changed'));
  }
  toast('已修复 ' + (before.fixable - after.fixable) + ' 项，剩余 ' +
    after.fixable + ' 项可自动修复 / ' + after.manual + ' 项需人工', after.fixable ? 'warn' : 'ok');
  return { ok: true, changed: true, before: before, after: after, summary: result.summary };
}

/**
 * 绑定工作台面板事件
 */
function bindDeckPanels() {
  if (bound) return;
  bound = true;

  const auditBtn = $('#btnDeckAudit');
  if (auditBtn) {
    auditBtn.addEventListener('click', function () {
      auditOpen = !auditOpen;
      auditBtn.classList.toggle('on', auditOpen);
      if (auditOpen) runAuditNow();
      renderDeckPanels();
    });
  }

  const box = $('#deckPanels');
  if (box) {
    box.addEventListener('change', function (e) {
      const toggle = e.target.closest('[data-diff-toggle]');
      if (!toggle) return;
      setStageItemAccept(toggle.dataset.diffToggle, toggle.checked);
      const card = toggle.closest('.diff-item');
      if (card) card.classList.toggle('is-off', !toggle.checked);
      const stage = getStagedChange();
      const counter = box.querySelector('[data-diff-count]');
      if (counter && stage) {
        const items = stage.diff.items;
        const accepted = items.filter(function (item) { return item.accept !== false; }).length;
        counter.textContent = '已选 ' + accepted + ' / ' + items.length;
      }
    });

    box.addEventListener('click', function (e) {
      const diffAct = e.target.closest('[data-diff-act]');
      if (diffAct) {
        e.preventDefault();
        const act = diffAct.dataset.diffAct;
        if (act === 'reject') {
          const out = rejectStagedChange();
          if (out.ok) toast('已拒绝本次生成，文稿保持生成前状态');
          renderDeckPanels();
        } else if (act === 'accept') {
          const out = acceptStagedChange(null);
          if (out.ok) toast('已应用 ' + out.adds + ' 页；一次撤销或「回滚本次生成」可回到生成前');
          else toast(out.reason || '应用失败', 'warn');
          renderDeckPanels();
        } else if (act === 'accept-selected') {
          const stage = getStagedChange();
          if (!stage) return;
          const keys = stage.diff.items.filter(function (item) { return item.accept !== false; })
            .map(function (item) { return item.key; });
          if (!keys.length) { toast('请至少勾选一项', 'warn'); return; }
          const out = acceptStagedChange(keys);
          if (out.ok) toast('已应用 ' + out.adds + ' 页，其余保持原样');
          else toast(out.reason || '应用失败', 'warn');
          renderDeckPanels();
        } else if (act === 'rollback') {
          const out = rollbackLastApplied();
          toast(out.ok ? (out.equal ? '已回滚到生成前' : '已回滚（快照兜底）') : (out.reason || '没有可回滚的生成'),
            out.ok ? 'ok' : 'warn');
          renderDeckPanels();
        }
        return;
      }

      const auditAct = e.target.closest('[data-audit-act]');
      if (!auditAct) return;
      e.preventDefault();
      const act = auditAct.dataset.auditAct;
      if (act === 'close') {
        auditOpen = false;
        const btn = $('#btnDeckAudit');
        if (btn) btn.classList.remove('on');
        renderDeckPanels();
      } else if (act === 'filter') {
        const rule = auditAct.dataset.rule || '';
        auditFilter = auditFilter === rule ? '' : rule;
        renderDeckPanels();
      } else if (act === 'repair') {
        doRepair();
      } else if (act === 'export-txt') {
        const result = runAuditNow();
        downloadText(safeName(result.deckTitle, 'txt'), auditToText(result), 'text/plain;charset=utf-8');
        toast('已导出体检 TXT');
      } else if (act === 'export-json') {
        const result = runAuditNow();
        downloadText(safeName(result.deckTitle, 'json'), auditToJson(result), 'application/json;charset=utf-8');
        toast('已导出体检 JSON');
      } else if (act === 'locate') {
        window.dispatchEvent(new CustomEvent('ppter:locate-slide', {
          detail: {
            index: Number(auditAct.dataset.slide),
            elementId: auditAct.dataset.element || ''
          }
        }));
      }
    });
  }
}

/**
 * 体检面板是否展开
 * @returns {boolean} 是否展开
 */
function isAuditOpen() {
  return auditOpen;
}

/**
 * 设置体检面板展开状态
 * @param {boolean} open 是否展开
 */
function setAuditOpen(open) {
  auditOpen = !!open;
  const btn = $('#btnDeckAudit');
  if (btn) btn.classList.toggle('on', auditOpen);
  renderDeckPanels();
}

/**
 * 设置体检规则筛选
 * @param {string} rule 规则 id，空表示全部
 */
function setAuditFilter(rule) {
  auditFilter = rule || '';
  renderDeckPanels();
}

export {
  renderDeckPanels, bindDeckPanels, runAuditNow, doRepair,
  isAuditOpen, setAuditOpen, setAuditFilter
};
