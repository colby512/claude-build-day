// Rival Spy standalone runner on Claude Managed Agents.
// Runs only the Rival Spy agent for one business, so its prompt can be tuned without
// spending credits on the other four agents.
//
//   node scripts/rival.js rainey|mueller|soco|"<your business and where it is>"
//
// Anthropic hosts the agent loop. The Tavily tools and submit_rivals are custom tools:
// this script runs them and sends the results back. The agent's prompt, schema and Tavily
// tools come from lib/agents.js (GATHER rival block), so the runner and the app stay in step.
// Each run writes runs/rival-<slug>-<time>.json with the output, every tool call and the checks.

import "dotenv/config";
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL, TAVILY_TOOLS, RIVAL_SUBMIT, GATHER, runTavilyTool, sourcesFrom } from "../lib/agents.js";

const PRESETS = {
  rainey: "Craft cocktail bar on Rainey St, Austin TX",
  mueller: "Family-owned Tex-Mex restaurant in Mueller, Austin TX",
  soco: "Vintage clothing boutique on South Congress Ave (SoCo), Austin TX",
};
const STATE_FILE = ".rival-agent.json"; // agent and environment IDs, created on the first run
const TIME_LIMIT_MS = Number(process.env.RIVAL_TIME_LIMIT_MS || 120_000);
const BUDGET_CENTS = process.env.RIVAL_BUDGET_CENTS || "300"; // hard cap per session, USD cents

const arg = process.argv[2];
if (!arg) {
  console.error(`usage: node scripts/rival.js ${Object.keys(PRESETS).join("|")}|"<business and where it is>"`);
  process.exit(2);
}
const business = PRESETS[arg] || arg;
const slug = (PRESETS[arg] ? arg : arg.toLowerCase().replace(/[^a-z0-9]+/g, "-")).slice(0, 40);

const rival = GATHER.find((g) => g.agent === "rival");
const tools = [...rival.toolNames.map((n) => TAVILY_TOOLS[n]), RIVAL_SUBMIT].map((t) => ({
  type: "custom",
  name: t.name,
  description: t.description,
  input_schema: t.input_schema,
  permission_policy: { type: "always_allow" }, // read-only web lookups and a submit; nothing to approve
}));
const model = { id: MODEL, effort: "low" }; // same effort the app's gather agents use

const client = new Anthropic({ maxRetries: 5 });
const sessions = client.beta.sessions;
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + "s";

// ---------- one-time setup: environment + agent ----------
async function setup() {
  if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  // The sandbox is unused (every tool runs here), so it gets no network access.
  const env = await client.beta.environments.create({ name: "rival-spy", config: { type: "cloud", networking: { type: "limited" } } });
  const agent = await client.beta.agents.create({ name: "Rival Spy", model, system: rival.system, tools });
  const ids = { environment_id: env.id, agent_id: agent.id };
  fs.writeFileSync(STATE_FILE, JSON.stringify(ids, null, 2));
  console.log(`created environment ${env.id} and agent ${agent.id} (saved to ${STATE_FILE})`);
  return ids;
}

// Each session sends the current prompt and tools as overrides, so edits in lib/agents.js
// take effect on the next run without updating the stored agent.
async function startSession(ids) {
  const params = {
    agent: { type: "agent_with_overrides", id: ids.agent_id, model, system: rival.system, tools },
    environment_id: ids.environment_id,
    title: `Rival Spy: ${business}`,
    budget: { type: "limit", max_list_cost: { amount: BUDGET_CENTS, currency: "USD" } },
  };
  try {
    return await sessions.create({ ...params, async_tools: { type: "enabled" } });
  } catch (err) {
    if (!String(err?.message).includes("async_tools_unsupported")) throw err;
    console.log("async tools not available for this model; running without them");
    return sessions.create(params);
  }
}

// ---------- the submit check (Managed Agents custom tools have no strict mode) ----------
const RIVAL_FIELDS = ["name", "area", "prices", "hours", "promos", "review_themes", "source_url"];
function schemaProblems(out) {
  const p = [];
  if (typeof out?.summary !== "string") p.push("summary must be a string");
  if (!Array.isArray(out?.competitors)) p.push("competitors must be an array");
  if (!Array.isArray(out?.gaps)) p.push("gaps must be an array");
  (out?.competitors || []).forEach((c, i) =>
    RIVAL_FIELDS.forEach((f) => typeof c?.[f] !== "string" && p.push(`competitors[${i}].${f} must be a string`)),
  );
  (out?.gaps || []).forEach((g, i) =>
    ["gap", "evidence", "source_url"].forEach((f) => typeof g?.[f] !== "string" && p.push(`gaps[${i}].${f} must be a string`)),
  );
  return p;
}

// ---------- run ----------
const ids = await setup();
const session = await startSession(ids);
console.log(`session ${session.id}  model ${MODEL}  business: ${business}`);
console.log(`trace: https://platform.claude.com/workspaces/default/agents/sessions/${session.id}`);

const sources = new Map(); // every URL Tavily returned this run: the receipts that can turn green
const toolLog = [];
const handled = new Set(); // event IDs already acted on (the history and the stream can repeat one)
const pending = [];
let output = null;
let done = false;
let timedOut = false;

async function reply(callId, text, isError = false) {
  await sessions.events.send(session.id, {
    events: [{ type: "user.custom_tool_result", custom_tool_use_id: callId, content: [{ type: "text", text }], is_error: isError }],
  });
}

