// The War Room pipeline: GATHER (3 parallel Tavily-powered agents) -> DEBATE -> SHIP.
// Every step emits events so the browser can render the agents working live.

import Anthropic from "@anthropic-ai/sdk";
import * as realTavily from "./tavily.js";
import { mockClient, mockTavily } from "./mock.js";
import { checkBudget, checkModel, record } from "./budget.js";
import * as firecrawl from "./firecrawl.js";
import { runScout } from "./scout.js";
import { runAlly } from "./ally.js";
import { getProfile, PRESETS } from "./profile.js";

const MOCK = process.env.MOCK === "1";
export const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
// Optional per-role overrides, e.g. GATHER_MODEL=claude-haiku-5-5 (cheap tool-calling gather agents)
// and DEBATE_MODEL=claude-opus-5-5 (needs ALLOW_OPUS=1). Both default to MODEL.
export const GATHER_MODEL = process.env.GATHER_MODEL || MODEL;
export const DEBATE_MODEL = process.env.DEBATE_MODEL || MODEL;
// Some hosts (e.g. Claude Code cloud sessions) keep ANTHROPIC_API_KEY for themselves,
// so CLAUDE_API_KEY works as an alias.
if (!process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_API_KEY) process.env.ANTHROPIC_API_KEY = process.env.CLAUDE_API_KEY;
// Org-level keys (not scoped to a workspace) need the workspace ID on every request.
const WORKSPACE = process.env.ANTHROPIC_WORKSPACE_ID || process.env.CLAUDE_WORKSPACE_ID;
const client = MOCK ? mockClient() : new Anthropic({ timeout: 120_000, maxRetries: 2, ...(WORKSPACE ? { defaultHeaders: { "anthropic-workspace-id": WORKSPACE } } : {}) });
const tavily = MOCK ? mockTavily : realTavily;

// ---------- Claude call wrapper ----------
// Server-side refusal fallbacks are on by default. If the account/proxy rejects the
// beta, we drop it once and keep going so the demo never dies on it.
let fallbacksSupported = !process.env.DISABLE_FALLBACKS;
// Every call goes through the budget guard and is priced into the run's meter.
async function callClaude(params, meter) {
  if (!MOCK) {
    checkModel(params.model);
    checkBudget();
  }
  const msg = await rawCallClaude(params);
  if (!MOCK && meter) {
    meter.usd += record(msg.model || params.model, msg.usage);
    meter.calls += 1;
    meter.cacheRead = (meter.cacheRead || 0) + (msg.usage?.cache_read_input_tokens || 0);
  }
  return msg;
}

async function rawCallClaude(params) {
  if (fallbacksSupported) {
    try {
      return await client.beta.messages.create({
        ...params,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } catch (err) {
      if (err?.status === 400 && /fallback|beta/i.test(String(err?.message))) {
        console.warn("[claude] server-side fallbacks not accepted, retrying without them");
        fallbacksSupported = false;
      } else throw err;
    }
  }
  return client.beta.messages.create(params);
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
}

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error("Claude did not return valid JSON");
  }
}

// ---------- Tavily tools exposed to Claude ----------
export const TAVILY_TOOLS = {
  tavily_search: {
    name: "tavily_search",
    description:
      "Live web search via Tavily. Use specific, local queries (neighborhood + city + timeframe). Returns titles, URLs, snippets and a short answer.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        topic: { type: "string", enum: ["general", "news"], description: "news for recent/dated items" },
        time_range: { type: "string", enum: ["day", "week", "month", "year"], description: "optional recency filter" },
      },
      required: ["query"],
    },
  },
  tavily_extract: {
    name: "tavily_extract",
    description:
      "Pull the full page content of up to 3 URLs via Tavily Extract. Use on menus, event listings, review pages or competitor sites to get real prices, hours and dates.",
    input_schema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" }, maxItems: 3 },
        query: { type: "string", description: "what you are looking for on these pages" },
      },
      required: ["urls"],
    },
  },
  tavily_crawl: {
    name: "tavily_crawl",
    description:
      "Crawl one website (a competitor, venue or district events site) via Tavily Crawl and return several of its pages. Use sparingly, for a site that clearly has menus/specials/calendar pages.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        instructions: { type: "string", description: "e.g. 'find happy hour, menu prices and hours'" },
      },
      required: ["url"],
    },
  },
  read_menu_image: {
    name: "read_menu_image",
    description:
      "Read a menu, specials board or happy hour flyer IMAGE with Claude vision and get its items, prices and times. Only use image URLs listed under menu_images in a tavily_search or tavily_extract result. At most 3 per run, so pick the most promising.",
    input_schema: {
      type: "object",
      properties: {
        image_url: { type: "string" },
        page_url: { type: "string", description: "the page the image came from" },
        venue: { type: "string", description: "whose menu this probably is" },
      },
      required: ["image_url"],
    },
  },
};

