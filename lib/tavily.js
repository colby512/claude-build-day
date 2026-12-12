// Thin Tavily REST client: search, extract, crawl, map.
// Every call is reported through `onEvent` so the UI can show it live.

const BASE = "https://api.tavily.com";

async function post(path, body) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error("TAVILY_API_KEY is not set");
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Tavily ${path} ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

const clip = (s, n) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);

// Image URLs that look like a menu, specials board or happy hour flyer (not logos/buttons).
// Accepts plain URLs (extract) or {url, description} objects (search with image descriptions).
const MENU_HINT = /menu|happy|special|drink|cocktail|flyer|price|board|food|bar/i;
const NOT_MENU = /logo|icon|favicon|button|avatar|sprite|og-image|badge|\.svg/i;
// When Tavily describes the image, trust the description over the URL.
const MENU_DESC = /menu|price|\$\d|special|happy hour|chalkboard|flyer|drink list|cocktail list/i;
const menuImages = (imgs = []) => {
  const seen = new Set();
  return imgs
    .map((i) => (typeof i === "string" ? { url: i } : i && typeof i.url === "string" ? { url: i.url, description: i.description } : null))
    .filter((i) => i && !seen.has(i.url) && seen.add(i.url) && !NOT_MENU.test(i.url) && (i.description ? MENU_DESC.test(i.description) : MENU_HINT.test(i.url)))
    .slice(0, 6)
    .map((i) => (i.description ? { url: i.url, description: clip(i.description, 160) } : i.url));
};

export async function search({ query, topic = "general", time_range, max_results = 6, search_depth = "advanced" }) {
  const body = { query, topic, max_results, search_depth, include_answer: true, include_images: true, include_image_descriptions: true };
  if (time_range) body.time_range = time_range;
  const data = await post("/search", body);
  const out = {
    answer: data.answer || null,
    results: (data.results || []).map((r) => ({
      title: r.title,
      url: r.url,
      content: clip(r.content, 700),
      published_date: r.published_date,
    })),
  };
  // Tavily returns query-level images ({url, description}); keep only ones that look like menus/specials.
  const imgs = menuImages(data.images);
  if (imgs.length) out.menu_images = imgs;
  return out;
}

export async function extract({ urls, query }) {
  const body = { urls: urls.slice(0, 5), extract_depth: "basic", include_images: true };
  if (query) body.query = query;
  const data = await post("/extract", body);
  return {
    results: (data.results || []).map((r) => {
      const imgs = menuImages(r.images);
      return imgs.length ? { url: r.url, content: clip(r.raw_content, 3500), menu_images: imgs } : { url: r.url, content: clip(r.raw_content, 3500) };
    }),
    failed: (data.failed_results || []).map((f) => f.url || f),
  };
}

export async function crawl({ url, instructions, limit = 6 }) {
  const body = { url, max_depth: 1, limit, extract_depth: "basic" };
  if (instructions) body.instructions = instructions;
  const data = await post("/crawl", body);
  return {
    base_url: data.base_url || url,
    results: (data.results || []).map((r) => ({ url: r.url, content: clip(r.raw_content, 1500) })),
  };
}

export async function map({ url, instructions, limit = 25 }) {
  const body = { url, max_depth: 1, limit };
  if (instructions) body.instructions = instructions;
  const data = await post("/map", body);
  return { base_url: data.base_url || url, urls: data.results || [] };
}
