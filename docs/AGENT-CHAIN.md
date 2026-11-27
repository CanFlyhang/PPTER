# Agent 群链设计

## 1. 设计目标

PPTER 的 AI 不是一个固定四步流水线，而是一条由“总控 Agent”动态调度的协作链：

- 总控决定下一步做什么、是否跳过、是否停止。
- 每个 Agent 只负责一件事，输出结构化产物。
- Agent 之间通过“交接记录”共享上游结论。
- 方案在编译前必须经过“方案评审”语义检查。
- 编译与代码校验继续作为确定性执行门槛。
- 任何一步失败都可以回到方案修复，而不是整条链直接失败。

## 2. Agent 名册

| 工具 ID | 名称 | 类型 | 输入 | 输出 |
| --- | --- | --- | --- | --- |
| `intent` | 需求分析 | 模型 | 用户需求、页面上下文、记忆 | `task`、`scope`、`targets`、约束、摘要 |
| `resolve` | 目标解析 | 本地 | 用户需求、页面元素、选中元素 | 候选元素 ID、命中原因、置信候选 |
| `audit` | 视觉审计 | 本地 | 当前页元素、背景 | 色板、字阶、对齐、密度、留白、元素角色 |
| `restyle` | 美化排版 | 模型 | 需求、视觉审计、当前页 | `mode=patch` 的样式/间距精修动作 |
| `content` | 文本 Agent | 模型 | 需求、设计规范、页面上下文 | 标题、副标题、章节、要点、数据点 |
| `assets` | 素材 Agent | 本地 + 模型 | 需求、内容块、上传附件、联网开关 | 图片候选、上传图片、角色与适配方式 |
| `layout` | 排版 Agent | 模型 | 内容块、素材、设计规范、页面上下文 | `mode=full` 元素方案 |
| `plan` | 内容与版式 | 模型 | 需求分析、目标解析、上游交接、页面上下文、附件 | `mode=full` 元素方案或 `mode=patch` 动作 |
| `review` | 方案评审 | 模型 | 需求、目标、内容、素材、方案、附件 | `ok`、`score`、`issues`、`suggestions` |
| `compile` | 动作编译 | 本地 | 方案 | 编辑器可执行动作 / 元素 |
| `validate` | 代码校验 | 本地 | 编译结果 | 错误、提醒、指标 |
| `repair` | 方案修复 | 模型 | 评审问题、校验错误、上一轮方案、交接记录 | 修复后的方案 |
| `answer` | 回答问题 | 模型 | 用户问题、页面摘要 | 回答文本 |
| `finish` | 应用并结束 | 本地 | 编译结果、校验报告、评审结果 | 应用结果、停止流程 |

## 3. 总控循环

核心实现：`js/ai/orchestrator.js`、`js/ai/loop.js`。

```text
bootstrap: intent
loop:
  1. 执行总控选择的工具
  2. 写入任务卡步骤、思考流、产物
  3. 计算状态指纹，检测是否原地打转
  4. 总控读取状态摘要 + 最近交接记录，返回 { next, reason }
  5. 本地约束修正非法跳转
  6. 达到完成 / 失败 / 步数上限则停止
```

总控每次只返回一个动作：

```json
{
  "next": "intent|resolve|content|assets|layout|plan|review|compile|validate|repair|answer|finish",
  "reason": "不超过 30 字"
}
```

总控不直接改页面，只做调度。

## 4. 共享状态与交接记录

每个 Agent 共享同一份 `agent` 运行状态：

- `intent`、`resolution`、`content`、`assets`、`plan`、`review`、`compiled`、`report`
- `answer`、`applied`
- `attempts`、`lastTool`、`lastError`
- `handoffs`：Agent 之间的交接记录

交接记录结构：

```json
{
  "from": "内容与版式",
  "to": "方案评审",
  "summary": "正文小字改为楷体并放大到 16px",
  "data": {
    "mode": "patch",
    "actions": 1
  }
}
```

交接记录会：

- 注入内容与版式、方案评审、方案修复的提示词。
- 注入总控决策的“协作交接（最近）”部分。
- 显示在任务卡每一步的“上游：…”中。

## 5. 方案评审门禁

方案评审是编译前的新增语义门禁：

整页设计：

```text
content → assets → layout → review → compile → validate → finish
```

局部修改：

```text
plan → review → compile → validate → finish
```

美化模式：

```text
audit → restyle → review → compile → validate → finish
```

评审检查：

1. 范围一致性：局部修改不能重做整页。
2. 目标一致性：动作是否指向目标解析候选。
3. 意图一致性：只改字号就不要顺带改文案或重排。
4. 约束遵守：如“不用黑体”“不要删除”“保留原文”。
5. 附件使用：有图片附件时是否引用附件 ID。
6. 可执行性：动作字段、坐标、尺寸是否合理。
7. 删除权限：用户没有明确删除/合并意图时，不得出现 deleteElement；已有元素且未要求重做整页时，不得用 full 覆盖。

删除权限还有两层本地兜底：

- 需求分析阶段按用户原文生成 `permissions.allowDelete / allowRebuild`；模型把普通修改误判成整页重建时，自动降级为局部修改。
- 编译阶段再次过滤未授权的删除动作；没有重建权限时，整页方案直接编译失败并进入修复，不会覆盖原元素。
- 代码校验阶段会预加载方案中的图片；无法访问的图片会被跳过，避免把破图应用到页面。

评审结果：

```json
{
  "ok": false,
  "score": 45,
  "issues": ["方案没有把正文改为楷体"],
  "suggestions": ["使用 updateElement 将 t1 的 fontFamily 改为楷体"],
  "summary": "方案与需求不一致"
}
```

