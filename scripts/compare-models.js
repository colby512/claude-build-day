// One live War Room run, summarized as JSON for model comparisons.
// Usage: GATHER_MODEL=... DEBATE_MODEL=... node scripts/compare-models.js out.json ["business"]
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { runWarRoom } from "../lib/agents.js";

const [out = "compare.json", business = "Craft cocktail bar on Rainey St, Austin TX"] = process.argv.slice(2);
const log = [];
const t0 = Date.now();
const emit = (e) => log.push({ t: Math.round((Date.now() - t0) / 1000), ...e });
let error = null;
try { await runWarRoom({ business, emit }); } catch (err) { error = String(err.message || err); }
const pick = (f) => log.filter(f);
const done = log.find((e) => e.type === "phase" && e.phase === "done") || {};
const findings = Object.fromEntries(pick((e) => e.type === "findings").map((e) => [e.agent, e.data]));
const gatherEnd = pick((e) => e.type === "phase" && e.phase === "debate")[0]?.t;
const summary = {
  gatherModel: process.env.GATHER_MODEL, debateModel: process.env.DEBATE_MODEL, error, gatherSeconds: gatherEnd, ...done,
  agentErrors: pick((e) => e.type === "agent_status" && e.status === "error").map((e) => `${e.agent}: ${e.error}`),
  counts: { events: findings.scout?.events?.length ?? findings.scout?.items?.length, rivals: findings.rival?.competitors?.length, gaps: findings.rival?.gaps?.length, allies: findings.ally?.allies?.length },
  toolCalls: pick((e) => e.type === "tool").length,
  debate: pick((e) => e.type === "debate").map((e) => ({ speaker: e.speaker, data: e.data })),
  move: pick((e) => e.type === "move")[0]?.data,
};
writeFileSync(out, JSON.stringify({ summary, log }, null, 1));
console.log(JSON.stringify({ ...summary, debate: undefined, move: undefined }));
