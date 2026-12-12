// Daily spend guard. Every Claude call is priced from its real usage and added to a
// per-day ledger. If BUDGET_USD is set (e.g. 50 on a capped key), new calls fail fast once
// the day's total reaches it. Unset means no cap. Opus is blocked unless ALLOW_OPUS=1.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const LEDGER = path.join(here, "..", ".spend.json");
export const BUDGET_USD = Number(process.env.BUDGET_USD) > 0 ? Number(process.env.BUDGET_USD) : null;

// $ per million tokens: [input, output, cache read]
const PRICES = {
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "claude-opus-5-5": [4, 20, 0.2],
};

const day = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

function read() {
  try {
    const l = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
    if (l.day === day()) return l;
  } catch {}
  return { day: day(), usd: 0, calls: 0 };
}

export function spentToday() {
  return read().usd;
}

export function checkModel(model) {
  if (/opus/i.test(model) && process.env.ALLOW_OPUS !== "1") {
    throw new Error(`${model} is blocked by the budget guard (set ALLOW_OPUS=1 to allow it). Use claude-sonnet-5-5.`);
  }
  if (!PRICES[model]) throw new Error(`No price known for ${model}; add it to lib/budget.js`);
}

export function checkBudget() {
  const usd = spentToday();
  if (BUDGET_USD !== null && usd >= BUDGET_USD) throw new Error(`Daily budget reached: $${usd.toFixed(2)} of $${BUDGET_USD} spent today. Use a saved replay.`);
}

// Returns the cost of this call in dollars and adds it to today's ledger.
export function record(model, usage = {}) {
  const [pin, pout, pcache] = PRICES[model] || PRICES["claude-opus-5-5"];
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25;
  const cost = (input * pin + (usage.output_tokens || 0) * pout + (usage.cache_read_input_tokens || 0) * pcache) / 1e6;
  const l = read();
  l.usd += cost;
  l.calls += 1;
  const tmp = LEDGER + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(l));
  fs.renameSync(tmp, LEDGER);
  return cost;
}
