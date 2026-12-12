// Business profile shared by the gather agents.
// The server passes the business as free text. Presets get a hardcoded profile;
// anything else gets one small Claude call. Results are cached per business string,
// so Scout and Ally Finder share one lookup per run.

const AUSTIN = { lat: 30.2672, lon: -97.7431 };

// Keys must match the data-b strings of the preset buttons in public/index.html.
export const PRESETS = {
  "Craft cocktail bar on Rainey St, Austin TX": {
    type: "craft cocktail bar",
    neighborhood: "Rainey St",
    city: "Austin, TX",
    lat: 30.2588,
    lon: -97.7385,
    crowd_query: "downtown Austin concerts and events this week",
    ally_categories: ["taco truck", "late-night food", "hotel"],
    competitor_terms: ["bar", "pub", "lounge", "beer garden", "brewery", "taproom", "tap room", "wine bar", "cocktail", "saloon", "speakeasy", "icehouse", "nightclub"],
  },
  "Family-owned Tex-Mex restaurant in Mueller, Austin TX": {
    type: "family Tex-Mex restaurant",
    neighborhood: "Mueller",
    city: "Austin, TX",
    lat: 30.2988,
    lon: -97.705,
    crowd_query: "youth sports tournament Mueller Austin this week",
    ally_categories: ["ice cream shop", "kids sports league", "toy store"],
    competitor_terms: ["tex-mex", "mexican", "taqueria", "taco", "cantina", "burrito", "enchilada"],
  },
  "Vintage clothing boutique on South Congress Ave (SoCo), Austin TX": {
    type: "vintage clothing boutique",
    neighborhood: "South Congress",
    city: "Austin, TX",
    lat: 30.25,
    lon: -97.7495,
    crowd_query: "South Congress Austin holiday market live music this week",
    ally_categories: ["hair salon", "coffee shop", "live music venue"],
    competitor_terms: ["vintage", "thrift", "resale", "consignment", "clothing store", "apparel"],
  },
};

const PROFILE_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", description: "short business type, e.g. 'craft cocktail bar'" },
    neighborhood: { type: "string", description: "neighborhood or street area, e.g. 'Rainey St'" },
    city: { type: "string", description: "city and state, e.g. 'Austin, TX'" },
    identified_as: { type: "string", description: "one line: what and where the business is, from the web results (e.g. 'Brewery and taproom at 1701 E 6th St, East Austin'). Say 'not found in web results' if they don't show it." },
    source_url: { type: "string", description: "the web result URL that best identifies the business, or empty if none" },
    crowd_query: { type: "string", description: "one web search query for the biggest crowd-drawing event type likely near this business this week" },
    ally_categories: { type: "array", items: { type: "string" }, description: "exactly 3 non-competing business categories that share this business's customers" },
    competitor_terms: { type: "array", items: { type: "string" }, description: "5-12 short lowercase words or phrases naming direct competitor business types, e.g. for a coffee shop: 'coffee', 'cafe', 'espresso', 'tea house'. Avoid generic words other businesses use too, such as 'boutique', 'shop', 'studio' or 'house'." },
  },
  required: ["type", "neighborhood", "city", "identified_as", "source_url", "crowd_query", "ally_categories", "competitor_terms"],
  additionalProperties: false,
};

const cache = new Map();

// helpers: { callClaude, textOf, parseJSON, MODEL, MOCK, search }
export function getProfile(business, helpers) {
  const key = business.trim();
  if (!cache.has(key)) {
    const p = buildProfile(key, helpers).catch((err) => {
      cache.delete(key); // don't cache failures
      throw err;
    });
    cache.set(key, p);
  }
  return cache.get(key);
}

async function buildProfile(business, { callClaude, textOf, parseJSON, MODEL, MOCK, search }) {
  if (PRESETS[business]) return { business, preset: true, ...PRESETS[business] };

  if (MOCK) {
    return { business, preset: false, type: "local business", neighborhood: "Downtown", city: "Austin, TX", ...AUSTIN,
      crowd_query: "[MOCK] Austin events this week", ally_categories: ["coffee shop", "music venue", "hotel"], competitor_terms: [] };
  }

  // Look the name up on the web first, so a bare name like "Zilker Brewing Company" is
  // placed by its real address, not guessed from the words in it.
  let web = null;
  if (search) {
    const q = /austin|\btx\b|texas/i.test(business) ? business : `${business} Austin TX`;
    web = await search({ query: `${q} address`, max_results: 5, search_depth: "basic" }).catch((err) => {
      console.warn("[profile] lookup failed:", err.message);
      return null;
    });
  }
  const webText = web?.results?.length
    ? `\n\nWeb results for this name (use them to identify the business; trust them over the name's wording):\n${JSON.stringify(web.results.map((r) => ({ title: r.title, url: r.url, content: r.content.slice(0, 400) })), null, 1)}`
    : "";
  const msg = await callClaude({
    model: MODEL,
    max_tokens: 2000,
    output_config: { effort: "low", format: { type: "json_schema", schema: PROFILE_SCHEMA } },
    system: "Turn a small business name or description into a short profile for local web research. If web results are given, take the business type and neighborhood from them (its actual address), not from words in its name. If the city is missing, assume Austin, TX.",
    messages: [{ role: "user", content: business + webText }],
  });
  const p = parseJSON(textOf(msg));
  if (p.source_url && !web?.results?.some((r) => r.url === p.source_url)) p.source_url = "";
  // Coordinates are only used for the weather forecast; downtown Austin is close enough for custom input.
  return { business, preset: false, ...p, ally_categories: (p.ally_categories || []).slice(0, 3), ...AUSTIN };
}