// ---------- Menu image reading (Claude vision) ----------
// Set MENU_READS_PER_RUN=0 to turn menu reading off (e.g. where image hosts are unreachable).
const MENU_READS_PER_RUN = process.env.MENU_READS_PER_RUN === undefined ? 3 : Math.max(0, Number(process.env.MENU_READS_PER_RUN) || 0);
let menuReads = 0;
const MENU_SCHEMA = {
  type: "object",
  properties: {
    is_menu: { type: "boolean", description: "false if the image is not a menu, specials board or price flyer" },
    venue: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { item: { type: "string" }, price: { type: "string" }, when: { type: "string", description: "days/times if shown, else empty" } },
        required: ["item", "price", "when"],
        additionalProperties: false,
      },
    },
    specials_summary: { type: "string", description: "one or two sentences: happy hour times, deals, price range" },
  },
  required: ["is_menu", "venue", "items", "specials_summary"],
  additionalProperties: false,
};

async function imageBlock(url) {
  // Fetch it ourselves so sites that block crawlers still work; fall back to a URL source.
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 WarRoom" } });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (res.ok && /^image\/(jpeg|png|gif|webp)$/.test(type)) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 4.5e6) return { type: "image", source: { type: "base64", media_type: type, data: buf.toString("base64") } };
    }
  } catch {}
  return { type: "image", source: { type: "url", url } };
}

async function readMenuImage({ image_url, page_url, venue }, meter) {
  if (MOCK) {
    return { is_menu: true, venue: venue || "Mock venue", items: [{ item: "Old Fashioned", price: "$9", when: "Mon-Fri 4-7pm" }], specials_summary: "Mock: $9 classics during happy hour." };
  }
  if (menuReads >= MENU_READS_PER_RUN) throw new Error(`Menu image budget for this run used up (${MENU_READS_PER_RUN}).`);
  menuReads += 1;
  let msg;
  try {
    msg = await callClaude({
    model: MODEL,
    max_tokens: 3000,
    output_config: { effort: "low", format: { type: "json_schema", schema: MENU_SCHEMA } },
    messages: [{
      role: "user",
      content: [
        await imageBlock(image_url),
        { type: "text", text: `Read this image${venue ? ` (probably from ${venue})` : ""}${page_url ? `, found on ${page_url}` : ""}. If it is a menu, specials board or happy hour flyer, list up to 15 items with prices and any days/times exactly as printed. Do not guess prices you cannot read.` },
      ],
    }],
  }, meter);
  } catch (err) {
    // An unreachable or blocked image should not derail the agent: report it as unreadable.
    if (/budget|Opus/i.test(String(err?.message))) throw err;
    console.warn("[menu] could not read", image_url, String(err?.message || err).slice(0, 160));
    return { is_menu: false, venue: venue || "unknown", items: [], specials_summary: "Image could not be loaded; rely on text sources for this venue." };
  }
  // Keep the image URL so sourcesFrom can register it as a receipt (ISSUE-MENU-RECEIPT-LOST).
  return { ...parseJSON(textOf(msg)), image_url };
}

export async function runTavilyTool(name, input, meter) {
  if (name === "read_menu_image") return readMenuImage(input, meter);
  if (name === "tavily_search") return tavily.search(input);
  if (name === "tavily_extract") {
    const out = await tavily.extract(input);
    // Pages Tavily could not read (JS-heavy sites, menus) get one Firecrawl try.
    const empty = [...(out.failed || []), ...out.results.filter((r) => !r.content).map((r) => r.url)];
    const rescued = await rescueWithFirecrawl(empty);
    // Keep image-only results (menus posted as photos) and merge any rescued text into them.
    const rescuedByUrl = new Map(rescued.map((r) => [r.url, r]));
    out.results = [
      ...out.results.filter((r) => r.content || r.menu_images?.length).map((r) => (!r.content && rescuedByUrl.has(r.url) ? { ...rescuedByUrl.get(r.url), menu_images: r.menu_images } : r)),
      ...rescued.filter((r) => !out.results.some((o) => o.url === r.url && o.menu_images?.length)),
    ];
    out.failed = (out.failed || []).filter((u) => !rescued.some((r) => r.url === u));
    return out;
  }
  if (name === "tavily_crawl") {
    const out = await tavily.crawl(input);
    if (out.results.length === 0) out.results = await rescueWithFirecrawl([input.url]);
    return out;
  }
  throw new Error(`unknown tool ${name}`);
}

