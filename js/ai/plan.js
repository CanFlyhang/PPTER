/* ============================================================
 * 意图、目标解析、方案规范化与编译
 * 模块：js/ai/plan.js（拆分自 index.html，可继续迭代）
 * ============================================================ */
import { aiBuildImageElement, aiBuildShapeElement, aiBuildTextElement, aiClampElement, aiNormalizeAction, aiResolveImageSrc } from './legacy-actions.js';
import { compileDeckPlan } from './page-actions.js';
import { SHAPES } from '../core/constants.js';
import { state } from '../core/state.js';

/** deck 级任务枚举（M0 只识别与拦截，M1 接入编排器） */
const DECK_TASKS = ['plan_deck', 'gen_deck', 'restyle_deck', 'audit_deck'];

/** 任务枚举白名单 */
const AI_TASKS = ['design', 'modify', 'qa', 'beautify'].concat(DECK_TASKS);

/** 作用域枚举白名单；page 为 full_page 的别名 */
const AI_SCOPES = ['full_page', 'local', 'none', 'restyle', 'page', 'pages', 'deck'];

/**
 * 判断是否为整稿级任务
 * @param {string} task 任务类型
 * @returns {boolean} 是否整稿任务
 */
function isDeckTask(task) {
  return DECK_TASKS.indexOf(String(task || '')) >= 0;
}

/**
 * 规范化页集合目标
 * @param {*} value 模型返回的 pageTargets
 * @returns {string[]} 页 id 数组
 */
function normalizePageTargets(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).map(function (item) {
    return String(item == null ? '' : item).slice(0, 120);
  }).filter(function (item) { return !!item; });
}

/**
 * 规范化需求分析结果
 * @param {object|Array} data 模型返回
 * @returns {object} 标准化需求
 */
function normalizePipelineIntent(data) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  let task = AI_TASKS.indexOf(d.task) >= 0 ? d.task : 'design';
  let scope = AI_SCOPES.indexOf(d.scope) >= 0 ? d.scope : '';
  // 旧值兼容：restyle 等价 beautify，page 等价 full_page
  if (scope === 'restyle') task = 'beautify';
  if (scope === 'page') scope = 'full_page';
  if (task === 'beautify') scope = 'restyle';
  if (task === 'qa') scope = 'none';
  // deck 任务默认整稿；保留 pages 集合作用域
  if (isDeckTask(task)) scope = scope === 'pages' ? 'pages' : 'deck';
  if (!scope) scope = task === 'qa' ? 'none' : task === 'beautify' ? 'restyle' : isDeckTask(task) ? 'deck' : 'full_page';
  const toList = function (value) {
    return Array.isArray(value) ? value.slice(0, 12).map(function (v) { return String(v).slice(0, 120); }) : [];
  };
  const defaultSummary = task === 'qa' ? '识别为问答'
    : task === 'beautify' ? '识别为美化需求'
      : isDeckTask(task) ? '识别为整稿任务' : '已理解需求';
  return {
    task: task,
    scope: scope,
    topic: String(d.topic || '').slice(0, 120),
    goal: String(d.goal || '').slice(0, 240),
    style: String(d.style || '').slice(0, 240),
    audience: String(d.audience || '').slice(0, 120),
    targets: toList(d.targets),
    pageTargets: normalizePageTargets(d.pageTargets),
    constraints: toList(d.constraints),
    mustInclude: toList(d.mustInclude),
    summary: String(d.summary || '').slice(0, 80) || defaultSummary
  };
}

/**
 * 把用户的模糊指代解析为当前页的候选元素
 * @param {string} text 用户需求
 * @param {object} slide 当前页
 * @param {object} intent 需求分析结果
 * @returns {object} 目标解析结果
 */
