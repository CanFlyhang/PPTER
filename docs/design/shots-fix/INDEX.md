# M1 复评返工 · 截图（第 2 轮）

- 对应复评：`/workspace/PPTER2-M1-设计复评报告.md`（该文件在本机未找到，按消息中列出的 4 个必须项 + 6 个打磨项执行）
- 环境：1280 × 800，Chrome headless，本地 `tools/serve.js 5178`
- 截图目录：`shots-fix/`；样式目录：`styles/`（含 `MANIFEST.txt`）；样式 diff：`styles-diff.patch`
- 数据均为页面内构造/模拟，非真实模型调用

## 必须项

| 文件 | 复评项 | 页面状态 / 操作路径 | 复评关注点 |
| --- | --- | --- | --- |
| `F03-deck-failed-reason.png` | 必须项 4（P1-2 对比度）/ N-8 | 12 页中第 5 页失败 | 失败原因 `--danger-strong: #b91c1c`；占位卡在网格第 5 格，与左栏占位同序；卡内显示「第 5 页 · 失败」、页码 05、角色徽章与标题，原因条与「重试」收在缩略图内，不遮挡文字 |
| `F05-task-progress-summary.png` | 必须项 2（P1-3 当前页可见 + 分段） | 整稿生成中：3 页完成、第 4 页生成中 | 汇总条「已完成 3 / 12 · 失败 0 · 进行中 1」；进度条按 12 页分成 12 段，完成绿、进行中深灰、失败红；当前页「第 4/12 页 · 生成中」与汇总条同屏 |
| `F11-task-current-page-visible.png` | 必须项 2（长任务可见性） | 12 页任务生成到第 9 页，会话滚动到底 | 当前页头 `position: sticky` 吸附在会话区顶部，「第 9/12 页 · 数据 · 生成中」始终可见，步骤流在其下方滚动 |
| `F06-theme-panel-fit.png` / `F10-theme-card-variants.png` | 必须项 3（P1-5 Aa / 圆角随主题变化） | 点击「主题」 | 8 张卡的 `Aa` 按主题 `typeScale.title` 缩放（12–18px）、按主题 `fontFamily` 换字体；圆角块尺寸随 `radius` 变化（10–24px）；色块与装饰点也按主题区分 |
| `styles/` + `styles-diff.patch` + `styles/MANIFEST.txt` | 必须项 1（样式过期） | — | 六个样式文件为当前工作区版本：`tokens.css` 2343B / `--text-3:#71717a` / `--text-4:#8b8b94` / `--success:#15803d` / 含 `--fs-*`；`deck.css` 23834B；附 sha256 与相对 `d053661` 的 patch |

## 同批打磨项

| 文件 | 复评项 | 页面状态 / 操作路径 | 复评关注点 |
| --- | --- | --- | --- |
| `F09-failed-thumb-left-rail.png` | P1-8 左栏失败页标识 | 第 5 页失败后的左栏 | 第 5 位出现虚线红框占位「第 5 页失败」，不可点击、不占用真实页索引，重试成功后自动消失 |
| `F03-deck-failed-reason.png` | 失败卡行高 | Deck 视图失败卡与同排普通卡 | 失败信息改为卡内绝对定位覆盖层，失败卡与普通卡等高（差 ≤2px），不再撑高整行 |
| `F07-confirm-append.png` / `F08-confirm-replace.png` | 确认条标题余量 | 大纲 12 页，切换追加 / 替换 | 标题右侧留 8px 余量、行高 1.45，不再贴边；追加与替换文案完整 |
| `F04-outline-header-points-title.png` | 字数计数位置与配色 | 大纲面板第 3 张卡编辑中（56 字标题） | `n/60` 绝对定位在标题框内右下角，超 54 字变 `#b91c1c`；5 条要点完整、无半行裁切 |
| `F02-delete-undo.png` | 撤销可点性 | 整套视图删除第 3 页 | 底部「撤销」按钮 24px 高、1px 描边、内边距 8px，可点击并有 hover / focus 环 |
| `F10-theme-card-variants.png` | 主题选中勾压边框 | 主题面板，选中「科技深色」 | 选中勾移到卡片内右下角，16px 白描边环，不再压住卡片边框与主题名 |

## 发布前必修项

| 文件 | 复评项 | 页面状态 / 操作路径 | 复评关注点 |
| --- | --- | --- | --- |
| `F03-deck-failed-reason.png` / `F09-failed-thumb-left-rail.png` | N-8 失败占位卡标识与排序 | 第 5 页失败后的整套视图与左栏 | 网格占位卡补「第 5 页 · 失败」与页码 05、角色徽章、标题；网格按大纲顺序插到第 5 格，与左栏占位位置一致；原因条与重试按钮收进缩略图区域，不再压住文字 |

## 本轮样式关键变化

- `--danger-strong: #b91c1c` 用于失败原因、左栏失败占位、字数警示、重试边框。
- `.pipe-summary-bar` 改分段容器 + `.pipe-seg.is-running/is-done/is-failed/is-skipped`。
- `.pipe-page` 去掉 `overflow: hidden`；`.pipe-page.on .pipe-page-head` 改为 `position: sticky; top: 0`。
- `.deck-fail` 覆盖层（绝对定位），`.deck-reason` 11px `#b91c1c` 省略号，`.deck-retry` 24px。
- `.thumb-item.is-failed` 虚线红框 + `pointer-events: none`。
- `.theme-on-badge` 卡内右下 16px；`.theme-aa/.theme-radius` 尺寸按主题内联。
- `.outline-title-count` 绝对定位右下；`.outline-card-title` 右侧预留 42px。