- `ok=true`：进入动作编译。
- `ok=false`：任务卡显示红色评审步骤，总控进入方案修复。
- 评审服务不可用时：标记“已跳过”，流程继续，但会记录交接说明。

## 6. 状态机与约束

整页设计：

```text
intent → content → assets → layout → review → compile → validate → finish
```

局部修改：

```text
intent → resolve → plan → review → compile → validate → finish
```

美化模式：

```text
intent → audit → restyle → review → compile → validate → finish
```

动态变化：

- 纯问答：`intent → answer`，直接停止。
- 整页设计：跳过 resolve，走文本/素材/排版专家链。
- 美化模式：跳过 resolve 和专家链，走视觉审计 + 保留式精修。
- 局部修改：跳过 content/assets/layout，走 plan 快路径。
- 评审失败：`review → repair → review`。
- 校验失败：`validate → repair → review → compile → validate`。
- 专家不可用：`content/assets` 达到重试上限后，整页设计可回退到单 Agent `plan`。
- 美化越界：删除元素、新增文本、改写 text、整页重建都会被本地守卫拒绝。
- 页面在生成期间被手动修改：`finish` 拒绝覆盖并返回失败。

约束：

- 最多 22 个动作。
- 每个工具独立尝试上限：
  - `intent` 1 次
  - `resolve` 1 次
  - `audit` 1 次
  - `restyle` 2 次
  - `content` 2 次
  - `assets` 2 次
  - `layout` 2 次
  - `plan` 2 次
  - `review` 3 次
  - `compile` 4 次
  - `validate` 4 次
  - `repair` 3 次
  - `answer` 1 次
  - `finish` 2 次
- 连续 3 轮状态指纹未变化：切换策略或停止。
- 总控模型调用失败：回退本地策略。
- 鉴权类错误：立即终止，不空转。
- 应用前必须同时满足：`review.ok=true`、`validation.ok=true`、页面快照未变化。

## 7. 共享设计规范

`js/ai/design.js` 定义所有设计 Agent 共同遵守的契约：

- 画布 1280×720
- 12 列网格，安全边距 64，间距 24
- 字阶：64 / 40 / 24 / 16 / 12
- 最多 18 个元素、12 个文本元素
- 装饰形状预算 4
- 中性灰阶色板

内容 Agent、素材 Agent、排版 Agent 的提示词都会带上这份规范；代码校验阶段会补充设计规范提醒。设计问题是 warning，不直接阻断应用。

## 8. 美化模式

当用户说“美化 / 更高级感 / 精致 / 优化视觉”，且当前页已有内容时：

```text
intent(task=beautify, scope=restyle)
  → audit（本地视觉审计）
  → restyle（模型只输出 patch）
  → review
  → compile
  → validate（含保留式守卫）
  → finish
```

视觉审计 `buildVisualAudit` 会提取：

- 背景、色板
- 字号层级、字体、字重
- 对齐方式
- 元素角色（主标题 / 副标题 / 正文 / 注释）
- 页面密度、四周留白
- 装饰元素与图片占比

保留式守卫 `validateBeautifyPlan` 会拒绝：

- full 方案 / 整页重建
- `deleteElement`
- `addText`
- `updateElement` 修改 `text`
- 新增装饰超过 4 个

字号变化过大、字号低于 12px 会作为 warning 提示。

当前审计是结构化文本，不读取页面像素；后续可接“渲染截图 + 视觉模型评审”。

## 9. 实时思考流

- `js/ai/transport.js` 支持 OpenAI 兼容 SSE。
- 每个阶段调用模型时传入 `onDelta`，任务卡实时追加到“思考流”。
- 支持 `reasoning_content`（推理模型）和普通 `content` 增量。
- 服务端不支持流式时自动回退普通 JSON 请求。
- 任务卡思考流最多保留最近 5000 个字符，避免 DOM 过大。

## 10. 记忆

- 对话记忆：`ppter.ai.chat.v1`，最近 40 条。
- 修改记忆：`ppter.ai.memory.v1`，最近 30 条。
- 当前页修改记忆会注入页面上下文。
- 任务成功后记录修改需求与结果。
- 右上角“记忆 N”按钮可查看最近修改。

## 11. 图片附件

- 上传图片后不直接把 base64 发给模型。
- 附件被映射为 `att_1`、`att_2` 等 ID，并附带名称、宽高。
- 方案使用 `addImage` 的 `src: "att_1"` 放置图片。
- 编译阶段在本地把 `att_1` 解析为 data URL。
- 支持：
  - 放置、尺寸、位置、`fit`、圆角
  - 替换已有图片 `src`
  - 作为背景图并叠加遮罩
  - `brightness`、`contrast`、`saturation`、`grayscale`、`blur`
- 如果模型忽略附件，`ensureAttachmentPlacement` 会自动补一个默认放置动作，避免上传的图片丢失。

## 12. 调试与扩展

任务卡上可以看到：

- 每个步骤的“总控：… · 上游：…”决策说明。
- “思考流”实时输出。
- “查看决策 / 查看产物”展开结构化数据。
- 失败步骤与最终失败原因。
- 重试按钮。

新增一个 Agent 工具需要同步修改：

1. `js/ai/transport.js`：加入 `AI_AGENT_TOOLS` 与 `AI_AGENT_TOOL_LIMITS`。
2. `js/ai/orchestrator.js`：状态摘要、兜底策略、跳转约束、总控提示词。
3. `js/ai/tools.js`：实现工具，写入 `agent` 状态与交接记录。
4. `js/ai/loop.js`：把工具加入执行分支。
5. 如果工具需要布局约束，更新 `js/ai/design.js`。
6. 如果工具需要新的上下文结构，更新 `js/ai/legacy-actions.js` 的 `buildAiSlideContext`。
7. `tools/e2e-agent.cjs`：补充端到端场景。
