// MOCK=1 mode: fake Claude + fake Tavily so the UI and agent loop can be exercised
// without API keys. All data is obviously placeholder and links to example.com.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const id = () => `toolu_mock_${++n}`;

export const mockTavily = {
  async search({ query }) {
    await sleep(600 + Math.random() * 800);
    const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    return {
      answer: `[MOCK] Tavily answer for "${query}"`,
      results: [1, 2, 3].map((i) => ({ title: `[MOCK] Result ${i} for ${query}`, url: `https://example.com/${slug}/${i}`, content: "placeholder" })),
    };
  },
  async extract({ urls }) {
    await sleep(700);
    return { results: urls.map((u) => ({ url: u, content: "[MOCK] extracted page" })), failed: [] };
  },
  async crawl({ url }) {
    await sleep(900);
    return { base_url: url, results: [1, 2].map((i) => ({ url: `${url}/page${i}`, content: "[MOCK]" })) };
  },
};

function toolUse(name, input) {
  return { type: "tool_use", id: id(), name, input };
}
function reply(content, stop_reason = "tool_use") {
  return { content, stop_reason, model: "mock" };
}
function seenUrls(messages) {
  const urls = [];
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type !== "tool_result" || b.is_error) continue;
      try {
        const out = JSON.parse(b.content);
        (out.results || []).forEach((r) => urls.push(r.url));
      } catch {}
    }
  }
  return urls.length ? urls : ["https://example.com/none"];
}

export function mockClient() {
  return {
    beta: {
      messages: {
        async create(params) {
          await sleep(500 + Math.random() * 700);
          const { messages, tools = [], output_config = {} } = params;
          const submit = tools.find((t) => t.name?.startsWith("submit_"));
          const props = output_config.format?.schema?.properties || {};

          if (props.move_title) {
            return reply([{ type: "text", text: JSON.stringify({
              move_title: "[MOCK] Pre-show partner night",
              proposal: "[MOCK] Partner with the venue next door for a ticket-stub discount the night of the big show.",
              rationale: [{ point: "[MOCK] Big show nearby Friday", source_url: seenUrlsFromText(messages)[0] }],
            }) }], "end_turn");
          }
          if (props.resolved) {
            const urls = seenUrlsFromText(messages);
            return reply([{ type: "text", text: JSON.stringify({
              resolved: "Resolved: [MOCK] run the partner night Thursday instead, with a capped discount.",
              changes: ["[MOCK] Moved to Thursday to avoid the street closure", "[MOCK] Capped discount at $3"],
              move: {
                headline: "[MOCK] Thursday Ticket-Stub Night with the venue next door",
                the_play: "[MOCK] Show a ticket stub, get $3 off the signature item from 5-7pm.",
                partner: "[MOCK] The Venue",
                when: "[MOCK] Thursday 5-7pm",
                why_now: "[MOCK] Big show + no rival runs an early special.",
                first_steps: ["[MOCK] Call the venue manager", "[MOCK] Post on Instagram", "[MOCK] Print a sidewalk sign"],
                expected_impact: "[MOCK] +30 covers",
                risks_handled: ["[MOCK] Rain plan: indoor only"],
              },
              receipts: urls.slice(0, 4).map((u, i) => ({ claim: `[MOCK] Claim ${i + 1}`, url: u })),
            }) }], "end_turn");
          }

          const last = messages[messages.length - 1];
          const afterTools = Array.isArray(last.content) && last.content.some((b) => b.type === "tool_result");
          const toolTurns = messages.filter((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result")).length;

          if (!afterTools) {
            const searches = submit.name === "submit_objections"
              ? [toolUse("tavily_search", { query: "[MOCK] fact-check event date" })]
              : [
                  toolUse("tavily_search", { query: `[MOCK] ${submit.name} query A`, topic: "news", time_range: "week" }),
                  toolUse("tavily_search", { query: `[MOCK] ${submit.name} query B` }),
                ];
            return reply([{ type: "text", text: "[MOCK] Starting with a couple of parallel searches." }, ...searches]);
          }
          if (toolTurns === 1 && submit.name === "submit_rivals") {
            const urls = seenUrls(messages);
            return reply([toolUse("tavily_extract", { urls: urls.slice(0, 2), query: "prices hours" })]);
          }
          const urls = seenUrls(messages);
          const u = (i) => urls[i % urls.length];
          const data = {
            submit_radar: { summary: "[MOCK] Busy week ahead.", items: [
              { kind: "event", title: "[MOCK] Big concert", when: "Fri 8pm", where: "Nearby venue", impact: "Pre-show crowd", source_url: u(0) },
              { kind: "closure", title: "[MOCK] Street closure", when: "Sat", where: "Main St", impact: "Less car traffic", source_url: u(1) },
              { kind: "weather", title: "[MOCK] Rain Sunday", when: "Sun", where: "City", impact: "Patio closed", source_url: u(2) },
            ] },
            submit_rivals: { summary: "[MOCK] Rivals are pricey and close early.", competitors: [
              { name: "[MOCK] Rival A", area: "2 blocks", prices: "$$$", hours: "4pm-2am", promos: "None", review_themes: "Slow service", source_url: u(0) },
              { name: "[MOCK] Rival B", area: "Same street", prices: "$$", hours: "5pm-12am", promos: "Taco Tuesday", review_themes: "Great patio", source_url: u(1) },
            ], gaps: [{ gap: "[MOCK] No early-evening special", evidence: "No rival lists one", source_url: u(2) }] },
            submit_allies: { summary: "[MOCK] Two strong partners.", allies: [
              { name: "[MOCK] The Venue", type: "Music venue", shared_customers: "Concertgoers", partnership_idea: "Ticket stub discount", source_url: u(0) },
              { name: "[MOCK] Yoga Loft", type: "Studio", shared_customers: "Young professionals", partnership_idea: "Post-class mocktail", source_url: u(1) },
            ] },
            submit_objections: { verdict: "[MOCK] Friday is a trap.", objections: [
              { type: "timing", point: "[MOCK] Street closure Friday blocks access", source_url: u(0) },
              { type: "cost", point: "[MOCK] Uncapped discount eats margin", source_url: u(1) },
            ] },
          }[submit.name];
          return reply([toolUse(submit.name, data)]);
        },
      },
    },
  };
}

function seenUrlsFromText(messages) {
  const text = JSON.stringify(messages);
  const urls = [...new Set(text.match(/https:\/\/example\.com\/[^"\\\s]+/g) || [])];
  return urls.length ? urls : ["https://example.com/none"];
}
