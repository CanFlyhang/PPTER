# 架构说明

## 1. 总体设计

PPTER 是纯前端应用，没有构建步骤，也没有后端依赖。页面通过 ES Module 加载脚本，通过 `tools/serve.js` 提供静态文件服务。

```text
index.html                  产品介绍页（静态，styles/landing.css + js/landing.js）
work.html                   工作台
  ├── styles/*.css          视觉层，按层叠顺序加载
  └── js/app/main.js        应用入口
        ├── core            状态、常量、DOM、历史、工具
        ├── render          画布、元素、交互、文本编辑
        ├── slides          幻灯片增删改查
        ├── ui              下拉框、属性面板、右键菜单
        ├── ai              Agent 群链、传输、记忆、任务卡
        ├── models          模型管理与配置
        ├── settings        偏好与设置页
        ├── storage         存档、导入导出、PNG
        ├── present         演示模式
        └── deck            示例内容
```

拆分原则：

- HTML 只保留结构，不再包含大段内联 CSS / JS。
- CSS 按设计令牌、基础样式、壳层、工作区、AI、设置等职责拆分。
- JS 按领域拆分，避免所有逻辑集中在一个 IIFE。
- 跨模块共享的可变字段收敛到 `js/core/shared.js`，避免 ES Module 只读绑定导致“赋值不生效”。

## 2. 模块职责

| 目录 | 职责 | 关键模块 |
| --- | --- | --- |
| `js/core` | 全局状态、常量、DOM 引用、工具函数、撤销历史、deck schema v2 | `state.js`、`constants.js`、`history.js`、`schema.js` |
| `js/render` | 画布渲染、元素节点、拖拽缩放、文本编辑、图片滤镜 | `dom.js`、`elements.js`、`interaction.js` |
| `js/slides` | 幻灯片新建、复制、删除、切换 | `slides.js` |
| `js/ui` | 自定义下拉框、属性面板、右键菜单 | `dropdown.js`、`inspector.js` |
| `js/ai` | Agent 群链、模型传输、记忆、任务卡、页级动作、发送范围摘要 | `loop.js`、`orchestrator.js`、`tools.js`、`design.js`、`beautify.js`、`page-actions.js`、`privacy.js` |
| `js/models` | 模型列表、配置导入导出、连通性测试 | `models.js`、`model-form.js` |
| `js/settings` | 界面偏好、设置页同步 | `prefs.js`、`panel.js` |
| `js/storage` | localStorage、JSON 导入导出、PNG 导出 | `io.js` |
| `js/present` | 演示模式 | `present.js` |
| `js/app` | 启动、事件绑定、工具栏 | `main.js`、`bindings.js`、`toolbar.js` |

## 3. 运行时数据流

### 3.1 编辑流

```text
用户操作
  → render/interaction 修改 state.slides
  → commit() 记录快照
  → renderAll() 重绘画布 / 缩略图 / 属性面板
  → scheduleAutoSave() 延迟写入 localStorage
```

撤销/重做采用快照式历史：`state.history.past` 与 `future` 保存整个文档快照，避免为每种操作单独实现反向逻辑。

### 3.2 AI 编辑流

```text
用户输入
  → ai/chat.js 收集附件、记忆、当前页上下文
  → 动态 import ai/loop.js
  → runAgentLoop
      → ai/orchestrator.js 决定下一步
      → ai/tools.js 执行具体 Agent
      → ai/card.js 实时追加步骤、思考流、决策产物
  → applyPipelineCompiled 事务式应用
  → commit + renderAll + 修改记忆
```

整页设计会走专家链：

```text
需求分析 → 文本 Agent → 素材 Agent → 排版 Agent
  → 方案评审 → 动作编译 → 代码校验 → 应用
```

局部修改走快路径：

```text
需求分析 → 目标解析 → 内容与版式(patch)
  → 方案评审 → 动作编译 → 代码校验 → 应用
```

美化模式走保留式精修：

```text
需求分析 → 视觉审计 → 美化排版(patch)
  → 方案评审 → 动作编译 → 代码校验 → 应用
```

详细设计见 [AGENT-CHAIN.md](AGENT-CHAIN.md) 与 [SCHEMA-V2.md](SCHEMA-V2.md)。

### 3.3 deck 元数据与序列化边界（2.0-M0）

```text
state.deck   = { schemaVersion, id, title, createdAt, updatedAt, theme, outline, meta }
state.slides = 1.0 形态的页数组（含 role/title/notes，元素模型不变）
state.current= 当前页下标

保存 / 导出：serializeDeck({deck, slides, current}) → schema v2 嵌套文档
读取 / 导入：hydrateDeck(raw) → {deck, slides, current, migrated, warnings}
快照：{deck, slides, current}（撤销/重做会把 deck 元数据一起回滚）
```

取舍：内部状态不做嵌套改造，用一次序列化换取 render / slides / present 零改动。页级动作（`ai/page-actions.js`）在整稿克隆上原子执行，成功后一次性写回并只 `commit()` 一次。

