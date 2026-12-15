/* ============================================================
 * deck 级记忆：主题选择、大纲结论、术语表、已否决风格
 * 模块：js/ai/deck-memory.js（2.0-M1 新增）
 *
 * 约束（AC-M1-04）：
 * - localStorage 由本模块内聚封装，失败静默降级，不阻断生成；
 * - 单 deck ≤ 40KB，超限按最早条目淘汰并记 warning；
 * - 只保存结论，不保存整段对话与图片。
 * ============================================================ */

/** 存储键：按 deckId 分组 */
const DECK_MEMORY_KEY = 'ppter.ai.deck-memory.v1';

/** 单 deck 容量上限（字节，按 UTF-16 估算 2 字节/字符） */
const DECK_MEMORY_LIMIT = 40 * 1024;

/** 记忆版本 */
const DECK_MEMORY_VERSION = 1;

/**
 * 读取全部记忆容器
 * @returns {object} {version, decks:{}}
 */
function readStore() {
  try {
    const raw = localStorage.getItem(DECK_MEMORY_KEY);
    if (!raw) return { version: DECK_MEMORY_VERSION, decks: {} };
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.decks || typeof data.decks !== 'object') {
      return { version: DECK_MEMORY_VERSION, decks: {} };
    }
    return { version: DECK_MEMORY_VERSION, decks: data.decks };
  } catch (err) {
    return { version: DECK_MEMORY_VERSION, decks: {} };
  }
}

/**
 * 写入全部记忆容器；超限时按 updatedAt 淘汰最早的 deck
 * @param {object} store 容器
 * @returns {boolean} 是否写入成功
 */
function writeStore(store) {
  const decks = store && store.decks ? store.decks : {};
  const ids = Object.keys(decks);
  let dropped = 0;
  while (ids.length > 1) {
    const json = JSON.stringify({ version: DECK_MEMORY_VERSION, decks: decks });
    if (json.length * 2 <= DECK_MEMORY_LIMIT && JSON.stringify(decks).length * 2 <= DECK_MEMORY_LIMIT) break;
    ids.sort(function (a, b) {
      return (decks[a].updatedAt || 0) - (decks[b].updatedAt || 0);
    });
    delete decks[ids.shift()];
    dropped += 1;
  }
  try {
    localStorage.setItem(DECK_MEMORY_KEY, JSON.stringify({ version: DECK_MEMORY_VERSION, decks: decks }));
    return dropped === 0;
  } catch (err) {
    return false;
  }
}

/**
 * 读取某个 deck 的记忆
 * @param {string} deckId deck id
 * @returns {object} 记忆
 */
function loadDeckMemory(deckId) {
  const id = String(deckId || '');
  if (!id) return { deckId: '', themeId: '', themeName: '', outline: null, terms: [], rejectedStyles: [], updatedAt: 0 };
  const store = readStore();
  const hit = store.decks[id];
  if (!hit || typeof hit !== 'object') {
    return { deckId: id, themeId: '', themeName: '', outline: null, terms: [], rejectedStyles: [], updatedAt: 0 };
  }
  return {
    deckId: id,
    themeId: String(hit.themeId || ''),
    themeName: String(hit.themeName || ''),
    outline: hit.outline && typeof hit.outline === 'object' ? hit.outline : null,
    terms: (Array.isArray(hit.terms) ? hit.terms : []).slice(0, 20),
    rejectedStyles: (Array.isArray(hit.rejectedStyles) ? hit.rejectedStyles : []).slice(0, 10),
    updatedAt: Number(hit.updatedAt) || 0
  };
}

/**
 * 合并写入某个 deck 的记忆
 * @param {string} deckId deck id
 * @param {object} patch 增量
 * @returns {object} 写入后的记忆
 */
function saveDeckMemory(deckId, patch) {
  const id = String(deckId || '');
  if (!id) return loadDeckMemory('');
  const store = readStore();
  const base = store.decks[id] && typeof store.decks[id] === 'object' ? store.decks[id] : {};
  const next = Object.assign({}, base, patch || {}, { updatedAt: Date.now() });
  if (next.outline && typeof next.outline === 'object') {
    next.outline = {
      scenario: String(next.outline.scenario || ''),
      style: String(next.outline.style || ''),
      pageCount: Number(next.outline.pageCount) || 0,
      titles: (Array.isArray(next.outline.titles) ? next.outline.titles : []).slice(0, 30)
    };
  }
  if (Array.isArray(next.terms)) next.terms = next.terms.slice(0, 20);
  if (Array.isArray(next.rejectedStyles)) next.rejectedStyles = next.rejectedStyles.slice(0, 10);
  store.decks[id] = next;
  writeStore(store);
  return loadDeckMemory(id);
}

/**
 * 记录主题选择
 * @param {string} deckId deck id
 * @param {object} theme 主题
 * @returns {object} 记忆
 */
function rememberTheme(deckId, theme) {
  if (!theme) return loadDeckMemory(deckId);
  return saveDeckMemory(deckId, {
    themeId: String(theme.id || ''),
    themeName: String(theme.name || '')
  });
}

/**
 * 记录大纲结论（只存标题，不存整段要点）
 * @param {string} deckId deck id
 * @param {object} outline 大纲
 * @returns {object} 记忆
 */
function rememberOutline(deckId, outline) {
  if (!outline) return loadDeckMemory(deckId);
  const items = Array.isArray(outline.items) ? outline.items : [];
  return saveDeckMemory(deckId, {
    outline: {
      scenario: outline.scenario || '',
      style: outline.style || '',
      pageCount: items.length,
      titles: items.slice(0, 30).map(function (item) { return String(item.title || '').slice(0, 40); })
    }
  });
}

/**
 * 记录术语表与已否决风格
 * @param {string} deckId deck id
 * @param {string[]} terms 术语
 * @param {string[]} rejectedStyles 已否决风格
 * @returns {object} 记忆
 */
function rememberTerms(deckId, terms, rejectedStyles) {
  return saveDeckMemory(deckId, {
    terms: (Array.isArray(terms) ? terms : []).map(function (item) { return String(item).slice(0, 30); }).filter(Boolean),
    rejectedStyles: (Array.isArray(rejectedStyles) ? rejectedStyles : []).map(function (item) { return String(item).slice(0, 30); }).filter(Boolean)
  });
}

/**
 * 生成注入提示词的记忆片段
 * @param {object} memory 记忆
 * @returns {string} 提示词片段
 */
function buildMemoryPrompt(memory) {
  const data = memory && typeof memory === 'object' ? memory : {};
  const lines = [];
  if (data.themeName) lines.push('主题：' + data.themeName);
  if (data.outline && data.outline.titles && data.outline.titles.length) {
    lines.push('大纲结论：' + data.outline.titles.slice(0, 8).join(' / '));
  }
  if (data.terms && data.terms.length) lines.push('术语表：' + data.terms.join('、'));
  if (data.rejectedStyles && data.rejectedStyles.length) lines.push('已否决风格：' + data.rejectedStyles.join('、'));
  if (!lines.length) return '';
  return lines.join('\n') + '\n要求：同一 deck 内称呼、风格与术语保持一致，不要漂移。';
}

export {
  DECK_MEMORY_KEY, DECK_MEMORY_LIMIT, DECK_MEMORY_VERSION,
  loadDeckMemory, saveDeckMemory, rememberTheme, rememberOutline, rememberTerms, buildMemoryPrompt
};
