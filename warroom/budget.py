"""Daily spend guard: refuses new runs once today's estimated spend passes the cap.

Every Claude call and Tavily call goes through charge_*(), which adds an estimate to
budget/<date>.json. This is an estimate from token usage and Tavily credit rules, not
the real bill: also set a spend limit in the Anthropic Console and on app.tavily.com.
"""

from __future__ import annotations

import json
import os
import threading
from datetime import date
from pathlib import Path

DAILY_CAP_USD = float(os.getenv("DAILY_CAP_USD", "50"))
LEDGER_DIR = Path(__file__).parent / "budget"

# USD per 1M tokens (input, output). Opus is left out on purpose: stay on Sonnet or Haiku.
CLAUDE_PRICES = {
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-haiku-5-5": (0.10, 0.50),
}
# Tavily pay-as-you-go price per credit. Search: basic 1 credit, advanced 2.
# Extract: 1 credit per 5 URLs (basic), 2 per 5 (advanced).
TAVILY_USD_PER_CREDIT = float(os.getenv("TAVILY_USD_PER_CREDIT", "0.008"))

_lock = threading.Lock()


class BudgetExceeded(RuntimeError):
    pass


def _ledger() -> Path:
    LEDGER_DIR.mkdir(exist_ok=True)
    return LEDGER_DIR / f"{date.today().isoformat()}.json"


def check_model(model: str) -> None:
    if model not in CLAUDE_PRICES:
        raise BudgetExceeded(f"{model} is not on the allowed list {list(CLAUDE_PRICES)}")


def _read() -> dict:
    path = _ledger()
    return json.loads(path.read_text()) if path.exists() else {"claude_usd": 0.0, "tavily_usd": 0.0}


def spent_today() -> float:
    data = _read()
    return data["claude_usd"] + data["tavily_usd"]


def check() -> None:
    """Call before starting a run (and before each API call)."""
    spent = spent_today()
    if spent >= DAILY_CAP_USD:
        raise BudgetExceeded(f"Daily cap reached: ${spent:.2f} of ${DAILY_CAP_USD:.2f}. Use --replay.")


def _add(key: str, usd: float) -> None:
    with _lock:
        data = _read()
        data[key] = round(data[key] + usd, 6)
        path = _ledger()
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2))
        os.replace(tmp, path)  # atomic, so readers never see a half-written file


def charge_claude(model: str, usage) -> float:
    check_model(model)
    price_in, price_out = CLAUDE_PRICES[model]
    tokens_in = (usage.input_tokens or 0) + (getattr(usage, "cache_creation_input_tokens", 0) or 0)
    usd = tokens_in * price_in / 1e6 + (usage.output_tokens or 0) * price_out / 1e6
    _add("claude_usd", usd)
    return usd


def charge_tavily(credits: float) -> float:
    usd = credits * TAVILY_USD_PER_CREDIT
    _add("tavily_usd", usd)
    return usd


if __name__ == "__main__":
    print(f"Spent today: ${spent_today():.2f} of ${DAILY_CAP_USD:.2f}")
