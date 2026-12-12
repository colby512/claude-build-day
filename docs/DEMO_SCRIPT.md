# Demo script: Event Radar War Room (3 minutes)

Team **Token Maxxers** · Main Street track · Claude build day Austin
Slides: [Event Radar War Room pitch](https://claude.ai/artifact/H2ocqM5sPATHKEL1Wpb7rt) (7 slides; the same lines are in each slide's speaker notes)

**Roles:** one speaker, one driver on the laptop. The driver keeps the app open in a second tab, already on the home screen with the Rainey St preset visible.

## Before you go on stage

- [ ] `npm start` running, app open at `http://localhost:3000`, browser zoom so the three agent cards fit at 1920×1080.
- [ ] Keys loaded (the header shows no key warning). Do one warm-up live run within 15 minutes of the demo.
- [ ] Wi-Fi fallback ready: the **Replay a saved run** dropdown lists the Rainey St run (not the `mock-` one).
- [ ] Slides open in Present mode on slide 1.

## The script

| Time | Slide / screen | Say | Do |
|---|---|---|---|
| 0:00–0:15 | Slide 1, cover | "Chains have strategy teams. Your neighborhood shop now has one too. We're Token Maxxers, and this is the Event Radar War Room." | — |
| 0:15–0:35 | Slide 2, problem | "Picture a craft cocktail bar on Rainey Street. It's Saturday afternoon. The owner has to decide tonight's play: what's happening nearby, what the bar next door charges for happy hour, who they could team up with. That's ten tabs and an hour they don't have. Chains pay analysts for this. Main Street goes on gut feel." | — |
| 0:35–0:50 | App | "So we built them a war room. Five Claude agents, live web data from Tavily." | Click the **Cocktail bar · Rainey St** button (it starts the run). (Skip slide 3 if you're behind; come back to it in Q&A.) |
| 0:50–1:50 | App, gather | "Three agents gather in parallel on live Tavily search, extract and crawl. Scout is checking events and weather. Rival Spy is pricing the bars on Rainey and reading their happy hours, even menu photos with Claude vision. Ally Finder is looking for neighbors who share our customers." Point at the Tavily counter: "Every call and every source streams to the screen." | Point at one numbered receipt next to a finding. |
| 1:50–2:20 | App, debate | "Now they argue. The Strategist proposes a move. The Skeptic attacks it and fact-checks with its own searches." Read the Skeptic's sharpest objection, then let the **Resolved** line land. "Every change traces back to an objection. It checks itself before it tells you what to do." | Scroll to the debate. Slide 5 has the before/after table if the live debate is hard to read. |
| 2:20–2:40 | App, move card | Read the card: what, when, partner, first step tonight. "Every claim has a receipt. Green means Tavily actually returned that page during this run. No source, no claim." | Click one green receipt. |
| 2:40–3:00 | Slide 7, next | "Next, the owner connects their own Instagram through the official API, so the War Room can post the move and see what it sold. Claude Managed Agents rerun it every week. And we add more neighborhoods. Agents that argue, receipts for every claim, and small shops winning together. Built with Claude and Tavily. Thank you." | — |

## If something breaks

- **Wi-Fi or an API is slow:** pick the Rainey St run from **Replay a saved run**. It plays today's real live run at 3× speed. Say: "This is a live run we saved an hour ago."
- **One agent card errors:** keep going. The other agents still finish and the debate runs on what came back.
- **Out of time at 2:40:** skip to the close line.

## Numbers you can quote (today's saved Rainey St run)

- 66 seconds from click to move card
- 46 sources read through 9 Tavily calls (8 search, 1 extract)
- 10 Claude calls across five agents, on Claude Sonnet 5.5
- $0.22 per run, under a $50/day budget guard in code

What the run found: Billy Strings at Moody Center tonight (Sat Dec 12, 7:30 PM), a cold front Sunday with lows near 36, Half Step's $14–16 cocktails with an $8 happy hour ending at 7, and La Santa Barbacha and Hotel Van Zandt as partners.

The move: "Launch a 3-drink 'Cold Front' warm cocktail menu tonight, then add partners once they say yes."

## Likely judge questions

- **How do you stop hallucinated facts?** Every claim on the card must cite a URL, and a receipt is green only if Tavily returned that URL during the run. The Skeptic also fact-checks the plan with its own searches.
- **Why two arguing agents instead of one prompt?** The Skeptic's objections visibly change the plan: in today's run it cut an eight-day promo to one test window, delayed partner perks until a written yes, and moved the target to tonight's concert crowd.
- **What does it cost?** About $0.22 and one minute per run.
- **What's next?** Instagram via the official API, weekly runs on Claude Managed Agents, more neighborhoods and business types.