async function rescueWithFirecrawl(urls) {
  if (MOCK || !firecrawl.hasFirecrawl() || urls.length === 0) return [];
  const got = await Promise.all(
    urls.slice(0, 3).map((u) => firecrawl.scrape(typeof u === "string" ? u : u.url).catch((err) => {
      console.warn("[firecrawl]", err.message);
      return null;
    })),
  );
  return got.filter((r) => r && r.content);
}

export function sourcesFrom(name, out) {
  if (name === "tavily_search") return out.results.map((r) => ({ title: r.title, url: r.url }));
  if (name === "tavily_extract") return out.results.map((r) => ({ title: r.url, url: r.url }));
  if (name === "tavily_crawl") return out.results.map((r) => ({ title: r.url, url: r.url }));
  if (name === "read_menu_image") return out.is_menu ? [{ title: `Menu image: ${out.venue || "unknown venue"}`, url: out.image_url }] : [];
  return [];
}

// ---------- Generic agent loop ----------
async function runAgentLoop({ agent, model = MODEL, maxTokens = 16000, searchFirst = false, validate = null, system, user, toolNames, submitTool, maxTurns = 6, effort = "low", emit, sources, meter }) {
  const tools = [...toolNames.map((n) => TAVILY_TOOLS[n]), { ...submitTool, strict: true }];
  const messages = [{ role: "user", content: user }];
  let nudged = false;
  let nudgedShape = false;

  for (let turn = 0; turn < maxTurns + 1; turn++) {
    const lastTurn = turn >= maxTurns;
    const msg = await callClaude({
      model,
      max_tokens: maxTokens,
      system,
      output_config: { effort },
      tools,
      tool_choice: { type: "auto" },
      messages,
    }, meter);
    if (msg.stop_reason === "refusal") throw new Error(`${agent} declined the request`);
    messages.push({ role: "assistant", content: msg.content });

    const said = textOf(msg);
    if (said) emit({ type: "thought", agent, text: said });

    const calls = msg.content.filter((b) => b.type === "tool_use");
    const submit = calls.find((c) => c.name === submitTool.name);
    if (submit && searchFirst && turn === 0 && calls.length === 1) {
      // Agents that must fact-check get sent back once if they submit before any search.
      messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: submit.id, is_error: true, content: "Run at least one tavily_search to fact-check the riskiest claim before submitting." }] });
      continue;
    }
    // Optional shape check (e.g. Skeptic needs exactly 3 objections): send it back once.
    const problem = submit && validate && !nudgedShape ? validate(submit.input) : null;
    if (problem) {
      nudgedShape = true;
      // Every tool_use needs a result, so answer any other calls in this turn too.
      messages.push({ role: "user", content: calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, is_error: true, content: c.id === submit.id ? problem : "Not run: fix the submission first." })) });
      continue;
    }
    if (submit) return submit.input;

    if (calls.length === 0) {
      if (nudged) throw new Error(`${agent} stopped without submitting`);
      nudged = true;
      messages.push({ role: "user", content: `Now call ${submitTool.name} with your findings.` });
      continue;
    }

    const results = await Promise.all(
      calls.map(async (call) => {
        if (lastTurn) {
          return { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Research budget used up. Call ${submitTool.name} now.` };
        }
        emit({ type: "tool", agent, id: call.id, tool: call.name, input: call.input });
        try {
          const out = await runTavilyTool(call.name, call.input, meter);
          if (call.name === "read_menu_image") out.image_url = call.input.image_url;
          const found = sourcesFrom(call.name, out);
          found.forEach((s) => sources.set(s.url, s.title));
          emit({ type: "tool_result", agent, id: call.id, sources: found, answer: out.answer || null });
          return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(out) };
        } catch (err) {
          emit({ type: "tool_result", agent, id: call.id, error: String(err.message || err) });
          return { type: "tool_result", tool_use_id: call.id, is_error: true, content: String(err.message || err) };
        }
      }),
    );
    messages.push({ role: "user", content: results });
  }
  // Out of research turns: one final call that must submit, so the research isn't thrown away.
  const final = await callClaude({
    model,
    max_tokens: maxTokens,
    system,
    output_config: { effort },
    tools,
    // auto, not a forced tool: forced tool_choice is rejected when the model thinks.
    // The last turn's tool results already told it to submit.
    tool_choice: { type: "auto" },
    messages,
  }, meter);
  const forced = final.content.find((b) => b.type === "tool_use" && b.name === submitTool.name);
  if (forced) return forced.input;
  throw new Error(`${agent} ran out of turns`);
}

// ---------- Schemas ----------
const str = { type: "string" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: "array", items });

// Scout and Ally Finder schemas live in lib/scout.js and lib/ally.js.

export const RIVAL_SUBMIT = {
  name: "submit_rivals",
  description: "Submit the competitor intel. Cite a source_url seen in Tavily results for each competitor and gap.",
  input_schema: obj({
    summary: str,
    competitors: arr(
      obj({ name: str, area: str, prices: str, hours: str, promos: str, review_themes: str, source_url: str }),
    ),
    gaps: arr(obj({ gap: str, evidence: str, source_url: str })),
  }),
};

const SKEPTIC_SUBMIT = {
  name: "submit_objections",
  description: "Submit your challenge to the Strategist's proposal. Each objection must cite a source_url from the intel or your own fact-check searches.",
  input_schema: obj({
    stance: { type: "string", enum: ["Agree", "Agree with changes", "Reject"] },
    verdict: { type: "string", description: "one blunt sentence, 20 words max" },
    objections: arr(
      obj({
        type: { type: "string", enum: ["cost", "timing", "conflicting_fact", "risk", "weak_evidence"] },
        point: { type: "string", description: "about 30 words: the problem in a few words, then 'Change: X -> Y'" },
        source_url: str,
      }),
    ),
  }),
};

const STRATEGIST_SCHEMA = obj({
  move_title: { type: "string", description: "8 words max" },
  proposal: { type: "string", description: "one sentence, 30 words max: the offer, the day/time, the price, the partner" },
  ally: { type: "string", description: "partner name only" },
  event: { type: "string", description: "event name + date, a few words" },
  gap: { type: "string", description: "the competitor gap, a few words" },
  rationale: arr(obj({ point: { type: "string", description: "15 words max" }, source_url: str })),
  score: obj({
    fit: { type: "integer", description: "1-5: fits this business type and its customers" },
    timing: { type: "integer", description: "1-5: can launch and pay off in the next 7 days" },
    cost: { type: "integer", description: "1-5: cheap and low-risk to try (5 = almost free)" },
    evidence: { type: "integer", description: "1-5: backed by sourced intel" },
    total: { type: "integer", description: "sum of the four, out of 20" },
  }),
  runners_up: arr(obj({ title: { type: "string", description: "6 words max" }, total: { type: "integer" }, why_not: { type: "string", description: "8 words max" } })),
});

const RESOLUTION_SCHEMA = obj({
  resolved: { type: "string", description: "one sentence starting with 'Resolved:', 25 words max" },
  changes: arr({ type: "string", description: "'Type: before -> after', 20 words max" }),
  move: obj({
    headline: { type: "string", description: "8 words max" },
    the_play: { type: "string", description: "one or two sentences, 35 words max" },
    partner: { type: "string", description: "name only" },
    when: { type: "string", description: "dates and hours, a few words" },
    why_now: { type: "string", description: "one sentence, 20 words max" },
    first_steps: arr({ type: "string", description: "an action for tomorrow, 12 words max" }),
    expected_impact: { type: "string", description: "a few words, e.g. '+30 covers Thursday'" },
    risks_handled: arr({ type: "string", description: "12 words max" }),
  }),
  receipts: arr(obj({ claim: { type: "string", description: "12 words max" }, url: str })),
});

const ASSETS_SCHEMA = obj({
  instagram_caption: { type: "string", description: "ready-to-post caption, 2-4 short lines, specific offer, day and time, 3-5 local hashtags" },
  partner_to: { type: "string", description: "who the outreach text goes to (the partner business)" },
  partner_text: { type: "string", description: "friendly text/DM to the partner's owner or manager, under 90 words, no [bracket] placeholders: who we are, the exact ask, what's in it for them, a reply-by time" },
  chalkboard_sign: arr({ type: "string", description: "one line of a sidewalk chalkboard, under 28 characters" }),
});

const MOCK_ASSETS = {
  instagram_caption: "[MOCK] Thursday 5-7pm: show your ticket stub, get $3 off. #ATX #MockNight",
  partner_to: "[MOCK] The Venue",
  partner_text: "[MOCK] Hi! We're the bar next door. Want to run a ticket-stub deal Thursday? Reply by Wed.",
  chalkboard_sign: ["[MOCK] TICKET STUB?", "$3 OFF", "THURS 5-7PM"],
};

// One cheap call turns the final move into copy the owner can send today.
// Failures never break the run: the move card is already out.
// Copy that would embarrass the owner: placeholders, a generic self-name, or distance claims.
const BAD_COPY = /\[[^\]]*\]|\b(the|our|a) (bar|cafe|coffee shop|restaurant|shop|business|brewery|spot) here\b|\b(blocks?|steps|minutes?|doors?) (away )?from\b|\bnext door\b|\baround the corner\b|\bacross the street\b|\bdown the (street|block)\b/i;

export function assetProblems(assets) {
  const text = [assets.instagram_caption, assets.partner_text, ...(assets.chalkboard_sign || [])].join("\n");
  const hit = text.match(BAD_COPY);
  return hit ? hit[0] : null;
}

export async function generateAssets(business, move, meter) {
  if (MOCK) return MOCK_ASSETS;
  const name = business.split(",")[0].trim();
  const system = `Today is ${today()}. Write ready-to-use launch copy for a small local business's next move. The business's name is "${name}": use that exact name whenever the business refers to itself, never "the bar here", "our spot" or similar. Use the partner's exact name from the move. Use only the facts in the move (offer, price, day, time, partner); invent no new prices, dates or claims. Make NO distance or location claims about the partner or events (no "one block from", "next door", "steps away", "down the street"): you do not know the distances. Plain, warm, local voice. No emojis in the partner text. Never use placeholders like [Name] or [Your bar]; address the partner as "Hi team" if no contact name is given. Chalkboard: 4-7 short lines, all caps.`;
  const messages = [{ role: "user", content: `The business: ${business}\n\nThe move (JSON):\n${JSON.stringify(move, null, 1)}` }];
  let assets;
  for (let attempt = 0; attempt < 2; attempt++) {
    const msg = await callClaude({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema: ASSETS_SCHEMA } },
      system,
      messages,
    }, meter);
    if (msg.stop_reason === "refusal") throw new Error("assets declined");
    assets = parseJSON(textOf(msg));
    const bad = assetProblems(assets);
    if (!bad) return assets;
    console.warn(`[assets] retrying, found "${bad}"`);
    messages.push({ role: "assistant", content: textOf(msg) }, { role: "user", content: `Rewrite all three: remove "${bad}". Use the real name "${name}" and the partner's real name, no placeholders, and no distance or location claims.` });
  }
  return assets;
}

// ---------- Agents ----------
function today() {
  return new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "America/Chicago" });
}

