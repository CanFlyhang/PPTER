<p align="center">
  <img src="./logo-mark.png" alt="PPTER Logo" width="88" />
</p>

<h1 align="center">PPTER</h1>

<p align="center">
  <strong>把一句话，变成一整页可继续编辑的 PPT。</strong><br />
  A local-first Web PPT Agent that turns prompts into editable slides.
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/Version-2.0.0-2f6bff" />
  <img alt="Status" src="https://img.shields.io/badge/Status-Public_Beta-d97706" />
  <img alt="Frontend" src="https://img.shields.io/badge/Frontend-HTML_%2B_CSS_%2B_JS-111827" />
  <img alt="Local First" src="https://img.shields.io/badge/Local-First-0f766e" />
  <img alt="PPTX Export" src="https://img.shields.io/badge/PPTX-8K_Export-7c3aed" />
</p>

<p align="center">
  <a href="https://37m8cxfsv64njy2grgh.traesite.cn">在线体验</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="./docs/ARCHITECTURE.md">架构文档</a> ·
  <a href="./changelog.html">更新日志</a> ·
  <a href="./letter.html">作者来信</a>
</p>

<img src="./assets/poster/ppter-readme-hero.webp" alt="PPTER 产品海报：多 Agent 协作生成可编辑 PPT，支持拖拽、编辑、撤销与 8K PPTX 导出" />

> **不是又一个只会生成的工具，而是把修改权一起交还给你。**
>
> PPTER 让 AI 生成真正可编辑的文字、形状与图片，而不是一张难以继续修改的整页截图。

## 为什么是 PPTER？

创赛、课程汇报与产品发布中，大量时间被消耗在逐页制作 PPT 上。图片生成工具虽然能快速出稿，却往往无法修改；部分网页版 PPT 又难以自由调整。

PPTER 尝试补齐这条链路：**AI 负责生成与协作，用户保留最终编辑权**。项目由 CanFlyhang 发起，起点是「TRAE AI 全国大学生创造力大赛」。

## 核心亮点

| 能力 | 说明 |
| --- | --- |
| **总控 Agent 动态调度** | 根据需求选择整页设计、局部修改、美化或问答路径，不是固定流水线。 |
| **内容、素材、排版专家协作** | 整页设计由多个专业 Agent 分工完成，并通过交接记录共享上游结论。 |
| **原生元素可编辑** | 生成结果是文字、形状与图片元素，可继续拖拽、缩放、旋转、改字与调整样式。 |
| **方案评审与删除守卫** | 编译前进行语义评审；没有明确删除或重建意图时，不覆盖已有页面。 |
| **本地优先** | 文档、对话记忆、模型配置与界面偏好保存在浏览器 localStorage，无需 PPTER 后端。 |
| **完整演示工作流** | 支持撤销重做、自动保存、全屏演示、PPTX / JSON 导入、PNG / JSON 导出。 |
| **8K PPTX 导出** | 将全部页面逐页渲染为 7680×4320 图片，并打包为宽屏 PPTX。 |
| **保留式美化** | 只精修字阶、间距、颜色与有限装饰，不因“美化”而重做整页。 |
| **整稿变更预演** | 生成结束先出新增 / 修改 / 删除 Diff，可整稿接受、按页接受、拒绝全部或一步回滚；接受只产生 1 个撤销节点。 |
| **整稿一致性体检** | 8 类规则本地检测字号、颜色、标题层级、溢出、空卡、页码、图片位与装饰越界，自动项可一键修复。 |
| **12 版式族与 8 档字阶** | 按内容密度选版式（L01–L12），D1–D10 密度硬校验，避免空卡与稀疏页。 |
| **可选图片层** | 接入可灵文生图，水印裁切与蒙版对比度校验；图片存本地 IndexedDB，不上传用户素材。 |

## 产品演示

<a href="./assets/video/ppter-v1-demo.mp4">
  <img src="./assets/video/ppter-v1-demo-cover.png" alt="点击观看 PPTER V1.0.0 全流程演示视频" />
</a>

<p align="center">
  <strong>41 秒完整演示</strong>：一句话生成 → 多 Agent 协作 → 自由拖拽 → 就地编辑 → 两次撤销 → 一键演示。<br />
  点击封面观看视频。
</p>

## 界面预览

<table>
  <tr>
    <td width="50%">
      <img src="./assets/poster/workbench.png" alt="PPTER 工作台与右侧 Agent 协作面板" />
    </td>
    <td width="50%">
      <img src="./assets/poster/result.png" alt="PPTER 生成的智慧农业主题页面" />
    </td>
  </tr>
  <tr>
    <td align="center"><strong>工作台</strong><br />画布编辑与 Agent 协作同屏完成</td>
    <td align="center"><strong>生成结果</strong><br />背景、文字、形状与图片均可继续编辑</td>
  </tr>
