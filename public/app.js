// War Room front end: renders the SSE event stream from /api/run (or /api/replay).
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const domain = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : null);

// Headlines: the first sentence only, capped in length.
const firstSentence = (s, max = 60) => {
  const t = String(s ?? "").trim().replace(/\s+/g, " ");
  const m = t.match(/^.+?[.!?](?=\s|$)/);
  let x = m ? m[0] : t;
  if (x.length > max) x = x.slice(0, max).replace(/\s+\S*$/, "") + "…";
  return x;
};
// Body text: the first sentence or two, with the rest behind a "more" toggle.
const clipped = (full, max = 170) => {
  const t = String(full ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return esc(t);
  const end = t.slice(0, max).lastIndexOf(". ");
  const base = end > 60 ? t.slice(0, end + 1) : t.slice(0, max).replace(/\s+\S*$/, "");
  const shown = end > 60 ? base : base + "…";
  return `${esc(shown)} <details class="more"><summary>more</summary>${esc(t.slice(base.length).trim())}</details>`;
};
// Show the first n items; the rest sit behind a toggle.
const capList = (items, n = 3) => (items.length <= n
  ? items.join("")
  : items.slice(0, n).join("") + `<details class="more-items"><summary>Show ${items.length - n} more</summary>${items.slice(n).join("")}</details>`);

let es = null;
let state;
let replayList = [];
function reset() {
  state = { calls: 0, seen: new Set(), receiptNo: new Map(), toolEls: new Map() };
  $("#m-calls").textContent = "0";
  $("#m-sources").textContent = "0";
  document.querySelectorAll(".agent").forEach((a) => { a.className = "agent"; $(".feed", a).innerHTML = ""; $(".findings", a).innerHTML = ""; $(".hed", a).textContent = "Awaiting the wire…"; });
  document.querySelectorAll(".phase").forEach((p) => (p.className = "phase"));
  document.querySelectorAll("#side-strategist .bubble, #side-skeptic .bubble, #resolved .bubble").forEach((b) => b.remove());
  $("#move").hidden = true;
  $("#move").innerHTML = "";
  banner("");
}

function banner(msg, err = false) {
  const b = $("#banner");
  b.hidden = !msg;
  b.textContent = msg;
  b.className = "banner" + (err ? " err" : "");
}

// Receipt link: numbered per URL. Dark grey if Tavily returned that URL in this run, light grey otherwise.
function rcpt(url) {
  const u = safeUrl(url);
  if (!u) return "";
  if (!state.receiptNo.has(u)) state.receiptNo.set(u, state.receiptNo.size + 1);
  const ok = state.seen.has(u) ? " ok" : "";
  return `<a class="rcpt${ok}" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(domain(u))}">${state.receiptNo.get(u)}</a>`;
}

const AGENT_EL = { scout: "#a-scout", rival: "#a-rival", ally: "#a-ally" };
const TOOL_LABEL = { tavily_search: "SEARCH", tavily_extract: "EXTRACT", tavily_crawl: "CRAWL", read_menu_image: "MENU IMAGE" };

function setPhase(p) {
  const order = ["gather", "debate", "ship"];
  const idx = p === "done" ? 3 : order.indexOf(p);
  document.querySelectorAll(".phase").forEach((el) => {
    const i = order.indexOf(el.dataset.p);
    el.className = "phase" + (i < idx ? " done" : i === idx ? " active" : "");
  });
}

function toolText(tool, input) {
  if (tool === "tavily_search") return `"${input.query}"${input.time_range ? ` · ${input.time_range}` : ""}`;
  if (tool === "tavily_extract") return (input.urls || []).map(domain).join(", ");
  if (tool === "read_menu_image") return `${input.venue ? `${input.venue} · ` : ""}${domain(input.image_url)}`;
  if (tool === "tavily_crawl") return `${domain(input.url)}${input.instructions ? ` · ${input.instructions}` : ""}`;
  return JSON.stringify(input);
}

// Skeptic's fact-checks show up in the Skeptic column of the debate, in a collapsed log.
function feedFor(agent) {
  if (AGENT_EL[agent]) return $(".feed", $(AGENT_EL[agent]));
  let f = $("#skeptic-feed");
  if (!f) {
    const b = document.createElement("div");
    b.className = "bubble skeptic";
    b.innerHTML = `<div class="who">Fact-checking with Tavily</div><details class="log"><summary>Searches</summary><ol class="feed" id="skeptic-feed"></ol></details>`;
    $("#side-skeptic").appendChild(b);
    f = $("#skeptic-feed");
  }
  return f;
}

function addFeed(agent, html, cls = "") {
  const feed = feedFor(agent);
  const li = document.createElement("li");
  li.className = cls;
  li.innerHTML = html;
  feed.appendChild(li);
  feed.scrollTop = feed.scrollHeight;
  return li;
}

// A short phrase: cut at the first comma, colon or bracket, so it reads as a label.
const clause = (s, max = 60) => {
  const t = String(s ?? "").trim().replace(/\s+/g, " ");
  let x = t.split(/[,;:(—–]|\.\s/)[0].replace(/\.$/, "").trim();
  if (x.length > max) x = x.slice(0, max).replace(/\s+\S*$/, "");
  return x;
};
// The headline: the most useful takeaway from each agent's own results.
const takeaway = (agent, d, summary) => {
  if (agent === "scout") {
    const titles = (d.items || []).slice(0, 2).map((i) => clause(i.title, 40)).filter(Boolean);
    return titles.length ? titles.join(" + ") : firstSentence(summary);
  }
  if (agent === "rival") {
    const gap = (d.gaps || [])[0];
    if (gap) return `Gap: ${clause(gap.gap, 60)}`;
    const c = d.competitors || [];
    return c.length ? `${c.length} rivals, closest is ${clause(c[0].name, 30)}` : firstSentence(summary);
  }
  if (agent === "ally") {
    const a = (d.allies || [])[0];
    return a ? `${clause(a.name, 40)}: ${clause(a.partnership_idea, 48)}` : firstSentence(summary);
  }
  return firstSentence(summary);
};

function renderFindings(agent, d) {
  const art = $(AGENT_EL[agent]);
  const summary = d.summary || "Filed.";
  // The body shows the full summary, clipped with "more".
  const rest = summary;
  let items = [];
  if (agent === "scout") {
    items = (d.items || []).map((i) => `<div class="item ${esc(i.kind)}"><span class="pill">${esc(i.kind)}</span><b>${esc(i.title)}</b>${rcpt(i.source_url)}
      <div class="meta">${esc(i.when)} · ${esc(i.where)}</div><div>${esc(i.impact)}</div></div>`);
  } else if (agent === "rival") {
    items = (d.competitors || []).map((c) => `<div class="item"><b>${esc(c.name)}</b>${rcpt(c.source_url)} <span class="meta">${esc(c.area)}</span>
      <div class="meta">💲 ${esc(c.prices)} · 🕐 ${esc(c.hours)}</div><div>🎟 ${esc(c.promos)}</div><div class="meta">💬 ${esc(c.review_themes)}</div></div>`)
      .concat((d.gaps || []).map((g) => `<div class="item gap"><span class="pill">Gap</span><b>${esc(g.gap)}</b>${rcpt(g.source_url)}<div class="meta">${esc(g.evidence)}</div></div>`));
  } else if (agent === "ally") {
    items = (d.allies || []).map((a) => `<div class="item"><b>${esc(a.name)}</b>${rcpt(a.source_url)} <span class="pill">${esc(a.type)}</span>
      <div class="meta">Shared customers: ${esc(a.shared_customers)}</div><div>💡 ${esc(a.partnership_idea)}</div></div>`);
  }
  $(".hed", art).textContent = takeaway(agent, d, summary);
  $(".findings", art).innerHTML = (rest ? `<p class="sum">${clipped(rest)}</p>` : "") + capList(items, 3);
}

// Strategist bubbles go left, Skeptic bubbles go right, the resolved plan goes across the bottom.
const SIDE_FOR = { strategist: "#side-strategist", skeptic: "#side-skeptic", resolved: "#resolved" };
function addBubble(cls, html) {
  const side = SIDE_FOR[cls.split(" ")[0]] || SIDE_FOR.strategist;
  const b = document.createElement("div");
  b.className = `bubble ${cls}`;
  b.innerHTML = html;
  $(side).appendChild(b);
  b.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return b;
}

function typing(cls, who) {
  removeTyping();
  addBubble(`${cls} typing`, `<div class="who">${who}</div>drafting…`).id = "typing";
}
function removeTyping() { $("#typing")?.remove(); }

function renderDebate(speaker, d) {
  removeTyping();
  if (speaker === "strategist") {
    addBubble("strategist", `<div class="who">Proposes</div><h5>${esc(firstSentence(d.move_title, 70))}</h5>
      <p class="body">${clipped(d.proposal, 150)}</p>
      <ul>${capList((d.rationale || []).map((r) => `<li>${clipped(r.point, 90)}${rcpt(r.source_url)}</li>`), 2)}</ul>`);
    typing("skeptic", "Skeptic");
  } else if (speaker === "skeptic") {
    addBubble("skeptic", `<div class="who">Objects</div><h5>${esc(firstSentence(d.verdict, 80))}</h5>
      <ul>${capList((d.objections || []).map((o) => `<li><span class="pill">${esc(o.type.replace("_", " "))}</span>${clipped(o.point, 90)}${rcpt(o.source_url)}</li>`), 2)}</ul>`);
    typing("strategist", "Strategist · revising");
  } else if (speaker === "resolved") {
    const text = String(d.resolved || "").replace(/^resolved:\s*/i, "");
    addBubble("resolved", `<div class="who">Resolved</div><h5>${esc(firstSentence(text, 110))}</h5>
      <ul>${capList((d.changes || []).map((c) => `<li>${clipped(c, 90)}</li>`), 3)}</ul>`);
  }
}

function renderMove(m) {
  const el = $("#move");
  el.hidden = false;
  const receipts = (m.receipts || []).filter((r) => safeUrl(r.url));
  el.innerHTML = `<h3>The move</h3>
    <h2>${esc(m.headline)}</h2>
    <p class="play">${esc(m.the_play)}</p>
    <div class="grid">
      <div class="cell"><small>Partner</small>${esc(m.partner)}</div>
      <div class="cell"><small>When</small>${esc(m.when)}</div>
      <div class="cell"><small>Expected impact</small>${esc(m.expected_impact)}</div>
    </div>
    <div class="cell" style="margin-bottom:14px"><small>Why now</small>${esc(m.why_now)}</div>
    <div class="cols">
      <div><h4>Do this tomorrow</h4><ol>${(m.first_steps || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>
      <div><h4>Risks handled</h4><ul>${(m.risks_handled || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>
    </div>
    <div class="receipts"><h4>Receipts</h4><ol>${receipts.map((r) => `<li>${esc(r.claim)} ${rcpt(r.url)} <span class="dom">${esc(domain(r.url))}${state.seen.has(r.url) ? " · seen via Tavily" : ""}</span></li>`).join("")}</ol></div>`;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

function handle(ev) {
  switch (ev.type) {
    case "phase":
      setPhase(ev.phase);
      if (ev.phase === "debate") typing("strategist", "Strategist");
      break;
    case "agent_status":
      if (AGENT_EL[ev.agent]) {
        $(AGENT_EL[ev.agent]).className = `agent ${ev.status}`;
        if (ev.status === "running") $(".hed", $(AGENT_EL[ev.agent])).textContent = "Filing from the field…";
        if (ev.status === "error") addFeed(ev.agent, `⚠ ${esc(ev.error)}`, "thought");
      }
      break;
    case "thought":
      addFeed(ev.agent, esc(ev.text), "thought");
      break;
    case "tool": {
      state.calls++;
      $("#m-calls").textContent = state.calls;
      const li = addFeed(ev.agent, `<span class="k">${TOOL_LABEL[ev.tool] || ev.tool}</span> <span class="q">${esc(toolText(ev.tool, ev.input))}</span> <span class="st"><i class="spin"></i></span>`);
      state.toolEls.set(ev.id, li);
      break;
    }
    case "tool_result": {
      const li = state.toolEls.get(ev.id);
      if (!li) break;
      const st = $(".st", li);
      if (ev.error) { st.className = "st bad"; st.textContent = "failed"; break; }
      (ev.sources || []).forEach((s) => state.seen.add(s.url));
      $("#m-sources").textContent = state.seen.size;
      st.className = "st ok";
      st.textContent = `✓ ${ev.sources.length}`;
      const links = ev.sources.filter((s) => safeUrl(s.url)).slice(0, 6)
        .map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(domain(s.url))}</a>`).join("");
      if (links) li.insertAdjacentHTML("beforeend", `<div class="srcs">${links}</div>`);
      break;
    }
    case "findings":
      renderFindings(ev.agent, ev.data);
      break;
    case "debate":
      renderDebate(ev.speaker, ev.data);
      break;
    case "move":
      renderMove(ev.data);
      break;
    case "saved":
      loadReplays();
      break;
    case "error":
      removeTyping();
      banner(`Something broke: ${ev.message}`, true);
      break;
    case "end":
      finish();
      break;
  }
}

function finish() {
  es?.close();
  es = null;
  document.body.classList.remove("running");
  $("#go").disabled = false;
}

// Pick the place and business-style illustrations from what the user typed.
const PLACES = [
  { re: /rainey/i, file: "place-rainey.svg", label: "Rainey Street" },
  { re: /mueller/i, file: "place-mueller.svg", label: "Mueller" },
  { re: /congress|soco/i, file: "place-congress.svg", label: "South Congress" },
];
const STYLES = [
  { re: /cocktail|bar\b|lounge|pub|brew/i, file: "style-bar.svg", label: "Cocktail bar" },
  { re: /taco|tex-?mex|mexican|taqueria|food truck/i, file: "style-taco.svg", label: "Tex-Mex kitchen" },
  { re: /vintage|boutique|clothing|thrift/i, file: "style-vintage.svg", label: "Vintage boutique" },
];
function setArt(business = "") {
  const place = PLACES.find((p) => p.re.test(business)) || { file: "place-capitol.svg", label: "Downtown Austin" };
  const style = STYLES.find((s) => s.re.test(business)) || { file: "style-storefront.svg", label: "Local business" };
  $("#img-place").src = "art/" + place.file;
  $("#cap-place").textContent = place.label + " · illustration";
  $("#img-style").src = "art/" + style.file;
  $("#cap-style").textContent = style.label + " · illustration";
}

function start(url, business = "") {
  if (es) es.close();
  setArt(business);
  $("#headline").textContent = business || "Convene the war room";
  reset();
  document.body.classList.add("running");
  $("#go").disabled = true;
  es = new EventSource(url);
  es.onmessage = (m) => handle(JSON.parse(m.data));
  es.onerror = () => { if (es) { banner("Lost connection to the server.", true); finish(); } };
}

$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const b = $("#business").value.trim();
  if (b) start(`/api/run?business=${encodeURIComponent(b)}`, b);
});
document.querySelectorAll(".beat-btn").forEach((c) => c.addEventListener("click", () => {
  $("#business").value = c.dataset.b;
  $("#form").requestSubmit();
}));
$("#replays").addEventListener("change", (e) => {
  const id = e.target.value;
  if (!id) return;
  const item = replayList?.find((r) => r.id === id);
  const business = item ? item.business : "";
  $("#business").value = business;
  start(`/api/replay/${encodeURIComponent(id)}?speed=3`, business);
  e.target.value = "";
});

async function loadReplays() {
  const list = await fetch("/api/replays").then((r) => r.json()).catch(() => []);
  replayList = list;
  const sel = $("#replays");
  sel.hidden = !list.length;
  sel.innerHTML = `<option value="">▶ Replay a saved run…</option>` + list.map((r) => `<option value="${esc(r.id)}">${esc(r.business)}</option>`).join("");
}

$("#edition-date").textContent = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
reset();
setArt("");
loadReplays();
fetch("/api/config").then((r) => r.json()).then((c) => {
  if (c.mock) banner("MOCK mode: fake data, no API calls. Unset MOCK and add keys to .env for the real thing.");
  else if (!c.hasTavily || !c.hasAnthropic) banner(`Missing ${[!c.hasAnthropic && "ANTHROPIC_API_KEY", !c.hasTavily && "TAVILY_API_KEY"].filter(Boolean).join(" and ")} in .env. Restart the server after adding.`, true);
});
