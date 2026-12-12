// Run one gather agent from the terminal and print what it found.
//
//   node scripts/try-agent.js scout rainey
//   node scripts/try-agent.js ally "Coffee roaster in East Austin"
//   MOCK=1 node scripts/try-agent.js scout rainey     (no API calls)
//
// Preset shortcuts: rainey, mueller, soco. Anything else is used as the business text.

import "dotenv/config";
import { runGatherAgent } from "../lib/agents.js";
import { PRESETS } from "../lib/profile.js";

const [agent = "scout", which = "rainey"] = process.argv.slice(2);
const presetKeys = Object.keys(PRESETS);
const shortcut = { rainey: presetKeys[0], mueller: presetKeys[1], soco: presetKeys[2] };
const business = shortcut[which.toLowerCase()] || which;

const sources = new Map();
const started = Date.now();
const sec = () => ((Date.now() - started) / 1000).toFixed(1).padStart(5);
let searches = 0;
let extracts = 0;

const emit = (e) => {
  if (e.type === "tool") {
    if (e.tool === "tavily_search") searches++;
    else extracts++;
    const what = e.input.query ? `"${e.input.query}"` : "";
    const urls = e.input.urls ? ` ${e.input.urls.join(" ")}` : "";
    console.log(`${sec()}s  ${e.tool} ${what}${urls}`);
  } else if (e.type === "tool_result" && e.error) {
    console.log(`${sec()}s  ! tool error: ${e.error}`);
  } else if (e.type === "thought") {
    console.log(`${sec()}s  (thought) ${e.text.slice(0, 160).replace(/\s+/g, " ")}`);
  }
};

console.log(`Agent:    ${agent}\nBusiness: ${business}\nModel:    ${process.env.MOCK === "1" ? "MOCK" : process.env.CLAUDE_MODEL || "claude-opus-5-5"}\n`);
try {
  const out = await runGatherAgent(agent, { business, emit, sources });
  console.log(`\n=== Findings (${sec().trim()}s, ${searches} searches, ${extracts} extracts, ${sources.size} sources)\n`);
  console.log(JSON.stringify(out, null, 2));
  // Check only source_url fields: that's what the receipts rule covers (contact fields may hold URLs too).
  const cited = [...(out.items || []), ...(out.allies || []), ...(out.competitors || [])].map((i) => i.source_url).filter(Boolean);
  const bad = cited.filter((u) => !sources.has(u));
  console.log(`\nCited URLs: ${cited.length}, not returned by Tavily this run: ${bad.length}`);
  bad.forEach((u) => console.log(`  - ${u}`));
} catch (err) {
  console.error(`\nFAILED after ${sec().trim()}s: ${err.message}`);
  process.exit(1);
}
