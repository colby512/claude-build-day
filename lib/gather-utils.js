// Helpers shared by the Scout and Ally Finder agents.

let seedId = 0;

// Run fixed Tavily searches in parallel. Each one is emitted exactly like a tool call
// Claude made itself, so the UI's query ticker and receipts work unchanged.
// queries: [{ query, topic?, time_range?, max_results? }]
// Returns [{ query, answer, results: [{ title, url, content, published_date }] }]; failed searches return no results.
export async function seedSearches({ agent, queries, tavily, emit, sources }) {
  return Promise.all(
    queries.map(async (input) => {
      const id = `seed_${agent}_${++seedId}`;
      emit({ type: "tool", agent, id, tool: "tavily_search", input });
      try {
        const out = await tavily.search(input);
        const found = out.results.map((r) => ({ title: r.title, url: r.url }));
        found.forEach((s) => sources.set(s.url, s.title));
        emit({ type: "tool_result", agent, id, sources: found, answer: out.answer || null });
        return { query: input.query, answer: out.answer || null, results: out.results };
      } catch (err) {
        emit({ type: "tool_result", agent, id, error: String(err.message || err) });
        return { query: input.query, answer: null, results: [], error: String(err.message || err) };
      }
    }),
  );
}

// Run one Tavily extract in code (not chosen by Claude), emitted like a tool call.
// Returns { results: [{ url, content }], failed } or null if it errored.
export async function seedExtract({ agent, urls, query, tavily, emit, sources, title }) {
  const id = `seed_${agent}_${++seedId}`;
  const input = query ? { urls, query } : { urls };
  emit({ type: "tool", agent, id, tool: "tavily_extract", input });
  try {
    const out = await tavily.extract(input);
    const found = out.results.filter((r) => r.content).map((r) => ({ title: title || r.url, url: r.url }));
    found.forEach((s) => sources.set(s.url, s.title));
    emit({ type: "tool_result", agent, id, sources: found });
    return out;
  } catch (err) {
    emit({ type: "tool_result", agent, id, error: String(err.message || err) });
    return null;
  }
}

// Format seed results as compact text for the prompt.
export function formatSearches(searches, maxChars = 500) {
  return searches
    .map((s) => {
      const head = `### Search: ${s.query}${s.error ? ` (failed: ${s.error})` : ""}`;
      const answer = s.answer ? `Tavily summary: ${s.answer}` : "";
      const rows = s.results.map((r) =>
        `- ${r.title}\n  URL: ${r.url}${r.published_date ? `\n  Published: ${r.published_date}` : ""}\n  ${String(r.content || "").slice(0, maxChars)}`);
      return [head, answer, ...rows].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

// Receipts rule: keep only items whose source_url Tavily returned during this run.
export function dropUnsourced(items, sources) {
  return (items || []).filter((i) => i && i.source_url && sources.has(i.source_url));
}

// The UI shows `summary` as a large headline. Keep it to one short line even if the
// model writes more: first sentence only, cut at a word boundary past `max` characters.
export function headline(text, max = 90) {
  let t = String(text || "").replace(/\s+/g, " ").trim();
  const firstSentence = t.match(/^.+?[.!?](\s|$)/);
  if (firstSentence) t = firstSentence[0].trim();
  t = t.replace(/\.$/, "");
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:\s-]+$/, "") + "…";
}
