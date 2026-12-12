"""Run one agent at a time against the real APIs and print its JSON, sources and cost.

    uv run python warroom/smoke.py scout             # Sonnet 5.5 (default)
    WARROOM_MODEL=claude-haiku-5-5 uv run python warroom/smoke.py scout
    uv run python warroom/smoke.py all               # the full run, same path as /run
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

from dotenv import find_dotenv, load_dotenv

load_dotenv(find_dotenv())
sys.path.insert(0, str(Path(__file__).parent))

import agents  # noqa: E402
import budget  # noqa: E402
import server  # noqa: E402
from tavily_tools import Sources, Tavily  # noqa: E402

GATHER = {"scout": agents.scout, "rival_spy": agents.rival_spy, "ally_finder": agents.ally_finder}


def main(which: str) -> None:
    budget.check()
    before = budget.spent_today()
    biz = {**server.PRESETS["rainey"], "preset": "rainey", "today": __import__("time").strftime("%Y-%m-%d")}
    if which == "all":
        async def run():
            q: asyncio.Queue = asyncio.Queue()
            asyncio.create_task(server.live_run(biz, q))
            while (ev := await q.get()) is not None:
                print(f"{ev['agent']:>12} {ev['type']:<8} {json.dumps(ev['payload'])[:160]}")
        asyncio.run(run())
    else:
        sources = Sources()
        out = GATHER[which](biz, Tavily(sources, lambda ev: print("  ->", ev["payload"]), which))
        print(json.dumps(out, indent=2))
        print(f"{len(sources.all())} sources")
    print(f"Model {agents.MODEL}. This run: ${budget.spent_today() - before:.3f}. Today: ${budget.spent_today():.2f} of ${budget.DAILY_CAP_USD:.0f}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "scout")
