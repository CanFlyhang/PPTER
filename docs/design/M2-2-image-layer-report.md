# M2-2 图片层接入报告（可灵 · 蒙版 · IndexedDB）

日期：2026-12-16  
范围：visual-spec/image-layer.md v1.0；沿用 spec.md 的 L01–L12 版式与字阶约束。  
真实截图：`docs/design/shots-real6/`

## 1. 单张真实验证（先验 1 张，再跑全量）

| 项 | 结果 |
| --- | --- |
| 接口 | `POST https://ai.cerintl.com/api/v1/images/generations` |
| 模型 | `kling-image-o1` |
| 请求体 | `{"model":"kling-image-o1","prompt":"…","n":1,"size":"1024x1024","aspect_ratio":"16:9","resolution":"1k"}` |
| 实际尺寸 | **1360 × 768**（16:9）；`size` 字段被忽略，`aspect_ratio + resolution` 生效 |
| 单张耗时 | 浏览器内 91.3 s；curl 直连 96.8 s |
| 返回结构 | `{created, data:[{url, revised_prompt}]}` |
| 原图体积 | 1.01–1.26 MB PNG |
| 处理结果 | 水印右下裁切 11% → 1210×683；蒙版烘焙到 2560×1440；WebP **38.9 KB** |
| 实测对比度 | 标题 18.83:1（阈值 3）、副标题 7.69:1（阈值 4.5）、注脚 7.69:1（阈值 4.5） |
| 文字区亮度 / 噪声 | mean ≤ 0.0034，std ≤ 0.0002（阈值 0.02 / 0.015） |
| 判废检测 | 未发现文字、水印残留、logo、正脸、暖色偏离、高光越界 |

证据：`kling-single-validation.png`（浏览器 provider 原图）、`kling-single-curl-16x9.png`（curl 原图）。

## 2. 实现内容

### 2.1 存储（IndexedDB 主，localStorage 降级）