async function runCall(ev) {
  if (ev.name === RIVAL_SUBMIT.name) {
    const problems = schemaProblems(ev.input);
    if (problems.length) {
      console.log(`${secs()}  SUBMIT rejected: ${problems.slice(0, 3).join("; ")}`);
      return reply(ev.id, `Not accepted. Fix and call ${RIVAL_SUBMIT.name} again: ${problems.join("; ")}`, true);
    }
    output = ev.input;
    console.log(`${secs()}  SUBMIT ${output.competitors.length} rivals, ${output.gaps.length} gaps`);
    return reply(ev.id, "Received. You are done; do not call any more tools.");
  }
  const started = Date.now();
  const entry = { name: ev.name, input: ev.input, at_s: +((started - t0) / 1000).toFixed(1) };
  toolLog.push(entry);
  const label = ev.name.replace("tavily_", "").toUpperCase();
  console.log(`${secs()}  ${label} ${JSON.stringify(ev.input.query || ev.input.urls || ev.input.url)}`);
  try {
    const out = await runTavilyTool(ev.name, ev.input);
    const found = sourcesFrom(ev.name, out);
    found.forEach((s) => sources.set(s.url, s.title));
    Object.assign(entry, { ms: Date.now() - started, sources: found.length, failed: out.failed?.length || 0 });
    await reply(ev.id, JSON.stringify(out));
  } catch (err) {
    entry.error = String(err.message || err);
    console.log(`${secs()}  ${label} failed: ${entry.error}`);
    await reply(ev.id, entry.error, true);
  }
}

function handle(ev) {
  if (!ev.id || handled.has(ev.id)) return;
  handled.add(ev.id);
  switch (ev.type) {
    case "agent.message":
      for (const b of ev.content) if (b.type === "text" && b.text.trim()) console.log(`${secs()}  says: ${b.text.trim().slice(0, 300)}`);
      break;
    case "agent.custom_tool_use":
      // always_allow on every tool, so anything but "allow" means the server closed the call itself.
      if (ev.evaluated_permission !== "allow") {
        console.log(`${secs()}  skipping ${ev.name}: permission ${ev.evaluated_permission}`);
        break;
      }
      pending.push(runCall(ev).catch((err) => console.error(`${secs()}  could not answer ${ev.name}: ${err.message}`)));
      break;
    case "session.error":
      console.log(`${secs()}  session error: ${ev.error?.message}`);
      break;
    case "session.status_idle":
      if (ev.stop_details) console.log(`${secs()}  stopped early: ${ev.stop_details.type}`);
      if (ev.stop_reason.type !== "requires_action") done = true;
      break;
    case "session.status_terminated":
      done = true;
      break;
  }
}

const timer = setTimeout(async () => {
  timedOut = true;
  console.log(`${secs()}  time limit ${TIME_LIMIT_MS / 1000}s reached, interrupting`);
  await sessions.events.send(session.id, { events: [{ type: "user.interrupt" }] }).catch(() => {});
}, TIME_LIMIT_MS);

let kickedOff = false;
while (!done) {
  const stream = await sessions.events.stream(session.id); // open before sending, so no event is missed
  try {
    if (!kickedOff) {
      await sessions.events.send(session.id, {
        events: [{ type: "user.message", content: [{ type: "text", text: `The business: ${business}` }] }],
      });
      kickedOff = true;
    } else {
      for await (const ev of sessions.events.list(session.id)) if (ev.processed_at) handle(ev); // catch up after a reconnect
    }
    for await (const ev of stream) {
      handle(ev);
      if (done) break;
    }
  } catch (err) {
    console.log(`${secs()}  stream dropped (${err.message}), reconnecting`);
  } finally {
    stream.controller.abort();
  }
}
clearTimeout(timer);
await Promise.allSettled(pending);

// ---------- checks against the scenarios ----------
const elapsed = +((Date.now() - t0) / 1000).toFixed(1);
const verified = (url) => sources.has(url);
const rivals = output?.competitors || [];
const gaps = output?.gaps || [];
const checks = {
  submitted: !!output,
  elapsed_s: elapsed,
  under_60s: elapsed <= 60, // CONSTR-GATHER-UNDER-60S
  timed_out: timedOut,
  rivals: rivals.length,
  rivals_5_to_8: rivals.length >= 5 && rivals.length <= 8,
  rivals_verified: rivals.filter((r) => verified(r.source_url)).length,
  gaps: gaps.length,
  gaps_verified: gaps.filter((g) => verified(g.source_url)).length,
  unknown_fields: rivals.reduce((n, r) => n + RIVAL_FIELDS.filter((f) => /^unknown$/i.test(r[f]?.trim())).length, 0),
  tavily_calls: toolLog.length,
  tavily_errors: toolLog.filter((t) => t.error).length,
};

fs.mkdirSync("runs", { recursive: true });
const file = `runs/rival-${slug}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(file, JSON.stringify({ business, model: MODEL, session_id: session.id, checks, output, tool_calls: toolLog, sources: Object.fromEntries(sources) }, null, 2));

console.log("");
if (output) {
  console.log(output.summary);
  for (const r of rivals) console.log(`  ${verified(r.source_url) ? "[v]" : "[ ]"} ${r.name} (${r.area}) | ${r.prices} | ${r.hours} | ${r.promos}`);
  console.log("gaps:");
  for (const g of gaps) console.log(`  ${verified(g.source_url) ? "[v]" : "[ ]"} ${g.gap}\n      evidence: ${g.evidence}`);
}
console.log("\nchecks:", JSON.stringify(checks));
console.log(`saved ${file}   ([v] = URL came back from Tavily this run)`);
process.exit(output ? 0 : 1);
