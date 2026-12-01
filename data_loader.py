"""Market data loading with caching and an offline-first fallback.

Live data comes from ``yfinance``. Any failure (offline, rate-limited,
unknown ticker, bad data) falls back to curated defaults so the app always
works. Set the environment variable ``TRADE_LAB_OFFLINE=1`` to skip the
network entirely.
"""

from __future__ import annotations

import logging
import math
import os
import re
import tempfile
import threading
import time
from dataclasses import dataclass

import numpy as np

try:  # Streamlit is only needed by the Streamlit app; the web API runs without it.
    import streamlit as st
except ImportError:  # pragma: no cover - exercised on serverless deployments
    st = None

logger = logging.getLogger(__name__)

TRADING_DAYS_PER_YEAR = 252
VOL_WINDOW_DAYS = 30
HISTORY_DAYS = 30
MIN_VOL, MAX_VOL = 0.01, 3.0
_TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,11}$")


@dataclass(frozen=True)
class QuickPick:
    """Offline default for a popular ticker."""

    name: str
    price: float
    volatility: float  # annualized, decimal
    exchange: str = ""


QUICK_PICKS: dict[str, QuickPick] = {
    "AAPL": QuickPick("Apple", 185.00, 0.28, "NASDAQ"),
    "NVDA": QuickPick("NVIDIA", 135.00, 0.50, "NASDAQ"),
    "TSLA": QuickPick("Tesla", 250.00, 0.55, "NASDAQ"),
    "SPY": QuickPick("S&P 500 ETF", 560.00, 0.15, "NYSE Arca"),
    "MSFT": QuickPick("Microsoft", 420.00, 0.24, "NASDAQ"),
}
DEFAULT_TICKER = "AAPL"


@dataclass(frozen=True)
class MarketSnapshot:
    """Price and volatility used to seed the simulator."""

    ticker: str
    price: float
    volatility: float
    is_live: bool
    note: str
    history: tuple[float, ...] = ()  # recent daily closes (live data only)
    name: str = ""
    exchange: str = ""
    not_found: bool = False  # Yahoo answered but has no data for this symbol


class TickerNotFound(LookupError):
    """Yahoo Finance returned no price history for the symbol."""


_EXCHANGE_NAMES = {
    "NasdaqGS": "NASDAQ", "NasdaqGM": "NASDAQ", "NasdaqCM": "NASDAQ", "NMS": "NASDAQ", "NGM": "NASDAQ", "NCM": "NASDAQ",
    "NYQ": "NYSE", "NYSE": "NYSE", "NYSEArca": "NYSE Arca", "PCX": "NYSE Arca", "NYSE American": "NYSE American",
    "ASE": "NYSE American", "BATS": "Cboe BZX", "BTS": "Cboe BZX", "Cboe US": "Cboe BZX", "BATS Trading": "Cboe BZX",
}


def exchange_label(raw: str | None) -> str:
    """Friendly exchange name ("NasdaqGS" -> "NASDAQ")."""
    raw = (raw or "").strip()
    return _EXCHANGE_NAMES.get(raw, raw)


def normalize_ticker(raw: str | None) -> str:
    """Upper-case and strip a ticker; return '' if it is not a plausible symbol."""
    ticker = (raw or "").strip().upper()
    return ticker if _TICKER_RE.match(ticker) else ""


def offline_mode() -> bool:
    return os.environ.get("TRADE_LAB_OFFLINE", "").strip().lower() in {"1", "true", "yes"}


def realized_volatility(closes: np.ndarray, window: int = VOL_WINDOW_DAYS) -> float:
    """Annualized close-to-close volatility from the last ``window`` daily returns."""
    prices = np.asarray(closes, dtype=float)
    prices = prices[np.isfinite(prices) & (prices > 0)]
    if prices.size < 3:
        raise ValueError("Not enough price history to estimate volatility")
    log_returns = np.diff(np.log(prices))[-window:]
    vol = float(np.std(log_returns, ddof=1) * math.sqrt(TRADING_DAYS_PER_YEAR))
    if not math.isfinite(vol):
        raise ValueError("Volatility estimate is not finite")
    return vol