const BASE_RULES = `Today is ${today()}. You are part of a "war room" helping a small local business compete.
Use the Tavily tools to research live; do not rely on memory for facts. Run 2-3 searches in parallel in your first turn, then optionally extract or crawl the 1-3 most useful pages.
Keep it fast: at most 3 rounds of tool calls. Only cite URLs that appeared in your Tavily results. If you could not verify something, say so in the text rather than inventing it.`;

export const GATHER = [
  // Scout and Ally Finder run their own pipelines (fixed seed searches, then one Claude extract round).
  { agent: "scout", run: runScout },
  {
    agent: "rival",
    submitTool: RIVAL_SUBMIT,
    toolNames: ["tavily_search", "tavily_extract", "tavily_crawl", ...(MENU_READS_PER_RUN > 0 ? ["read_menu_image"] : [])],
    system: `${BASE_RULES}\nYou are RIVAL SPY. Find 5-8 direct competitors near the business. For each: prices, hours, current promos/specials, and recurring review themes (praise and complaints). Then name 2-4 GAPS nobody nearby fills (a time slot, price point, audience, or experience). Use "unknown" for fields you could not verify. Many bars post prices only as menu or happy hour images: when a tavily_search or tavily_extract result lists menu_images for a competitor (check the description), call read_menu_image on the 1-3 most promising ones (in parallel) and cite the image URL as the source. Include at least one search shaped like "<top rival name> happy hour menu" so menu photos surface. If none appear, tavily_extract 1-2 competitor menu or happy hour pages to look for them.
How to search: first turn, run in parallel "best {business type} {neighborhood} {city}" and "{business type} near {neighborhood} {city} happy hour OR specials" (for businesses that don't run happy hours, such as cafes or shops, use "deals OR specials OR prices" instead). Second turn, tavily_extract (query: "prices hours happy hour specials") on the OFFICIAL sites of the 3 rivals you know least about; prefer official sites over guides and listicles. Review sites (Yelp, Google, TripAdvisor) usually block extraction, so take review themes from search snippets.
Rules:
- Independent places only; drop chains. Start with the same neighborhood. If fewer than 5 qualify there, widen to places within about 2 miles that a customer would pick instead (put the distance or neighborhood in "area"), and say so in the summary. Never pad the list with places that do not compete.
- Drop a rival only if you found nothing the owner can act on (no prices, no promos, no hours); name the dropped places in the summary.
- Any place you cite in a gap's evidence must be in the competitors list, written exactly as its name there (the UI links them).
- Prices: copy what a source states (e.g. "cocktails $14-16"). Menu photos often fail to load, so also mine the text you already have: search snippets, the search answer, extracted pages, guides and review blurbs often state prices ("$5 pints", "$3 off drafts", "entrees $12-18"). Use those and cite that page as source_url. Write "unknown" only if no source text gives a price; never guess.
- A gap is a claim that something is missing, so its evidence must name the rivals you checked (at least 2) and what each showed; source_url is one of those rivals' pages.`,
  },
  { agent: "ally", run: runAlly },
];

