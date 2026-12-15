# 配置与存储

## 1. 启动方式

项目使用 ES Module，必须通过 HTTP 打开：

```bash
node tools/serve.js
# http://127.0.0.1:5178/
```

原因：浏览器会拦截 `file://` 下的模块加载；直接双击 `work.html` 会白屏。`index.html` 是纯静态介绍页，可以直接双击浏览，但其中的「打开工作台」仍需要本地服务器。

## 2. 模型配置

### 2.1 界面配置

在页面中：

- 右下角输入框 →「模型选择」
- 右上角齿轮 → 模型设置

需要填写：

| 字段 | 说明 |
| --- | --- |
| `baseUrl` | OpenAI 兼容接口地址，例如 `https://api.deepseek.com/v1`，不要以 `/` 结尾 |
| `key` | API Key |
| `model` | 供应商支持的模型 ID |
| `webSearch` | 是否声明 `deepseek_web_search` 联网工具 |

配置保存在浏览器 `localStorage` 的 `ppter.ai.config`，不会上传。

### 2.2 `ppter.config.json`

项目根目录的 `ppter.config.json` 可作为本地配置模板：

```json
{
  "version": 1,
  "ai": {
    "mode": "api",
    "baseUrl": "https://api.deepseek.com/v1",
    "model": "deepseek-flash",
    "key": "",
    "webSearch": false
  },
  "models": [
    {
      "id": "m_deepseek_flash",
      "name": "DeepSeek-Flash（联网）",
      "vendor": "DeepSeek",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-flash",
      "key": "",
      "enabled": true,
      "webSearch": true,
      "builtin": false
    }
  ]
}
```

读取规则：

- 页面启动时尝试读取同目录 `ppter.config.json`。
- 浏览器里已有可用 API 配置时，不会覆盖。
- 配置中的 `key` 为空时，不会自动启用该模型。
- 也可以通过模型设置里的「读取本地配置 / 导入配置 / 导出配置」操作。

> `ppter.config.json` 包含密钥时不要提交到仓库或分享给他人。

### 2.3 联网搜索

- 仅 DeepSeek 官方 `deepseek-flash` 支持 `deepseek_web_search` 工具。
- 开启后模型可以自行决定搜索网页或图片，可能产生额外费用。
- 其他 OpenAI 兼容服务通常不支持该工具，保持 `webSearch: false` 即可。

## 3. 存储键

| 键 | 内容 | 清理方式 |
| --- | --- | --- |
| `ppter.deck.v1` | 幻灯片文档与当前页（键名不变，2.0 起载荷为 schema v2） | 新建/导入文档或清除站点数据 |
| `ppter.deck.v1.backup` | 首次从 1.0 存档迁移时的原文备份，只在不存在时写入 | 手动删除该键（一般无需清理） |
| `ppter.ai.config` | 当前 AI 配置 | 模型设置 → 清除 |
| `ppter.models` | 模型清单 | 模型设置 → 删除自定义模型 |
| `ppter.ai.chat.v1` | 对话记忆 | 「新对话」清空 |
| `ppter.ai.memory.v1` | 修改记忆 | 清除站点数据 |
| `ppter.prefs` | 界面偏好 | 设置页恢复默认 |

### 3.1 存档格式与兼容方向

- 保存与导出统一写入 **schema v2**（`schemaVersion: 2`），新增 `theme`、`outline`、页 `role/title/notes`、`meta`。
- 1.0 的本地存档与导出 JSON 会在打开时自动迁移，无需手动转换；迁移前原文写入 `ppter.deck.v1.backup`。
- 迁移是幂等的，元素、坐标、文本与未知字段零丢失。
- **旧 → 新必须兼容；新 → 旧不承诺**：用 1.0 打开 v2 存档仍能读到页面与元素，但会丢主题、大纲与备注元数据。
- M0 不改存储键、不引入 IndexedDB；存储迁移到 IndexedDB 属 M3（Q3）。

字段级说明见 [SCHEMA-V2.md](SCHEMA-V2.md)。

## 4. 输出与超时

| 项目 | 值 |
| --- | --- |
| DeepSeek 单次最大输出 | 8000 tokens |
| 其他模型单次最大输出 | 4000 tokens |
| 需求分析超时 | 45 秒 |
| 内容与版式超时 | 90 秒 |
| 方案评审超时 | 45 秒 |
| 方案修复超时 | 90 秒 |
| 问答超时 | 45 秒 |
| 总控决策超时 | 30 秒 |

## 5. Agent 限额

| 工具 | 最大尝试次数 |
| --- | --- |
| `intent` | 1 |
| `resolve` | 1 |
| `audit` | 1 |
| `restyle` | 2 |
| `content` | 2 |
| `assets` | 2 |
| `layout` | 2 |
| `plan` | 2 |
| `review` | 3 |
| `compile` | 4 |
| `validate` | 4 |
| `repair` | 3 |
| `answer` | 1 |
| `finish` | 2 |

单次任务最多 22 个动作；连续 3 轮状态没有变化会触发无进展保护。

## 6. 共享设计规范

定义在 `js/ai/design.js`，所有设计类 Agent 共用：

| 项目 | 默认值 |
| --- | --- |
| 画布 | 1280×720 |
| 网格 | 12 列 |
| 安全边距 | 64 |
| 列间距 | 24 |
| 字阶 | 64 / 40 / 24 / 16 / 12 |
| 最多元素 | 18 |
| 最多文本元素 | 12 |
| 装饰形状预算 | 4 |
| 色板 | 中性灰阶 |

代码校验阶段会检查元素数量、安全边距、装饰预算，并作为 warning 提示；不会因为设计提醒直接阻断应用。

## 7. 图片附件

- 图片在浏览器内转为 data URL，只保存在本地。
- 发送给模型的上下文只包含附件 ID、名称、宽高，不包含 base64。
- 方案使用 `src: "att_1"` 引用附件，编译时在本地解析为实际图片地址。
- 图片最终会写入幻灯片文档，因此大图片会增加 `localStorage` 占用。

## 8. 常见问题

### 页面白屏 / 模块加载失败

使用 `node tools/serve.js` 启动，不要直接双击 HTML。

### 模型没有响应

检查：

1. `baseUrl` 是否为 OpenAI 兼容地址。
2. `key` 是否有效。
3. `model` 是否为该服务真实支持的模型 ID。
4. 浏览器控制台是否有 401 / 403 / 404 / CORS 错误。

### 输出被截断

任务卡会提示达到最大输出 tokens。可以减少单页元素数量、缩短文本，或拆成两次修改。

### 想重新开始

- 「新对话」清空对话记忆。
- 模型设置 →「清除」清空 AI 配置。
- 浏览器站点数据 → 清除 `ppter.*` 可重置全部本地数据。
