# deck schema v2 与 M0 契约

本文件是 PPTER 2.0-M0 的契约说明，对应实现：

- `js/core/schema.js`：schema v2、默认主题、迁移、校验、序列化
- `js/ai/page-actions.js`：页级动作协议（A-14）
- `js/ai/privacy.js`：发送范围摘要（A-15）
- `js/ai/plan.js`、`js/ai/tools.js`：意图枚举（F-17）

M1 只允许在此之上增加**可选字段**，不允许改名或改变语义；确需变更走 DR 修订。

## 1. 兼容方向

| 方向 | 承诺 |
| --- | --- |
| v1 → v2 | 必须兼容：本地存档与导出 JSON 自动迁移打开，用户无需手动转换 |
| v2 → v1 | **不承诺**。1.0 仍能读 `slides/background/elements` 基础字段，但会丢 `theme`、`outline`、`notes`、`role` |

> 迁移后请勿再用 1.0 打开同一浏览器存档并保存，否则主题元数据会被旧版丢弃。迁移前原文保存在 `ppter.deck.v1.backup`。

## 2. v2 文档形态（保存 / 导出）

```json
{
  "schemaVersion": 2,
  "id": "deck_lx3k9a",
  "title": "未命名演示",
  "createdAt": 1765000000000,
  "updatedAt": 1765000000000,
  "theme": {
    "id": "neutral",
    "name": "中性灰阶",
    "palette": {
      "primary": "#18181b",
      "secondary": "#3f3f46",
      "accent": "#2f6bff",
      "neutrals": ["#fafafa", "#e4e4e7", "#a1a1aa", "#52525b", "#18181b"]
    },
    "typeScale": { "display": 64, "title": 40, "subtitle": 24, "body": 16, "caption": 12 },
    "lineHeight": 1.35,
    "radius": 12,
    "decoration": { "budget": 4, "style": "minimal" },
    "image": { "radius": 0, "saturation": 1, "overlay": "none" }
  },
  "outline": null,
  "slides": [
    {
      "id": "slide_c1",
      "role": "cover",
      "title": null,
      "notes": "",
      "background": { "type": "color", "value": "#ffffff" },
      "elements": []
    }
  ],
  "current": 0,
  "meta": { "app": "PPTER" }
}
```

字段规则：

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `schemaVersion` | number | 固定 `2`；读取时兼容缺失与旧 `version` 字段 |
| `id` / `title` | string | 缺失时生成；`title` 可为空字符串，不会是 `undefined` |
| `theme` | object | 缺失时写默认主题；部分缺失按字段级合并；**不回溯修改**既有元素样式 |
| `outline` | object \| null | M0 固定 `null`；遇到非 null 只保留不解析（M1 定义 items） |
| `slides[].role` | enum | `cover/agenda/section/content/data/end/blank`，默认 `content` |
| `slides[].title` | string \| null | 仅供大纲与检索，不参与渲染；迁移不猜测 |
| `slides[].notes` | string | ≤ 2000 字符，超出截断并记 `W_NOTES_TRUNCATED` |
| `slides[].background` | object | `color`（3/6/8 位十六进制）/ `gradient`（id 必须在 `GRADIENTS` 内）/ `image` |
| `slides[].elements` | array | 沿用 1.0 元素模型；**未知字段原样保留** |
| `current` | number | 合法范围 `0 ≤ current < slides.length`；迁移时夹取并记 warning |
| `meta` | object | 只写 `app`，允许携带未知键并原样保留 |

### 2.1 内部状态没有嵌套化

`state.slides` 与 `state.current` 保持 1.0 形态，只新增扁平元数据：

```js
state.deck = { schemaVersion, id, title, createdAt, updatedAt, theme, outline, meta }
```

保存/导出时由 `serializeDeck({deck, slides, current})` 组装成嵌套文档，读取时由 `hydrateDeck(raw)` 拆回扁平状态。这样 M0 不需要改动任何 render / slides / present 模块。

## 3. 迁移矩阵

