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

## Submission writeup

*Paste-ready for the Claude build day (Austin) submission form. Each heading below maps to a form field.*

**Project:** Event Radar War Room
**Team:** Token Maxxers
**Track:** Main Street
**Repo:** https://github.com/colby512/claude-build-day

### One-liner

A war room of Claude agents that researches a local business's neighborhood live with Tavily, argues about what to do, and hands the owner one concrete move for this week, with a source link for every claim.

### The problem

Owners of small bars, restaurants and shops decide on happy hours, specials and events by gut feel. The information they need is scattered across event calendars, road-closure notices, weather forecasts, competitors' menus and review sites, and nobody on a Main Street payroll has hours to go through it every week. Generic AI advice doesn't help either, because it isn't grounded in what is actually happening on their block right now.

### What it does

Type in a business, for example "craft cocktail bar on Rainey St, Austin", and watch the agents work live in the browser:

1. **Gather.** Three research agents run in parallel on live Tavily data:
   - **Scout** finds events, road closures and weather for the next ~10 days. It runs a fixed set of seed searches, then Claude reads the results, optionally extracts a few pages, and files the radar.
   - **Rival Spy** profiles 5 to 8 nearby competitors (prices, hours, promos, review themes) and the gaps nobody fills. It reads menu images with Claude vision when prices only exist in a photo.
   - **Ally Finder** finds non-competing neighbors who share the same customers, as partnership candidates. Same pattern as Scout: seed searches by partner category, one Claude extract round, then a competitor filter.
2. **Debate.** The **Strategist** proposes one move. The **Skeptic** attacks it and fact-checks with its own Tavily searches. The Strategist then resolves the objections into a stronger plan.
3. **Ship.** One **"The move"** card: the play, the partner, the timing, first steps, risks handled, and receipts. A receipt turns green only when its URL actually came back in a Tavily result during this run, so the owner can see what is verified.

In our Rainey St demo run, the war room spotted a cold front plus a late-night concert crowd and recommended a three-drink warm cocktail menu that night, a measured Sunday test window with a go/no-go rule, and a hotel-concierge cross-promo, each tied to sources.

A live run takes about 66 seconds and costs about $0.22 in API usage.

### How we use Claude

- **Claude Sonnet 5.5** (`claude-sonnet-5-5`) powers all five agents through the Messages API.
- **Tool use:** Rival Spy and the Skeptic run their own agentic loops: Claude picks which Tavily searches, extracts and crawls to run, reads the results, and decides when it has enough. Scout and Ally Finder start from fixed seed searches (fast and predictable), then give Claude a Tavily extract tool. Every agent finishes by calling a strict `submit_*` tool whose schema requires a `source_url` on every item, and items whose URL Tavily never returned are dropped.
- **Structured outputs:** the Strategist's proposal and final resolution use JSON-schema output formats, so the UI always gets a well-formed move card.
- **Vision:** Rival Spy has a `read_menu_image` tool that sends menu photos found by Tavily to Claude to pull out prices and specials.
- **Multi-agent debate:** a separate Skeptic agent with its own tools critiques the plan, which catches unrealistic or unsupported ideas before they reach the owner.
- **Reliability and cost:** server-side fallbacks keep a run alive through transient model errors. A budget guard prices every call from its token usage, can stop new calls at a daily cap (`BUDGET_USD`, e.g. 50), and blocks Opus unless explicitly allowed.

### How we use Tavily

| Tavily endpoint | Used by | What for |
|---|---|---|
| `search` (with `topic: news` and `time_range` for recency) | Scout, Rival Spy, Ally Finder, Skeptic | Live local discovery and fact-checking |
| `extract` | Gather agents | Real prices, hours and dates from menus, listings and review pages, plus menu image URLs for vision |
| `crawl` | Rival Spy | Walk a competitor's site for specials and menu pages |

Every Tavily call and its sources stream to the UI, and every URL Tavily returns is recorded so the final receipts can be checked against what was really seen. Firecrawl is an optional fallback for pages Tavily can't extract.

### Architecture

```
 Browser (plain HTML/CSS/JS)
    |  GET /api/run?business=...        (Server-Sent Events stream)
    v
 Node + Express server (server.js)
    |  budget guard (optional daily cap) . replay recorder . replay playback
    v
 runWarRoom pipeline (lib/agents.js)
    |
    |  1. GATHER (in parallel: seed searches + Claude tool use)
    |     Scout --------\
    |     Rival Spy -----+--> Tavily search / extract / crawl
    |     Ally Finder --/     (+ Claude vision on menu images,
    |                           Firecrawl fallback)
    |
    |  2. DEBATE  Strategist -> Skeptic (+ Tavily fact-checks) -> Resolution
    |
    |  3. SHIP    "The move" card + receipts verified against seen URLs
    v
 SSE events -> live agent panels, debate transcript, move card
```

- **Stack:** Node 18+, Express, `@anthropic-ai/sdk`, Tavily REST API, no front-end framework.
- **Streaming:** each step emits events (`phase`, `agent_status`, `findings`, `debate`, `move`) over SSE, so judges watch the agents think in real time.
- **Demo safety net:** every live run is saved to `replays/` and can be played back at 3x speed if the venue Wi-Fi fails. `npm run mock` runs the whole UI with fake Claude and Tavily for front-end work.

### How to run it

```bash
npm install
cp .env.example .env     # add ANTHROPIC_API_KEY and TAVILY_API_KEY
npm start                # open http://localhost:3000
```

Pick the Rainey St preset or type your own business. Use **Replay a saved run** to play back a recorded run without any API keys.

### What's next

- Weekly scheduled runs that send the owner a fresh move every Monday.
- Track which moves owners actually ran and what happened, and feed that back into the Strategist.
- One-click outreach drafts for the partners Ally Finder suggests.
- More business types and cities beyond the Austin presets.

### Team (Token Maxxers)

- Colby Buchanan ([@colby512](https://github.com/colby512))
- [@agenai-fi](https://github.com/agenai-fi)
- [@Dub-Cee](https://github.com/Dub-Cee)
- [@zhannie78](https://github.com/zhannie78)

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
