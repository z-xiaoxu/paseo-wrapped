Paseo Wrapped adds a single-screen usage retrospective to Paseo, displaying your main model, provider mix, token consumption, cache hit rate, peak concurrency, daily agent hours, busiest hour, prompt counts, usage habits, top threads, workspaces, detected skill reads, and MCP/extension tool calls in a four-zone layout.

## How it works

In **Local** mode, the server reads only local files on the selected Paseo daemon: the SQLite database (`paseo.db`) and agent metadata files (`agents/`) in read-only mode, plus local session logs from installed coding-agent CLIs on that host (including Zstandard-compressed `.jsonl.zst` Codex logs) to report token totals, cache hit rates, and daily, weekly, monthly, and yearly token trends.

Only when you explicitly select **All Hosts**, the plugin merges activity and token usage across online connected hosts. For SSH-connected Paseo daemons, a single SSH invocation runs a fixed Node script (using the Paseo host target and your local `~/.ssh/config` identity) that reads `$PASEO_HOME/paseo.db` and `agents/` in read-only mode alongside CLI token logs, stores a private per-file token cache (`~/.cache/paseo-wrapped-token-cache-v4.json`, mode `0600`) on the remote host, and returns aggregated 30-minute token buckets and activity to the active daemon. For non-SSH connected hosts, it automatically falls back to querying timelines through the Paseo SDK.

## Setup

No accounts or API keys are required. It runs on macOS, Linux, and Windows daemons running Paseo 0.21.0 or later with Node 22.15+ (for built-in `node:sqlite` and Zstandard decompression of `.jsonl.zst` Codex logs), and renders natively on Desktop, Web, iOS, and Android. Reading DSH sessions requires the system `zstd` executable on the same host. Multi-host remote token merging requires local `ssh` and remote `node` on SSH-connected hosts. See the repository [README](https://github.com/z-xiaoxu/paseo-wrapped#readme) for installation details.

## Capabilities, data access, and limitations

- Adds one sidebar entry (`Wrapped`), one full-page screen, and one global Command Center entry (`Open Paseo Wrapped`).
- Organizes metrics into four zones with clear, fixed units per card:
  1. **Overview**: 7-card Bento poster covering main model and weekly/daily provider mix (ranked by tokens when all included hosts have token logs, otherwise prompts), peak concurrent agents, peak agent hours in one day, busiest hour (24h prompt distribution), total prompts, longest thread, and 12-week prompt activity heatmap.
  2. **Resource Consumption**: Total token usage panorama (Cache Read, Input, Output, Reasoning, and cache hit rate) paired with a full-width trend chart supporting Day, Week, Month, and Year granularities.
  3. **Models & Usage Habits**: `Model + Agent` and `By Agent` leaderboard alongside current streak, best streak, average prompts per active day, and Mon–Sun prompt rhythm.
  4. **Details**: Four independent cards for Top Threads (clickable to jump directly into the agent in Paseo), Top Workspaces, Skills Used, and MCP & Extension Tools. Every leaderboard card paginates automatically at 5 items per page.
- Supports `Local` / `All Hosts` scope switching (when multiple online hosts are connected), calendar-aligned `7D`, `30D`, `All`, and monthly stepping (`YYYY-MM`), plus a toggle between the high-contrast Wrapped palette and the Paseo system theme.
- Persists your selected theme, host scope, time range, monthly cursor, token trend granularity, and model breakdown mode per host using Paseo plugin settings (`<PASEO_HOME>/plugin-settings/`).
- Exports a clean 2x PNG poster of the top 7-card Bento grid on Desktop and Web using local canvas rendering.
- Data access: reads `<PASEO_HOME>/paseo.db`, `<PASEO_HOME>/agents/`, and optional CLI token logs under `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript{,_full}.jsonl`, `~/.dsh/sessions/`, `~/.codex/sessions/`, `~/.codex/archived_sessions/`, `~/.pi/agent/sessions/`, and `~/.claude/projects/`. Stores private incremental caches (`0600`) at `~/.cache/paseo-wrapped-token-cache-v4.json` and, when All Hosts is used, `~/.cache/paseo-wrapped-remote-cache-v3.json` locally and `~/.cache/paseo-wrapped-token-cache-v4.json` on SSH-connected remote hosts. In All Hosts mode, aggregated statistics from connected hosts are transferred to the active Paseo host for display. No third-party external APIs are called.
- The per-file cache contains IDs, usage counts, timestamps, models, and detected skill names. The scanner deduplicates Codex requests and counts context compaction. For older logs it uses cumulative changes and excludes inherited snapshots.
- Skill counts include completed reads associated with Paseo. Linked CLI records recover sessions without timeline entries. Reading a skill does not establish whether the model applied it, and shell commands with dynamic paths can escape detection.
- Limitations: CLI token logs reflect all local CLI usage under the user's home directory, not exclusively Paseo-launched sessions. Remote CLI token merging applies to SSH-connected hosts reachable via your local SSH config (non-SSH hosts fall back gracefully and display covered host counts). Remote timeline pagination is bounded per host for responsiveness. PNG poster export is available on Desktop and Web clients.