function resolveAiTargets(text, slide, intent) {
  const source = String(text || '');
  const elements = slide ? slide.elements : [];
  const texts = elements.filter(function (el) { return el.type === 'text'; });
  const shapes = elements.filter(function (el) { return el.type === 'shape'; });
  const images = elements.filter(function (el) { return el.type === 'image'; });
  const seen = Object.create(null);
  const candidates = [];

  /**
   * 记录一个候选元素
   * @param {object} el 元素
   * @param {string} reason 命中原因
   * @param {number} score 优先级分数
   */
  function add(el, reason, score) {
    if (!el || seen[el.id]) return;
    seen[el.id] = true;
    candidates.push({
      id: el.id,
      type: el.type,
      text: el.type === 'text' ? String(el.text || '').slice(0, 40) : '',
      fontSize: el.type === 'text' ? el.fontSize : null,
      reason: reason,
      score: score
    });
  }

  // 选中元素优先级最高
  elements.forEach(function (el) {
    if (state.selection.indexOf(el.id) >= 0) add(el, '当前选中元素', 100);
  });

  // 需求分析阶段模型给出的目标 id
  (intent.targets || []).forEach(function (id) {
    const hit = elements.find(function (el) { return el.id === id; });
    if (hit) add(hit, '需求分析阶段识别的目标', 95);
  });

  // 整页级需求不需要锁定单个元素
  if (intent.scope === 'full_page' || /(整页|全页|整体|全部|所有元素)/.test(source)) {
    return {
      mode: 'full',
      candidates: [],
      summary: '整页级需求，不需要锁定单个元素'
    };
  }

  const wantsSubtitle = /(副标题|小标题)/.test(source);
  const wantsTitle = /(主标题|大标题)/.test(source) || (!wantsSubtitle && /标题/.test(source));
  const wantsBody = /(正文|小字|小点|这些字|这段|文字|字体|字号|内容)/.test(source);
  const wantsImage = /(图片|照片|配图|插图|底图|logo)/i.test(source);
  const wantsShape = /(形状|卡片|色块|矩形|圆形|圆点|线条)/.test(source);

  const bySizeDesc = texts.slice().sort(function (a, b) { return Number(b.fontSize) - Number(a.fontSize); });
  const bySizeAsc = texts.slice().sort(function (a, b) { return Number(a.fontSize) - Number(b.fontSize); });

  if (wantsTitle && bySizeDesc[0]) {
    add(bySizeDesc[0], '字号最大的文本，最可能是主标题', 85);
  }
  if (wantsSubtitle && bySizeDesc[1]) {
    add(bySizeDesc[1], '字号第二大的文本，最可能是副标题', 80);
  }
  if (wantsBody) {
    // 用户点名“小点/小字/正文”时，只把偏小的文本纳入候选，避免把标题也拉进来
    const wantsSmall = /(小字|小点|正文|这些字|这段|太小)/.test(source);
    const pool = wantsSmall
      ? bySizeAsc.filter(function (el) { return Number(el.fontSize) <= 30; })
      : bySizeAsc;
    (pool.length ? pool : bySizeAsc).slice(0, 6).forEach(function (el, index) {
      add(el, '字号偏小，可能是正文或小字', 75 - index * 4);
    });
  }

  // 含小点、圆点或分隔符的文本
  if (/(小点|圆点|点|分隔)/.test(source)) {
    texts.forEach(function (el) {
      if (/[·•・]|(?:^|\s)[-*]\s/.test(String(el.text || ''))) {
        add(el, '文本中含小点或分隔符', 90);
      }
    });
  }

  if (wantsImage) {
    images.forEach(function (el) { add(el, '页面中的图片元素', 70); });
  }
  if (wantsShape) {
    shapes.forEach(function (el) {
      const shapeName = (SHAPES.find(function (item) { return item.type === el.shape; }) || {}).name || el.shape;
      if (source.indexOf(shapeName) >= 0 || source.indexOf('形状') >= 0 || source.indexOf('卡片') >= 0) {
        add(el, '页面中的' + shapeName + '元素', 65);
      }
    });
  }

  // “这三个/两处”等数量提示，用于收窄候选
  const countMap = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  const numberMatch = source.match(/([一二两三四五六\d]+)\s*(个|处|段|行|列)/);
  let limit = 6;
  if (numberMatch) {
    const num = countMap[numberMatch[1]] || parseInt(numberMatch[1], 10);
    if (isFinite(num) && num > 0) limit = Math.min(6, num);
  }
  limit = Math.max(limit, state.selection.length, (intent.targets || []).length);

  const ranked = candidates
    .sort(function (a, b) { return b.score - a.score; })
    .slice(0, limit);
  if (!ranked.length) {
    return {
      mode: 'none',
      candidates: [],
      summary: '未找到明确目标，交由内容与版式阶段按语义判断'
    };
  }
  const names = ranked.slice(0, 3).map(function (item) {
    return item.text ? '「' + item.text.slice(0, 10) + '」' : item.type;
  }).join('、');
  return {
    mode: 'local',
    candidates: ranked,
    summary: '锁定 ' + ranked.length + ' 个候选：' + names + (ranked.length > 3 ? ' 等' : '')
  };
}

/**
 * 规范化页面方案
 * @param {object|Array} data 模型返回
 * @returns {object} 标准方案
 */