| 输入 | 判定 | 迁移动作 | 结果 |
| --- | --- | --- | --- |
| `{schemaVersion:2, slides:[…]}` | 已是 v2 | 字段级补全与校验，不重建元素 | 幂等：再次迁移输出深比较一致 |
| `{version:1, slides:[…], current}` | 1.0 本地存档 | 补 `id/title/theme/outline/meta`，逐页补 `role/title/notes` | 元素与背景原样保留 |
| `{app:"PPTER", slides:[…]}` | 1.0 导出 JSON | 同上，忽略 `exportedAt` | 可再次导出为 v2 |
| `[slide, slide]` 裸数组 | 早期手写文件 | 包装为 `{slides:[…]}` 后迁移 | 记 `W_BARE_ARRAY` |
| 缺 `slides` / 空数组 / 非对象 | 非法 | 不迁移，返回 `E_DECK_SHAPE` / `E_NO_SLIDES` | 调用方提示格式错误，**不覆盖**当前文档 |
| 页数 > 30 | 超限 | 不截断，返回 `W_SLIDE_LIMIT` | 允许打开，仅提示 |

角色推断只在迁移时发生，且只识别两种确定情形：

- `index === 0` → `cover`
- `index === total - 1 && total > 1` → `end`
- 其余 → `content`（不推断 `agenda/data/section`）

**备份键**：首次迁移时若 `ppter.deck.v1` 原文可读，写入 `ppter.deck.v1.backup`（仅当不存在时写入，永不覆盖）。保存失败只影响可回滚性，不阻断启动。

## 4. 页级动作协议（A-14）

新增 7 个 op，与 1.0 的 10 个元素级 op 并列；元素级 op 语义不变。

| op | 参数 | 行为 | 权限 / 失败码 |
| --- | --- | --- | --- |
| `addSlide` | `{index?, role?, background?, elements?}` | 插入新页并生成 id；`index` 缺省末尾；`role` 缺省 `content` | `allowAddPages`；`E_SLIDE_LIMIT`、`E_INDEX_RANGE`、`E_BACKGROUND_INVALID` |
| `duplicateSlide` | `{slideId, index?}` | 深拷贝并重生成页 id 与元素 id；`index` 缺省紧跟源页 | `allowAddPages`；`E_PAGE_NOT_FOUND`、`E_SLIDE_LIMIT` |
| `deleteSlide` | `{slideId}` | 删除该页并修正 `current` | `allowDeletePages`；`E_LAST_SLIDE` |
| `moveSlide` | `{slideId, toIndex}` | 移动到目标下标（0 基） | `allowReorderPages`；`E_INDEX_RANGE` |
| `setSlideRole` | `{slideId, role}` | 改页角色，仅元数据 | `E_ROLE_INVALID` |
| `setSlideNotes` | `{slideId, text}` | 写备注；超 2000 截断并记 warning | `E_NOTES_TOO_LONG`（`permissions.strictNotes === true`） |
| `setSlideBackground` | `{slideId, background}` | 与元素级 `setBackground` 同规则校验 | `E_BACKGROUND_INVALID`、`E_PAGE_NOT_FOUND` |

约束：

- **原子性**：在 `{deck, slides, current}` 深拷贝上顺序执行；任一动作失败返回 `{ok:false, error:{code,index,message}}` 且 `draft: null`，调用方对象零改动。
- **一次性提交**：全部成功才写回 `state.slides/current`，只调用一次 `commit()` 与一次 `renderAll()`。
- **上限**：页数上限 30；超限拒绝，不自动截断。
- **权限默认全 false**：`allowAddPages` / `allowDeletePages` / `allowReorderPages`，由用户原文关键词判定（`detectEditPermissions`），不因 deck 任务放宽。

编译结果：

```json
{
  "mode": "deck",
  "deckId": "deck_lx3k9a",
  "actions": [{ "op": "addSlide", "index": 2, "role": "section" }],
  "summary": "整稿动作 1 条"
}
```

## 5. 意图枚举（F-17）

| 字段 | M0 取值 |
| --- | --- |
| `task` | `design / modify / qa / beautify / plan_deck / gen_deck / restyle_deck / audit_deck` |
| `scope` | `full_page / local / none / restyle / page / pages / deck` |
| `pageTargets` | `string[]`（≤30，页 id；与元素级 `targets` 不混用） |
| `permissions` | `{allowDelete, allowRebuild, allowAddPages, allowDeletePages, allowReorderPages}` |

旧值兼容映射保持不变：`restyle → beautify`、`page → full_page`、`beautify → restyle`、`qa → none`。

M0 的提示词只更新枚举串，不新增「往整稿任务引导」的规则。识别到 `plan_deck/gen_deck/restyle_deck/audit_deck` 后：

