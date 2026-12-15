# PPTER CLI 落地规划

> 状态：评审稿 v0.1
> 适用基线：PPTER 当前主线（纯前端 V1.0.0，无 CLI、无根 `package.json`、无构建）
> 关联文档：[架构说明](./ARCHITECTURE.md) · [Agent 群链](./AGENT-CHAIN.md) · [配置与存储](./CONFIGURATION.md)
> 本文只做规划，不含实现代码。文中所有“当前实现”引用均指向仓库现有文件。

---

## 0. 结论先行

**CLI 的定位不是“再写一个 PPT 生成器”，而是把 PPTER 已有的文档模型、编译/校验、渲染/打包搬到终端，形成可脚本化、可批量、可做 CI 门禁的无头执行器。**

首发最小可用版本（MVP）建议只做两件事：

1. `ppter validate <deck.json>`：对 deck 文件做结构、几何、排版与资产校验；
2. `ppter export <deck.json> -o out.pptx`：把 deck 文件无头渲染为图片版 PPTX（可选 PNG）。

MVP **不包含 AI 生成**。原因不是生成没价值，而是当前编译/校验/AI 链与 `state.slides`、DOM 任务卡强耦合，必须先把内核抽成无 DOM 纯函数层；而“确定性导出”正好是验证这层抽取是否成功的最小闭环，风险最低、可独立交付。

当前仓库现状（已核对，作为本规划前提）：

- 没有 `bin/`、根 `package.json` 或参数解析库；实际形态是纯前端本地优先网页版编辑器（HTML + CSS + 原生 ES Module，无框架、无构建、无后端，数据存 `localStorage`）。
- `compilePipelinePlan`、`validatePipelineCompiled` 直接依赖 `state.slides` 与 DOM 上下文；AI 链绑在页面状态与任务卡 DOM 上。
- Agent 链现有 14 个工具动作、四条工作流（整页设计、局部修改、美化、纯问答）。
- 提示词锁定“只改当前页”，当前不能生成整套多页 deck。

| 关键决策 | 建议 | 理由 |
| --- | --- | --- |
| 首发 MVP 范围 | `validate` + `export`（无 AI） | 先交付确定性价值，同时验证内核抽取 |
| PPTX 形态 | 保持图片版（8K 可选） | 与网页版导出一致，不引入第二套排版引擎 |
| 无头渲染引擎 | 首发用无头 Chromium | 与网页 Canvas 语义一致，保真成本最低 |
| 多页 deck 生成 | 放到 v0.4，作为新能力 | 现有提示词锁死“只改当前页”，不能靠改参数硬凑 |
| 参数解析 | Node 内置 `node:util` `parseArgs` | 不引入命令行框架，保持轻依赖 |
| 仓库结构 | 根 `package.json` 作为 CLI 发布包 + `cli/` 源码 | `files` 白名单只发布 CLI 与共享内核，Web 端保持零构建 |
| deck 契约 | 版本化 `deck.v1` JSON | 网页版与 CLI 的唯一交换格式 |
| 首批不支持 | 云端服务、协作、可编辑 PPTX、PPTX 导入增强 | 防止范围膨胀 |

