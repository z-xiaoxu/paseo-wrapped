Paseo Wrapped 为 Paseo 提供单页使用回顾大屏，按「总览 / 资源消耗 / 模型与习惯 / 详细榜单」四个清晰分区，集中展示核心模型与 Agent 分布、总 Token 消耗与缓存命中率、峰值并发、单日 Agent 工时、最忙时段、提问统计、使用习惯、高光会话、高频工作区、Skills 读取与扩展/MCP 工具调用。

## 工作方式

在「本机」模式下，服务端仅以只读方式读取当前所选 Paseo Daemon 的本地文件：本地数据库（`paseo.db`）、以文件保存的 Agent 与工作区元数据（`agents/`、`projects/workspaces.v2.json`），以及本机已安装 Agent CLI 的本地会话日志（含 Codex 的 `.jsonl.zst` 压缩日志），聚合统计日志中的 Token 消耗、缓存命中率与按日/周/月/年趋势，不会触发任何远端访问。

仅当你主动切换到「全部主机」视图时，插件会合并在线已连接主机的活动与 Token 统计：对于通过 SSH 连接的远端主机，会在同一次 SSH 调用中执行固定 Node 脚本（使用 Paseo 主机目标与你的 `~/.ssh/config` 身份），以只读方式读取远端 `$PASEO_HOME/paseo.db`、Agent 与工作区元数据及 CLI Token 日志，在远端私有目录写入文件级增量缓存（`~/.cache/paseo-wrapped-token-cache-v4.json`，权限 `0600`），并将聚合结果传回当前主机展示；对于非 SSH 远端主机，则自动降级通过 Paseo SDK 分页拉取时间线。

## 环境要求

无需额外账号或 API Key。支持运行 Paseo 0.21.0 及以上版本与 Node 22.15+（使用内置 `node:sqlite` 与内置 Zstandard 解压支持 Codex `.jsonl.zst` 日志）的 macOS、Linux、Windows 主机，客户端界面原生适配 Desktop、Web、iOS 与 Android。读取 DSH 日志的主机需安装 `zstd` 命令。跨主机 SSH Token 融合需要本机可用 `ssh` 且远端主机具备 `node`。具体安装方式请参阅仓库 [README](https://github.com/z-xiaoxu/paseo-wrapped#readme)。

## 功能、数据访问与限制

- 在侧边栏新增 1 个入口（`Wrapped`）、1 个主页面以及 1 条 Command Center 全局命令（`打开 Paseo Wrapped 统计`）。
- 界面划分为四个语义清晰的功能分区，每个卡片锁定最直观的指标口径：
  1. **总览**：7 卡 Bento 海报区，包含主力模型与趋势图（所选主机全部具备 Token 日志时按 Token 排序，否则按提问数）、峰值并发、单日最长 Agent 工时、最忙时段（24 小时提问分布）、累计提问数、最长单对话与 所选日期范围的提问活跃热力图。
  2. **资源消耗**：总 Token 消耗全景（缓存命中、新增输入、模型输出、思考输出与缓存命中率）搭配全宽趋势柱图，支持按日 / 按周 / 按月 / 按年切换。
  3. **模型与使用习惯**：模型 & Agent 深度榜（支持「模型 + Agent」与「按 Agent」切换）与使用习惯卡（当前连续使用、最长连续使用、活跃日均提问与周一至周日提问分布）。
  4. **详细榜单**：四个完全独立的榜单卡片——高光会话（显示当前工作区名称，点击直达原对话）、高频工作区、Skills 调用排行、扩展 / MCP 工具调用。所有榜单卡片默认按每页 5 条自动分页浏览。
- 支持 `本机` / `全部主机` 融合视图切换（存在多台在线主机时自动显示），支持 `1D`（今天）、`7D`、`30D`、`全部`、`自定义` 和按自然月翻页（`YYYY-MM`），并可在高对比 Wrapped 撞色风与 Paseo 跟随主题之间切换。
- 按客户端的本地日期统计。自定义范围包含开始和结束两天，可选同一天。趋势图只汇总所选日期内的数据，跨午夜的工时按天拆分。
- 通过 Paseo 插件持久化设置按主机保存你的配色、主机范围、时间范围、月份、Token 趋势粒度与模型视图偏好。
- 桌面端与 Web 端支持通过本地 Canvas 导出纯净的 2x 高清 7 卡 Bento 海报 PNG。
- 数据访问：读取 `<PASEO_HOME>/paseo.db`、`<PASEO_HOME>/agents/`、`<PASEO_HOME>/projects/workspaces.v2.json`，以及可选的 CLI Token 日志（`~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript{,_full}.jsonl`、`~/.dsh/sessions/`、`~/.codex/sessions/`、`~/.codex/archived_sessions/`、`~/.pi/agent/sessions/`、`~/.claude/projects/`）。本机在 `~/.cache/paseo-wrapped-token-cache-v4.json`（及使用「全部主机」时的 `~/.cache/paseo-wrapped-remote-cache-v4.json`）、SSH 远端在 `~/.cache/paseo-wrapped-token-cache-v4.json` 保存私有增量缓存（权限 `0600`）。在「全部主机」模式下，已连接主机的聚合统计会传输到当前所选 Paseo 主机展示。插件不调用任何第三方外部 API。
- 文件缓存保留去重需要的标识、用量、时间、模型和识别出的技能名。Codex 逐请求去重，计入上下文压缩消耗。旧日志按累计值的变化计算，扣除继承的历史记录。
- Skill 只统计与 Paseo 关联的成功读取。缺少时间线的会话由关联的 CLI 日志补齐。动态拼接路径的命令可能漏计，读取次数也不能证明模型实际采用了多少次技能指令。
- 已知限制：CLI Token 日志统计当前用户目录下的全部 CLI 用量，不限于 Paseo 启动的会话；跨主机 Token 融合支持通过本机 SSH 配置可达的 SSH 主机（非 SSH 远端主机将自动降级并在卡片右上角标明已覆盖主机数）；远端时间线拉取存在单主机分页上限以保证响应速度；PNG 海报导出仅支持桌面端与 Web 端。