</table>

## 快速开始

### 1. 环境要求

- 安装 Node.js。
- 使用支持 ES Module 的现代浏览器。
- 项目本身无构建步骤，无需执行 `npm install` 即可启动网站。

### 2. 启动本地服务

下载或克隆仓库后，在项目根目录执行：

```bash
node tools/serve.js
```

也可以指定端口：

```bash
node tools/serve.js 5180
```

### 3. 打开页面

```text
http://127.0.0.1:5178/          产品介绍页
http://127.0.0.1:5178/work.html 工作台
```

> 工作台使用 ES Module，不能通过 `file://` 直接双击打开；必须启动静态服务器。

### 4. 接入模型

在工作台右下角点击「模型选择」，或点击右上角齿轮进入模型设置：

| 字段 | 示例或说明 |
| --- | --- |
| `baseUrl` | `https://api.deepseek.com/v1`，不要以 `/` 结尾 |
| `apiKey` | 你的 DeepSeek API Key |
| `model` | 供应商支持的模型 ID |
| `webSearch` | DeepSeek 官方 `deepseek-flash` 可声明联网工具 |

V1.0.0 正式支持 DeepSeek API 接入。详细配置见 [配置与存储](./docs/CONFIGURATION.md)。

> **密钥安全**：`ppter.config.json` 可用于本地配置，但填入 Key 后请勿提交、公开或分享。浏览器会把请求发送给你配置的模型服务，PPTER 自身不经过额外后端转发。

## 从一句话开始

```text
做一页产品发布会封面，深色科技感，标题「让想法直接成页」。
做一页课程汇报的目录页，蓝白配色，三个章节，留白干净。
把这一页的标题放大，正文改成楷体，其他不要动。
把上传的图片放到页面右侧，宽高 420，圆角 24，调成黑白。
```

生成后可以直接拖动元素、双击修改文字、撤销上一步，或继续用自然语言微调。

## Agent 群链如何工作？

```mermaid
flowchart LR
  A[用户指令] --> B{总控 Agent}
  B -->|整页设计| C[文本 Agent]
  C --> D[素材 Agent]
  D --> E[排版 Agent]
  B -->|局部修改| F[目标解析与 Patch]
  B -->|美化模式| G[视觉审计与保留式精修]
  B -->|纯问答| L[回答并结束]
  E --> H[方案评审]
  F --> H
  G --> H
  H -->|未通过| I[方案修复]
  I --> H
  H -->|通过| J[动作编译与代码校验]
  J --> K[原生可编辑页面]
```

- **总控只负责调度**，不直接修改页面。
- **评审是语义门禁**，检查范围、目标、意图、附件使用与删除权限。
- **失败可以修复**，评审或校验未通过时回到方案修复，而不是整链直接终止。
- **应用前检查页面快照**，避免生成期间的手动修改被覆盖。

完整设计见 [Agent 群链文档](./docs/AGENT-CHAIN.md)。

## 技术架构

| 层次 | 实现 |
| --- | --- |
| 页面与交互 | 原生 HTML、CSS、JavaScript，无前端框架 |
| 模块组织 | ES Module，按 core、render、slides、ui、ai、storage 等领域拆分 |
| 页面元素 | 可编辑 DOM：文本、形状、图片 |
| 历史与存储 | 快照式撤销重做、自动保存、localStorage |
| AI 编排 | 总控 Agent、结构化工具产物、交接记录、语义评审 |
| 图片处理 | 本地图片附件、Canvas 渲染与滤镜；生成图以 IndexedDB 存储；只向模型发送附件 ID、名称和宽高 |
| PPTX 处理 | JSZip + PptxGenJS，本地第三方库位于 `vendor/` |
| 本地服务 | `tools/serve.js` 零依赖静态服务器 |

运行时编辑流：

```text
用户操作
  → 修改 state.slides
  → commit() 记录快照
  → renderAll() 重绘画布、缩略图与属性面板
  → scheduleAutoSave() 写入 localStorage
```

更多模块职责见 [架构说明](./docs/ARCHITECTURE.md)。

## PPTX 导入与导出

| 项目 | 当前支持情况 |
| --- | --- |
| PPTX 导入 | 文本、自动形状、图片、连接线、简单组合、页面 / 版式 / 母版背景继承 |
| 暂不导入 | 图表、表格、SmartArt、动画、母版装饰元素与复杂效果 |
| PPTX 导出 | 全部页面逐页渲染为 8K JPEG，并嵌入宽屏 PPTX |
| 导出边界 | 导出的 PPTX 为图片版，文字不可再次编辑，适合归档、预览与放映 |
| 其他格式 | 支持 JSON 导入导出与 PNG 导出 |

## 项目结构

