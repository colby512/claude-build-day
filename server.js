import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runWarRoom, MODEL } from "./lib/agents.js";
import { spentToday, BUDGET_USD } from "./lib/budget.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPLAYS = path.join(here, "replays");
fs.mkdirSync(REPLAYS, { recursive: true });

const app = express();
app.use(express.static(path.join(here, "public")));

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

function sse(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  res.on("close", () => clearInterval(ping));
  return (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
}

app.get("/api/config", (_req, res) => {
  res.json({
    mock: process.env.MOCK === "1",
    hasAnthropic: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    hasTavily: !!process.env.TAVILY_API_KEY,
    model: MODEL,
    spentTodayUsd: Number(spentToday().toFixed(2)),
    budgetUsd: BUDGET_USD,
  });
});

// Live run: streams every agent step as Server-Sent Events, and records it for replay.
app.get("/api/run", async (req, res) => {
  const business = String(req.query.business || "").trim().slice(0, 300);
  if (!business) return res.status(400).json({ error: "business is required" });

  const send = sse(res);
  const started = Date.now();
  const log = [];
  let closed = false;
  res.on("close", () => (closed = true));

  const emit = (event) => {
    log.push({ t: Date.now() - started, event });
    if (!closed) send(event);
  };

  console.log(`[run] ${business}`);
  try {
    await runWarRoom({ business, emit });
    // Mock runs never overwrite real replays (the offline demo safety net).
    const id = process.env.MOCK === "1" ? `mock-${slug(business)}` : slug(business);
    fs.writeFileSync(path.join(REPLAYS, `${id}.json`), JSON.stringify({ business, savedAt: new Date().toISOString(), log }));
    if (!closed) send({ type: "saved", replay: id });
  } catch (err) {
    console.error("[run] failed:", err);
    if (!closed) send({ type: "error", message: String(err?.message || err) });
  }
  if (!closed) send({ type: "end" });
  res.end();
});

app.get("/api/replays", (_req, res) => {
  const items = fs
    .readdirSync(REPLAYS)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const { business, savedAt } = JSON.parse(fs.readFileSync(path.join(REPLAYS, f), "utf8"));
      return { id: f.replace(/\.json$/, ""), business, savedAt };
    });
  res.json(items);
});

// Replay a saved run with its original timing (sped up), as a demo safety net.
app.get("/api/replay/:id", async (req, res) => {
  const file = path.join(REPLAYS, `${slug(req.params.id)}.json`);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "no such replay" });
  const { log } = JSON.parse(fs.readFileSync(file, "utf8"));
  const speed = Math.max(1, Math.min(10, Number(req.query.speed) || 3));
  const send = sse(res);
  let closed = false;
  res.on("close", () => (closed = true));
  let prev = 0;
  for (const { t, event } of log) {
    if (closed) return;
    await new Promise((r) => setTimeout(r, Math.min(4000, (t - prev) / speed)));
    prev = t;
    send(event);
  }
  send({ type: "end" });
  res.end();
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`War Room running at http://localhost:${port}${process.env.MOCK === "1" ? "  (MOCK mode)" : ""}`);
  if (process.env.MOCK !== "1") {
    if (!process.env.TAVILY_API_KEY) console.warn("  ! TAVILY_API_KEY missing (add it to .env)");
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) console.warn("  ! ANTHROPIC_API_KEY missing (add it to .env)");
  }
});