function normalizePipelinePlan(data) {
  if (Array.isArray(data)) {
    return { mode: 'full', elements: data, summary: '已生成页面方案' };
  }
  const d = data && typeof data === 'object' ? data : {};
  let mode = d.mode === 'patch' ? 'patch' : 'full';
  if (mode === 'full' && !Array.isArray(d.elements) && Array.isArray(d.actions)) mode = 'patch';
  return Object.assign({}, d, {
    mode: mode,
    summary: String(d.summary || '').slice(0, 80) || (mode === 'patch' ? '已生成局部修改' : '已生成页面方案')
  });
}

/* ---------- 删除与整页重建权限 ---------- */

/** 明确的删除 / 合并诉求 */
const AI_DELETE_INTENT_RE = /(删除|删掉|删去|删了|移除|去掉|拿掉|清除|清空|删减|合并|精简|只保留|压缩成|浓缩成|不要这|不想要这|干掉)/;

/** 明确的整页重建诉求 */
const AI_REBUILD_INTENT_RE = /(重做|重新做|重新设计|重新生成|重新画|推倒重来|全部重来|换一版|改一版|大改|整页版式|整页设计|整页重做|全页设计)/;

/** 明确的页级新增诉求（A-14 权限，默认 false） */
const AI_ADD_PAGES_RE = /(加一页|加页|新增一页|新增页|多一页|补一页|再来一页|拆成两页|拆成三页|分成两页|复制这页|复制该页|复制这一页|复制页|新增幻灯片)/;

/** 明确的页级删除诉求（默认 false，不得因 deck 任务而放宽） */
const AI_DELETE_PAGES_RE = /(删掉这页|删掉这一页|删除这页|删除这一页|去掉这页|去掉这一页|移除这页|移除这一页|合并这两页|合并两页|删掉一页|删除一页)/;

/** 明确的页级排序诉求（默认 false） */
const AI_REORDER_PAGES_RE = /(调换顺序|交换顺序|调整顺序|换个顺序|移到第|挪到第|放到第|移到最前|移到最后|放到最前|放到最后|目录放到前面)/;

/**
 * 判断一段文本中是否存在未被否定的意图
 * @param {string} text 用户需求
 * @param {RegExp} regex 关键词
 * @returns {boolean} 是否存在
 */
function hasAffirmedIntent(text, regex) {
  const source = String(text || '');
  const re = new RegExp(regex.source, 'g');
  let match;
  while ((match = re.exec(source))) {
    const before = source.slice(Math.max(0, match.index - 10), match.index);
    if (!/(不要|不用|别|不能|禁止|无需|不准|勿|不做|不得|没有|不)/.test(before)) return true;
  }
  return false;
}

/**
 * 根据用户原文判断删除与整页重建权限，以及三个页级权限
 * @param {string} text 用户需求
 * @param {boolean} hasElements 当前页是否已有元素
 * @returns {{allowDelete:boolean, allowRebuild:boolean, allowAddPages:boolean,
 *   allowDeletePages:boolean, allowReorderPages:boolean, hasExistingElements:boolean}} 权限
 */
function detectEditPermissions(text, hasElements) {
  return {
    allowDelete: hasAffirmedIntent(text, AI_DELETE_INTENT_RE),
    allowRebuild: !hasElements || hasAffirmedIntent(text, AI_REBUILD_INTENT_RE),
    allowAddPages: hasAffirmedIntent(text, AI_ADD_PAGES_RE),
    allowDeletePages: hasAffirmedIntent(text, AI_DELETE_PAGES_RE),
    allowReorderPages: hasAffirmedIntent(text, AI_REORDER_PAGES_RE),
    hasExistingElements: !!hasElements
  };
}

/**
 * 判断方案动作是否是删除（兼容模型未规范化的字段）
 * @param {object} action 原始动作
 * @returns {boolean} 是否删除
 */
function isDeleteAction(action) {
  if (!action || typeof action !== 'object') return false;
  const op = String(action.op || action.type || action.action || action.operation || '');
  return op === 'deleteElement' || op === 'remove' || op === 'delete';
}

/**
 * 校验方案是否越过删除权限
 * @param {object} plan 方案
 * @param {object} permissions 权限
 * @param {object} slide 当前页
 * @returns {{ok:boolean, reason:string}} 校验结果
 */
function validatePlanPermissions(plan, permissions, slide) {
  if (!plan) return { ok: false, reason: '还没有可评审的方案' };
  const hasElements = !!(slide && slide.elements && slide.elements.length);
  const policy = permissions || detectEditPermissions('', hasElements);
  if (plan.mode === 'full' && hasElements && !policy.allowRebuild) {
    return {
      ok: false,
      reason: '当前页已有元素，但需求没有要求重做整页；请改用 patch 保留现有元素，不要整页覆盖。'
    };
  }
  if (plan.mode === 'patch' && !policy.allowDelete) {
    const deletes = (Array.isArray(plan.actions) ? plan.actions : []).filter(isDeleteAction);
    if (deletes.length) {
      return {
        ok: false,
        reason: '需求没有要求删除元素，方案不能包含 deleteElement；请改为 updateElement 或保留原元素。'
      };
    }
  }
  return { ok: true, reason: '' };
}

