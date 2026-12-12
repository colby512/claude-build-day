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

export async function search({ query, topic = "general", time_range, max_results = 6, search_depth = "advanced" }) {
  const body = { query, topic, max_results, search_depth, include_answer: true };
  if (time_range) body.time_range = time_range;
  const data = await post("/search", body);
  return {
    answer: data.answer || null,
    results: (data.results || []).map((r) => ({
      title: r.title,
      url: r.url,
      content: clip(r.content, 700),
      published_date: r.published_date,
    })),
  };
}

// Image URLs that look like a menu, specials board or happy hour flyer (not logos/buttons).
const MENU_HINT = /menu|happy|special|drink|cocktail|flyer|price|board|food|bar/i;
const NOT_MENU = /logo|icon|favicon|button|avatar|sprite|og-image|badge|\.svg/i;
const menuImages = (imgs = []) => [...new Set(imgs)].filter((u) => typeof u === "string" && MENU_HINT.test(u) && !NOT_MENU.test(u)).slice(0, 6);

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
