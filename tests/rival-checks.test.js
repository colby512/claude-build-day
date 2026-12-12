// Offline tests for Rival Spy: no API calls, no credits. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { schemaProblems, measure, failures } from "../lib/rival-checks.js";

// A real live run (Rainey St, 2026-12-12) before the ISSUE-EMPTY-RIVALS fix.
const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/rival-rainey-v1.json", import.meta.url)));
const sources = new Set(fx.sources);
const clone = () => structuredClone(fx.output);
const fails = (out, s = sources, t = fx.elapsed_s) => failures(measure(out, s, t));

test("real run: shape is valid", () => {
  assert.deepEqual(schemaProblems(fx.output), []);
});

test("real run: flags the two rivals with nothing actionable, nothing else", () => {
  const f = fails(fx.output);
  assert.equal(f.length, 1);
  assert.match(f[0], /ISSUE-EMPTY-RIVALS.*Lucille.*Augustine/);
});

test("real run without the empty rivals passes", () => {
  const out = clone();
  out.competitors = out.competitors.filter((r) => !/Lucille|Augustine/.test(r.name));
  assert.deepEqual(fails(out), []);
});

const passing = () => {
  const out = clone();
  out.competitors = out.competitors.filter((r) => !/Lucille|Augustine/.test(r.name));
  return out;
};

test("a rival URL Tavily never returned fails (REQ-RECEIPT-PER-RIVAL)", () => {
  const out = passing();
  out.competitors[0].source_url = "https://made-up.example.com/menu";
  assert.match(fails(out).join(), /REQ-RECEIPT-PER-RIVAL: 1 rival/);
});

test("a gap naming only one rival fails (REQ-GAP-NAMES-CHECKED)", () => {
  const out = passing();
  out.gaps[0].evidence = "Half Step has no weekend deal.";
  assert.match(fails(out).join(), /REQ-GAP-NAMES-CHECKED: 1 gaps/);
});

test("too few rivals fails; 3 is allowed (SCENARIO-THIN-NEIGHBORHOOD)", () => {
  const out = passing();
  out.competitors = out.competitors.slice(0, 2);
  assert.match(fails(out).join(), /rivals 2/);
  const three = passing();
  three.competitors = three.competitors.slice(0, 3);
  assert.doesNotMatch(fails(three).join(), /rivals \d/);
});

test("over 60 seconds fails (CONSTR-GATHER-UNDER-60S)", () => {
  assert.match(fails(passing(), sources, 61).join(), /CONSTR-GATHER-UNDER-60S/);
});

test("no output fails", () => {
  assert.deepEqual(fails(null), ["no submit_rivals output"]);
});

test("bad shape is reported field by field", () => {
  const out = passing();
  delete out.competitors[1].hours;
  out.gaps = "none";
  assert.deepEqual(schemaProblems(out), ["gaps must be an array", "competitors[1].hours must be a string"]);
});

// Real runs (2026-12-12) that the first checks failed wrongly: gap evidence cites "Veracruz" for
// "Veracruz Fonda & Bar" (ISSUE-NAME-MATCH-STRICT), and a rival with hours only was called empty
// (ISSUE-CHECK-PROMPT-MISMATCH). Read by hand: each gap names 2+ listed rivals.
for (const name of ["rival-mueller-v2", "rival-soco-v2"]) {
  test(`${name}: thin-neighborhood run passes`, () => {
    const r = JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
    assert.deepEqual(failures(measure(r.output, new Set(r.sources), r.elapsed_s)), []);
  });
}

test("a short first word alone does not count as naming a rival", () => {
  const out = { summary: "", competitors: [{ name: "Keep It Classic VTG" }, { name: "Half Step" }], gaps: [{ evidence: "keep half of it" }] };
  assert.equal(measure(out, new Set(), 1).gaps_naming_2_rivals, 0);
});

test("app pipeline in mock mode emits Rival Spy findings with a valid shape", async () => {
  process.env.MOCK = "1";
  const { runWarRoom } = await import("../lib/agents.js?mock");
  const events = [];
  await runWarRoom({ business: "Craft cocktail bar on Rainey St, Austin TX", emit: (e) => events.push(e) });
  const findings = events.find((e) => e.type === "findings" && e.agent === "rival");
  assert.ok(findings, "no rival findings event");
  assert.deepEqual(schemaProblems(findings.data), []);
  assert.ok(events.some((e) => e.type === "move"), "pipeline did not reach the move card");
});
