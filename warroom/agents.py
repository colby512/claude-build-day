"""Agents. Each one is a plain function: (business, tavily-or-brief, ...) -> dict.

TEAM: fill in the prompts and queries from the plan doc. Keep the run_agent() helper.
Sonnet 5.5 rejects forced tool_choice, so we use tool_choice auto and tell
the model to call submit. run_agent retries once if it doesn't.
"""

from __future__ import annotations

import json
import os

from anthropic import Anthropic

import budget
from tavily_tools import Sources, Tavily

MODEL = os.getenv("WARROOM_MODEL", "claude-sonnet-5-5")  # or claude-haiku-5-5 while iterating
_client = Anthropic()


def run_agent(name: str, system: str, user: str, schema: dict, sources: Sources | None = None) -> dict:
    """One Claude call whose answer comes back through a submit_<name> tool, as a dict."""
    tool = {
        "name": f"submit_{name}",
        "description": f"Submit the final {name} result.",
        "input_schema": schema,
    }
    messages = [{"role": "user", "content": user}]
    sys = system + f"\nWhen done, call submit_{name} exactly once. Cite only source ids like S3 that appear above."
    budget.check_model(MODEL)  # refuse disallowed models before any paid call
    for _ in range(2):
        budget.check()
        resp = _client.messages.create(
            model=MODEL, max_tokens=8000, system=sys, messages=messages,
            tools=[tool], tool_choice={"type": "auto"}, output_config={"effort": "low"},
        )
        budget.charge_claude(MODEL, resp.usage)
        for block in resp.content:
            if block.type == "tool_use" and block.name == tool["name"]:
                data = block.input if isinstance(block.input, dict) else json.loads(block.input)
                return drop_unsourced(data, sources.ids()) if sources else data
        messages += [{"role": "assistant", "content": resp.content},
                     {"role": "user", "content": f"Call submit_{name} now."}]
    raise RuntimeError(f"{name} did not submit")


def drop_unsourced(data, valid: set[str]):
    """Receipts rule: drop any list item whose 'sources' are missing or all invalid."""
    if isinstance(data, dict):
        if "sources" in data:
            data["sources"] = [s for s in data["sources"] if s in valid]
        return {k: drop_unsourced(v, valid) for k, v in data.items()}
    if isinstance(data, list):
        kept = [drop_unsourced(x, valid) for x in data]
        # A finding (dict) with no valid sources, or no sources key at all, is dropped.
        return [x for x in kept if not isinstance(x, dict) or x.get("sources")]
    return data


def _fmt(results: list[dict]) -> str:
    return "\n".join(f"[{r['id']}] {r.get('title', '')} {r['url']}\n{r['content'][:800]}" for r in results)


# ---------- Gather agents (agenai-fi: Scout + Ally, Dub-Cee: Rival) ----------

def scout(biz: dict, tv: Tavily) -> dict:
    hood = biz["neighborhood"]
    results = tv.search(f"{hood} Austin events this week", topic="news", time_range="week")
    results += tv.search(f"{hood} Austin road closure street event", include_domains=["austintexas.gov"])
    # TODO: weather extract + top event pages (see plan doc)
    schema = {"type": "object", "properties": {
        "events": {"type": "array", "items": {"type": "object", "properties": {
            "name": {"type": "string"}, "dates": {"type": "string"}, "why_it_matters": {"type": "string"},
            "sources": {"type": "array", "items": {"type": "string"}}}}},
        "opportunities": {"type": "array", "items": {"type": "string"}}}, "required": ["events"]}
    return run_agent("scout", f"You are Scout, a local events analyst. Today is {biz['today']}.",
                     f"Business: {json.dumps(biz)}\n\nSources:\n{_fmt(results)}", schema, tv.sources)


def rival_spy(biz: dict, tv: Tavily) -> dict:
    raise NotImplementedError("Dub-Cee: see plan doc 'Rival Spy'")


def ally_finder(biz: dict, tv: Tavily) -> dict:
    raise NotImplementedError("agenai-fi: see plan doc 'Ally Finder'. Hardcode categories for the preset.")


# ---------- Debate (Dub-Cee) ----------

def strategist(biz: dict, brief: dict, sources: Sources) -> dict:
    raise NotImplementedError


def skeptic(biz: dict, brief: dict, proposal: dict, tv: Tavily) -> dict:
    raise NotImplementedError


def resolve(biz: dict, proposal: dict, objections: dict, sources: Sources) -> dict:
    raise NotImplementedError
