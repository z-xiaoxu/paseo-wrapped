# Paseo Wrapped

A Bento-style usage retrospective plugin for [Paseo](https://paseo.sh) — covering your main model & agent mix, exact token consumption & cache hit rate, peak concurrent agents, daily agent hours, busiest hour, activity heatmap, usage habits, top threads, workspaces, skills used, and MCP/extension tool calls.

![Paseo Wrapped screenshot](assets/screenshot-en.png)

## Features

- **Zone 1 · Overview (7-Card Wrapped Bento Poster)**: Main model & weekly/daily provider mix, peak concurrent agents, peak agent hours in one day, busiest hour (24h prompt distribution), total prompts, longest thread, and 12-week activity heatmap.
- **Zone 2 · Resource Consumption (Token Panorama & Trends)**: Reads local CLI logs from Antigravity, Codex, Pi, and Claude Code (and SSH-connected remote daemons in `All Hosts` mode) for exact Cache Read / Input / Output / Reasoning totals, cache hit rate, and a full-width trend chart supporting **Day / Week / Month / Year** granularities.
- **Zone 3 · Models & Usage Habits**:
  - **Models & Agents**: Every row shows Agent + Model with cache hit %, tokens, prompts, hours, and sessions, plus a `Model + Agent` / `By Agent` toggle.
  - **Usage Habits**: Current streak, best streak, average prompts per active day, and Mon–Sun prompt chart.
- **Zone 4 · Independent Detail Leaderboards**:
  - **Top Threads**: Click any thread to jump straight into that agent in Paseo.
  - **Top Workspaces**: Most active working directories by prompt count.
  - **Skills Used**: Custom skills detected from `SKILL.md` reads.
  - **MCP & Extension Tools**: Third-party MCP and extension tool calls with generic built-in tools filtered out.
  - Every list card includes its own independent **Top 5 / 10 / 20 / 50 / 100** selector and automatic 10-per-page pagination.
- **Clean Controls & Persistence**: `Local` / `All Hosts` multi-host fusion (merges online connected hosts), `7D` / `30D` / `All` / `YYYY-MM`, Wrapped vibrant palette or Paseo system theme, automatic EN / zh-CN localization, per-host persistent preferences, and clean 2x PNG poster export on Desktop/Web.

## Installation

Install directly from GitHub:

```bash
paseo plugin add git:z-xiaoxu/paseo-wrapped
```

Once approved in the Paseo plugin registry:

```bash
paseo plugin add z-xiaoxu/paseo-wrapped
```

## Development

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/paseo-wrapped
paseo plugin reload paseo-wrapped
```

## License

MIT
