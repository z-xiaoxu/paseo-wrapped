Paseo Wrapped adds a single-screen usage retrospective to Paseo, displaying your main model, provider mix, token consumption, cache hit rate, peak concurrency, daily agent hours, busiest hour, prompt counts, usage habits, top threads, workspaces, skills used, and MCP/extension tool calls in a four-zone layout.

## How it works

The server side reads the selected Paseo daemon's local SQLite database (`paseo.db`) and agent metadata files (`agents/`) in read-only mode to aggregate prompt counts, turn intervals, concurrency peaks, active days, top threads, workspaces, skills (detected from `SKILL.md` reads), and MCP/extension tool calls (with generic built-in file, shell, web, and harness tools filtered out). It also reads local session logs from installed coding-agent CLIs on that daemon host to report token totals, cache hit rates, and daily, weekly, monthly, and yearly token trends.

When you select **All Hosts**, the plugin queries online connected hosts through the Paseo SDK to merge prompts, agent hours, peak concurrency, active days, top threads, workspaces, skills, and MCP/extension tool calls across hosts. For SSH-connected Paseo daemons, it also reads their CLI token logs in read-only mode over SSH so token totals, cache hit rates, and trends merge across hosts.

## Setup

No accounts, API keys, or external tools are required. Install the plugin on each Paseo daemon you want to inspect. It runs on macOS, Linux, and Windows daemons running Paseo 0.21.0 or later with Node 22.5+ (using Node's built-in `node:sqlite`), and renders natively on Desktop, Web, iOS, and Android. See the repository [README](https://github.com/z-xiaoxu/paseo-wrapped#readme) for installation details.

## Capabilities, data access, and limitations

- Adds one sidebar entry (`Wrapped`), one full-page screen, and one global Command Center entry (`Open Paseo Wrapped`).
- Organizes metrics into four zones with clear, fixed units per card:
  1. **Overview**: 7-card Bento poster covering main model and weekly/daily provider mix (ranked by tokens when available, otherwise prompts), peak concurrent agents, peak agent hours in one day, busiest hour (24h prompt distribution), total prompts, longest thread, and 12-week prompt activity heatmap.
  2. **Resource Consumption**: Total token usage panorama (Cache Read, Input, Output, Reasoning, and cache hit rate) paired with a full-width trend chart supporting Day, Week, Month, and Year granularities.
  3. **Models & Usage Habits**: `Model + Agent` and `By Agent` leaderboard alongside current streak, best streak, average prompts per active day, and Mon–Sun prompt rhythm.
  4. **Details**: Four independent cards for Top Threads (clickable to jump directly into the agent in Paseo), Top Workspaces, Skills Used, and MCP & Extension Tools. Every list card has its own Top 5 / 10 / 20 / 50 / 100 selector and automatic 10-per-page pagination.
- Supports `Local` / `All Hosts` scope switching (when multiple online hosts are connected), `7D`, `30D`, `All`, and monthly stepping (`YYYY-MM`), plus a toggle between the high-contrast Wrapped palette and the Paseo system theme.
- Persists your selected theme, host scope, time range, monthly cursor, token trend granularity, model breakdown mode, and per-card Top N limits per host using Paseo plugin settings (`<PASEO_HOME>/plugin-settings/`).
- Exports a clean 2x PNG poster of the top 7-card Bento grid on Desktop and Web using local canvas rendering.
- Reads only local files on the daemon host: `<PASEO_HOME>/paseo.db`, `<PASEO_HOME>/agents/`, and optional local CLI token logs under `~/.gemini/antigravity-cli/brain/*/transcript.jsonl`, `~/.codex/sessions/`, `~/.codex/archived_sessions/`, `~/.pi/agent/sessions/`, and `~/.claude/projects/`. No external network requests are made and no data leaves your Paseo daemons.
- Limitations: in All Hosts mode, Paseo activity merges across all online connected hosts, while remote CLI token log merging is supported for SSH-connected daemons (non-SSH remote hosts fall back gracefully and the token header displays the covered host count). PNG poster export is available on Desktop and Web clients.