- 任务卡追加一条失败步骤：「整稿能力将在 2.0-M1 提供，本次未修改文稿」；
- 不再调用模型（总控/专家链全部跳过）、不编译、不提交、不产生历史节点。

## 6. 发送范围摘要（A-15）

```js
describeAiPayload({ baseUrl, model, scope, context })
// → { model, host, scope, sends[], excluded[], line }
```

- 入参白名单只有 `baseUrl / model / scope / context`；**绝不接收或返回 apiKey**。
- `host` 从 `baseUrl` 解析，解析失败显示「自定义地址」，不回显查询串。
- 统计复用 `buildAiSlideContext()` 的输出，不额外扫描 DOM。
- 任务卡在 `.pipe-head` 下方渲染一行 `.pipe-privacy`，文案必含「不含图片像素」。

## 7. 错误码（只增不改）

| 错误码 | 含义 |
| --- | --- |
| `E_DECK_SHAPE` | 不是对象 / 缺 `slides` |
| `E_NO_SLIDES` | 0 页 |
| `E_SLIDE_LIMIT` | 页数超过 30 |
| `E_SLIDE_ID` | 页缺少 id（校验器） |
| `E_DUPLICATE_SLIDE_ID` | 页 id 重复 |
| `E_ELEMENTS_INVALID` | `elements` 不是数组 |
| `E_ROLE_INVALID` | 非法页角色 |
| `E_BACKGROUND_INVALID` | 背景或渐变 id 非法 |
| `E_CURRENT_RANGE` | `current` 越界 |
| `E_THEME_INVALID` | `theme` 不是对象 |
| `E_SCHEMA_VERSION` | 不支持的 `schemaVersion` |
| `E_ACTION_INVALID` | 无法识别的页级动作 |
| `E_PAGE_NOT_FOUND` | 目标页不存在 |
| `E_INDEX_RANGE` | 下标越界 |
| `E_LAST_SLIDE` | 不允许删到 0 页 |
| `E_NOTES_TOO_LONG` | 严格模式下备注超长 |
| `E_PERMISSION_DENIED` | 缺少对应页级权限 |

warning：`W_BARE_ARRAY`、`W_SLIDE_LIMIT`、`W_CURRENT_CLAMPED`、`W_NOTES_TRUNCATED`。

## 8. 模块 API

```js
// js/core/schema.js
SCHEMA_VERSION, SLIDE_ROLES, MAX_SLIDES, MAX_NOTES_LENGTH, DECK_ERRORS, DECK_WARNINGS
createDefaultTheme(), mergeTheme(theme), createDeckMeta(partial), inferSlideRole(index, total)
migrateDeckV1ToV2(raw) → {ok, deck, slides, current, migrated, warnings, error?}
hydrateDeck(raw)       → {ok, deck, slides, current, migrated, warnings, error?}
serializeDeck({deck, slides, current}) → DeckV2
validateDeck(payload)  → {ok, errors:[{code,path,message}], warnings}

// js/ai/page-actions.js
AI_PAGE_OPS, PAGE_ACTION_ERRORS, normalizePageAction(action), normalizeBackground(bg)
validatePageActions(draft, actions, permissions) → {ok, errors}
applyPageActions(draft, actions, permissions)    → {ok, draft, stats, error}
compileDeckPlan(plan, deckId?) → {mode:'deck', deckId, actions, summary}

// js/ai/privacy.js
describeAiPayload(input) → {model, host, scope, sends, excluded, line}

// js/ai/plan.js
DECK_TASKS, isDeckTask(task), normalizePipelineIntent(data), detectEditPermissions(text, hasElements)
```

## 9. 已知限制（M0）

1. 不支持 30 页以上的 deck：只提示，不自动截断。
2. 迁移后旧版 1.0 打开会丢 `theme/outline/notes/role`（元素与页面仍可读）。
3. 整稿任务（`*_deck`）在 M0 被安全拦截，不生成内容。
4. `js/core/schema.js` 按任务书允许依赖 `core/utils.js`，而 `utils.js` 目前会间接引入 `core/dom.js` / `core/state.js`；因此「无 DOM 依赖」在 M0 只保证**本文件不出现 DOM 调用**，真正的 CLI 复用需要先拆分 `utils.js`（不在 M0 范围）。
5. 页级动作的背景校验与 `ai/legacy-actions.js` 的 `setBackground` 规则一致，但为遵守模块边界是两份实现，后续如统一应下沉到 schema。