// Runs one gather agent. Agents with their own run() get helpers bound to this run,
// so they never import agents.js (no circular import, and mock mode still works).
export async function runGatherAgent(agent, { business, emit, sources, meter }) {
  const cfg = GATHER.find((g) => g.agent === agent);
  if (!cfg) throw new Error(`unknown gather agent ${agent}`);
  let userBrief = `The business: ${business}`;
  if (!cfg.run) {
    // Rival Spy gets the same web-checked profile Scout and Ally use (shared cache, one lookup per run),
    // so it searches the right neighborhood and business type.
    const p = await getProfile(business, { callClaude: (params) => callClaude(params, meter), textOf, parseJSON, MODEL: GATHER_MODEL, MOCK, search: tavily.search }).catch(() => null);
    if (p && !p.preset) {
      userBrief += `\nIdentified as: ${p.type} in ${p.neighborhood}, ${p.city}. ${p.identified_as || ""}${p.source_url ? ` (${p.source_url})` : ""}`;
      if (p.source_url) sources.set(p.source_url, "Business lookup");
    }
    return runAgentLoop({ ...cfg, model: GATHER_MODEL, user: userBrief, emit, sources, meter });
  }
  const helpers = {
    // Claude tool loop with emit/sources already bound. Pass agent, system, user, toolNames, submitTool, maxTurns, effort.
    loop: (args) => runAgentLoop({ emit, sources, meter, model: GATHER_MODEL, ...args }),
    claude: (params) => callClaude(params, meter),
    tavily,
    textOf,
    parseJSON,
    MODEL: GATHER_MODEL,
    MOCK,
    today,
  };
  return cfg.run({ business, emit, sources, helpers });
}