- 新增 [idb.js](file:///workspace/PPTER-4pjb45w9/js/storage/idb.js)：`ppter-deck` 库，`docs` / `assets` 两张表，不抛异常。
- 新增 [assets.js](file:///workspace/PPTER-4pjb45w9/js/storage/assets.js)：
  - 文档落盘时把 data URL 换成 `idb:img_<hash>_<len>` 引用，图片 Blob 按内容哈希存储；
  - 加载时回填 data URL，渲染 / Canvas 导出 / PPTX 导出零改动；
  - 按显示尺寸 ×2 下采样（背景 2560×1440 上限），WebP 逐级降质 + 降尺寸，单张上限 400KB。
- [io.js](file:///workspace/PPTER-4pjb45w9/js/storage/io.js)：
  - 启动先 `initStorage()` 再 `loadDeckDocument()`；
  - IndexedDB 不可用、写入失败或配额不足时自动降级 localStorage；
  - localStorage 只写「降级镜像」：图片为 `idb:` 引用，同步写入，保证 pagehide / beforeunload 不丢大纲；
  - v1 迁移路径与备份键保持不变，回归用例覆盖无损迁移。

### 2.2 图片位与配额

新增 [image-spec.js](file:///workspace/PPTER-4pjb45w9/js/deck/image-spec.js)：

- 图片位：封面 L02 16:9、章节 L06 9:16 侧栏、内容 L09 16:9、结尾 L12 16:9。
- 配额搜索：封面必出；每 3 页 ≤1 张；不连续；目录/数据页不出图；12 页目标 4 张（3–5 允许）；在配额内优先覆盖封面/章节/内容/结尾四种图片位。
- 版式覆盖在页面生成前写入大纲，保证骨架与图片位一致。

### 2.3 提示词

- 页面意象（标题 / 核心信息 / 要点）+ 版位固定场景 + deck 级 `STYLE LOCK — "Dark Editorial"` + 中英负面清单。
- 风格锁按文字区方向切换留白侧（文字在左 → 右侧 55–70% 留白）；重生成时切换为「只保留光与材质」的简化模板。
- Mock 回归校验：提示词含风格锁、`#2F6BFF`、`no text / no watermarks / no faces`。

### 2.4 蒙版与对比度

新增 [image-bake.js](file:///workspace/PPTER-4pjb45w9/js/deck/image-bake.js)：

- 右下 11% 裁切平台水印（2560→2280 等效比例）。
- 两层蒙版：方向渐变 + 统一 ink；对比度不足时按 1.0 → 1.18 → 1.32 自动加压，上限 alpha 0.98 / ink 0.45。
- 逐文本框实测：平均亮度 ≤0.02、标准差 ≤0.015、对比度 ≥3:1（≥52px）或 4.5:1（其余）。
- 压不下去直接判废，不修改文字颜色；text-3 按规范提升为 text-2 或不上图。

### 2.5 判废与三级兜底

- 判废启发式：小面积高对比块（文字/logo）、肤色块（正脸）、右下角边缘密度（水印残留）、暖橙/品红/荧光绿占比、>92% 高光面积。
- 质量不合格 → 简化提示词重生成 1 次（计费 1 次）；仍不合格 → 程序化抽象背景（4 变体，令牌色）；程序化也失败 → 退回无图版式。
- 网络失败 / 超时 / 5xx 视为可能已扣费，**不自动重试**；同 prompt + 图片位并发合并、成功结果缓存。

### 2.6 生成前确认与并发

新增 [image-layer.js](file:///workspace/PPTER-4pjb45w9/js/ai/image-layer.js)、[image-provider.js](file:///workspace/PPTER-4pjb45w9/js/ai/image-provider.js)：

- 文字稿生成完成后弹出确认：张数 / 预计花费 / 预计耗时 / 每页清单，等待确认后才出图。
- 队列并发 2；失败页不占图片预算（只对已生成页出图）。
- 任务卡新增「图片层」步骤，逐张进度与计费结果可见。

### 2.7 设置与导出

- 设置页新增「图像生成」：接口地址、API Key、模型、分辨率、启用开关；Key 只写 `localStorage['ppter.image.config']`，不进入文稿 / 导出 / 截图 / 文件名。
- PPTX 与 PNG 通过浏览器 Canvas 重新绘制页面，图片随页面栅格嵌入；演示模式直接使用 DOM 背景图。

## 3. 测试结果

| 套件 | 命令 | 结果 |
| --- | --- | --- |
| M2-2 图片层 | `node tools/e2e-deck-m2.cjs` | **PASS 38 / 38** |
| M2-1 视觉系统 | `node tools/e2e-deck-m1.cjs` | PASS 132 |
| 基线编辑器 | `node tools/e2e-deck.cjs` | PASS 115 |
| Agent 链路 | `EDGE_PATH=… node tools/e2e-agent.cjs` | PASS 46 / 1（既有 `ppter.config.json` 404 控制台噪声） |
| 模块检查 | `node tools/check-modules.js` | 60 模块 / 304 边 / 11 循环（基线 53 / 284 / 11） |

M2-2 覆盖：配额与不连续、数据页不出图、提示词风格锁与负面清单、单张 400KB 上限、水印裁切、蒙版对比度、文字/高光判废、IndexedDB 引用存储与刷新恢复、localStorage 仅引用镜像、背景图 Canvas 导出不跨域、确认弹窗文案。

## 4. 真实 12 页运行

主题与提示词：`做一套 12 页的校园创赛路演，科技感`  
运行：真实 DeepSeek（`deepseek-chat`）+ 真实可灵（`kling-image-o1`），浏览器 provider。

| 指标 | 数值 |
| --- | --- |
| 页面 | **12 / 12**（L02 / L03 / L05 / L09 / L08 / L09 / L10 / L11 / L07 / L06 / L08 / L12） |
| 大纲耗时 | 16.1 s |
| 整稿生成耗时 | 242.0 s（含图片层） |
| 总耗时 | 260.8 s |
| 图片 | 4 张：第 1 页封面、第 4 页内容、第 9 页内容、第 12 页结尾 |
| 计费次数 | **5 次**（第 4 页首次判废「右下角疑似水印残留」，重生成 1 次） |
| 图片花费 | **¥1.00**（5 × ¥0.2，按平台单张报价） |
| 兜底 | 无程序化、无退回无图；4 张全部为真实可灵图 |
| DeepSeek | 余额 1.76 → 0.76，M2-2 全程（含 2 次试跑）共 ¥1.00；最终交付这套运行 ≤ ¥0.86 |

四张图的蒙版对比度与判废：

| 页 | 图片位 | 蒙版 alpha | 实测最低对比度 | 文字区 mean / std | 判废 |
| --- | --- | --- | --- | --- | --- |
| 1 | cover · 16:9 | 1.18 | 6.45:1 | 0.0161 / 0.0070 | 否 |
| 4 | content · 16:9 | 1.18 | 6.76:1 | 0.0110 / 0.0044 | 首图水印残留 → 重生成后通过（计费 2 次） |
| 9 | content · 16:9 | 1.32 | 6.83:1 | 0.0102 / 0.0040 | 否 |
| 12 | end · 16:9 | 1.00 | 7.50:1 | 0.0066 / 0.0014 | 否 |

四张图均无文字 / logo / 正脸命中；仅第 4 页首次命中右下角水印残留。蒙版加压后仍满足文字区亮度 ≤0.02 与标准差 ≤0.015。

### 4.1 可灵总花费口径

- 最终交付这套 12 页：**5 次计费 / ¥1.00**（4 张成品 + 第 4 页 1 次判废重生成）。
- 全过程可灵成功调用：单张验证 2 张 + 试跑 1（约 4 张）+ 试跑 2（3 张）+ 最终 5 次 = **约 14 张 / ¥2.80**。
- 另有 2 次网络中断（代理截断 / SSL EOF）无法确认是否出图，按最坏情况合计 **16 张 / ¥3.20**；自验证后已改为「超时不自动重试」。
- DeepSeek：M2-2 全程余额 1.76 → 0.76，共 ¥1.00（含试跑）；最终这套 ≤ ¥0.86。

## 5. 六项硬指标

| 指标 | 结果 |
| --- | --- |
| 无文字溢出 | 0（12 页逐页 DOM 实测） |
| 无形状遮挡文字 | 0 |
| 无文字互叠 | 0 |
| 单页码 | 0 处异常 |
| 唯一文本色 ≤3 | 3 种（`#fafafa` / `#a1a1aa` / `#7c7c89`，图片页已把 text-3 提升为 text-2） |
| 一次撤销 | 整稿 + 图片层只新增 1 个撤销节点（M2 e2e 断言 past 增量 = 1） |

其他约束：schemaVersion 2；零后端、无构建；14 个工具 + 7 个页动作契约不变。

## 6. 导出验证

- PNG：`exports/slide-1.png`，532 KB，Canvas 含背景图，无跨域污染。
- PPTX：`exports/ppter-8k-20261216-1151.pptx`，9.3 MB；`unzip -l` 确认 12 个 `ppt/slides/slide*.xml` 与 12 张 `ppt/media/image-*.jpeg`，图片随页面嵌入。
- 演示模式：`present-01.png` / `present-02.png`，页码 `2 / 12` 正常翻页。

## 7. 截图

- `00-outline.png`、`01-image-confirm.png`、`02-deck-overview.png`
- `page-01.png` … `page-12.png`
- `present-01.png`、`present-02.png`
- `kling-single-validation.png`、`kling-single-curl-16x9.png`
- `metrics.json`（逐页版式、图片位、对比度、计费、导出信息）
- `export-check.json`（PPTX / PNG / 演示模式复检）

## 8. 遗留问题

1. 单页重试只重排文字，不再触发图片生成；需要换图时要重新走整稿生成。
2. 判废是启发式检测（连通块 / 肤色 / 边缘密度 / 色相 / 高光），不是 OCR 或人脸模型；极端构图可能误判或漏判。
3. 蒙版已烘焙进背景位图，之后在编辑器里移动文字，蒙版不会跟随；改图需重新生成。
4. 本机沙箱访问可灵需经 HTTP 代理并关闭 HTTP/2（`--disable-http2`），否则长请求会被代理截断；正常网络无此限制。
5. 文案截断仍可能出现（如第 4 页标题以省略号收尾），属于既有版式/字号策略，不在图片层范围内。
6. 生成前耗时按 85 s/张静态估算，实际单张 60–97 s 波动。
