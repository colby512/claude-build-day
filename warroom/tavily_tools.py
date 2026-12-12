"""Tavily helpers + the source registry. Every result gets an id (S1, S2...) that agents must cite."""

from __future__ import annotations

import math
import threading
from typing import Callable

from tavily import TavilyClient

import budget

Emit = Callable[[dict], None]


class Sources:
    """Source registry for one run. Agents see ids, never raw URLs."""

    def __init__(self) -> None:
        self._by_url: dict[str, dict] = {}
        self._lock = threading.Lock()

    def add(self, url: str, title: str = "", snippet: str = "") -> str:
        with self._lock:
            if url not in self._by_url:
                sid = f"S{len(self._by_url) + 1}"
                self._by_url[url] = {"id": sid, "url": url, "title": title, "snippet": snippet[:300]}
            return self._by_url[url]["id"]

    def ids(self) -> set[str]:
        return {s["id"] for s in self._by_url.values()}

    def all(self) -> list[dict]:
        return list(self._by_url.values())


class Tavily:
    def __init__(self, sources: Sources, emit: Emit, agent: str) -> None:
        self.client = TavilyClient()
        self.sources = sources
        self.emit = emit
        self.agent = agent

    def search(self, query: str, depth: str = "basic", max_results: int = 5, **kwargs) -> list[dict]:
        """Returns [{id, title, url, content}]. Default depth is basic (1 credit) to save money."""
        budget.check()
        self.emit({"agent": self.agent, "type": "search", "payload": {"query": query}})
        res = self.client.search(query=query, search_depth=depth, max_results=max_results, **kwargs)
        budget.charge_tavily(2 if depth == "advanced" else 1)
        out = []
        for r in res.get("results", []):
            sid = self.sources.add(r["url"], r.get("title", ""), r.get("content", ""))
            out.append({"id": sid, "title": r.get("title", ""), "url": r["url"], "content": r.get("content", "")})
        return out

    def extract(self, urls: list[str], query: str | None = None, depth: str = "basic") -> list[dict]:
        """Returns [{id, url, content}] with short, query-focused content."""
        budget.check()
        self.emit({"agent": self.agent, "type": "search", "payload": {"extract": urls}})
        kwargs = {"query": query, "chunks_per_source": 3} if query else {}
        res = self.client.extract(urls=urls, extract_depth=depth, **kwargs)
        ok = res.get("results", [])
        budget.charge_tavily(math.ceil(max(len(ok), 1) / 5) * (2 if depth == "advanced" else 1))
        out = []
        for r in ok:
            sid = self.sources.add(r["url"], "", r.get("raw_content", "")[:300])
            out.append({"id": sid, "url": r["url"], "content": r.get("raw_content", "")[:4000]})
        return out