```text
PPTER/
├── index.html                 # 产品介绍页
├── work.html                  # PPT 工作台
├── poster.html                # 产品平面海报
├── changelog.html             # 更新日志
├── letter.html                # 致用户的一封信
├── assets/
│   ├── landing/               # 品牌 LOGO 与 PPTER 吉祥物
│   ├── poster/                # 海报、界面截图与 README 主视觉
│   └── video/                 # 产品演示视频与封面
├── js/
│   ├── app/                   # 启动、事件绑定、工具栏
│   ├── core/                  # 状态、常量、历史与工具
│   ├── render/                # 元素、画布、交互与文本编辑
│   ├── ai/                    # Agent 群链、传输、记忆与任务卡
│   ├── models/                # 模型配置与管理
│   ├── storage/               # 存档及导入导出
│   └── ...                    # slides / ui / settings / present / deck
├── styles/                    # 按职责拆分的 CSS
├── vendor/                    # JSZip / PptxGenJS
├── docs/                      # 架构、Agent 群链与配置文档
├── demo-video/                # Remotion 演示视频工程
└── tools/                     # 静态服务器、诊断与测试工具
```

## 开发与验证

网站运行不需要安装依赖。仅开发诊断工具需要安装 `tools/` 下的依赖：

```bash
cd tools
npm install
cd ..
```

启动本地服务后，可执行：

```bash
# 模块导入导出与循环依赖检查
node tools/check-modules.js

# 页面启动诊断
node tools/diag.js

# Agent 协作链端到端测试
node tools/e2e-agent.cjs
```

E2E 使用 Puppeteer 与 Mock 模型，覆盖正常协作、美化模式、整页设计、评审失败修复、纯问答短路与任务卡步骤。整稿链路另有独立用例（零真实调用）：

```bash
node tools/e2e-deck.cjs      # 整稿基础链路
node tools/e2e-deck-m2.cjs   # 版式族、字阶、密度与图片层
node tools/e2e-deck-m3.cjs   # 变更预演、整稿体检与一键修复
```

## Roadmap

- [x] 原生可编辑画布与快照式撤销重做
- [x] 总控 Agent 与内容、素材、排版专家协作
- [x] 方案评审、删除守卫与保留式美化
- [x] 演示模式、PPTX / JSON 导入、PNG / JSON 导出
- [x] 8K 图片版 PPTX 导出
- [x] L01–L12 版式族与 8 档字阶、D1–D10 密度硬校验（V2.0.0 · M2-1）
- [x] 可灵图片层、蒙版对比度校验与 IndexedDB 图片存储（V2.0.0 · M2-2）
- [x] 整稿变更预演：Diff、按页接受、一步回滚（V2.0.0 · M3）
- [x] 整稿一致性体检与一键修复（V2.0.0 · M3）
- [ ] 装饰压字等人工修复项的自动化
- [ ] 扩展更多模型接入与验证
- [ ] 提升复杂 PPTX 的对象级还原度
- [ ] 接入视觉模型，增强基于真实截图的审美审计
- [ ] 持续完善协作能力与开发体验

## 已知限制

- V2.0.0 为公开测试版本，暂不承诺生产级 SLA。
- 成稿体检的「装饰线压住文字」目前只标记不自动修复，需人工微调：为避免误伤版式，本版不自动挪动装饰。
- 单页重试的变更预演路径当前只有 Mock 覆盖，真实模型失败重试后建议复核预演清单。
- 正文溢出为字符宽度估算，极端字距或英文混排可能误报，只提示不改写。
- PPTX 导入是基础版式还原，复杂对象会被跳过并提示数量。
- 8K PPTX 导出为图片版，页数较多时文件更大、导出更久。
- 美化模式当前读取结构化视觉审计，而非真实页面截图。
- AI 不读取图片像素内容，不支持生成式改图或自动抠图。
- 旧 UI、设置与存储模块仍存在历史循环依赖，后续会继续拆分。

## 参与共建

PPTER 仍处于早期阶段，欢迎开发者与使用者一起完善：

1. 通过 [Issue](../../issues) 反馈问题、复现步骤与使用场景。
2. 在 [Discussions](../../discussions) 分享设计建议与产品想法。
3. Fork 项目并创建独立分支，完成修改与必要验证后提交 [Pull Request](../../pulls)。
4. 对不兼容变更或新增能力，请先通过 Issue 讨论，避免重复投入。

## 致谢

- 产品起点：[TRAE AI 全国大学生创造力大赛](./letter.html)。
- 交互理念与开发过程受到 [TRAE](https://www.trae.ai/) 启发。
- 模型服务：[DeepSeek](https://www.deepseek.com/)。
- 第三方库：[JSZip](https://stuk.github.io/jszip/) 与 [PptxGenJS](https://gitbrent.github.io/PptxGenJS/)。

---

<p align="center">
  <strong>PPTER · Your prompt. Real elements. Full control.</strong><br />
  把生成能力，和修改权一起交给用户。
</p>
