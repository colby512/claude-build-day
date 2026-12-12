# Event Radar War Room

> **Team note (Token Maxxers): `claude/project-thread-0twyj1` is the team branch and the single source of truth.** `main` is kept identical to it.
> To pick it up without losing your local work, on your own branch run:
>
> ```bash
> git fetch origin && git merge origin/claude/project-thread-0twyj1
> ```
>
> Then keep working in the files you own and send small PRs into `claude/project-thread-0twyj1`:
>
> | Area | Owner | Files |
> |---|---|---|
> | Debate + server | Colby | `server.js`, debate/ship parts of `lib/agents.js`, `lib/budget.js` |
> | Gather agents + Tavily | Wesley | `lib/tavily.js`, `lib/firecrawl.js`, gather agents in `lib/agents.js` |
> | Frontend | Annie | `public/` |
> | Testing + replays | Person 3 | `replays/`, `lib/mock.js` |
>
> `lib/agents.js` is shared: keep edits to your own section so merges stay clean. The old Python `warroom/` scaffold is gone; the Node app is the product.

A multi-agent "war room" for Main Street businesses, built on **Claude** + **Tavily**.
Type in a business ("craft cocktail bar on Rainey St") and watch the agents work live:

1. **Gather** (three agents in parallel, each running its own Claude tool loop over live Tavily calls)
   - 📡 **Scout**: events, road closures and weather for the next ~10 days
   - 🕵️ **Rival Spy**: 5–8 nearby competitors (prices, hours, promos, review themes) and the gaps nobody fills
   - 🤝 **Ally Finder**: non-competing neighbors who share your customers, as partnership candidates
2. **Debate**: the **Strategist** proposes one move, the **Skeptic** attacks it (and fact-checks with its own Tavily searches), and they land on a stronger `Resolved: …` plan.
3. **Ship**: one **"The move"** card with first steps, risks handled and receipts.

Every claim links to the page Tavily returned it from. Receipts are green when the URL was actually seen in a Tavily result during this run.

## How Tavily is used

| Tavily endpoint | Who calls it | Why |
|---|---|---|
| `search` (with `topic: news` and `time_range` for recency) | Scout, Rival Spy, Ally Finder, Skeptic | Live local discovery and fact-checks |
| `extract` | Gather agents | Pull real prices, hours and dates from menus, listings and review pages |
| `crawl` | Gather agents | Walk a competitor's or district's site for specials and calendar pages |

Claude decides which Tavily calls to make (tool use), and every call and its sources stream to the UI. A live counter in the header shows Tavily calls and sources read.

## Run it

Requires Node 18+.

```bash
npm install
cp .env.example .env     # then put your ANTHROPIC_API_KEY and TAVILY_API_KEY in .env
npm start                # http://localhost:3000
```

Click a demo preset (Rainey St bar, Mueller Tex-Mex, SoCo vintage) or type your own.

- `npm run mock` runs with fake Claude and fake Tavily (no keys, obvious `[MOCK]` data), for UI work.
- Each successful live run is saved to `replays/`. Use **Replay a saved run** in the UI to play it back at 3× speed. That is the safety net if the venue Wi-Fi dies during the demo.
- Model defaults to `claude-sonnet-5-5`; set `CLAUDE_MODEL` in `.env` to change it. `lib/budget.js` tracks spend and, if you set `BUDGET_USD` (e.g. 50 for a capped key), stops calls once the day reaches it; unset means no cap. Opus is blocked unless `ALLOW_OPUS=1`. A live run costs about $0.25. Server-side refusal fallbacks are on; set `DISABLE_FALLBACKS=1` to turn them off.

## Files

- `server.js`: Express server, SSE streaming (`/api/run`), replay recording and playback
- `lib/agents.js`: agent prompts, schemas, the Claude tool loop, and the gather → debate → ship pipeline
- `lib/tavily.js`: Tavily search / extract / crawl / map client
- `lib/mock.js`: fake Claude + Tavily for `npm run mock`
- `public/`: the War Room UI (plain HTML/CSS/JS)

## Also in this repo

The Python folders (`quickstart/`, `langchain-deepagents/`, `.agents/`) come from the [Tavily hackathon starter](https://github.com/lakshyaag-tavily/tavily-hackathon-starter) at commit `4ba2f8a` (MIT, see [LICENSE](LICENSE)). They are reference examples, not part of the War Room app.
