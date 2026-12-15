# M0 回归基线与验收记录

记录时间：2026-12-15　仓库：`CanFlyhang/PPTER`　起始提交：`8cfe2cd`（Initial open-source release）

## 1. 基线数字（口径纠正）

任务书 S0 的退出判据引用差异清单 §1.1 的「39 模块 / 212 边 / 11 循环」，与仓库 `8cfe2cd` 实测不一致。本文件以**实测值**为准，并同步修正了 `docs/ARCHITECTURE.md` §6 的旧数字。

| 指标 | 改动前（8cfe2cd） | M0 完成后 | 变化 |
| --- | --- | --- | --- |
| 模块数 | 41 | 44 | +3（`core/schema.js`、`ai/page-actions.js`、`ai/privacy.js`） |
| 依赖边数 | 221 | 236 | +15 |
| 循环依赖数 | 11 | 11 | 0（未新增） |

循环依赖仍然集中在历史模块：`ai/chat ↔ ai/legacy-actions`、`core/history ↔ render/dom`、`core/history ↔ storage/io`、`settings/prefs ↔ settings/panel ↔ models/*`。M0 未做解耦（A-12 属 P1）。

## 2. 命令与结果

服务：`node tools/serve.js 5178`（`http://127.0.0.1:5178/work.html`）
浏览器：本机 Chromium 157，通过 `CHROME_PATH` / `EDGE_PATH` 传入（`tools/diag.js` 与 `tools/e2e-deck.cjs` 均支持该环境变量）。

> 依赖准备：本机执行过 `npm ci`（`tools/package.json`，含 `puppeteer-core`、`acorn` 等既有工具依赖），不新增任何依赖。

### 2.1 `node tools/check-modules.js`

```text
模块数：44
依赖边数：236
入口模块（无被依赖）：js/ai/loop.js, js/app/main.js

循环依赖（11）：
  ! js/ai/chat.js → js/ai/legacy-actions.js → js/ai/chat.js
  ! js/core/history.js → js/render/dom.js → js/core/history.js
  ! js/core/history.js → js/storage/io.js → js/core/history.js
  ! js/ai/chat.js → js/ai/legacy-actions.js → js/core/history.js → js/storage/io.js → js/settings/prefs.js → js/settings/panel.js → js/ai/chat.js
  ! js/ai/chat.js → js/ai/legacy-actions.js → js/core/history.js → js/storage/io.js → js/settings/prefs.js → js/settings/panel.js → js/models/models.js → js/ai/chat.js
  ! js/ai/legacy-actions.js → js/core/history.js → js/storage/io.js → js/settings/prefs.js → js/settings/panel.js → js/models/models.js → js/ai/legacy-actions.js
  ! js/ai/chat.js → js/ai/legacy-actions.js → js/core/history.js → js/storage/io.js → js/settings/prefs.js → js/settings/panel.js → js/models/models.js → js/models/model-form.js → js/ai/chat.js
  ! js/models/models.js → js/models/model-form.js → js/models/models.js
  ! js/settings/panel.js → js/models/models.js → js/models/model-form.js → js/settings/panel.js
  ! js/settings/panel.js → js/models/models.js → js/settings/panel.js
  ! js/settings/prefs.js → js/settings/panel.js → js/settings/prefs.js
```

结论：模块图闭合、无未导出符号；**循环依赖数与基线一致（11）**。脚本退出码为 1，这是 `check-modules.js` 对「存在循环依赖」的既有行为，改动前同样为 1，不是 M0 引入。

### 2.2 `node tools/diag.js`

```text
[verbose] [DOM] Password field is not contained in a form: (More info: https://goo.gl/9p2vKq) %o
[verbose] [DOM] Password field is not contained in a form: (More info: https://goo.gl/9p2vKq) %o
[http 404] http://127.0.0.1:5178/ppter.config.json?t=1797317099746
[error] Failed to load resource: the server responded with a status of 404 (Not Found)
页面状态：{"thumbs":3,"elCount":6,"hasSlide":true}
```

结论：**1 条 console error**，来源是页面启动时可选本地配置 `ppter.config.json` 的 404（该文件被 `.gitignore` 忽略，仓库内不存在）。改动前同样存在，属既有环境噪声，M0 未引入新的启动异常；示例 deck 正常渲染（3 页缩略图 / 6 个元素）。

### 2.3 `node tools/e2e-agent.cjs`

改动前（`git show 8cfe2cd:tools/e2e-agent.cjs` 实测）：45 项断言，44 PASS / 1 FAIL。
改动后：47 项断言（新增 2 项隐私断言），46 PASS / 1 FAIL。

```text
FAIL 正常任务无控制台报错 -> ["Failed to load resource: ... 404 (Not Found)","Failed to load resource: ... 404 (Not Found)"]
PASS 任务卡展示发送范围摘要
PASS 任务卡不泄露 API Key
RESULT FAIL 1
```

6 个 Mock 模式（normal / qa / beautify / full / no-delete / broken-images / review-fail）全部保持原有步骤序列与语义，唯一的 FAIL 与 2.2 同源（`ppter.config.json` 404 被计入 console error），改动前即失败。

### 2.4 `node tools/e2e-deck.cjs`（M0 新增）

连续运行 3 次，结果一致：

```text
RESULT PASS 115
RESULT PASS 115
RESULT PASS 115
```

覆盖分组：

| 分组 | 断言数 | 覆盖内容 |
| --- | --- | --- |
| `schema` | 44 | 3 份 v1 夹具迁移、元素/id/坐标/文本零丢失、未知字段保留、幂等、角色推断、7 类校验错误码 |
| `actions` | 35 | 7 个页级 op、四类拒绝码、原子性（草稿丢弃 + 原对象零改动）、备注截断、单次历史节点、撤销一步回滚、compileDeckPlan |
| `storage` | 16 | 迁移 toast、v2 保存载荷、备份键字符串相等、备份不覆盖、导出/回读、刷新后主题/页数/页级未知字段、清空 localStorage 进示例 deck |
| `intent` | 5 | deck 任务任务卡提示、文稿零改动、模型只调 1 次、无历史节点、pageTargets 写入摘要 |
| `privacy` | 15 | 摘要纯函数（host/字数/不含 Key/不含查询串）+ DOM 断言（摘要行、元素数与请求体一致、假 Key 不出现） |

## 3. 行为基线（人工确认项）

| 项 | 结果 |
| --- | --- |
| 旧 v1 存档打开 | 自动迁移，toast「本地存档已升级为 2.0 格式（已保留备份）」，元素与页码不变 |
| 保存后刷新 | `localStorage` 载荷 `schemaVersion=2`，页数与 `current` 不变，撤销栈为空 |
| 导出 JSON | 含 `schemaVersion`，可再次导入 |
| 4 条单页工作流 | 由 `e2e-agent.cjs` 覆盖，语义与 1.0 一致 |
| deck 任务 | 被安全拦截，文稿与历史零改动 |

## 4. 已知问题（遗留）

1. `check-modules.js` 因既有 11 条循环依赖返回退出码 1；M0 只要求「不新增」，解除需 A-12（P1）。
2. `ppter.config.json` 404 会让 `diag` 与 `e2e-agent` 的「无控制台报错」断言失败，属环境噪声；如需全绿，可在本地放置该配置文件或后续让配置探测静默。
3. 任务书给出的基线数字（39/212）与仓库实测（41/221）不一致，已在本文与 ARCHITECTURE.md 修正。
4. `core/schema.js` 允许依赖 `core/utils.js`，而 `utils.js` 间接引入 DOM / state；真正 CLI 复用前需要拆分 `utils.js`（不在 M0）。
