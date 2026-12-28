# Paseo Wrapped

A Bento-style usage retrospective plugin for [Paseo](https://paseo.sh) — covering your main model & agent mix, exact token consumption & cache hit rate, peak concurrent agents, daily agent hours, busiest hour, activity heatmap, top threads, workspaces, and tool calls.

![Paseo Wrapped screenshot](assets/screenshot-en.png)

## Features

- **7-Card Wrapped Bento Poster**: Main model & weekly/daily provider mix, peak concurrent agents, peak agent hours in one day, busiest hour (24h distribution), total prompts, longest thread, and 12-week activity heatmap.
- **Token Panorama & Daily Pulse**: Reads local CLI logs from Antigravity, Codex, Pi, and Claude Code for exact Cache Read / Input / Output / Reasoning totals, cache hit rate, and a 14-day daily token pulse.
- **Deep Insights (2×2)**:
  - **Models & Agents**: Every row shows Agent + Model with cache hit %, tokens, prompts, hours, and sessions, plus a `Model + Agent` / `By Agent` toggle.
  - **Coding Rhythm & Streaks**: Current streak, best streak, average prompts per active day, and Mon–Sun weekday chart.
  - **Top 5 Threads**: Click any thread to jump straight into that agent in Paseo.
  - **Top Workspaces & Tools**: Most active directories and most frequent tool calls.
- **Flexible Controls**: `Local` / `All Hosts`, `Tokens` / `Prompts` / `Hours`, `7D` / `30D` / `All` / `YYYY-MM`, Wrapped vibrant palette or Paseo system theme, automatic EN / zh-CN localization, persistent preferences, and clean 2x PNG poster export on Desktop/Web.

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
