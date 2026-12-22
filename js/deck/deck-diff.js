/* ============================================================
 * 变更预演：生成结果与当前文稿的差异清单
 * 模块：js/deck/deck-diff.js（2.0-M3 新增）
 *
 * 约束：
 * - 纯函数：不读写 state / DOM / localStorage，输入输出都是普通数据；
 * - 差异只按「新增 / 修改 / 删除」三类表达，修改 = 替换同 id 页面；
 * - 应用动作只使用 7 个页动作里的 addSlide / deleteSlide，不新增契约。
 * ============================================================ */

/** 角色展示名：与 core/schema.js 的 SLIDE_ROLES 一一对应 */
const ROLE_LABELS = {
  cover: '封面',
  agenda: '目录',
  section: '章节',
  content: '内容',
  data: '数据',
  end: '结尾',
  blank: '空白'
};

/** 差异动作展示名 */
const DIFF_OP_LABELS = { add: '新增', modify: '修改', delete: '删除' };

/**
 * 去空白后的字符数
 * @param {*} value 文本
 * @returns {number} 字符数
 */
function charLen(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '').length;
}

/**
 * 截断文本
 * @param {*} value 文本
 * @param {number} max 最大字数
 * @returns {string} 结果
 */
function clip(value, max) {
  const raw = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return raw.length > max ? raw.slice(0, max) + '…' : raw;
}

/**
 * 页面文本摘要（用于前后对比，不渲染整页缩略图）
 * @param {object} slide 页面
 * @returns {{title:string, role:string, roleLabel:string, layout:string, elements:number, texts:string[], chars:number}}
 */
function summarizeSlide(slide) {
  const src = slide && typeof slide === 'object' ? slide : {};
  const elements = Array.isArray(src.elements) ? src.elements : [];
  const texts = elements.filter(function (element) {
    return element && element.type === 'text' && String(element.text || '').trim();
  }).map(function (element) {
    return clip(element.text, 36);
  });
  const firstText = texts[0] || '';
  return {
    title: clip(src.title || firstText || '未命名页面', 40),
    role: String(src.role || 'content'),
    roleLabel: ROLE_LABELS[src.role] || ROLE_LABELS.content,
    layout: String(src.layout || ''),
    elements: elements.length,
    texts: texts.slice(0, 3),
    chars: texts.reduce(function (sum, text) { return sum + charLen(text); }, 0)
  };
}

/**
 * 构造待确认差异
 * @param {Array} beforeSlides 生成前的页面
 * @param {Array} results 生成成功的页 [{index, role, title, layoutId, background, elements, image}]
 * @param {Array} outlineItems 大纲项（用于判断同 id 修改）
 * @param {string} mode append | replace
 * @returns {{items:Array, stats:object, mode:string}}
 */
function buildStagedDiff(beforeSlides, results, outlineItems, mode) {
  const before = Array.isArray(beforeSlides) ? beforeSlides : [];
  const pages = Array.isArray(results) ? results : [];
  const outline = Array.isArray(outlineItems) ? outlineItems : [];
  const items = [];
  const targets = [];

  pages.forEach(function (page) {
    const outlineItem = outline[page.index] || null;
    const targetId = outlineItem && outlineItem.slideId ? String(outlineItem.slideId) : '';
    const existing = targetId ? before.filter(function (slide) { return slide && slide.id === targetId; })[0] : null;
    const afterSlide = {
      id: 'pending_' + page.index,
      role: page.role,
      title: page.title,
      layout: page.layoutId || null,
      background: page.background,
      elements: page.elements,
      image: page.image || null
    };
    const baseItem = {
      key: 'p' + page.index,
      outlineIndex: page.index,
      role: String(page.role || 'content'),
      roleLabel: ROLE_LABELS[page.role] || ROLE_LABELS.content,
      title: clip(page.title || (existing && existing.title) || '第 ' + (page.index + 1) + ' 页', 40),
      page: page,
      accept: true
    };
    if (existing) {
      targets.push(existing.id);
      items.push(Object.assign({}, baseItem, {
        op: 'modify',
        slideId: existing.id,
        before: summarizeSlide(existing),
        after: summarizeSlide(afterSlide)
      }));
    } else {
      items.push(Object.assign({}, baseItem, {
        op: 'add',
        slideId: '',
        before: null,
        after: summarizeSlide(afterSlide)
      }));
    }
  });

  if (mode === 'replace') {
    before.forEach(function (slide) {
      if (!slide || targets.indexOf(slide.id) >= 0) return;
      const summary = summarizeSlide(slide);
      items.push({
        key: 'd' + slide.id,
        op: 'delete',
        outlineIndex: -1,
        slideId: slide.id,
        role: summary.role,
        roleLabel: summary.roleLabel,
        title: summary.title,
        page: null,
        accept: true,
        before: summary,
        after: null
      });
    });
  }

  return { items: items, stats: diffStats(items), mode: mode === 'replace' ? 'replace' : 'append' };
}

/**
 * 统计差异数量
 * @param {Array} items 差异项
 * @returns {{total:number, add:number, modify:number, delete:number}}
 */
function diffStats(items) {
  const stats = { total: 0, add: 0, modify: 0, delete: 0 };
  (Array.isArray(items) ? items : []).forEach(function (item) {
    if (!item || !DIFF_OP_LABELS[item.op]) return;
    stats.total += 1;
    stats[item.op] += 1;
  });
  return stats;
}

/**
 * 按接受的差异项构造页级动作（新增先执行、删除后执行）
 * @param {object} diff buildStagedDiff 的结果
 * @param {string[]} [acceptedKeys] 接受项 key；缺省表示所有 accept !== false 的项
 * @returns {{actions:Array, adds:number, deletes:number, pages:Array, keys:string[]}}
 */
function buildStagedActions(diff, acceptedKeys) {
  const items = diff && Array.isArray(diff.items) ? diff.items : [];
  const explicit = Array.isArray(acceptedKeys);
  const picked = items.filter(function (item) {
    if (!item) return false;
    if (explicit) return acceptedKeys.indexOf(item.key) >= 0;
    return item.accept !== false;
  });
  const actions = [];
  const deletes = [];
  const pages = [];
  picked.forEach(function (item) {
    if (item.op === 'add' || item.op === 'modify') {
      const page = item.page || {};
      actions.push({
        op: 'addSlide',
        role: item.role,
        layout: page.layoutId || null,
        background: page.background,
        elements: page.elements,
        image: page.image || null
      });
      pages.push(item);
    }
    if (item.op === 'modify' || item.op === 'delete') {
      deletes.push({ op: 'deleteSlide', slideId: item.slideId });
    }
  });
  return {
    actions: actions.concat(deletes),
    adds: pages.length,
    deletes: deletes.length,
    pages: pages,
    keys: picked.map(function (item) { return item.key; })
  };
}

/**
 * 差异确认文案（用于任务卡与面板标题）
 * @param {object} diff 差异
 * @returns {string} 文案
 */
function diffSummaryText(diff) {
  const stats = diff && diff.stats ? diff.stats : diffStats(diff && diff.items);
  return '新增 ' + stats.add + ' · 修改 ' + stats.modify + ' · 删除 ' + stats.delete;
}

export {
  ROLE_LABELS, DIFF_OP_LABELS,
  summarizeSlide, buildStagedDiff, diffStats, buildStagedActions, diffSummaryText
};