评审时需要拍板的 8 个问题已集中在 [第 6 节](#6-评审问题与开放决策)。

---

## 1. CLI 的定位与典型场景

### 1.1 一句话定位

> **PPTER CLI = 同一套 PPTER 内核的无头执行入口：读 deck 文件，做校验、渲染、导出；可选调用 Agent 链生成或修改页面，结果仍写回 deck 文件。**

它不持有编辑状态，不读写浏览器 `localStorage`，不提供拖拽编辑、撤销重做、演示模式。网页版继续承担“人参与创作”的部分，CLI 承担“机器可编排”的部分。

### 1.2 与网页版的关系

```mermaid
flowchart LR
  W[网页版工作台] -->|导出 JSON| D[(deck.v1.json)]
  D -->|validate / export| C[PPTER CLI]
  C -->|生成或修改后的 deck.json| W
  C -->|PPTX / PNG| A[CI 产物 / 归档 / 预览]
  P[提示词 / 大纲 / 图片] -->|generate| C
  S[脚本 / GitHub Actions] --> C
```

| 维度 | 网页版 | CLI |
| --- | --- | --- |
| 核心职责 | 交互编辑、AI 协作、演示 | 校验、渲染、导出、脚本化生成 |
| 状态载体 | 内存 `state` + `localStorage` | 文件系统，无隐式状态 |
| 输入 | 用户操作、导入 JSON / PPTX | deck JSON、提示词、配置、图片 |
| 输出 | 画布、localStorage、PPTX / PNG / JSON | PPTX / PNG / deck JSON / 机器可读报告 |
| 失败反馈 | toast、任务卡、控制台 | 退出码 + stderr + `--json` 报告 |
| 与 AI 的关系 | 对话面板 + 任务卡实时展示 | 无 UI，步骤日志输出到 stderr |
| 共享内容 | `core` 纯函数、`render/canvas`、`format`、AI 运行时 | 同左，无 DOM 适配层 |

**边界约定：**

- deck JSON 是唯一契约；网页版导出的 JSON 可直接给 CLI，CLI 输出的 JSON 可直接被网页版导入。
- CLI 不读取浏览器存储，也不提供“从 localStorage 抽取”的能力；需要从网页版迁移时，用户先导出 JSON。
- 不做实时同步、不做双向监听。CLI 与网页版是“文件级协作”，不是“会话级协作”。
- 网页版的编辑能力（拖拽、缩放、撤销、演示、属性面板）CLI 一律不复制。

### 1.3 典型使用场景

| 编号 | 场景 | 输入 | 命令 | 输出 | 价值 |
| --- | --- | --- | --- | --- | --- |
| S1 | 源文件渲染 | `deck.json` | `ppter export` | `.pptx` | deck 即源码，随时出成品 |
| S2 | CI 门禁 | PR 中的 `deck.json` | `ppter validate --strict` | 退出码 / 报告 | 越界、重叠、低对比度在合并前暴露 |
| S3 | CI 产物 | `deck.json` | `ppter export` | Actions artifact | 每次文档变更都有可下载的 PPTX |
| S4 | 批量处理 | `decks/*.json` | Shell 循环或后续 `ppter batch` | 多份 PPTX | 多语言、多版本、多客户物料 |
| S5 | 脚本化生成 | 提示词 / 大纲 | `ppter generate` | `deck.json` | 生成后导入网页版继续微调 |
| S6 | 文档预览 | `deck.json` | `ppter export --format png` | PNG 目录 | 无需手动打开浏览器即可生成缩略图 |

首发（v0.2 MVP）覆盖 S1、S2、S3、S6；S5 在 v0.3 提供单页能力，v0.4 提供整套多页能力；S4 先由 Shell 循环满足，独立 `batch` 命令后置。

### 1.4 设计原则

1. **单一契约**：`deck.v1` JSON 是唯一稳定接口，CLI 与网页版都围绕它工作。
2. **内核复用**：编译、校验、渲染、PPTX 打包只有一份实现，不在 CLI 里复制业务规则。
3. **无隐式状态**：所有输入来自文件/标准流，所有结果落到文件/标准输出；不依赖当前工作目录之外的全局状态。
4. **可自动化**：无交互确认、稳定退出码、稳定 `--json` 输出；进度写 stderr，结果写 stdout。
5. **保真优先**：首发的渲染结果与网页版导出一致，宁可多一个 Chromium 依赖，也不另写一套近似渲染器。

---

## 2. 命令面设计

### 2.1 包与安装

建议结构（不改变网页版“零构建”的使用方式）：

```text
package.json              # 唯一 npm 包：name 待定，bin → cli/bin/ppter.js，type: module
                          # files 白名单只含 cli/、js/core/、js/format/、js/render/canvas.js、schema/
cli/
  bin/ppter.js            # 入口，只做参数解析与命令分发
  src/commands/*.js       # validate / export / generate / doctor
  src/config.js           # 配置优先级与密钥脱敏
  src/io.js               # 文件读写、原子写入、stdin
  src/engines/chromium.js # 无头渲染适配器
  render/harness.html     # 无头渲染页，只导入共享的 Canvas 渲染器
  src/report/*.js         # 人类日志 / --json 报告
  test/                   # node:test 单元与集成测试
js/core/*.js              # 与网页版共用的纯函数内核（随 CLI 包发布）
js/format/*.js            # deck 读写、PPTX 打包（随 CLI 包发布）
js/render/canvas.js       # 共用 Canvas 渲染器（随 CLI 包发布）
```

不采用 npm workspaces，也不让 `cli/` 单独发包：CLI 需要 `../js` 的共享内核，单独发布 `cli/` 会把共享模块挡在包外。根包通过 `files` 白名单控制发布内容，网页版的 HTML / CSS / assets 不会进入 npm 包。

安装与运行：

```bash
npm install -g @<scope>/ppter   # 名称待定，见 Q6
ppter --version
npx @<scope>/ppter export deck.json -o out.pptx
```

约束：

- Node.js >= 20（使用内置 `fetch`、`node:test`、`node:util.parseArgs`）。
- CLI 依赖放 `cli/package.json`；根 `package.json` 不引入前端构建工具。
- `tools/` 已有自己的 `package.json` 且未声明 `type`，仍按 CommonJS 解析；根包改为 ESM 不影响现有工具。
- 不引入 `commander`/`yargs`；子命令用 `parseArgs` + 简单分发即可，减少依赖面。

### 2.2 全局约定

| 约定 | 规则 |
| --- | --- |
| 帮助 | 每个命令都支持 `-h, --help`；顶层支持 `-v, --version` |
| 机器输出 | `--json` 时 stdout 只输出一个 JSON 对象；进度/日志写 stderr |
| 静默 | `--quiet` 只保留错误；`--verbose` 输出调试信息 |
| 颜色 | 默认自动检测 TTY；`--no-color` 强制关闭 |
| 配置 | `--config <file>`，默认读取当前目录 `ppter.config.json` |
| 交互 | 永远不弹交互确认；覆盖写必须显式 `--force` |
| 输入 | deck 文件使用 `-` 表示从 stdin 读取 |
| 路径 | 全部用 Node `path` API，兼容 Windows / macOS / Linux |
| 原子性 | 输出文件先写临时文件再 `rename`，失败不留半成品 |

配置优先级（从高到低）：

```text
命令行参数 > 环境变量 > --config 指定的文件 > ./ppter.config.json > 内置默认
```

密钥相关环境变量建议：`PPTER_API_KEY`、`PPTER_BASE_URL`、`PPTER_MODEL`。任何日志、错误、`--json` 报告都必须脱敏，不输出完整 Key。

### 2.3 命令总览

| 命令 | 版本 | 作用 | 是否 MVP |
| --- | --- | --- | --- |
| `ppter validate <deck>` | v0.1 | 校验 deck 文件 | 是 |
| `ppter export <deck> -o <out>` | v0.2 | 渲染并导出 PPTX / PNG | 是 |
| `ppter generate --prompt ...` | v0.3 | 单页生成或局部修改 | 否 |
| `ppter doctor` | v0.5 | 检查运行环境与依赖 | 否 |

### 2.4 `ppter validate`

```bash
ppter validate <deck.json> [--strict] [--check-images] [--json]
```

检查项：

| 类别 | 检查内容 | 级别 |
| --- | --- | --- |
| 文档结构 | `version`、`slides` 非空、元素类型合法 | error |
| 元素几何 | 坐标为有限数、宽高 > 0、是否越出 1280×720 | error / warning |
| 文本重叠 | 文本之间重叠面积 > 30% | warning |
| 对比度 | 纯色背景下文本对比度低于 3:1（大字号）或 4.5:1（小字号） | warning |
| 可读性 | 字号 < 10px、元素超出安全边距 | warning |
| 设计规范 | 元素数、文本数、装饰形状预算超限 | warning |
| 资产 | `data:image/*` 是否可解码；远程图片是否可访问（需 `--check-images`） | error / warning |
| 引用 | 元素 id 是否重复、文本是否为空 | error |

行为：

- 默认只要存在 error 就退出 1；只有 warning 退出 0。
- `--strict`：warning 也视为失败，适合 CI 门禁。
- `--check-images`：额外解析图片；默认只做格式检查，避免校验阶段依赖网络。
- `--json`：输出结构化报告，错误码稳定，便于 CI 解析。

错误码示例：`DECK_SCHEMA_INVALID`、`DECK_VERSION_UNSUPPORTED`、`ELEMENT_OUT_OF_BOUNDS`、`ELEMENT_SIZE_INVALID`、`TEXT_OVERLAP`、`LOW_CONTRAST`、`FONT_TOO_SMALL`、`IMAGE_UNRESOLVED`、`DESIGN_BUDGET_EXCEEDED`。

人类可读输出示例：

```text
deck.json · 8 页 · 96 个元素
✗ 第 3 页 t_12 超出画布右边界（x=1180, w=240）
! 第 5 页「核心指标」对比度 2.8:1，建议 ≥ 4.5:1
! 第 7 页文本「补充说明」字号 9px，低于 10px

2 个错误 · 2 个提醒
```

### 2.5 `ppter export`

```bash
# PPTX（默认按扩展名推断格式）
ppter export deck.json -o dist/deck.pptx
ppter export deck.json -o dist/deck.pptx --scale 6 --pages 1-3,5

# PNG：多页时 -o 必须是目录
ppter export deck.json -o dist/png/ --format png --scale 2
```

参数：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `-o, --out` | 必填 | 输出文件或目录；`-` 仅允许配合 `--json` 输出报告，不允许输出二进制 |
| `--format` | 从扩展名推断 | `pptx` / `png`；无法推断时报用法错误 |
| `--scale` | `2` | 相对 1280×720 的倍率，范围 1–6；`6` 对应网页版的 7680×4320 |
| `--pages` | 全部 | 1 起始的页码列表，支持 `1-3,5` |
| `--quality` | `0.94` | JPEG 质量，仅影响 PPTX 内嵌图片 |
| `--json` | 关 | 输出导出报告 |
| `--force` | 关 | 允许覆盖已有输出 |

行为约定：

- PPTX 为**图片版**：每页渲染为一张全幅图片，按 13.333×7.5 英寸宽屏放入，文字不可再编辑。与网页版 `exportPptx` 的产出一致。
- `--scale 6` 才会得到 8K；默认 2 是为了缩短 CI 时间，需要归档或放映时显式升到 6。
- PNG 多页输出写入目录，文件名 `slide-01.png`、`slide-02.png`；单页可直接给文件路径。
- 先完成全部页面渲染再原子写入；任一页面渲染失败则整体失败，不产出半份文件。
- 远程图片默认不主动拉取（除非 deck 内已是可访问的 `data:` 或本地文件路径）；需要远程图片时后续加 `--allow-remote-images`，MVP 不开放。

### 2.6 `ppter generate`（v0.3 起）

```bash
# 新生成一页 deck
ppter generate --prompt "做一页产品发布会封面，深色科技感，标题「让想法直接成页」" -o page.deck.json

# 在已有 deck 的第 2 页上做局部修改
ppter generate --base deck.json --page 2 --prompt "把标题放大，正文改成楷体，其他不要动" -o deck.updated.json

# 带图片附件
ppter generate --prompt "把图片放到右侧，宽高 420，圆角 24" --image ./cover.png -o page.deck.json

# 只产出方案，不落 deck，供人工/CI 评审
ppter generate --prompt "..." --plan-only -o review/plan.json

# 用已评审的方案确定性编译，不调用模型
ppter generate --plan review/plan.json --base deck.json --page 2 -o deck.updated.json
```

参数：

| 参数 | 说明 |
| --- | --- |
| `--prompt <text>` | 用户需求；与 `--plan` 二选一 |
| `-o, --out <file>` | 输出 deck JSON；`--plan-only` 时输出方案 JSON |
| `--base <deck>` | 在已有 deck 上修改；不传则新建单页 deck |
| `--page <n>` | `--base` 存在时指定目标页，1 起始；必填，避免“改错页” |
| `--image <path>` | 可重复，映射为 `att_1`、`att_2`；只传附件元信息给模型，本地编译时解析 |
| `--plan <file>` | 跳过模型，直接编译给定方案 |
| `--plan-only` | 运行到方案/校验为止，输出方案与报告，不写 deck |
| `--config <file>` | 模型配置 |
| `--timeout <ms>` | 单次模型调用超时，默认沿用内核超时 |
| `--json` | 输出结构化结果 |

行为约定：

- **v0.3 只支持单页**：`--base` + `--page` 修改一页，或无 `--base` 新建一页。不要在这一版伪装支持整套 deck。
- 输出始终是**整份 deck**（除 `--plan-only`），这样可以直接被网页版导入。
- 纯问答（如“这页用了什么配色？”）：退出 0，回答写 stdout（`--json` 时放在报告字段中），不写 deck；文档中明确说明“问答不产生文件”。
- 模型鉴权失败、超时、评审/校验最终失败分别使用不同退出码，不写输出文件。
- `--plan-only` 与 `--plan` 是同一个能力的两端：先评审方案，再确定性编译，便于测试与 CI。方案结构沿用内核现有格式：`{ "mode": "full" | "patch", ... }`，不新增第二套 schema。
- 生成的元素 id 默认带时间戳；需要可重复 diff 时提供 `--stable-ids`（v0.3），用内容哈希生成。

### 2.7 `ppter doctor`（v0.5）

```bash
ppter doctor [--json]
```

检查 Node 版本、Chromium 是否可用、CJK 字体是否安装、配置文件是否可读、输出目录是否可写、PptxGenJS 是否可加载。缺失关键项时退出 1，并给出可执行的修复建议。它是 CI 排查环境问题的入口，不做任何渲染。

### 2.8 输入格式：`deck.v1`

CLI 接受四种输入形态，统一归一化为同一种内存文档：

1. 规范形态：`{ "version": 1, "slides": [...] }`；
2. 网页版导出：`{ "version": 1, "app": "PPTER", "exportedAt": "...", "slides": [...] }`；
3. 裸数组：`[ { "id": "...", "elements": [...] } ]`（兼容网页版导入逻辑）；
4. localStorage 存档：`{ "slides": [...], "current": 0, "updatedAt": ... }`（`current` 忽略）。

规则：

- `version > 1` 直接报 `DECK_VERSION_UNSUPPORTED`，不做静默降级。
- 缺失元素字段按网页版 `normalizeElement` 的默认值补齐（[io.js](../js/storage/io.js#L122-L149)）。
- 元素类型仅允许 `text`、`shape`、`image`；未知类型报错，不猜测。
- 保留已有 id；缺失时生成 id。导出流程不修改输入文件。
- 规模上限：单 deck ≤ 200 页、单页 ≤ 200 个元素；超过时明确报错，避免内存与渲染时间失控。

完整字段见附录 A。

### 2.9 输出与退出码

| 退出码 | 含义 | 典型场景 |
| --- | --- | --- |
| `0` | 成功 | 校验通过、导出完成 |
| `1` | 校验失败 | deck 结构/几何错误，或 `--strict` 下存在 warning |
| `2` | 用法错误 | 未知参数、缺少必填项、格式无法推断 |
| `3` | 输入错误 | 文件不存在、JSON 解析失败、版本不支持 |
| `4` | 渲染/导出失败 | 浏览器启动失败、图片解码失败、写盘失败 |
| `5` | 模型/Agent 失败 | 鉴权失败、超时、评审与修复后仍失败 |
| `6` | 内部错误 | 未捕获异常；输出堆栈到 stderr（`--verbose` 时含细节） |

stdout / stderr 约定：

- 人类模式：结果摘要写 stdout，进度与警告写 stderr；
- `--json`：stdout 只有一个 JSON 对象；任何非 JSON 内容不得混入 stdout；
- 失败时也输出 `--json` 报告（若已指定），同时使用非零退出码。

`--json` 报告示例见附录 B。

### 2.10 最小可用版本（MVP）范围

> **MVP = v0.2.0：`ppter validate` + `ppter export`，从 deck JSON 确定性产出 PPTX / PNG，不调用模型、不依赖网页版。**

MVP 必须支持：

- 四种 deck 输入形态与版本检查；
- 文本 / 形状 / 图片 / 纯色 / 渐变 / 图片背景 / 遮罩的完整渲染；
- 校验报告与稳定退出码；
- `--pages` 子集、`--scale`、PPTX 与 PNG；
- 无网络环境下完成导出（图片为 data URL 或本地文件）；
- Linux CI 上可运行。

MVP 明确不做：

- 任何 AI 功能（`generate` 不在 v0.2）；
- 多页 deck 生成；
- PPTX 导入；
- 可编辑 PPTX 导出；
- 并发渲染与 watch 模式。

### 2.11 暂不提供、且不要现在挖坑的命令

| 命令 | 处理方式 | 原因 |
| --- | --- | --- |
| `ppter apply` | 用 `generate --plan` 覆盖 | 不增加第二套“方案→deck”入口 |
| `ppter batch` | 先用 Shell 循环 | 批量语义（并发/失败策略）未定 |
| `ppter watch` | 不做 | 与“一次性命令”定位冲突 |
| `ppter serve` | 不做 | 已有 `tools/serve.js`，CLI 不承担服务 |
| `ppter import` | 不做 | PPTX 导入依赖 `DOMParser`，留网页版 |
| `ppter diff` | 不做 | 先用 `git diff` 看 deck JSON |
| `ppter publish` | 不做 | 第三方平台发布不在本轮范围 |

---

## 3. 与网页版共用内核的改造路径

### 3.1 当前耦合点

| 位置 | 现状 | 为什么阻塞 CLI |
| --- | --- | --- |
| [js/ai/plan.js](../js/ai/plan.js#L276-L358) | `compilePipelinePlan` 通过 `state.slides.find(...)` 取目标页；`resolveAiTargets` 读取 `state.selection` | 纯函数层不能依赖全局单例，CLI 没有 `state` |
| [js/ai/validate.js](../js/ai/validate.js#L44-L71) | `validatePipelineCompiled` 从 `state.slides` 取页面做 patch 预演 | 同上 |
| [js/ai/legacy-actions.js](../js/ai/legacy-actions.js#L5-L15) | 动作协议、元素构建、动作应用与 chat/history/present/render/elements/prefs/slides/storage 同文件导入 | 导入一个纯函数会顺带拉起整套 DOM 与 localStorage |
| [js/storage/io.js](../js/storage/io.js#L6-L12) | 文件归一化、localStorage、PNG 导出、Canvas 绘制混在一起 | 无法单独复用 `normalizeElement` 与画布绘制 |
| [js/storage/pptx.js](../js/storage/pptx.js#L1148-L1232) | 导出使用 `window.PptxGenJS`、`window.confirm`、`state.slides`、DOM 进度层 | Node 环境没有这些全局对象 |
| [js/ai/loop.js](../js/ai/loop.js#L5-L13) | 循环依赖任务卡 DOM、chat 存储与 `state` | CLI 需要“事件输出”而不是“任务卡” |
| [js/ai/tools.js](../js/ai/tools.js#L5-L12) | 工具直接写 `state`，并通过 `applyPipelineCompiled` 改当前页 | Agent 运行时不能绑定页面 DOM 与当前页 |
| [js/ai/transport.js](../js/ai/transport.js#L5-L6) | 模型调用依赖 `aiState.config` 与 legacy-actions 的错误解析 | 需要把配置与错误处理改为注入/独立模块 |
| [js/ai/repair.js](../js/ai/repair.js#L5-L9) | 应用结果直接改 `state.slides` | CLI 需要返回新的 deck，而不是改全局状态 |

结论：不是“加一个 `bin` 文件”就能完成，必须先把 **文档模型、动作协议、编译、校验** 抽成无 DOM 纯函数层；渲染与 AI 链随后按端口拆分。

### 3.2 目标分层

```mermaid
flowchart TB
  subgraph Web[网页版适配层]
    W1[app / render/dom / ui / present]
    W2[ai/card 任务卡]
    W3[storage/io localStorage]
  end

  subgraph Core[共享内核（无 DOM）]
    C1[core/model 元素与文档模型]
    C2[core/actions 动作协议]
    C3[core/plan 方案编译]
    C4[core/validate + diagnostics]
    C5[core/design + beautify]
    F1[format/deck 读写与迁移]
    F2[format/pptx 打包]
    R1[render/canvas 画布渲染]
    A1[ai/runtime + ports]
    A2[ai/deck-planner 多页规划]
  end

  subgraph CLI[CLI 适配层]
    L1[bin + commands]
    L2[engines/chromium]
    L3[report/logger]
    L4[config / io]
  end

  Web --> Core
  CLI --> Core
  W2 -.实现 events 端口.-> A1
  L3 -.实现 events 端口.-> A1
  W3 -.实现 storage 端口.-> A1
  L4 -.实现 config 端口.-> A1
  L2 -.实现 renderer 端口.-> R1
```

原则：**共享层不 import 任何 `core/dom.js`、`render/dom.js`、`window`、`document`、`localStorage`、`state`。** 这条原则用测试守住，而不是靠约定。

### 3.3 改造步骤与顺序

#### P0：契约与测试基线（不动生产代码）

- 新增 `schema/deck.v1.json`，把当前网页版导出结构固化为 JSON Schema。
- 新增 `fixtures/decks/`：封面、内容页、渐变背景、图片背景+遮罩、文本重叠、越界、低对比度、patch/full 权限等样例。
- 为 `compilePipelinePlan`、`validatePipelineCompiled` 建立“特征测试”（characterization test），先记录当前行为，再开始迁移。
- 验收：fixtures 覆盖三类元素与两类背景；测试能在 Node 中跑通（此时仍需先解决导入链，或先用浏览器测试兜底）。

#### P1：抽纯函数内核（第一步，阻塞所有后续）

新增/迁移：

| 新模块 | 来源 | 关键改动 |
| --- | --- | --- |
| `js/core/model.js` | `storage/io.js` 的 `normalizeElement`、`legacy-actions.js` 的 `aiClampElement`、`render/elements.js` 的 `centerBox` | 默认值、`uid` 工厂、夹取与居中布局；把 `round`/`clamp` 等纯数学工具一并下沉；不依赖 `uiPrefs`/DOM |
| `js/core/actions.js` | `legacy-actions.js` 的 `AI_ACTION_OPS`、`AI_ELEMENT_PROPS`、`aiNormalizeAction`、`aiApplyAction`、`aiBuild*Element`、`aiSanitizeProps` | 图片解析改为注入 `resolveImageSrc`；删除 UI/历史/演示/存储导入 |
| `js/core/plan.js` | `ai/plan.js` | 签名改为 `compilePipelinePlan({ plan, slide, permissions, resolveImage })`、`resolveAiTargets({ text, slide, intent, selection })` |
| `js/core/validate.js` | `ai/validate.js` | 签名改为 `validatePipelineCompiled({ compiled, slide })` |
| `js/core/diagnostics.js` | 从 `validate.js` 拆出 | 对比度、重叠、边界等可复用检查，供 CLI `validate` 直接调用 |
| `js/core/design.js` | `ai/design.js` | 仅移动，已无 DOM 依赖 |
| `js/core/beautify.js` | `ai/beautify.js` | 仅移动，当前只依赖常量 |

Web 侧同步改导入，`legacy-actions.js` 只保留网页版特有包装（例如 `window.confirm`、任务卡、历史提交），不再承载纯逻辑。

验收：

- [ ] `js/core/*` 在纯 Node 环境中可 `import`，无 `document` / `window` / `localStorage` / `state` 引用；
- [ ] 新增 `node --test` 用例覆盖编译、权限、patch 应用、对比度、重叠；
- [ ] 网页版 `tools/e2e-agent.cjs`、`tools/diag.js` 全部通过；
- [ ] `tools/check-modules.js` 不新增循环依赖，核心层不反向依赖 `ui` / `storage` / `app`。

风险：编译与权限语义微妙（删除守卫、整页覆盖、夹取顺序）。缓解：P0 的特征测试先固定输入输出；一次只迁移一个模块；每一步都跑网页版 E2E。

#### P2：文档格式层

- 新增 `js/format/deck.js`：解析四种输入形态、版本检查、元素归一化、序列化、稳定 id 选项。
- 网页版 `storage/io.js` 的 `importJson` / `exportJson` 改为调用该模块；`normalizeElement` 从 `io.js` 移走，保留薄包装或直接替换调用点。
- 验收：网页版导出 → CLI 解析 → 网页版再导入，除 `exportedAt` 外结构一致；10 份 fixture 往返无差异。

#### P3：渲染与 PPTX 打包层

- 新增 `js/render/canvas.js`：从 `storage/io.js` 与 `render/dom.js` 抽出 `drawBackgroundToCanvas`、`wrapCanvasText`、`drawElementToCanvas`、`drawCanvasImage`、`fillCanvasGradient`、`drawCanvasOverlay`、`imageFilterCss`、`shapePathD`。
- 运行环境注入：`createCanvasRenderer({ createCanvas, loadImage, Path2D })`。网页版注入浏览器原生对象；CLI 通过 Chromium 页面注入。
- 新增 `js/format/pptx.js`：`buildPptx({ slides, renderPage, PptxGenJS, layout })` 返回字节；网页版包装下载，CLI 包装写文件。
- 网页版 `storage/pptx.js` 只保留 PPTX 导入（依赖 `DOMParser`）与 UI 进度/确认；导出调用共享模块。
- 验收：同一 deck 在网页版与 CLI 的 PNG 渲染逐页像素差异 ≤ 1%（抗锯齿容差）；PPTX 页数、尺寸、图片数量正确；网页版导出行为不变。

#### P4：AI 运行时端口化

现状是 14 个工具动作（`intent` / `resolve` / `audit` / `restyle` / `content` / `assets` / `layout` / `plan` / `review` / `compile` / `validate` / `repair` / `answer` / `finish`）与四条工作流（整页设计、局部修改、美化、纯问答）。CLI v0.3 复用这四条工作流，但**作用域仍然锁在单页**；提示词中“只改当前页”的约束不改，多页必须走 P5 的新入口。

- 拆分 `ai/chat.js`：
  - `js/ai/store.js`：配置、对话记忆、修改记忆，存储通过端口注入；
  - `js/ai/ui.js`：消息节点、滚动、发送按钮等 DOM 辅助；
  - `js/ai/chat.js`：网页版胶水层。
- 新增 `js/ai/ports.js`，定义端口：

  | 端口 | 能力 | 网页版实现 | CLI 实现 |
  | --- | --- | --- | --- |
  | `model` | 一次结构化调用，支持 `onDelta`、超时、错误解析 | `transport.js` + `aiState.config` | Node `fetch` + 配置注入 |
  | `events` | 步骤开始/结束、思考流、交接记录 | `card.js` 任务卡 | stderr 日志 / `--json` 最终报告 |
  | `memory` | 读写对话与修改记忆 | `localStorage` | 文件或内存（MVP 可不持久化） |
  | `attachments` | 附件 id → 图片地址 | 页面内 `shared.aiAttachments` | CLI `--image` 读取并转 data URL |
  | `deck` | 读取目标页、应用编译结果 | `state.slides` | 传入 deck 对象，返回新 deck |

- 新增 `js/ai/runtime.js`：合并 `loop.js`、`orchestrator.js`、`tools.js` 的编排逻辑，显式接收 `deck`、`ports`、`signal`；不再直接访问 `state` 与任务卡 DOM。
- 网页版 `loop.js` 变为适配器：创建任务卡、把事件转发给 `card.js`、把结果写回 `state`。
- 验收：现有 E2E Agent 场景（整页设计、局部修改、美化、问答、评审失败修复）全部通过；CLI 用 Mock 模型跑通单页生成；`js/ai/runtime.js` 不 import DOM 模块。

#### P5：多页 deck 规划器（新能力，不是重构）

- 新增 `js/ai/deck-planner.js`：
  1. 大纲阶段：把一句需求/一份大纲转成 `{ title, pages: [{ role, title, points }] }`；
  2. 主题阶段：确定整套 deck 的配色、字体、背景角色（封面/章节/内容/结尾）；
  3. 逐页阶段：复用单页设计链，把“页 brief + 主题 token + 设计规范”作为输入；
  4. 汇总阶段：逐页校验、失败隔离、生成 `report.json`。
- 明确不改现有单页提示词的“只改当前页”约束；多页是新增入口，不把单页 Agent 硬改成多页。
- 验收：见 4.5 节 v0.4.0 里程碑。

### 3.4 无头渲染引擎方案

**建议：v0.2 使用无头 Chromium（Puppeteer），v0.5 之后再评估替代引擎。**

原因：

- 当前渲染器依赖浏览器 Canvas 语义：`Path2D`、`ctx.filter`、`ctx.letterSpacing`、CSS 字体栈、`Image` 解码（[io.js](../js/storage/io.js#L299-L405)）。
- 用 Chromium 可以最大程度复用同一份 `render/canvas.js`，避免“网页版一套、CLI 一套”的像素漂移。
- 现有 E2E 已经使用 Puppeteer，团队对 Chromium 的 CI 安装方式已有认知。

实现方式：

1. CLI 在 `127.0.0.1` 启动一个临时静态服务（随机端口，仅回环，处理完即关闭）；
2. 用 Puppeteer 打开 `cli/render/harness.html`，该页面只导入共享的 `render/canvas.js` 与 `format/deck.js`；
3. 通过 `page.evaluate` 把 deck JSON 传入，逐页渲染为 JPEG/PNG data URL；
4. 关闭浏览器与服务，CLI 侧完成 PPTX 打包与写盘。

代价与缓解：

- 安装体积较大：`ppter doctor` 检查 Chromium；允许通过环境变量指定已有 Chromium；CI 使用带浏览器的镜像。
- 字体差异：CI 必须安装 CJK 字体（如 `fonts-noto-cjk`）；`doctor` 检查并给出安装提示；字体缺失时渲染继续，但输出 warning。
- 性能：默认单页串行渲染；v0.5 再评估并发与缓存，MVP 不引入。

替代方案（后置）：`@napi-rs/canvas` 体积小、启动快，但字体栈解析、`letterSpacing`、`ctx.filter` 支持与浏览器存在差异。只有在黄金图测试稳定通过后才考虑作为 `--engine canvas` 的可选项，不进入 MVP。

### 3.5 PPTX 打包方案

- 共享 `js/format/pptx.js` 只负责“页面图片 → PPTX 字节”，PptxGenJS 由调用方注入：
  - 网页版继续使用 `vendor/pptxgen.bundle.js` 的 `window.PptxGenJS`；
  - CLI 使用 npm `pptxgenjs`，避免在 Node 里加载浏览器 UMD bundle。
- 画布尺寸固定 13.333×7.5 英寸（对应 1280×720 的 16:9），每页一张全幅图片。
- 保持图片版导出，不承诺文字可编辑；如果未来要做原生可编辑 PPTX，应单独立项，不在本规划内。
- 网页版的 PPTX 导入（OOXML 解析 + `DOMParser`）不抽到共享层，CLI 不提供导入。

### 3.6 关键风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 内核抽取引入行为回归 | 网页版 AI 结果变化 | P0 特征测试；一次迁移一个模块；每步跑 E2E；核心层加“纯 Node 导入”测试 |
| 核心层残留隐式 `state` 依赖 | CLI 无法独立运行 | 用 `grep` + lint 规则禁止核心层导入 `state`/DOM；Node 测试直接 import 所有核心模块 |
| 两套渲染器漂移 | 网页版与 CLI 输出不一致 | 只保留一份 `render/canvas.js`；黄金图逐页对比；CI 固定 Chromium 版本 |
| CI 缺少中文字体 | 文字错位/方框 | 文档要求安装 Noto Sans CJK；`doctor` 检查；渲染前 warning |
| Chromium 体积与启动成本 | 安装慢、冷启动慢 | Chromium 作为可选依赖/外部可执行文件；`doctor` 提前暴露；默认低倍率导出 |
| PptxGenJS 在 Node 中的 ESM/CJS 差异 | 打包失败 | CLI 使用 npm 包并做 smoke test；共享模块只接收注入的构造函数 |
| 远程图片与安全 | SSRF、超时、密钥泄露 | MVP 只支持 data URL/本地文件；远程图片后置且默认关闭；配置输出脱敏 |
| 多页生成复杂度 | 成本高、风格不一致 | 独立 deck planner；主题 token 约束；逐页校验与失败隔离；不硬改单页提示词 |
| deck 契约漂移 | 网页版与 CLI 互不兼容 | `deck.v1` 版本化 + JSON Schema + 双向往返测试；不兼容变更升版本 |
| Windows 路径/编码 | 导出失败 | 全部使用 Node `path`/`fs`，不拼 shell；CI 增加 Windows smoke test（v0.5） |

---

## 4. 分版本里程碑

### 4.1 总览

| 版本 | 主题 | 对外可用 | 依赖 | 核心交付 |
| --- | --- | --- | --- | --- |
| v0.1.0 | 内核解耦 + `validate` | 内部试用 | 无 | 纯函数核心、deck 契约、校验命令 |
| v0.2.0 | `export`（MVP） | 是 | v0.1 | 无头渲染、PPTX/PNG 导出 |
| v0.3.0 | `generate` 单页 Beta | 是（Beta） | v0.2 | AI 运行时端口化、单页生成/修改 |
| v0.4.0 | 多页 deck 生成 | 是 | v0.3 | 大纲规划、主题一致性、逐页生成 |
| v0.5.0 | CI 与分发 | 是（1.0 候选） | v0.4 | `doctor`、Action 模板、跨平台、稳定契约 |

与第 3 节改造步骤的对应关系：v0.1.0 = P0–P2，v0.2.0 = P3，v0.3.0 = P4，v0.4.0 = P5，v0.5.0 = 稳定化与分发。

### 4.2 v0.1.0：内核解耦与 `validate`

交付：

- `js/core/{model,actions,plan,validate,diagnostics,design,beautify}.js`；
- `js/format/deck.js`；
- `schema/deck.v1.json` 与 `fixtures/decks/`；
- `cli/` 源码、根 `package.json`（含 `files` 白名单）、`ppter validate`；
- Node 单元测试与核心层“无 DOM”测试。

验收标准：

- [ ] `ppter validate fixtures/valid.deck.json` 退出 0；越界/重叠/低对比度 fixture 分别退出 1 并给出正确错误码；
- [ ] `--strict` 下 warning fixture 退出 1；`--json` 输出可被 `JSON.parse`；
- [ ] 四种输入形态（规范、网页导出、裸数组、localStorage 存档）都能解析；
- [ ] `js/core/*` 可在纯 Node 中导入，不访问 `document`/`window`/`localStorage`/`state`；
- [ ] 网页版 `tools/check-modules.js`、`tools/diag.js`、`tools/e2e-agent.cjs` 全部通过；
- [ ] 文档补充 `docs/CLI.md`（命令与 deck 格式），README 只加一行入口链接。

### 4.3 v0.2.0：`export`（MVP）

交付：

- `js/render/canvas.js` + 浏览器/Chromium 适配；
- `js/format/pptx.js`；
- `cli/src/engines/chromium.js`、`ppter export`；
- PNG 与 PPTX 导出、`--pages`、`--scale`；
- CI 示例（可选，先跑通本地）。

验收标准：

- [ ] `ppter export fixtures/valid.deck.json -o out.pptx --scale 6` 生成 N 页、13.333×7.5 英寸、每页一张图片的 PPTX；
- [ ] 生成的 PPTX 可在 PowerPoint / WPS / LibreOffice 中打开，无“需要修复”提示；页数与源 deck 一致；
- [ ] 同一 deck 在网页版与 CLI 的 PNG 逐页像素差异 ≤ 1%（3 份 fixture，含文本、形状、图片、渐变、遮罩）；
- [ ] `--pages 1-3,5` 只导出指定页，顺序正确；PNG 目录输出命名正确；
- [ ] 20 页 deck 连续导出不 OOM，进程正常退出；失败时不留半成品文件；
- [ ] 无网络环境下可完成 data URL / 本地图片 deck 的导出；
- [ ] 退出码 0/1/2/3/4 在对应场景下稳定复现；
- [ ] 网页版原有导出流程无回归（E2E 截图对比通过）。

**v0.2.0 即“最小可用版本”，可对外宣布 CLI 可用。**

### 4.4 v0.3.0：`generate` 单页 Beta

交付：

- `js/ai/{ports,runtime,store}.js`；
- 网页版 AI 适配器改造（任务卡、存储、状态）；
- `ppter generate`（单页新建/局部修改、`--plan-only`、`--plan`、`--image`）；
- 配置优先级与密钥脱敏；
- Mock 模型测试与真实模型冒烟用例。

验收标准：

- [ ] `ppter generate --prompt "..." -o page.deck.json` 退出 0，输出通过 `ppter validate`，可被网页版导入并正常渲染；
- [ ] `--base deck.json --page 2` 只修改第 2 页；其余页在稳定 id 模式下逐字节一致；
- [ ] 纯问答请求不写 deck，退出 0，回答内容可读；
- [ ] 模型 401/403 退出 5，不生成输出文件，stdout/stderr/`--json` 中不出现完整 Key；
- [ ] 评审失败时能走修复链；修复耗尽后退出 5，并给出失败原因与最后方案摘要；
- [ ] Mock 模型覆盖整页设计、局部修改、美化、问答四条路径；网页版 E2E 全绿；
- [ ] `--plan-only` 产出的方案可被 `generate --plan` 确定性编译为同一 deck（稳定 id 下一致）。

### 4.5 v0.4.0：多页 deck 生成

交付：

- `js/ai/deck-planner.js`：大纲 → 主题 token → 逐页设计 → 汇总；
- CLI `generate` 扩展：`--outline <file>`、`--pages <n>`、`--keep-partial`、`--fail-fast`；
- `report.json`：每页状态、失败原因、token/耗时统计；
- 主题一致性校验（配色、字体、背景角色）。

验收标准：

- [ ] 一段 200 字以内的需求可生成 3–12 页 deck；页数与大纲一致；
- [ ] 大纲覆盖率 ≥ 90%（标题与要点均落到页面文本中）；
- [ ] 每页通过 `ppter validate`（0 error）；允许 warning，但需在报告中列出；
- [ ] 整套 deck 使用同一组主题 token（字体、主色、背景角色），抽样检查无“每页各写各的”；
- [ ] 单页失败默认不终止其他页，`report.json` 标记失败页，退出 1；`--fail-fast` 可提前终止；
- [ ] 5 份真实 brief 的评测中，至少 4 份产出可导入网页版并成功导出 PPTX；
- [ ] 生成结果可被网页版导入、编辑、再次导出，不出现结构损坏。

### 4.6 v0.5.0：CI、分发与稳定化

交付：

- `ppter doctor`；
- GitHub Actions 模板（validate + export + artifact）；
- npm 发布配置、版本策略、CHANGELOG；
- Linux / macOS / Windows smoke test；
- `--json` 输出契约文档；
- 性能基线（10 页 / 20 页导出耗时与内存）。

验收标准：

- [ ] 在干净的 Linux / macOS / Windows（Node 20 与 22）上，`npm i -g` 后 `ppter doctor` 通过、`ppter export` 成功；
- [ ] 示例 Action 在 PR 上运行：校验失败阻断合并，成功则上传 PPTX artifact；
- [ ] `--json` 报告字段有版本号与文档，新增字段不破坏旧解析；
- [ ] 10 页 deck 在 `--scale 2` 下导出耗时与内存有公开基线，回归超过 20% 时 CI 报警；
- [ ] 无 P0/P1 缺陷；关键路径测试覆盖率有记录（不追求数字，但核心纯函数必须覆盖）。

### 4.7 版本与兼容策略

- CLI 版本遵循 SemVer；`deck.v1` 是独立契约版本，不随 CLI 版本变化。
- v0.x 阶段允许破坏性变更，但必须在 CHANGELOG 中标注迁移方式。
- v1.0 的门槛：MVP 两条命令稳定、CI 示例可用、跨平台 smoke 通过、deck.v1 契约冻结。
- 不承诺“CLI 与网页版功能对等”；只承诺“同一 deck 的渲染与导出一致”。

---

## 5. 明确不做什么

### 5.1 产品边界

- 不做网页版替代品：不做画布编辑、拖拽缩放、属性面板、演示模式、撤销重做。
- 不做云端服务：不做账号、租户、在线存储、分享链接、多人协作、评论。
- 不做模板市场、素材库、字体商店。
- 不做动画、转场、视频导出、录屏。
- 不做第三方平台一键发布（微信公众号、飞书、Notion 等）。

### 5.2 格式边界

- 不做原生可编辑 PPTX 导出：v1 保持图片版，文字不可再编辑；这是与网页版一致的已知边界。
- 不做 PPTX 导入增强：复杂图表、表格、SmartArt、动画、母版装饰不在本轮范围；PPTX 导入继续留在网页版。
- 不做 Keynote / Google Slides / PDF 导出（PDF 可作为后续独立需求评估）。
- 不做 deck 格式的自动迁移工具（`version > 1` 直接报错，不静默转换）。

### 5.3 AI 边界

- MVP 不做任何 AI 功能。
- v0.3 不做多页生成；v0.4 才引入 deck planner。
- 不做图片生成、改图、抠图、视觉像素级审美审计。
- 不做任意工具调用/插件机制；Agent 工具仍由内核白名单控制。
- 不做全供应商适配；仅保证 OpenAI 兼容接口与已验证的 DeepSeek 行为。
- 不做“生成即发布”的无人值守链路；生成结果必须可落盘、可复核。

### 5.4 工程边界

- 不引入前端框架、不引入打包器、不改变网页版“无构建”的使用方式。
- 不做常驻服务、watch 模式、文件监听。
- 不做 Windows 单文件 exe / 安装包；通过 npm 分发。
- 不做遥测、埋点、远程日志。
- 不做浏览器插件、不读取 `localStorage`。
- 不做与网页版的实时双向同步。

---

## 6. 评审问题与开放决策

| 编号 | 问题 | 建议 | 影响 |
| --- | --- | --- | --- |
| Q1 | MVP 是否以“确定性导出”为先，AI 生成后置？ | **是**。MVP = validate + export，v0.3 再上生成 | 决定首个可发布版本的时间与风险 |
| Q2 | PPTX 是否接受图片版（文字不可编辑）？ | **接受**。与网页版一致；可编辑导出单独立项 | 决定是否要引入第二套排版/导出引擎 |
| Q3 | 无头渲染是否接受 Chromium 依赖？ | **接受**。保真优先；v0.5 再评估 Node canvas | 决定安装体积与 CI 镜像 |
| Q4 | 多页生成是否作为 v1.0 的必备能力？ | **作为 v0.4 能力，不阻塞 v0.2 发布** | 决定版本节奏与“CLI 能做什么”的对外表述 |
| Q5 | 是否允许在仓库根新增 `package.json`？ | **允许**，根包作为 CLI 发布包，`files` 白名单排除网页版 | 影响“零安装打开网页”的叙事，需在 README 说明 |
| Q6 | npm 包名与发布范围？ | 先内部/私有 scope，确认后再公开 | 决定安装命令与品牌命名 |
| Q7 | `generate` 默认输出整份 deck 还是单页？ | **整份 deck**，便于直接导入网页版 | 影响文件体积与用户心智 |
| Q8 | 是否需要独立 `apply` 命令？ | **不需要**，用 `generate --plan` | 控制命令面数量 |

---

## 附录 A：`deck.v1` 字段速查

```json
{
  "version": 1,
  "app": "PPTER",
  "exportedAt": "2026-01-01T00:00:00.000Z",
  "slides": [
    {
      "id": "slide_xxx",
      "background": {
        "type": "gradient",
        "value": "graphite",
        "opacity": 1,
        "fit": "cover",
        "overlay": { "type": "color", "value": "#000000", "opacity": 0.4 }
      },
      "elements": [
        {
          "id": "t_xxx",
          "type": "text",
          "x": 122,
          "y": 176,
          "w": 720,
          "h": 210,
          "rotation": 0,
          "opacity": 1,
          "text": "让想法直接成页",
          "fontSize": 64,
          "fontFamily": "\"Microsoft YaHei\", \"PingFang SC\", \"Noto Sans SC\", sans-serif",
          "fontWeight": 700,
          "italic": false,
          "underline": false,
          "color": "#ffffff",
          "align": "left",
          "valign": "top",
          "lineHeight": 1.2,
          "letterSpacing": 0
        },
        {
          "id": "s_xxx",
          "type": "shape",
          "shape": "rect",
          "x": 100,
          "y": 100,
          "w": 320,
          "h": 200,
          "rotation": 0,
          "opacity": 1,
          "fill": "#3f3f46",
          "fillOpacity": 1,
          "stroke": "#ffffff",
          "strokeWidth": 0,
          "strokeOpacity": 1,
          "radius": 12
        },
        {
          "id": "img_xxx",
          "type": "image",
          "x": 760,
          "y": 160,
          "w": 420,
          "h": 420,
          "rotation": 0,
          "opacity": 1,
          "src": "data:image/png;base64,...",
          "fit": "cover",
          "radius": 24,
          "brightness": 1,
          "contrast": 1,
          "saturation": 1,
          "grayscale": 0,
          "blur": 0
        }
      ]
    }
  ]
}
```

说明：

- `background.type`：`color` / `gradient` / `image`；
- `gradient.value` 取 `js/core/constants.js` 中的预设 id；
- `image.src` 允许 `data:image/*`、`http(s)://` 与相对/绝对本地路径；
- 坐标单位为 1280×720 画布下的 px；
- 未知字段保留但不参与渲染；未知 `type` 直接报错。

## 附录 B：`--json` 输出示例

成功：

```json
{
  "schemaVersion": 1,
  "command": "export",
  "ok": true,
  "input": "deck.json",
  "output": "dist/deck.pptx",
  "format": "pptx",
  "scale": 6,
  "pages": 8,
  "warnings": [],
  "durationMs": 12345
}
```

失败：

```json
{
  "schemaVersion": 1,
  "command": "validate",
  "ok": false,
  "input": "deck.json",
  "slides": 8,
  "errors": [
    {
      "code": "ELEMENT_OUT_OF_BOUNDS",
      "slide": 3,
      "elementId": "t_12",
      "message": "元素超出画布右边界"
    }
  ],
  "warnings": [
    {
      "code": "LOW_CONTRAST",
      "slide": 5,
      "elementId": "t_20",
      "message": "对比度 2.8:1，建议 ≥ 4.5:1"
    }
  ]
}
```

约定：

- `schemaVersion` 只增不改；新增字段不破坏旧解析；
- 错误与警告使用稳定 `code`，`message` 可读、可本地化；
- 不输出 API Key、完整请求体、图片 base64；
- 退出码与 `ok` 保持一致。

## 附录 C：命令速查

```bash
# 安装
npm install -g @<scope>/ppter

# 校验
ppter validate deck.json
ppter validate deck.json --strict --json
ppter validate - < deck.json

# 导出
ppter export deck.json -o dist/deck.pptx
ppter export deck.json -o dist/deck.pptx --scale 6
ppter export deck.json -o dist/png/ --format png --pages 1-3,5

# 生成（v0.3+）
ppter generate --prompt "做一页课程汇报目录页，蓝白配色" -o page.deck.json
ppter generate --base deck.json --page 2 --prompt "标题放大，正文改楷体" -o deck.updated.json
ppter generate --prompt "..." --plan-only -o review/plan.json
ppter generate --plan review/plan.json --base deck.json --page 2 -o deck.updated.json

# 环境检查（v0.5）
ppter doctor
```

## 附录 D：验收测试矩阵

| 层级 | 测试 | 覆盖 |
| --- | --- | --- |
| 单元 | `node --test` 核心纯函数 | 归一化、夹取、动作应用、权限、编译、对比度、重叠 |
| 契约 | deck 双向往返 | 网页导出 ↔ CLI 解析 ↔ 网页导入 |
| 渲染 | 黄金图对比 | 文本、形状、图片、渐变、遮罩、旋转、透明度 |
| 导出 | PPTX 结构检查 | 页数、尺寸、媒体数量、可打开性 |
| CLI | 退出码与 `--json` | 0–6 全部场景 |
| AI | Mock 模型 | 四条工作流、评审失败修复、鉴权失败 |
| 兼容 | 浏览器 E2E | 网页版原有流程无回归 |
| 平台 | Linux / macOS / Windows smoke（v0.5） | 安装、doctor、export |

---

## 附：本规划与现有代码的对应关系

- 编译与校验的现状：[plan.js](../js/ai/plan.js#L276-L358)、[validate.js](../js/ai/validate.js#L44-L142)
- 动作协议与元素构建：[legacy-actions.js](../js/ai/legacy-actions.js#L627-L830)
- 画布渲染与 PNG 导出：[io.js](../js/storage/io.js#L237-L439)
- PPTX 导出与 8K 渲染：[pptx.js](../js/storage/pptx.js#L1148-L1232)
- Agent 工具表与限额：[transport.js](../js/ai/transport.js#L11-L40)
- Agent 循环与任务卡：[loop.js](../js/ai/loop.js#L27-L240)、[card.js](../js/ai/card.js#L13-L60)
- 设计规范：[design.js](../js/ai/design.js#L9-L60)
- 美化守卫：[beautify.js](../js/ai/beautify.js#L226)
- 文档与存储键：[ARCHITECTURE.md](./ARCHITECTURE.md)、[CONFIGURATION.md](./CONFIGURATION.md)