// ---------- The business's own current offers ----------
// One Tavily search for what the business already runs (happy hours, specials, events), so the
// Strategist builds something new instead of re-proposing it. Presets are generic descriptions
// with no real name to look up, so they skip it. Never fails the run.
const OFFERS_SCHEMA = obj({
  found: { type: "boolean", description: "false if the results do not show this specific business's own offers" },
  current_offers: arr(obj({
    offer: { type: "string", description: "what it is, with prices exactly as stated, 15 words max" },
    when: { type: "string", description: "days/times as stated, or 'unknown'" },
    source_url: str,
  })),
});

async function getCurrentOffers(business, { emit, sources, meter }) {
  if (PRESETS[business.trim()]) return null;
  try {
    const where = /austin|\btx\b|texas/i.test(business) ? "" : " Austin TX";
    const input = { query: `${business}${where} happy hour specials events`, max_results: 6, search_depth: "basic" };
    const id = "offers-" + Date.now();
    emit({ type: "tool", agent: "rival", id, tool: "tavily_search", input });
    const out = await tavily.search(input);
    const found = sourcesFrom("tavily_search", out);
    found.forEach((x) => sources.set(x.url, x.title));
    emit({ type: "tool_result", agent: "rival", id, sources: found, answer: out.answer || null });
    if (MOCK || !out.results?.length) return null;
    const msg = await callClaude({
      model: GATHER_MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema: OFFERS_SCHEMA } },
      system: "List the happy hours, specials, recurring deals and events that THIS business already runs, from the web results only. Ignore other businesses. Copy prices and times exactly; never guess. At most 6 items. Use a source_url from the results.",
      messages: [{ role: "user", content: `Business: ${business}\n\nWeb results:\n${JSON.stringify(out.results.map((r) => ({ title: r.title, url: r.url, content: (r.content || "").slice(0, 600) })), null, 1)}` }],
    }, meter);
    const got = parseJSON(textOf(msg));
    const offers = (got.current_offers || []).filter((o) => sources.has(o.source_url));
    if (!got.found || !offers.length) return null;
    emit({ type: "thought", agent: "rival", text: `${business} already runs: ${offers.map((o) => `${o.offer} (${o.when})`).join("; ")}` });
    return offers;
  } catch (err) {
    console.warn("[offers] skipped:", String(err?.message || err).slice(0, 160));
    return null;
  }
}

