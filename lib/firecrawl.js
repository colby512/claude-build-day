// Firecrawl fallback: scrapes one page (JS-rendered) when Tavily extract/crawl comes back empty.
// Public pages only; logged-in sources like Instagram stories are out of scope.

const MAX_PER_PROCESS_RUN = Number(process.env.FIRECRAWL_MAX_PER_RUN) || 6;
let used = 0;
export const resetFirecrawl = () => (used = 0);
export const firecrawlUsed = () => used;
export const hasFirecrawl = () => !!process.env.FIRECRAWL_API_KEY;

export async function scrape(url) {
  if (!hasFirecrawl()) throw new Error("FIRECRAWL_API_KEY is not set");
  if (used >= MAX_PER_PROCESS_RUN) throw new Error("Firecrawl budget for this run used up");
  used += 1;
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Firecrawl ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const data = await res.json();
  const md = (data.data?.markdown || "").replace(/\s+/g, " ").trim();
  return { url: data.data?.metadata?.sourceURL || url, content: md.slice(0, 3500), via: "firecrawl" };
}
