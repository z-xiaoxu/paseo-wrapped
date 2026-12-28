Paseo Wrapped 为 Paseo 提供单页使用回顾大屏，按「总览 / 资源消耗 / 模型与习惯 / 详细榜单」四个清晰分区，集中展示当前主机的核心模型与 Agent 分布、总 Token 消耗与缓存命中率、峰值并发、单日 Agent 工时、最忙时段、提问统计、使用习惯、高光会话、高频工作区、Skills 调用与扩展/MCP 工具调用。

## 工作方式

服务端以只读方式读取当前所选 Paseo Daemon 的本地数据库（`paseo.db`）与 Agent 元数据（`agents/`），聚合提问数、轮次时长、并发峰值、活跃天数、高光会话、工作区、Skills 调用（基于 `SKILL.md` 读取记录识别）以及扩展/MCP 工具调用（自动过滤通用内置文件、终端、搜索与调度工具）；同时读取该主机上已安装 Agent CLI 的本地会话日志，统计精确 Token 消耗、缓存命中率以及按日、按周、按月、按年的消耗趋势。

切换到「全部主机」视图时，插件会通过 Paseo SDK 读取所有在线已连接主机的会话与时间线数据，合并统计跨主机的提问数、工时、并发峰值、活跃天数、高光会话、工作区、Skills 与扩展/MCP 工具调用；对于通过 SSH 连接的远端主机，还会以只读方式拉取其 CLI Token 日志并按半小时分桶汇总，实现跨主机真实 Token 总量与趋势融合。

## 环境要求

无需额外账号、API Key 或外部依赖。支持运行 Paseo 0.21.0 及以上版本与 Node 22.5+（使用内置 `node:sqlite`）的 macOS、Linux、Windows 主机，客户端界面原生适配 Desktop、Web、iOS 与 Android。具体安装方式请参阅仓库 [README](https://github.com/z-xiaoxu/paseo-wrapped#readme)。

## 功能、数据访问与限制

- 在侧边栏新增 1 个入口（`Wrapped`）、1 个主页面以及 1 条 Command Center 全局命令（`打开 Paseo Wrapped 统计`）。
- 界面划分为四个语义清晰的功能分区，每个卡片锁定最直观的指标口径：
  1. **总览**：7 卡 Bento 海报区，包含主力模型与趋势图（有 Token 日志时按 Token 排序，否则按提问数）、峰值并发、单日最长 Agent 工时、最忙时段（24 小时提问分布）、累计提问数、最长单对话与 12 周提问活跃热力图。
  2. **资源消耗**：总 Token 消耗全景（缓存命中、新增输入、模型输出、思考输出与缓存命中率）搭配全宽趋势柱图，支持按日 / 按周 / 按月 / 按年切换。
  3. **模型与使用习惯**：模型 & Agent 深度榜（支持「模型 + Agent」与「按 Agent」切换）与使用习惯卡（当前连续使用、最长连续使用、活跃日均提问与周一至周日提问分布）。
  4. **详细榜单**：四个完全独立的榜单卡片——高光会话（点击直达原对话）、高频工作区、Skills 调用排行、扩展 / MCP 工具调用。每个榜单卡片均内置独立的 Top 5 / 10 / 20 / 50 / 100 切换，超过 10 条自动分页浏览。
- 支持 `本机` / `全部主机` 融合视图切换（存在多台在线主机时自动显示），支持 `7D`、`30D`、`全部` 与按自然月翻页（`YYYY-MM`），并可在高对比 Wrapped 撞色风与 Paseo 跟随主题之间切换。
- 通过 Paseo 插件持久化设置按主机保存你的配色、主机范围、时间范围、月份、Token 趋势粒度、模型视图与各卡片独立的 Top N 偏好。
- 桌面端与 Web 端支持通过本地 Canvas 导出纯净的 2x 高清 7 卡 Bento 海报 PNG。
- 仅读取 Daemon 本机文件：`<PASEO_HOME>/paseo.db`、`<PASEO_HOME>/agents/`，以及可选的本机 CLI Token 日志（`~/.gemini/antigravity-cli/brain/*/transcript.jsonl`、`~/.codex/sessions/`、`~/.codex/archived_sessions/`、`~/.pi/agent/sessions/`、`~/.claude/projects/`）。插件不发起外部网络请求，数据不会离开你的 Paseo 主机。
- 已知限制：在「全部主机」模式下，Paseo 会话与行为统计会跨所有在线主机合并，远端 CLI Token 日志融合支持通过 SSH 连接的主机（非 SSH 远端主机将自动降级并在卡片右上角标明已覆盖主机数）；PNG 海报导出仅支持桌面端与 Web 端。
