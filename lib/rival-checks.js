// Checks for Rival Spy's submit_rivals output. Pure functions, no API calls, so they run in
// unit tests and on every live run. IDs refer to _scratch/2026-12-12__rival-spy/spec.md.

export const RIVAL_FIELDS = ["name", "area", "prices", "hours", "promos", "review_themes", "source_url"];
const GAP_FIELDS = ["gap", "evidence", "source_url"];

const list = (v) => (Array.isArray(v) ? v : []);
const isUnknown = (v) => typeof v !== "string" || /^\s*(unknown|n\/a|none found)?\s*$/i.test(v);
// Ways a rival is named in prose: "Veracruz Fonda & Bar" is cited as "Veracruz", "Santa Catarina - Cherrywood"
// as "Santa Catarina". Forms: the name without parentheses or a leading "The"; the part before " - ", " & "
// or " | "; and the first word if it has 5+ letters (shorter first words such as "Keep" or "Half" are too common).
const nameForms = (name) => {
  const full = name.replace(/\(.*?\)/g, "").replace(/^the\s+/i, "").trim().toLowerCase();
  const head = full.split(/\s+(?:-|–|&|\|)\s+/)[0];
  const first = full.split(/\s+/)[0];
  return [...new Set([full, head, first.length >= 5 ? first : null].filter(Boolean))];
};

// Shape check. Managed Agents custom tools have no strict mode, so the runner sends these
// problems back to the agent and it submits again (DESIGN-CLIENT-SUBMIT-CHECK).
export function schemaProblems(out) {
  const p = [];
  if (typeof out?.summary !== "string") p.push("summary must be a string");
  if (!Array.isArray(out?.competitors)) p.push("competitors must be an array");
  if (!Array.isArray(out?.gaps)) p.push("gaps must be an array");
  list(out?.competitors).forEach((c, i) =>
    RIVAL_FIELDS.forEach((f) => typeof c?.[f] !== "string" && p.push(`competitors[${i}].${f} must be a string`)),
  );
  list(out?.gaps).forEach((g, i) =>
    GAP_FIELDS.forEach((f) => typeof g?.[f] !== "string" && p.push(`gaps[${i}].${f} must be a string`)),
  );
  return p;
}

// Measures one run. `sources` is the set of URLs Tavily returned during the run.
export function measure(output, sources, elapsedS) {
  const rivals = list(output?.competitors);
  const gaps = list(output?.gaps);
  const forms = rivals.map((r) => nameForms(String(r.name)));
  const rivalsNamed = (text) => forms.filter((f) => f.some((n) => String(text).toLowerCase().includes(n))).length;
  return {
    submitted: !!output,
    elapsed_s: elapsedS,
    rivals: rivals.length,
    rivals_verified: rivals.filter((r) => sources.has(r.source_url)).length,
    // Same rule as the prompt: a rival is empty when it has nothing the owner can act on.
    empty_rivals: rivals.filter((r) => isUnknown(r.prices) && isUnknown(r.promos) && isUnknown(r.hours)).map((r) => r.name),
    unknown_fields: rivals.reduce((n, r) => n + RIVAL_FIELDS.filter((f) => isUnknown(r[f])).length, 0),
    gaps: gaps.length,
    gaps_verified: gaps.filter((g) => sources.has(g.source_url)).length,
    gaps_naming_2_rivals: gaps.filter((g) => rivalsNamed(g.evidence) >= 2).length,
  };
}

// Pass/fail rules for one run. Returns the failed rules; an empty list is a pass.
export function failures(m) {
  const f = [];
  if (!m.submitted) return ["no submit_rivals output"];
  // SCENARIO-THIN-NEIGHBORHOOD allows fewer than 5 real rivals, but fewer than 3 is too thin to use.
  if (m.rivals < 3 || m.rivals > 8) f.push(`rivals ${m.rivals}, want 3-8 (5-8 normally)`);
  if (m.rivals_verified < m.rivals) f.push(`REQ-RECEIPT-PER-RIVAL: ${m.rivals - m.rivals_verified} rival URLs not returned by Tavily`);
  if (m.empty_rivals.length) f.push(`ISSUE-EMPTY-RIVALS: no prices, promos or hours for ${m.empty_rivals.join(", ")}`);
  if (m.gaps < 2 || m.gaps > 4) f.push(`gaps ${m.gaps}, want 2-4`);
  if (m.gaps_verified < m.gaps) f.push(`REQ-RECEIPT-PER-RIVAL: ${m.gaps - m.gaps_verified} gap URLs not returned by Tavily`);
  if (m.gaps_naming_2_rivals < m.gaps) f.push(`REQ-GAP-NAMES-CHECKED: ${m.gaps - m.gaps_naming_2_rivals} gaps name fewer than 2 listed rivals`);
  if (m.elapsed_s > 60) f.push(`CONSTR-GATHER-UNDER-60S: took ${m.elapsed_s}s`);
  return f;
}
