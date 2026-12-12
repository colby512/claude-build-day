// ALLY FINDER: nearby non-competing businesses that share customers, as partners.
// Pipeline: fixed seed searches (one per ally category) -> one Claude call that may run a
// single extract round on candidates' own sites -> submit_allies -> receipts filter.

import { getProfile } from "./profile.js";
import { seedSearches, formatSearches, dropUnsourced, headline } from "./gather-utils.js";

const str = { type: "string" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: "array", items });

const ALLY_SCHEMA = obj({
  summary: { type: "string", description: "headline, max 10 words, no period: the best partner to start with and the play" },
  allies: arr(obj({
    name: str,
    type: { type: "string", description: "max 3 words, its main trade, e.g. 'taco truck'" },
    location: { type: "string", description: "short address or area as stated by the source (e.g. '75 Rainey St'), or 'unknown'" },
    shared_customers: { type: "string", description: "max 15 words: who the shared customer is and when they show up" },
    partnership_idea: { type: "string", description: "max 20 words, starts with the day/time: the offer, e.g. 'Fri-Sat 9 PM-close: show a taco receipt, get $2 off any cocktail'" },
    hours_overlap: { type: "string", description: "max 10 words, from sources only, or 'unknown'" },
    contact: { type: "string", description: "just the phone, email, handle or contact URL from sources, or 'unknown'" },
    source_url: str,
  })),
});

const ALLY_SUBMIT = {
  name: "submit_allies",
  description: "Submit 3-5 partnership candidates. Each source_url must be a URL from the provided search results or your extracts.",
  input_schema: ALLY_SCHEMA,
};

// Two tool rounds allowed: the planned single extract round plus one spare.
// runAgentLoop errors any tool call made on the turn after the last allowed round and then
// throws "ran out of turns", so the spare round keeps a second extract from killing the run.
const MAX_TURNS = 2;

function systemPrompt(today, profile) {
  const terms = (profile.competitor_terms || []).join(", ");
  return `Today is ${today}. You are ALLY FINDER in a small-business war room.
The business is a ${profile.type} in ${profile.neighborhood}, ${profile.city}.
Your job: find 3 to 5 nearby businesses that share its customers and could partner with it this week or next.

How to work:
1. Read the search results provided. Pick 4 or 5 candidates (never fewer than 3), covering each ally category if the material allows.
2. Call tavily_extract ONCE, on up to 3 of the candidates' own websites, to check hours, location, catering, events, partnerships and contact details. Prefer a URL from the material that is the business's own site; skip Instagram, Yelp and listicle pages. One extract round only.
3. Then call submit_allies with 4 or 5 allies. Allies you did not extract still count: cite the search-result page that names them and set hours_overlap and contact from that page or "unknown". Do not call tavily_extract a second time.

Who counts as an ally:
- A real, specific, named business (or organization, such as a league) that exists today.
- Not a listicle, directory, review site, map listing or "best of" roundup. You may use those pages to learn business names, but the ally itself must be a named business.
- Not a direct competitor of a ${profile.type}: nothing whose main trade is the same as ours${terms ? ` (so no ${terms})` : ""}, even if it also sells food or other things. Not the business itself. No duplicates.
- In or right next to ${profile.neighborhood}. If a source shows the business is in another part of town, do not pick it. Prefer businesses whose address or area in the sources puts them in ${profile.neighborhood}.

Field rules:
- type: at most 3 words, e.g. "taco truck". Describe its main trade honestly (a beer garden is a beer garden, not "late-night food").
- location: short address or area as stated in the sources (e.g. "75 Rainey St"), otherwise "unknown".
- shared_customers: at most 15 words: who the overlapping customer is and when they show up. Example: "Hotel guests heading out for drinks after 6 PM".
- partnership_idea: at most 20 words, an offer the owner could pitch today. Start with the day and time, then the offer, with a price where sensible. Example: "Fri-Sat 9 PM-close: show a taco receipt, get $2 off any cocktail". One idea only, no explanation.
- hours_overlap: at most 10 words, only from the sources (e.g. "open until 2 AM Fri-Sat"). Otherwise "unknown".
- contact: just the phone, email, Instagram handle or contact page, only from the sources. Otherwise "unknown".
- Order allies best first: the easiest, strongest partnership at the top.
- Plain words, no filler ("could potentially", "a great opportunity to").
- source_url: the business's own page when you have one, otherwise a page from the material that clearly names it.
- Cite only URLs that appear in the provided search results or your extract results. Never guess a URL, hours or contact details.
- summary: a headline of at most 10 words with no period: the best partner to start with and the play. Example: "Start with Veracruz All Natural: late-night taco and cocktail bundle".`;
}

