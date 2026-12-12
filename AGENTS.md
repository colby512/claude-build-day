# Agent guide

## Team rules for Event Radar War Room (read first)

The product is the **Node/Express War Room app** (`server.js`, `lib/`, `public/`). The Python folders are starter reference only. Source of truth for the plan: the team's Google Doc "Event Radar War Room: project plan". This section mirrors it.

**Branch:** `claude/project-thread-0twyj1` is the team branch; `main` is kept identical to it. Branch off it, sync with `git fetch origin && git merge origin/claude/project-thread-0twyj1` (merge, never rebase or force-push shared branches), and send small PRs back into it.

**Who owns what.** Stay in your own files. If a task needs someone else's file, tell its owner instead of editing it.

| Person | Lane | Owns | Goal |
|---|---|---|---|
| Wesley | Gather agents | `GATHER` block and gather schemas (`submit_radar`, `submit_rivals`, `submit_allies`) in `lib/agents.js`, `lib/tavily.js`, `lib/firecrawl.js` | Scout, Rival Spy and Ally Finder each return 5-8 sourced local items per preset, in under 60 s |
| Colby | Debate and server | `runWarRoom`, `runAgentLoop`, Strategist/Skeptic/resolve prompts and schemas in `lib/agents.js`, `server.js`, `lib/budget.js` | A sharp Strategist vs Skeptic exchange that visibly changes the plan; stable event stream; clean errors |
| Person 3 | Testing, replays, demo | `lib/mock.js`, `replays/`, `README.md`, the pitch | A test log and saved replay per preset, a rehearsed 3-minute demo, a backup video |
| Annie | Frontend | `public/index.html`, `public/app.js`, `public/style.css` | Reads well on a projector: live query feed, debate bubbles, move card, receipts |

`lib/agents.js` is shared by Wesley and Colby: edit only your own block, commit small, pull before every push.

**Contracts:**
- The SSE event stream is the backend/frontend contract: `phase`, `agent_status`, `thought`, `tool`, `tool_result`, `findings`, `debate`, `move`, `saved`, `error`, `end`. Tell Annie before changing an event's shape, and Person 3 too (so `lib/mock.js` keeps matching).
- Use `npm run mock` for UI work. Save live runs for content tests. Mock runs save as `replays/mock-*.json` and never overwrite live replays.

**Spend:** default model is `claude-sonnet-5-5`; Opus is blocked unless `ALLOW_OPUS=1`. `lib/budget.js` caps daily spend only if `BUDGET_USD` is set (Colby's key uses `BUDGET_USD=50`; teammates' keys have no cap by default). A live run costs about $0.22. Keys: `ANTHROPIC_API_KEY` (or `CLAUDE_API_KEY`), `ANTHROPIC_WORKSPACE_ID` if the key isn't workspace-scoped, `TAVILY_API_KEY`. Never commit or print key values.

**Cut list if behind (drop in this order):** second debate round, receipt hover previews, per-agent timing, the third preset.

## Starter notes (from the Tavily hackathon starter)

This repo is a starter pack for building agents that use the web through Tavily.

## Web access for your coding agent

Use Tavily whenever a task needs live information:

- **Recent or changing information** (news, prices, releases, anything newer than your training data): search.
- **Documentation and code examples** (API docs, library usage): search, then read the page.
- **A specific URL**: extract it instead of guessing its contents.

How to reach Tavily, in order of preference:

1. Tavily MCP tools (`tavily_search`, `tavily_extract`, `tavily_map`, `tavily_crawl`, `tavily_research`) if your tool list has them. The server is configured in `.mcp.json`.
2. The `tvly` CLI, as described in the skills under `.agents/skills/`.

Start with the `tavily-search` skill.

## Building in this repo

- **Read `.agents/skills/tavily-sdk/SKILL.md` first** (and its `references/` files) whenever writing code that calls `tavily-python`, `@tavily/core`, or `langchain-tavily`.
- **Pick the right starting point:**
  - `quickstart/claude.py` — minimal tool-calling loop with the official `anthropic` SDK + `TavilyClient` (no agent framework). **Start here.** Best base for Claude apps, FastAPI routes, or bots. Needs only `ANTHROPIC_API_KEY` + `TAVILY_API_KEY`.
  - `langchain-deepagents/` — `create_deep_agent` + `langchain-tavily`, on Claude by default (`tavily_agent.ipynb` for interactive notebooks, `agent.py` for CLI/apps). Best base for multi-step planning and sub-agents.
  - `quickstart/agent.py` — the same loop with the standard `openai` SDK on Nebius Token Factory. Use only if the builder has a `NEBIUS_API_KEY`.
- **Default to Claude.** Do not pick a Nebius path unless `NEBIUS_API_KEY` is set in `.env`.
- **Claude setup:** uses `ANTHROPIC_API_KEY`; tested models are `claude-sonnet-5-5` (default) and `claude-opus-5-5`.
- **Nebius Token Factory setup (optional, `--provider nebius`):** always pass `base_url="https://api.tokenfactory.nebius.com/v1/"` explicitly to `OpenAI(...)` and `ChatNebius(...)` (`langchain-nebius` otherwise defaults to the legacy studio URL).
- **Tested Nebius tool-calling models:** `meta-models/muse-spark-open` (default), `reflection/beam` (fallback).
- **Environment & tooling:** Python is managed with `uv`. Run `uv sync` once, then `uv run <command>`. Secrets live in `.env` (see `.env.example`) — never commit or print their values.
- **Style:** keep examples short and hackable. One notebook or script should show one clear idea.
- **Build Day projects:** the ideas in `IDEAS.md` under "More ideas" and the demo questions in the scripts are illustrations only. Do not propose them as the builder's project. Ask which track and problem area they picked, then help them build that.
