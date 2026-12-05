# 摸鱼仙途 · 项目结构

| 目录 | 职责 |
| --- | --- |
| `apps/vscode/extension/src` | 注册左侧 WebviewView、组装会话、管理模型设置与密钥。 |
| `apps/vscode/webview/src` | React、Tailwind CSS、Zustand。大厅、开局、连续正文、角色见闻、存档与 AI 设置。 |
| `apps/vscode/protocol` | Webview 请求及 Zod 校验、可见状态的返回格式。 |
| `packages/core/src/engine` | 开局、回合推进、恢复、按版本提交。 |
| `packages/core/src/state`、`rules`、`memory` | 状态定义与回合校验，人物和故事记录，按场景检索长期记忆。 |
| `packages/narrative/src/prompts`、`context`、`generator` | 写作任务、场景及近期正文编译、流式正文和回合 JSON 解析。 |
| `packages/ai/src/providers`、`streaming` | 统一 Provider、OpenAI 兼容接口、模拟 Provider、SSE、取消和用量。 |
| `packages/storage/src` | 独立 JSON 存档、跨窗口互斥、原子替换及损坏识别。 |
| `packages/world-xianxia/src/openings`、`lore` | 出身、开篇及初始矛盾、青岚世界与重要人物档案。 |
| `tests/unit`、`scenarios`、`integration`、`fixtures`、`playtest` | 测试和试玩验收。 |

核心引擎以 `Narrator`、`SaveStore` 和 `WorldDefinition` 接口组装，不依赖 VS Code。Webview 只接收玩家可见的数据。模型和原始存档都由 Extension Host 访问。

当主角行动时，模型先输出可流式阅读的正文，随后输出分隔行和结构化回合提案。只有提案通过结构及一致性校验，并完成存档的原子替换后，草稿才成为正式历史。已确认的事实键不能改写。更深层的语义矛盾依赖模型遵守上下文，仍应在真人试玩中检查。

人物档案、经历、关系、故事线和伏笔的变更都随回合写入。加载时重放变更并核对当前状态。叙事上下文按场景、行动和关联标识选取记忆，按回合区间压缩较旧的正文。后台故事线可以随人物动机继续发展，玩家只会看到主角有机会知道的进展。
