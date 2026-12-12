// SCOUT: events and weather near the business in the next 7 days.
// Pipeline: 3 fixed seed searches + NWS forecast extract (in code, parallel),
// then one Claude loop that may run ONE extract round before submitting.
// Road closures are out of scope (see notes/scout-ally-plan.md).

import { getProfile } from "./profile.js";
import { seedSearches, seedExtract, formatSearches, dropUnsourced, headline } from "./gather-utils.js";

const str = { type: "string" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: "array", items });

const SCOUT_SUBMIT = {
  name: "submit_radar",
  description: "Submit the event radar. Every item must cite a source_url that appears in the provided material or your extracts.",
  input_schema: obj({
    summary: { type: "string", description: "headline, max 10 words, no period: the one thing the owner should act on this week" },
    items: arr(obj({
      kind: { type: "string", enum: ["event", "weather", "other"] },
      title: { type: "string", description: "max 8 words: the event name, or the weather in plain words" },
      when: { type: "string", description: "compact day, date and time, e.g. 'Sat Dec 12, 7:30 PM' or 'Sun Dec 13 to Mon Dec 14'. 'Time unknown' if the source gives no time" },
      last_date: { type: "string", description: "the item's last day as YYYY-MM-DD (the date itself for one-day events), or 'unknown' if no source states it" },
      where: { type: "string", description: "max 6 words: venue and area as stated by the source, or 'unknown'" },
      impact: { type: "string", description: "one sentence, max 20 words: what it means for this business and what to do about it" },
      crowd: { type: "string", description: "expected attendance only if a source states it, otherwise 'unknown'" },
      audience: { type: "string", description: "who attends (e.g. conference attendees, families), or 'unknown'" },
      source_url: str,
    })),
    opportunities: arr({ type: "string", description: "max 15 words, starts with a verb, says when" }),
  }),
};

// Turns: turn 0 = the extract round (or submit), turn 1 = submit.
// runAgentLoop serves tools on turns < maxTurns; on turn == maxTurns tool calls get an
// error and the loop throws. maxTurns 2 means even a stray second extract round is served
// and Claude still gets a turn to submit. If it still fails, we fall back below.
const MAX_TURNS = 2;

const FORECAST_CHARS = 2500;
const WINDOW_DAYS = 7;

// YYYY-MM-DD in Austin's timezone, offset by `days`.
function ymd(days = 0) {
  return new Date(Date.now() + days * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
}

// Date check in code: drop items that already ended (last_date before today).
// Multi-day events that started this week but end later stay. Items with an unknown
// date stay too (the prompt only allows them when clearly upcoming).
function inWindow(item, window) {
  const d = String(item.last_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
  return d >= window.from;
}

// "December 2026" in Austin's timezone, for the weekend listings query.
function monthYear() {
  return new Date().toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "America/Chicago" });
}

function buildSystem(today, window) {
  return `Today is ${today}. You are SCOUT in a small-business war room. Your job: the events and weather in the next 7 days that will change foot traffic for this business.

Rules:
- Events and weather only. No road closures, construction or traffic items.
- Only items happening within the next 7 days (today, ${window.from}, through ${window.to}). Skip anything past or later, including news about things that already happened (openings, recaps). If you are unsure whether something already happened, leave it out.
- last_date: the item's last day as YYYY-MM-DD. Items whose last_date is before ${window.from} are removed automatically. Use "unknown" only when no source states a date, and include such an item only if the source clearly describes it as upcoming.
- Never guess. Use only facts stated in the provided material or your extracts. If a date, time, venue or audience is not stated, write "unknown".
- crowd: an attendance number only if a source states it; otherwise "unknown".
- 5 to 8 items, most impactful for this business first. Nearby and large beats far and small.
- If a weather forecast is provided, include at least one kind "weather" item (rain, heat or cold that affects patio or walk-in traffic), citing the forecast URL exactly as given.
- Up to 3 opportunities: one line each, concrete (what to do, when).

Writing style (the owner reads this on a busy shift; make it scannable):
- summary: a headline of at most 10 words with no period, naming the single most important thing this week. Example: "Billy Strings crowd Saturday; storms cut Sunday patio traffic".
- title: at most 8 words. The event's name, or the weather in plain words ("Storms Sunday afternoon").
- when: compact, e.g. "Sat Dec 12, 7:30 PM". Never paste whole forecast text here.
- where: at most 6 words.
- impact: one sentence, at most 20 words. Say what it means for this business and what to do. Example: "Post-show crowd hits downtown after 10 PM; staff up the late shift."
- Weather: at most 2 weather items, one per distinct change (e.g. storms, then a cold snap). Put the numbers in the title or impact, briefly ("50% storms after noon, high 63").
- opportunities: start with a verb, at most 15 words, say when.
- No filler ("could potentially", "it is worth noting"). Plain words.
- source_url must be a URL copied exactly from the provided material or your extracts. No other URLs.

Process (strict):
1. If promising nearby events lack a stated date, time or venue, call tavily_extract ONCE with up to 3 of their page URLs (from the search results) to confirm. If the facts are still not stated, write "unknown" or drop the item. Do not infer dates from phrases like "this Friday" in undated posts. Skip this step if the results already state what you need.
2. Then call submit_radar. Do not call tavily_extract a second time.`;
}

