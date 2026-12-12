# Event Radar War Room

```bash
uv sync                      # once (adds fastapi + uvicorn)
cp .env.example .env         # add ANTHROPIC_API_KEY and TAVILY_API_KEY
uv run uvicorn server:app --app-dir warroom --reload   # open http://localhost:8000
uv run python warroom/budget.py                         # today's estimated spend
uv run python warroom/smoke.py scout                    # one agent, real APIs, Sonnet 5.5, prints cost
```

- **Budget guard:** every Claude and Tavily call is estimated into `warroom/budget/<date>.json`; runs are refused past `DAILY_CAP_USD` (default 50). It is an estimate, so also set a real spend limit in the Anthropic Console and on app.tavily.com.
- **Models:** `claude-sonnet-5-5` by default, `WARROOM_MODEL=claude-haiku-5-5` while iterating. Opus is blocked by the guard.
- **Tavily:** `basic` depth by default (1 credit). Use `advanced` only where it matters.
- **Replay:** every live run is saved to `warroom/cache/<preset>.json`. `REPLAY=1` or the Replay button streams it back for free.
- **Owners:** `agents.py` scout + ally_finder (agenai-fi), rival_spy + debate (Dub-Cee), `web/` (zhannie78), `server.py`/`tavily_tools.py`/`budget.py` (Colby).
- Frontend can build against `web/fake_events.json` before the backend works.
