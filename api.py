"""FastAPI backend for the What-If Trade Lab web UI.

Run:  uvicorn api:app --port 8000
Serves the JSON API under /api and, once built, the React app from web/dist.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from data_loader import DEFAULT_TICKER, QUICK_PICKS, exchange_for, get_market_snapshot, normalize_ticker, search_symbols
from scenario import DEFAULT_SEED, IV_SHIFT_MAX, IV_SHIFT_MIN, PRESETS, TIMEFRAMES, ScenarioInputs, run_scenario
from strategies import OUTLOOKS, SIMPLE_OUTLOOKS

app = FastAPI(title="What-If Trade Lab API", version="2.0.0")
DIST = Path(__file__).resolve().parent / "web" / "dist"


class LegIn(BaseModel):
    type: Literal["call", "put"]
    position: Literal[1, -1]
    strike: float = Field(..., gt=0, le=1_000_000)
    quantity: int = Field(1, ge=1, le=100)


class SimulateRequest(BaseModel):
    spot: float = Field(..., ge=0.5, le=100_000)
    vol_pct: float = Field(..., ge=1, le=300)
    rate_pct: float = Field(4.5, ge=0, le=20)
    outlook: str = next(iter(OUTLOOKS))
    timeframe: str = "1M"
    target: float | None = Field(None, gt=0)
    days_passed: int = Field(0, ge=0, le=365)
    iv_shift: int = Field(0, ge=IV_SHIFT_MIN, le=IV_SHIFT_MAX)
    seed: int = Field(DEFAULT_SEED, ge=0, le=2**32 - 1)
    legs: list[LegIn] | None = Field(None, min_length=1, max_length=4)
    mode: Literal["spreads", "simple"] = "spreads"


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/meta")
def meta() -> dict[str, Any]:
    """Static choices for the UI: outlooks, timeframes, presets, quick picks."""
    return {
        "default_ticker": DEFAULT_TICKER,
        "default_seed": DEFAULT_SEED,
        "outlooks": [
            {
                "name": o.name, "strategy": o.strategy_name, "tagline": o.tagline, "explanation": o.explanation,
                "simple_strategy": SIMPLE_OUTLOOKS[o.name].strategy_name if o.name in SIMPLE_OUTLOOKS else None,
            }
            for o in OUTLOOKS.values()
        ],
        "timeframes": TIMEFRAMES,
        "iv_shift_range": [IV_SHIFT_MIN, IV_SHIFT_MAX],
        "presets": [{"id": p.id, "label": p.label, "description": p.description} for p in PRESETS],
        "quick_picks": [{"ticker": t, "name": q.name, "exchange": q.exchange} for t, q in QUICK_PICKS.items()],
    }


@app.get("/api/quote/{ticker}")
def quote(ticker: str, refresh: bool = False) -> dict[str, Any]:
    """Latest price and 30-day volatility (live or offline fallback)."""
    if not normalize_ticker(ticker):
        raise HTTPException(status_code=422, detail="That doesn’t look like a ticker symbol. Try letters like AAPL.")
    snap = get_market_snapshot(ticker, refresh=refresh)
    if snap.not_found:
        raise HTTPException(
            status_code=404,
            detail=f"Couldn’t find “{snap.ticker}”. Check the symbol, or pick one of the suggestions.",
        )
    return {
        "ticker": snap.ticker,
        "name": snap.name,
        "exchange": snap.exchange or exchange_for(snap.ticker),
        "price": snap.price,
        "vol_pct": round(snap.volatility * 100, 2),
        "is_live": snap.is_live,
        "note": snap.note,
        "history": list(snap.history),
    }


@app.get("/api/search")
def search(q: str = "") -> dict[str, Any]:
    """Stocks and ETFs matching a symbol or company name (for search suggestions)."""
    q = q.strip()[:40]
    return {
        "results": [
            {"symbol": m.symbol, "name": m.name, "exchange": m.exchange, "kind": m.kind} for m in search_symbols(q)
        ]
    }


@app.post("/api/simulate")
def simulate(req: SimulateRequest) -> dict[str, Any]:
    try:
        inputs = ScenarioInputs.create(
            spot=req.spot, vol_pct=req.vol_pct, rate_pct=req.rate_pct, outlook=req.outlook,
            timeframe=req.timeframe, target=req.target, days_passed=req.days_passed,
            iv_shift=req.iv_shift, seed=req.seed,
            mode=req.mode,
            legs=None if req.legs is None else [(l.type, l.position, l.strike, l.quantity) for l in req.legs],
        )
        return run_scenario(inputs)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        file = (DIST / path).resolve()
        if path and file.is_file() and DIST in file.parents:
            return FileResponse(file)
        return FileResponse(DIST / "index.html")
