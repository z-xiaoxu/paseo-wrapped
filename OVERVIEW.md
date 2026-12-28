Paseo Wrapped adds a single-screen usage retrospective to Paseo, displaying your main model, provider mix, token consumption, cache hit rate, peak concurrency, daily agent hours, busiest hour, prompt counts, top threads, workspaces, and tool calls in a Bento layout.

## How it works

The server side reads the daemon's local SQLite database (`paseo.db`) and agent metadata files (`agents/`) in read-only mode to aggregate prompt counts, turn intervals, concurrency peaks, active days, top threads, projects, and tool calls. It also reads local session logs from installed coding-agent CLIs on the daemon host to report token totals, cache hit rates, and daily token trends.

When you select the All Hosts view, the plugin queries online connected hosts through the Paseo SDK to merge prompts, agent hours, concurrency, and top threads across hosts.

## Setup

No accounts, API keys, or external tools are required. Install the plugin on each Paseo daemon you want to inspect. It runs on macOS, Linux, and Windows daemons running Paseo 0.21.0 or later with Node 22.5+ (using Node's built-in `node:sqlite`), and renders natively on Desktop, Web, iOS, and Android. See the repository [README](https://github.com/z-xiaoxu/paseo-wrapped#readme) for installation details.

## Capabilities, data access, and limitations

- Adds one sidebar entry (`Wrapped`), one full-page screen, and one global Command Center entry (`Open Paseo Wrapped`).
- Switches between three metric weights (`Tokens`, `Prompts`, and `Hours`), four time scopes (`7D`, `30D`, `All`, and monthly stepping `YYYY-MM`), and two visual styles (high-contrast Wrapped palette or Paseo system theme).
- Displays a Token Usage panorama (Cache Read, Input, Output, Reasoning, cache hit rate, and 14-day daily pulse) and a 2x2 Deep Insights section covering Model + Agent and By Agent breakdowns, coding streaks and weekday rhythm, Top 5 clickable threads that open directly in Paseo, and top workspaces and tool calls.
- Persists your selected theme, metric, host scope, range, and breakdown mode per host using Paseo plugin settings (`<PASEO_HOME>/plugin-settings/`).
- Exports a clean 2x PNG poster of the top 7-card Bento grid on Desktop and Web using local canvas rendering.
- Reads only local files on the daemon host: `<PASEO_HOME>/paseo.db`, `<PASEO_HOME>/agents/`, and optional local CLI token logs under `~/.gemini/antigravity-cli/brain/*/transcript.jsonl`, `~/.codex/sessions/`, `~/.codex/archived_sessions/`, `~/.pi/agent/sessions/`, and `~/.claude/projects/`. No external network requests are made and no data leaves your Paseo daemons.
- Limitations: in All Hosts mode, Paseo activity (prompts, hours, concurrency, threads) merges across online connected hosts, while local CLI token logs are read from the currently selected host only. PNG export is available on Desktop and Web clients.
