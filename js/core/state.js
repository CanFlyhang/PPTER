/* ============================================================
 * 全局状态树（可变字段收敛到 shared.js）
 * 模块：js/core/state.js（拆分自 index.html，可继续迭代）
 * ============================================================ */

/* ============================================================
 * 二、全局状态
 * ============================================================ */
const state = {
  slides: [],
  current: 0,
  selection: [],          // 选中元素 id 数组
  editingId: null,        // 正在编辑文本的元素 id
  zoom: 0,                // 0 = 自动适应窗口
  scale: 1,               // 当前实际缩放比例
  clipboard: [],          // 内部复制剪贴板
  history: { past: [], future: [] },
  propsPopOpen: false,    // 完整属性浮层是否展开
  activeTab: 'canvas',    // 当前分页：canvas | settings
  settingsTabOpen: true,  // 模型设置分页标签是否显示
  presenting: false,
  presentIndex: 0,
  viewMode: 'canvas',     // canvas | deck：单页 / 整套视图
  deckRun: {              // 整稿生成运行时状态（不持久化）
    running: false,
    pageIndex: 0,
    total: 0,
    cancelled: false,
    preview: [],
    statuses: {}
  },
  deck: null              // deck 元数据（schema v2）：{schemaVersion,id,title,createdAt,updatedAt,theme,outline,meta}
};

export { state };