function buildUser({ profile, searchText, forecast }) {
  const p = [
    `Business: ${profile.business}`,
    `Type: ${profile.type}`,
    `Neighborhood: ${profile.neighborhood}, ${profile.city}`,
  ].join("\n");
  const weather = forecast
    ? `## Weather forecast\nSource URL: ${forecast.url}\n${forecast.text}`
    : "## Weather forecast\nNot available this run. Skip the weather item.";
  return `${p}\n\n## Seed search results\n${searchText}\n\n${weather}\n\nFollow the process: at most one extract round, then submit_radar.`;
}

export async function runScout({ business, emit, sources, helpers }) {
  const { tavily, MOCK } = helpers;
  const profile = await getProfile(business, {
    callClaude: helpers.claude, textOf: helpers.textOf, parseJSON: helpers.parseJSON, MODEL: helpers.MODEL, MOCK, search: tavily.search,
  });

  // 1. Seed searches + weather, all in parallel.
  const local = `${profile.neighborhood} Austin events this week`;
  // Some profiles' crowd query equals the local query (SoCo); swap in a different angle so we don't search twice.
  const crowd = profile.crowd_query.trim().toLowerCase() === local.toLowerCase()
    ? `${profile.neighborhood} Austin live music shows markets this week`
    : profile.crowd_query;
  const queries = [
    { query: local, topic: "news", time_range: "week", max_results: 5 },
    { query: crowd, time_range: "week", max_results: 5 },
    { query: `things to do Austin this weekend ${monthYear()}`, time_range: "week", max_results: 5 },
  ];
  const forecastUrl = `https://forecast.weather.gov/MapClick.php?lat=${profile.lat}&lon=${profile.lon}`;
  const [searches, wx] = await Promise.all([
    seedSearches({ agent: "scout", queries, tavily, emit, sources }),
    seedExtract({
      agent: "scout", urls: [forecastUrl], query: "7 day forecast temperatures rain",
      title: "National Weather Service 7-day forecast", tavily, emit, sources,
    }),
  ]);

  // Weather is optional: continue without it if the extract failed or came back empty.
  const wxHit = wx?.results?.find((r) => r.content && r.content.trim());
  const forecast = wxHit ? { url: wxHit.url, text: wxHit.content.slice(0, FORECAST_CHARS) } : null;

  const window = { from: ymd(0), to: ymd(WINDOW_DAYS) };
  const system = buildSystem(helpers.today(), window);
  const user = buildUser({ profile, searchText: formatSearches(searches), forecast });

  // 2. One Claude loop: optional extract round, then submit.
  let out;
  try {
    out = await helpers.loop({
      agent: "scout",
      system,
      user,
      toolNames: ["tavily_extract"],
      submitTool: SCOUT_SUBMIT,
      maxTurns: MAX_TURNS,
      effort: "low",
    });
  } catch (err) {
    // Fallback: one forced-submit call on the seed material only (extracts from the
    // failed loop are lost, but every seed URL is already in `sources`).
    if (!/ran out of turns|stopped without submitting/.test(String(err.message))) throw err;
    emit({ type: "thought", agent: "scout", text: "Out of research turns; filing from the seed results." });
    out = await forcedSubmit({ helpers, system, user });
  }

  // 3. Receipts rule: drop items whose source_url Tavily did not return this run.
  // 4. Date check: drop items that already ended.
  const sourced = dropUnsourced(out?.items, sources);
  const items = sourced.filter((i) => inWindow(i, window));
  const outside = sourced.filter((i) => !items.includes(i));
  if (outside.length) emit({ type: "thought", agent: "scout", text: `Dropped as already over (before ${window.from}): ${outside.map((i) => `${i.title} (${i.last_date})`).join("; ")}` });
  return {
    summary: headline(out?.summary),
    items,
    opportunities: (out?.opportunities || []).slice(0, 3),
  };
}

async function forcedSubmit({ helpers, system, user }) {
  const msg = await helpers.claude({
    model: helpers.MODEL,
    max_tokens: 8000,
    system,
    tools: [{ ...SCOUT_SUBMIT, strict: true }],
    tool_choice: { type: "auto" }, // Sonnet 5.5 rejects forced tool_choice; only submit_radar is offered
    messages: [{ role: "user", content: `${user}\n\nNo more extracts are available. Call submit_radar now.` }],
  });
  const call = msg.content.find((b) => b.type === "tool_use" && b.name === SCOUT_SUBMIT.name);
  if (!call) throw new Error("scout could not submit findings");
  return call.input;
}