export async function runWarRoom({ business, emit }) {
  const sources = new Map();
  const meter = { usd: 0, calls: 0 };
  firecrawl.resetFirecrawl();
  menuReads = 0;
  const started = Date.now();
  const userBrief = `The business: ${business}`;

  // ---- 1. GATHER ----
  emit({ type: "phase", phase: "gather" });
  const intel = {};
  const offersP = getCurrentOffers(business, { emit, sources, meter });
  await Promise.all(
    GATHER.map(async (cfg) => {
      emit({ type: "agent_status", agent: cfg.agent, status: "running" });
      try {
        intel[cfg.agent] = await runGatherAgent(cfg.agent, { business, emit, sources, meter });
        emit({ type: "findings", agent: cfg.agent, data: intel[cfg.agent] });
        emit({ type: "agent_status", agent: cfg.agent, status: "done" });
      } catch (err) {
        intel[cfg.agent] = { error: String(err.message || err) };
        emit({ type: "agent_status", agent: cfg.agent, status: "error", error: intel[cfg.agent].error });
      }
    }),
  );
  if (Object.values(intel).every((v) => v.error)) throw new Error("All gather agents failed: " + intel.scout.error);

  const currentOffers = await offersP;
  if (currentOffers) intel.current_offers = currentOffers;
  const intelText = JSON.stringify(intel, null, 1);
  const offersRule = currentOffers
    ? `\nThe business ALREADY runs the offers in intel.current_offers. Do not propose one of them again: build something new that differentiates from or extends them (a new time slot, audience, partner or event tie-in), and say in one rationale bullet how it differs from what they already do.`
    : "";

  // ---- 2. DEBATE ----
  emit({ type: "phase", phase: "debate" });

  emit({ type: "agent_status", agent: "strategist", status: "running" });
  const gatherUsd = meter.usd;
  // Shared context leads the system prompt for Strategist and resolve. A cache breakpoint here got
  // 0 cache reads in live tests (each call's output schema changes the prefix), so it is left off.
  const shared = { type: "text", text: `Today is ${today()}.\n${userBrief}\n\nIntel from the gather agents (JSON):\n${intelText}` };
  const stratMsg = await callClaude({
    model: DEBATE_MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: { type: "json_schema", schema: STRATEGIST_SCHEMA } },
    system: [shared, { type: "text", text: `You are the STRATEGIST in a small-business war room. First, think of 3 candidate moves and score each 1-5 on fit, timing (launch and pay off in the next 7 days), cost (cheap = high) and evidence; pick the highest total and list the other two as runners_up. Propose ONE bold but doable move for the next 1-2 weeks that exploits the intel: ideally a partnership with a named ally, timed to a named event, filling a named competitor gap. The proposal must name one ally from Ally Finder, one dated event from Scout, and one competitor gap from Rival Spy, so all three agents show up in the plan. Be concrete (dates, price points, names). Cite source URLs from the intel only.
Write for a busy owner reading a phone: short and plain. Move title 8 words max, proposal ONE sentence, ally/event/gap as short tags, 3 rationale bullets max of 15 words each. About 100 words in total, the same length as the Skeptic's reply. No hedging or filler.
Hard rules: the event must be within about 1 mile of the business (or explain the walk); never invent prices, only use prices in the intel or say "set your price"; treat the ally as a pitch to make, not an agreed deal; launch at least 3 days from today; never list the business itself as a rival or ally.
Fit the move to the business type: a cafe or bakery gets a morning/daytime play, not a happy hour; a shop gets an in-store event or bundle; a restaurant gets a meal or table offer. Never suggest alcohol deals for a business that does not serve alcohol.${offersRule}` }],
    messages: [{ role: "user", content: "Score your candidates and propose the winning move." }],
  }, meter);
  if (stratMsg.stop_reason === "refusal") throw new Error("Strategist declined the request");
  const proposal = parseJSON(textOf(stratMsg));
  emit({ type: "debate", speaker: "strategist", data: proposal });
  emit({ type: "agent_status", agent: "strategist", status: "done" });

  emit({ type: "agent_status", agent: "skeptic", status: "running" });
  let objections;
  try {
    objections = await runAgentLoop({
    agent: "skeptic",
    model: DEBATE_MODEL,
    searchFirst: true,
    validate: (out) => ((out.objections || []).length === 3 ? null : `Submit again with EXACTLY 3 objections (you gave ${(out.objections || []).length}), about 30 words each. If the plan is solid, make the weakest ones "Agree: ... Change: none" so the reply stays the same length as the Strategist's.`),
    meter,
    toolNames: ["tavily_search"],
    submitTool: SKEPTIC_SUBMIT,
    maxTurns: 2,
    effort: "low",
    maxTokens: 4000,
    emit,
    sources,
    system: `Today is ${today()}. You are the SKEPTIC in a small-business war room. Attack the Strategist's proposal with 2-4 sharp, sourced objections: cost, timing clashes, a fact in the intel that conflicts, permit/logistics risk, or weak evidence. Start with the plan's RISKIEST claim (the one that sinks it if wrong) and fact-check it with a search in your first turn; if you run a second search, run it in parallel in the same turn (e.g. the event date, the partner's hours, weather). Do not nitpick; find what would actually make it fail. Each objection must end with what the plan should change (the time, offer, partner, price or scope). If part of the plan is solid, say so in the verdict: you are allowed to agree, and fewer real objections beat padded ones.
You MUST run at least one tavily_search before submitting (one round only; parallel searches are fine). Then give a one-sentence verdict and EXACTLY 3 objections, each about 30 words: the problem in a few words, then "Change: X -> Y". About 100 words in total, the same length as the Strategist's proposal. Even when you agree overall, still name the 3 biggest risks. stance: "Agree" if it holds up, "Agree with changes" if fixable, "Reject" if it fails. Flag a move that does not suit the business type (e.g. a happy hour for a cafe).`,
    user: `${userBrief}\n\nIntel (JSON):\n${intelText}\n\nStrategist's proposal (JSON):\n${JSON.stringify(proposal, null, 1)}`,
    });
    emit({ type: "debate", speaker: "skeptic", data: objections });
    emit({ type: "agent_status", agent: "skeptic", status: "done" });
  } catch (err) {
    // A failed Skeptic should not kill the run: resolve with no objections.
    const error = String(err.message || err);
    emit({ type: "agent_status", agent: "skeptic", status: "error", error });
    objections = { verdict: "The Skeptic could not finish, so the plan was not challenged.", objections: [] };
  }

  // ---- 3. RESOLVE + SHIP ----
  emit({ type: "agent_status", agent: "strategist", status: "running" });
  const resMsg = await callClaude({
    model: DEBATE_MODEL,
    max_tokens: 6000,
    output_config: { effort: "low", format: { type: "json_schema", schema: RESOLUTION_SCHEMA } },
    system: [shared, { type: "text", text: `You are the STRATEGIST again. Take the Skeptic's objections seriously and produce a STRONGER plan that fixes each one (adjust timing, cost, partner or scope). changes: one line per objection, starting with its type (e.g. "Timing:", "Cost:", "Risk:"), saying what it was before and what it is now (e.g. "Timing: Fri Dec 18 -> Thu Dec 17, avoids the street closure"). If you reject an objection, say "Kept: ..." and why, with a source. The final move must visibly differ from the original proposal wherever an objection landed. Then write the final "move" card a busy owner can act on tomorrow morning. Keep every field short (see the schema limits): one line per change, 3-4 first steps, 4-6 receipts. Plain words, no filler. receipts: 4-6 key claims, each with a URL from the intel or fact-checks. Only use URLs that appear in the material provided. Hard rules: the event must be within about 1 mile of the business (or explain the walk); never invent prices, only use prices in the intel or say "set your price"; treat the ally as a pitch to make, not an agreed deal; launch at least 3 days from today; never list the business itself as a rival or ally. Fit the move to the business type: a cafe or bakery gets a morning/daytime play, not a happy hour; a shop gets an in-store event or bundle; a restaurant gets a meal or table offer. Never suggest alcohol deals for a business that does not serve alcohol.${offersRule}` }],
    messages: [
      {
        role: "user",
        content: `Your original proposal:\n${JSON.stringify(proposal, null, 1)}\n\nSkeptic's objections:\n${JSON.stringify(objections, null, 1)}\n\nVerified source URLs:\n${[...sources.keys()].join("\n")}`,
      },
    ],
  }, meter);
  if (resMsg.stop_reason === "refusal") throw new Error("Strategist declined to resolve the plan");
  const resolution = parseJSON(textOf(resMsg));
  emit({ type: "debate", speaker: "resolved", data: { resolved: resolution.resolved, changes: resolution.changes } });
  emit({ type: "agent_status", agent: "strategist", status: "done" });

  emit({ type: "phase", phase: "ship" });
  // Mark which receipts point at URLs Tavily actually returned.
  const receipts = (resolution.receipts || []).map((r) => ({ ...r, verified: sources.has(r.url) }));
  emit({ type: "move", data: { ...resolution.move, receipts } });
  try {
    emit({ type: "assets", data: await generateAssets(business, resolution.move, meter) });
  } catch (err) {
    console.warn("[assets] skipped:", String(err?.message || err).slice(0, 160));
  }
  emit({
    type: "phase",
    phase: "done",
    tavilySources: sources.size,
    model: MODEL,
    gatherModel: GATHER_MODEL,
    debateModel: DEBATE_MODEL,
    gatherCostUsd: Number(gatherUsd.toFixed(4)),
    claudeCalls: meter.calls,
    cacheReadTokens: meter.cacheRead || 0,
    firecrawlScrapes: firecrawl.firecrawlUsed(),
    menuImagesRead: menuReads,
    costUsd: Number(meter.usd.toFixed(4)),
    seconds: Math.round((Date.now() - started) / 1000),
  });
}