function userMessage(profile, seedText) {
  return `Business profile (JSON):
${JSON.stringify({ business: profile.business, type: profile.type, neighborhood: profile.neighborhood, city: profile.city, ally_categories: profile.ally_categories }, null, 1)}

Search results (one search per ally category):
${seedText}

Pick 4-5 allies, run one tavily_extract on up to 3 of their own sites, then call submit_allies with all 4-5.`;
}

// Fallback when the tool loop fails (for example "ran out of turns"): one structured-output
// call over the seed results only. Hours and contact will mostly be "unknown" here.
async function fallbackAllies({ profile, seedText, helpers }) {
  const msg = await helpers.claude({
    model: helpers.MODEL,
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: ALLY_SCHEMA } },
    system: systemPrompt(helpers.today(), profile).replace(/How to work:[\s\S]*?Who counts/, "There are no tools. Answer from the search results only.\n\nWho counts"),
    messages: [{ role: "user", content: userMessage(profile, seedText).replace(/Pick 4-5 allies[\s\S]*$/, "Pick 3-5 allies and return them as JSON.") }],
  });
  return helpers.parseJSON(helpers.textOf(msg));
}

// Hard competitor check in code: drop any ally whose name or type contains a competitor
// term as a whole word (so "bar" matches "Wine Bar" but not "La Santa Barbacha").
function isCompetitor(ally, terms) {
  const text = `${ally.name || ""} ${ally.type || ""}`.toLowerCase();
  return (terms || []).some((t) => {
    const esc = String(t).toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return esc && new RegExp(`(^|[^a-z])${esc}s?([^a-z]|$)`).test(text);
  });
}

// Keep the first ally per name (case and punctuation ignored).
function dedupe(allies) {
  const seen = new Set();
  return allies.filter((a) => {
    const key = String(a.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function runAlly({ business, emit, sources, helpers }) {
  const profile = await getProfile(business, {
    callClaude: helpers.claude,
    textOf: helpers.textOf,
    parseJSON: helpers.parseJSON,
    MODEL: helpers.MODEL,
    MOCK: helpers.MOCK,
    search: helpers.tavily.search,
  });

  // 1. Seed searches, one per ally category, in parallel.
  const city = (profile.city || "Austin").split(",")[0].trim();
  const queries = (profile.ally_categories || []).map((category) => ({
    query: `${category} ${profile.neighborhood} ${city}`,
    max_results: 5,
  }));
  const searches = await seedSearches({ agent: "ally", queries, tavily: helpers.tavily, emit, sources });
  const seedText = formatSearches(searches);

  // 2. One Claude call: optional single extract round, then submit.
  let out;
  try {
    out = await helpers.loop({
      agent: "ally",
      system: systemPrompt(helpers.today(), profile),
      user: userMessage(profile, seedText),
      toolNames: ["tavily_extract"],
      submitTool: ALLY_SUBMIT,
      maxTurns: MAX_TURNS,
      effort: "low",
    });
  } catch (err) {
    if (/declined/.test(String(err.message))) throw err;
    emit({ type: "thought", agent: "ally", text: `Tool loop failed (${err.message}); answering from search results only.` });
    out = await fallbackAllies({ profile, seedText, helpers });
  }

  // 3. Receipts rule (only allies whose source_url Tavily returned this run), then the competitor filter.
  const sourced = dedupe(dropUnsourced(out.allies, sources));
  const allies = sourced.filter((a) => !isCompetitor(a, profile.competitor_terms));
  const dropped = sourced.filter((a) => !allies.includes(a));
  if (dropped.length) emit({ type: "thought", agent: "ally", text: `Dropped as competitors: ${dropped.map((a) => a.name).join(", ")}` });
  return { summary: headline(out.summary), allies };
}
