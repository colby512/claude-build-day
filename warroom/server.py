"""FastAPI app: POST /run streams events as SSE. Each event is {agent, type, payload}.

Run:  uv run uvicorn server:app --app-dir warroom --reload
Replay a saved run (no API spend):  REPLAY=1 uv run uvicorn server:app --app-dir warroom
"""

from __future__ import annotations

import asyncio
import json
import re
import os
import time
from pathlib import Path

from dotenv import find_dotenv, load_dotenv

load_dotenv(find_dotenv())

from fastapi import FastAPI  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse  # noqa: E402

import agents  # noqa: E402
import budget  # noqa: E402
from tavily_tools import Sources, Tavily  # noqa: E402

HERE = Path(__file__).parent
CACHE = HERE / "cache"
REPLAY = os.getenv("REPLAY") == "1"

PRESETS = {
    "rainey": {"name": "Velvet Hour", "type": "craft cocktail bar", "neighborhood": "Rainey St",
               "city": "Austin, TX", "window_days": 7},
}

app = FastAPI()


@app.get("/")
def index():
    return FileResponse(HERE / "web" / "index.html")


@app.get("/budget")
def get_budget():
    return {"spent": round(budget.spent_today(), 2), "cap": budget.DAILY_CAP_USD}


async def live_run(biz: dict, queue: asyncio.Queue) -> None:
    loop = asyncio.get_running_loop()
    events: list[dict] = []

    def emit(ev: dict) -> None:
        ev = {**ev, "t": time.time()}
        events.append(ev)
        loop.call_soon_threadsafe(queue.put_nowait, ev)

    sources = Sources()

    async def gather_one(name: str, fn):
        emit({"agent": name, "type": "status", "payload": "working"})
        try:
            out = await asyncio.to_thread(fn, biz, Tavily(sources, emit, name))
        except NotImplementedError:
            out = {}
        emit({"agent": name, "type": "finding", "payload": out})
        return out

    try:
        budget.check()
        radar, rivals, allies = await asyncio.gather(
            gather_one("scout", agents.scout),
            gather_one("rival_spy", agents.rival_spy),
            gather_one("ally_finder", agents.ally_finder),
        )
        brief = {"radar": radar, "rivals": rivals, "allies": allies}
        try:
            proposal = await asyncio.to_thread(agents.strategist, biz, brief, sources)
            emit({"agent": "strategist", "type": "debate", "payload": proposal})
            objections = await asyncio.to_thread(agents.skeptic, biz, brief, proposal, Tavily(sources, emit, "skeptic"))
            emit({"agent": "skeptic", "type": "debate", "payload": objections})
            move = await asyncio.to_thread(agents.resolve, biz, proposal, objections, sources)
            emit({"agent": "strategist", "type": "move", "payload": move})
        except NotImplementedError:
            pass
        emit({"agent": "system", "type": "sources", "payload": sources.all()})
    except budget.BudgetExceeded as e:
        emit({"agent": "system", "type": "error", "payload": str(e)})
    except Exception as e:  # keep the demo alive
        emit({"agent": "system", "type": "error", "payload": f"{type(e).__name__}: {e}"})
    finally:
        CACHE.mkdir(exist_ok=True)
        if events and not any(e["type"] == "error" for e in events):  # never overwrite a good cache with a failed run
            (CACHE / f"{biz.get('preset', 'custom')}.json").write_text(json.dumps(events, indent=1))
        loop.call_soon_threadsafe(queue.put_nowait, None)  # same path as emit(), so it arrives last


async def replay_run(preset: str, queue: asyncio.Queue) -> None:
    try:
        events = json.loads((CACHE / f"{preset}.json").read_text())
    except (OSError, ValueError) as e:
        events = [{"agent": "system", "type": "error", "payload": f"No usable cache for {preset}: {e}"}]
    prev = events[0].get("t", 0) if events else 0
    for ev in events:
        t = ev.get("t", prev + 0.6)  # fake events have no timestamps
        await asyncio.sleep(max(0.0, min(t - prev, 2.0)))
        prev = t
        await queue.put(ev)
    await queue.put(None)


@app.post("/run")
async def run(body: dict):
    preset = body.get("preset", "rainey")
    if not re.fullmatch(r"[a-z0-9_-]{1,32}", str(preset)):  # preset becomes a cache filename
        return JSONResponse({"error": "preset must be lowercase letters, digits, - or _"}, status_code=400)
    biz = {**PRESETS.get(preset, {}), **body.get("business", {}), "preset": preset,
           "today": time.strftime("%Y-%m-%d")}
    queue: asyncio.Queue = asyncio.Queue()
    use_replay = REPLAY or body.get("replay")
    asyncio.create_task(replay_run(preset, queue) if use_replay else live_run(biz, queue))

    async def stream():
        while (ev := await queue.get()) is not None:
            yield f"data: {json.dumps(ev)}\n\n"
        yield "data: {\"type\": \"done\"}\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")