## 4. 渲染与图片

- 元素模型：`text`、`shape`、`image`。
- 文本元素使用可编辑 DOM，AI 只修改属性，不把整页转成图片。
- 图片元素支持 `fit`、`radius`、`opacity`、`rotation`，以及 `brightness`、`contrast`、`saturation`、`grayscale`、`blur` 滤镜。
- 图片滤镜同时应用于：
  - 画布 DOM：`js/render/dom.js` 的 `imageFilterCss`
  - 缩略图 / 演示：复用 `createElementNode`
  - PNG 导出：Canvas `ctx.filter`
- AI 上传图片不会把 base64 发给模型，只发送附件 ID、名称、宽高；编译阶段在本地把 `att_1` 解析为数据 URL。

## 5. 存储键

| 键 | 内容 |
| --- | --- |
| `ppter.deck.v1` | 幻灯片文档与当前页（键名不变，2.0 起载荷为 schema v2） |
| `ppter.deck.v1.backup` | 首次从 v1 迁移时的原文备份，只在不存在时写入 |
| `ppter.ai.config` | 当前 AI 配置 |
| `ppter.models` | 模型清单（内置 + 自定义） |
| `ppter.ai.chat.v1` | 对话记忆（最近 40 条） |
| `ppter.ai.memory.v1` | 修改记忆（最近 30 条） |
| `ppter.prefs` | 界面偏好 |

## 6. 模块依赖现状与后续迭代

项目已通过 `tools/check-modules.js` 做静态模块图校验：

```bash
node tools/check-modules.js
```

当前结果（2.0-M1 实测）：

- 52 个模块（M1 新增 `deck/themes.js`、`deck/skeletons.js`、`ai/deck-planner.js`、`ai/deck-run.js`、`ai/deck-memory.js`、`ui/deck-view.js`、`ui/outline-panel.js`、`ui/theme-panel.js`）
- 281 条依赖边
- 11 条历史循环依赖，全部为 M0 基线已有；M1 未新增循环
- AI 核心链已通过动态导入解除 `chat ↔ loop` 循环

后续建议按以下顺序继续拆分：

1. **AI store/ui 拆分**：把 `aiState`、配置、记忆移到 `js/ai/store.js`；把 `pushAiMessage`、`scrollAiToBottom` 等 UI 辅助移到 `js/ai/ui.js`，解除 `chat ↔ legacy-actions`。
2. **历史 / 存储解耦**：把 `updateHistoryButtons` 移到独立 UI 模块，把 `scheduleAutoSave` 移到独立 autosave 模块，解除 `history ↔ render/storage`。
3. **设置 / 模型解耦**：把 `uiPrefs`、`persistAiConfig` 移到独立 store，模型弹窗改为按需动态导入。

## 7. 测试

```bash
node tools/check-modules.js     # 模块图
node tools/diag.js              # 启动诊断
node tools/e2e-agent.cjs        # Agent 协作链 E2E
node tools/e2e-deck.cjs         # M0 契约 + M1 分流回归（115 条）
node tools/e2e-deck-m1.cjs      # M1：主题 / 骨架 / 大纲 / 失败隔离 / 撤销 / 进度（105 条）
```

E2E 使用 Puppeteer + Mock 模型，验证真实 DOM 中的任务卡、步骤顺序、评审失败修复、问答短路和控制台错误。浏览器路径可用 `CHROME_PATH` / `EDGE_PATH` 指定；`e2e-deck.cjs` 的基线结果见 [M0-BASELINE.md](M0-BASELINE.md)。

## 8. M1 Deck Core 数据流

```
用户一句主题
  → ai/loop.js intent（gen_deck · scope=deck）
  → ai/deck-run.js createOutlineStage
      → ai/deck-planner.js planDeckOutline（模型；失败本地补齐）
      → state.deck.outline + commit()（不改页面）
      → ui/outline-panel.js 大纲卡片 + U-08 确认条
  → 用户确认（追加 / 替换）
  → ai/deck-run.js generateStage
      → buildPageTasks（顺序 = items，按角色取 deck/skeletons.js）
      → 每页 createPageAgent → layout → review → compile → validate（复用 M0 链）
      → 单页重试 ≤2；失败隔离，不拖垮其他页
      → normalizeDeckPage（字号吸附主题、标题对齐骨架）
      → applyPipelineCompiled(mode:"deck") 一次事务应用（1 个撤销节点）
      → 回填 outline.slideId/status，Deck 视图与大纲面板同步刷新
```

- `ui/deck-view.js` 只读 state：缩略图复用 `render/dom.js`，可视区懒渲染；
- `ui/theme-panel.js` 只改 `state.deck.theme`，不回改既有页；
- `ai/deck-memory.js` 只存结论，按 deckId 分组、40KB 上限；
- 生成期间只写 `state.deckRun.preview`，取消或刷新不改文档。