def fallback_snapshot(ticker: str, reason: str) -> MarketSnapshot:
    """Return curated defaults for ``ticker`` (or the AAPL defaults if unknown)."""
    pick = QUICK_PICKS.get(ticker)
    if pick is not None:
        return MarketSnapshot(
            ticker, pick.price, pick.volatility, False, f"Using offline sample data for {ticker} ({reason}).",
            name=pick.name, exchange=pick.exchange,
        )
    base = QUICK_PICKS[DEFAULT_TICKER]
    return MarketSnapshot(
        ticker or DEFAULT_TICKER,
        base.price,
        base.volatility,
        False,
        f"No live data for {ticker or 'that symbol'} ({reason}). Using sample values; edit the price and volatility to match.",
    )


_yf_cache_ready = False


def _use_writable_yf_cache(yf) -> None:
    """Point yfinance's on-disk caches at the temp dir (serverless filesystems are read-only elsewhere)."""
    global _yf_cache_ready
    if _yf_cache_ready:
        return
    location = os.path.join(tempfile.gettempdir(), "py-yfinance")
    try:
        os.makedirs(location, exist_ok=True)
        yf.set_tz_cache_location(location)
        yf.cache.set_cache_location(location)
    except Exception as exc:  # never let cache setup break quotes
        logger.info("Could not move yfinance cache: %s", exc)
    _yf_cache_ready = True


def _fetch_live(ticker: str) -> MarketSnapshot:
    import yfinance as yf  # imported lazily so offline mode never touches it

    _use_writable_yf_cache(yf)

    tk = yf.Ticker(ticker)
    history = tk.history(period="3mo", interval="1d", auto_adjust=True, timeout=6)
    if history is None or history.empty or "Close" not in history:
        raise TickerNotFound(ticker)
    closes = history["Close"].to_numpy(dtype=float)
    closes = closes[np.isfinite(closes) & (closes > 0)]
    if closes.size < VOL_WINDOW_DAYS // 2:
        raise ValueError("not enough price history")
    price = float(closes[-1])
    vol = min(max(realized_volatility(closes), MIN_VOL), MAX_VOL)
    recent = tuple(round(float(c), 2) for c in closes[-HISTORY_DAYS:])
    try:
        meta = tk.history_metadata or {}
    except Exception:
        meta = {}
    pick = QUICK_PICKS.get(ticker)
    name = str(meta.get("longName") or meta.get("shortName") or (pick.name if pick else ""))
    exchange = exchange_label(meta.get("fullExchangeName") or meta.get("exchangeName")) or (pick.exchange if pick else "")
    return MarketSnapshot(
        ticker, round(price, 2), vol, True, f"Live {ticker} price and 30-day volatility from Yahoo Finance.", recent,
        name=name, exchange=exchange,
    )


def load_market_snapshot(ticker: str) -> MarketSnapshot:
    """Fetch the latest price and 30-day realized volatility, with fallback.

    Uncached and framework-free. Never raises: any problem returns
    :func:`fallback_snapshot` data.
    """
    symbol = normalize_ticker(ticker)
    if not symbol:
        return fallback_snapshot("", "invalid symbol")
    if offline_mode():
        return fallback_snapshot(symbol, "offline mode")
    try:
        return _fetch_live(symbol)
    except TickerNotFound:
        logger.info("Yahoo has no data for %s", symbol)
        snap = fallback_snapshot(symbol, "symbol not found")
        # Quick picks keep working on their sample data; anything else is reported as not found.
        return snap if symbol in QUICK_PICKS else MarketSnapshot(**{**snap.__dict__, "not_found": True})
    except Exception as exc:  # network errors, rate limits, parsing issues...
        logger.info("Live data unavailable for %s: %s", symbol, exc)
        return fallback_snapshot(symbol, "live data unavailable")


