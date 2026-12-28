Paseo Wrapped 为 Paseo 提供单页 Bento 风格使用回顾大屏，集中展示你的主力模型与 Agent 分布、Token 消耗与缓存命中率、峰值并发、单日 Agent 工时、最忙时段、提问统计、高光会话、高频工作区与工具调用。

## 工作方式

服务端以只读方式读取当前 Daemon 的本地数据库（`paseo.db`）与 Agent 元数据（`agents/`），聚合提问数、轮次时长、并发峰值、活跃天数、高光会话、工作区与工具调用；同时读取本机已安装 Agent CLI 的本地会话日志，统计精确 Token 消耗、缓存命中率与每日趋势。

切换到「全部主机」视图时，插件会通过 Paseo SDK 读取在线已连接主机的会话与时间线数据，合并计算跨主机的提问数、工时、并发与高光会话。

## 环境要求

无需额外账号、API Key 或外部依赖。支持运行 Paseo 0.21.0 及以上版本与 Node 22.5+（使用内置 `node:sqlite`）的 macOS、Linux、Windows 主机，客户端界面原生适配 Desktop、Web、iOS 与 Android。具体安装方式请参阅仓库 [README](https://github.com/z-xiaoxu/paseo-wrapped#readme)。

## 功能、数据访问与限制

- 在侧边栏新增 1 个入口（`Wrapped`）、1 个主页面以及 1 条 Command Center 全局命令（`打开 Paseo Wrapped 统计`）。
- 支持 `Tokens`、`提问数`、`工时` 三种权重口径切换，支持 `7D`、`30D`、`全部` 与按自然月翻页（`YYYY-MM`），并可在高对比 Wrapped 撞色风与 Paseo 跟随主题之间切换。
- 提供 Token 消耗全景卡（Cache Read、新增输入、输出、思考输出、缓存命中率与每日趋势柱图）以及 2×2 深度洞察区：模型 + Agent / 按 Agent 深度榜、连续活跃天数与周一至周日分布、可一键直达原对话的高光会话 Top 5、高频工作区与工具调用统计。
- 通过 Paseo 插件持久化设置保存你的配色、口径、主机范围、时间范围与榜单视图偏好。
- 桌面端与 Web 端支持通过本地 Canvas 导出纯净的 2x 高清 7 卡 Bento 海报 PNG。
- 仅读取 Daemon 本机文件：`<PASEO_HOME>/paseo.db`、`<PASEO_HOME>/agents/`，以及可选的本机 CLI Token 日志（`~/.gemini/antigravity-cli/brain/*/transcript.jsonl`、`~/.codex/sessions/`、`~/.codex/archived_sessions/`、`~/.pi/agent/sessions/`、`~/.claude/projects/`）。插件不发起外部网络请求，数据不会离开你的 Paseo 主机。
- 已知限制：在「全部主机」模式下，提问数、工时、并发与会话统计会跨在线主机合并，而本机 CLI Token 日志仅统计当前选定主机；PNG 海报导出仅支持桌面端与 Web 端。
