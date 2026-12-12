# Demo script: Event Radar War Room (3 minutes)

Team **Token Maxxers** · Main Street track · Claude build day Austin
Slides: [Event Radar War Room pitch](https://claude.ai/artifact/H2ocqM5sPATHKEL1Wpb7rt) (10 slides; the same lines are in each slide's speaker notes)

**Roles:** one speaker, one driver on the laptop. The driver keeps the app open in a second tab, already on the home screen with the Rainey St preset visible.

## Before you go on stage

- [ ] `npm start` running, app open at `http://localhost:3000`, browser zoom so the three agent cards fit at 1920×1080.
- [ ] Keys loaded (the header shows no key warning). Do one warm-up live run within 15 minutes of the demo.
- [ ] Wi-Fi fallback ready: the **Replay a saved run** dropdown lists `demo-bangers-rainey` and `demo-loca-mueller` (not the `mock-` ones).
- [ ] Slides open in Present mode on slide 1.

## The script

| Time | Slide / screen | Say | Do |
|---|---|---|---|
| 0:00–0:15 | Slide 1, cover | "Chains have strategy teams. Now the shop on the corner has one too. We're Token Maxxers, and this is the Event Radar War Room." | — |
| 0:15–0:35 | Slide 2, problem | "Picture Banger's Sausage House on Rainey Street. It's Saturday afternoon. The owner has to decide tonight's play: what's happening nearby, what the bar next door charges for happy hour, who they could team up with. That's ten tabs and an hour they don't have. Chains pay analysts for this. Main Street goes on gut feel." | — |
| 0:35–0:50 | App | "So we built them a war room. Five Claude agents, live web data from Tavily." | Type **Banger's Sausage House on Rainey Street** in the box and click **Convene the war room**. (Typing a real business shows it isn't canned.) (Skip slide 3 if you're behind; come back to it in Q&A.) |
| 0:50–1:50 | App, gather | "Three agents gather in parallel on live Tavily search, extract and crawl. Scout is checking events and weather. Rival Spy is pricing the bars on Rainey and reading their happy hours, even menu photos with Claude vision. Ally Finder is looking for neighbors who share our customers. We also look up what Banger's already runs, so it never suggests a deal they have." Point at the Tavily counter: "Every call and every source streams to the screen." | Point at one numbered receipt next to a finding. |
| 1:50–2:20 | App, debate | "Now they argue. The Strategist scored three ideas out of 20 and pitches the winner." Point at the score and runners-up. "The Skeptic fact-checks it with its own search, takes a stance and makes three objections." Read the stance (in the saved run: **Reject**) and the sharpest objection ("Banger's closes at 11 per its own site, with a kitchen likely closing near 9:30"), then let the **Resolved** line land. "Every change traces back to an objection. It checks itself before it tells you what to do." | Scroll to the debate. Slide 7 shows the saved run's debate as a before and after if the live one is hard to read. |
| 2:20–2:40 | App, move card | Read the card: what, when, partner, first step. "Every claim has a receipt. Green means Tavily actually returned that page during this run. No source, no claim." Then: "And the owner doesn't write anything. The Instagram post, the text to the partner and the chalkboard sign are ready to send." | Click one green receipt, then scroll to the launch copy. |
| 2:35–2:45 | Slide 9, range (optional) | "It isn't just bars. Here's L'Oca d'Oro, an Italian restaurant in Mueller. The Skeptic caught that Sunday is brunch until 2 with no kitchen after, so the move became an $18 half-portion pasta for farmers market shoppers, 11 to 2, capped at 40 plates." | Or pick `demo-loca-mueller` from **Replay a saved run**. |
| 2:45–3:00 | Slide 10, next | "Next, the owner connects their own Instagram through the official API, so the War Room can post the move and see what it sold. Claude Managed Agents rerun it every week. And we add more neighborhoods. Agents that argue, receipts for every claim, and small shops winning together. Built with Claude and Tavily. Thank you." | — |

## If something breaks

- **Wi-Fi or an API is slow:** pick `demo-bangers-rainey` from **Replay a saved run**. It plays today's real live run at 3× speed. Say: "This is a live run we saved an hour ago."
- **One agent card errors:** keep going. The other agents still finish and the debate runs on what came back.
- **Out of time at 2:40:** skip to the close line.

## Numbers you can quote

A typical run: about 75 seconds, about $0.12, about 70 Tavily sources. Gather runs on Claude Haiku 5.5, the debate on Claude Sonnet 5.5.

**Banger's Sausage House, Rainey St** (`demo-bangers-rainey`): 72 s, $0.11, 67 sources from 16 Tavily calls, 13 Claude calls, 5/5 receipts verified.
- Found: 12 Days of Rainey through Dec 18, Banger's kitchen closing around 9:30 PM, rivals open to 2 AM selling mostly drinks, Always Something food truck park at 75 Rainey St.
- Strategist, 17/20: late-night sausage handoff with the truck park, Fri Dec 18, 9 PM to close (runners-up: a hotel room-key beer flight at 14, a ticket-stub pint night at 13).
- Skeptic, **Reject**: "Banger's closes 11PM Fri-Sat per its own site, with a kitchen likely closing near 9:30PM."
- Move: "Truck-crowd sausage pair, Thu–Fri 7–9 PM", Dec 17–18, any Always Something truck receipt earns a free side, tied to 12 Days of Rainey. Launch copy: Instagram caption, a text asking the truck park to cross-post, a six-line chalkboard sign.

**L'Oca d'Oro, Mueller** (`demo-loca-mueller`): 75 s, $0.12, 73 sources, 5/5 receipts verified.
- Strategist, 17/20: lunch pasta for farmers market shoppers, Sun Dec 20, 11 AM–3 PM, "set your price, under $20".
- Skeptic, **Agree with changes**: "Sunday service is brunch 11-2, then drinks-only bar 2-5... 2-3 PM has no kitchen."
- Move: $18 half-portion pasta with a market receipt, 11 AM–2 PM, capped at 40 plates.

## Likely judge questions

- **How do you stop hallucinated facts?** Every claim on the card must cite a URL, and a receipt is green only if Tavily returned that URL during the run. The Skeptic also fact-checks the plan with its own searches.
- **Why two arguing agents instead of one prompt?** The Skeptic's objections visibly change the plan: for Banger's it checked the business's own site, found the kitchen closes around 9:30, rejected a 9 PM offer and moved it to 7–9 PM. For L'Oca d'Oro it caught that there's no kitchen after 2 PM on Sundays.
- **What does it cost?** About $0.12 and 75 seconds for a typical run.
- **What's next?** Instagram via the official API, weekly runs on Claude Managed Agents, more neighborhoods and business types.