/**
 * 把页面方案编译为编辑器元素/动作
 * @param {object} plan 页面方案
 * @param {string} slideId 目标页 id
 * @param {object} permissions 删除/重建权限（可选）
 * @param {object} [slideOverride] 尚未写入文档的草稿页（整稿逐页生成用）
 * @returns {object} 编译结果
 */
function compilePipelinePlan(plan, slideId, permissions, slideOverride) {
  // 整稿方案不落在单页上，交给页级协议编译
  if (plan && plan.mode === 'deck') {
    return compileDeckPlan(plan, state.deck && state.deck.id ? state.deck.id : '');
  }
  const slide = slideOverride && typeof slideOverride === 'object'
    ? slideOverride
    : state.slides.find(function (s) { return s.id === slideId; });
  if (!slide) throw new Error('目标幻灯片已不存在');
  const allowDelete = !permissions || permissions.allowDelete !== false;
  const allowRebuild = !permissions || permissions.allowRebuild !== false;

  if (plan.mode === 'patch') {
    const rawActions = Array.isArray(plan.actions) ? plan.actions.slice(0, 24) : [];
    const actions = [];
    rawActions.forEach(function (raw) {
      const action = aiNormalizeAction(raw);
      if (action) actions.push(action);
    });
    // 最后一道防线：没有删除权限时，任何删除动作都不允许进入应用阶段
    const safeActions = allowDelete ? actions : actions.filter(function (action) {
      return action.op !== 'deleteElement';
    });
    if (!safeActions.length) {
      throw new Error(allowDelete
        ? '局部修改没有可执行的动作：' + (rawActions.length
          ? '模型返回 ' + rawActions.length + ' 条指令，但字段不符合编辑器协议（需 op + id + props）'
          : '模型没有返回 actions')
        : '方案包含未授权的删除动作：需求没有要求删除元素，请改为修改现有元素');
    }
    return { mode: 'patch', slideId: slideId, actions: safeActions };
  }

  // 没有整页重建权限时，禁止用 full 方案覆盖已有元素
  if (!allowRebuild && slide.elements.length) {
    throw new Error('需求没有要求重做整页，不能用整页方案覆盖现有元素');
  }

  const rawElements = Array.isArray(plan.elements) ? plan.elements.slice(0, 30) : [];
  if (!rawElements.length) throw new Error('设计方案没有生成任何元素');
  const draft = JSON.parse(JSON.stringify(slide));
  draft.elements = [];
  const elements = [];
  const planElements = [];
  rawElements.forEach(function (raw) {
    if (!raw || typeof raw !== 'object') return;
    const kind = String(raw.kind || raw.type || 'text').toLowerCase();
    let element = null;
    if (kind === 'text' && String(raw.text || '').trim()) {
      element = aiBuildTextElement(raw, draft);
    } else if (kind === 'shape') {
      element = aiBuildShapeElement(raw, draft);
    } else if (kind === 'image') {
      if (aiResolveImageSrc(raw.src || raw.attachmentId)) {
        element = aiBuildImageElement(raw, draft);
      }
    }
    if (!element) return;
    aiClampElement(element);
    draft.elements.push(element);
    elements.push(element);
    planElements.push(raw);
  });
  if (!elements.length) throw new Error('设计方案中的元素都无效');

  let background = null;
  if (plan.background) {
    const bgAction = aiNormalizeAction({ op: 'setBackground', background: plan.background });
    if (!bgAction) throw new Error('背景配置无效');
    background = bgAction.background;
  }

  const actions = [];
  if (background) actions.push({ op: 'setBackground', background: background });
  elements.forEach(function (element) {
    actions.push({
      op: element.type === 'text' ? 'addText' : element.type === 'shape' ? 'addShape' : 'addImage',
      element: element
    });
  });
  return {
    mode: 'full',
    slideId: slideId,
    background: background,
    elements: elements,
    actions: actions,
    planElements: planElements
  };
}

export {
  DECK_TASKS,
  isDeckTask,
  normalizePipelineIntent,
  resolveAiTargets,
  normalizePipelinePlan,
  detectEditPermissions,
  validatePlanPermissions,
  compilePipelinePlan
};