def fetch_market_data(ticker: str) -> MarketSnapshot:
    """Streamlit-cached :func:`load_market_snapshot` (5-minute TTL)."""
    return load_market_snapshot(ticker)


if st is not None:
    fetch_market_data = st.cache_data(ttl=300, show_spinner=False)(fetch_market_data)


_CACHE_TTL_SECONDS = 300.0
_cache: dict[str, tuple[float, MarketSnapshot]] = {}
_cache_lock = threading.Lock()


def get_market_snapshot(ticker: str, refresh: bool = False) -> MarketSnapshot:
    """Thread-safe 5-minute TTL cache around :func:`load_market_snapshot` for the web API."""
    key = normalize_ticker(ticker)
    now = time.monotonic()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and not refresh and now - hit[0] < _CACHE_TTL_SECONDS:
            return hit[1]
    snap = load_market_snapshot(ticker)
    with _cache_lock:
        _cache[key] = (now, snap)
    return snap


def clear_snapshot_cache() -> None:
    with _cache_lock:
        _cache.clear()


def exchange_for(ticker: str) -> str:
    """Listing exchange for known quick picks ('' when unknown)."""
    pick = QUICK_PICKS.get(normalize_ticker(ticker))
    return pick.exchange if pick else ""


# --------------------------------------------------------------------------- #
# Symbol search
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class SymbolMatch:
    symbol: str
    name: str
    exchange: str
    kind: str  # "Stock" or "ETF"


_SEARCH_TTL_SECONDS = 600.0
_search_cache: dict[str, tuple[float, list[SymbolMatch]]] = {}


def _quick_pick_matches(query: str, limit: int) -> list[SymbolMatch]:
    q = query.strip().upper()
    hits = [
        SymbolMatch(t, p.name, p.exchange, "ETF" if t == "SPY" else "Stock")
        for t, p in QUICK_PICKS.items()
        if t.startswith(q) or q in p.name.upper()
    ]
    return hits[:limit]


def search_symbols(query: str, limit: int = 8) -> list[SymbolMatch]:
    """US-listed stocks and ETFs matching a symbol or company name.

    Uses Yahoo Finance search; offline or on failure, matches the quick picks.
    """
    q = (query or "").strip()
    if not q:
        return []
    key = q.lower()
    now = time.monotonic()
    with _cache_lock:
        hit = _search_cache.get(key)
        if hit and now - hit[0] < _SEARCH_TTL_SECONDS:
            return hit[1][:limit]
    if offline_mode():
        return _quick_pick_matches(q, limit)
    try:
        import yfinance as yf

        _use_writable_yf_cache(yf)
        quotes = yf.Search(q, max_results=20, news_count=0, timeout=6).quotes or []
    except Exception as exc:
        logger.info("Symbol search failed for %r: %s", q, exc)
        return _quick_pick_matches(q, limit)
    results: list[SymbolMatch] = []
    for item in quotes:
        symbol = str(item.get("symbol") or "").upper()
        kind = item.get("quoteType")
        # US listings only: the simulator prices everything in dollars.
        if kind not in ("EQUITY", "ETF") or not normalize_ticker(symbol) or "." in symbol or "=" in symbol or "^" in symbol:
            continue
        name = str(item.get("longname") or item.get("shortname") or symbol).strip()
        exchange = exchange_label(item.get("exchDisp") or item.get("exchange"))
        results.append(SymbolMatch(symbol, name, exchange, "ETF" if kind == "ETF" else "Stock"))
        if len(results) >= limit:
            break
    results.sort(key=lambda m: m.symbol != q.upper())  # exact symbol match first, otherwise Yahoo's order
    with _cache_lock:
        _search_cache[key] = (now, results)
    return results
