"""Tests for the scenario layer and the FastAPI endpoints (offline data)."""

from __future__ import annotations

import json
import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from api import app
from data_loader import clear_snapshot_cache
from scenario import PRESETS, TIMEFRAMES, ScenarioInputs, run_scenario
from strategies import OUTLOOKS, build_strategy, expiration_pnl
from pricing_engine import price_strategy


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("TRADE_LAB_OFFLINE", "1")
    clear_snapshot_cache()
    return TestClient(app)


def body(**kw):
    return {"spot": 185, "vol_pct": 28, "rate_pct": 4.5, "outlook": "Steady Rise", "timeframe": "1M",
            "target": 185, "days_passed": 0, "iv_shift": 0, "seed": 42} | kw


def all_finite(obj) -> bool:
    if isinstance(obj, float):
        return math.isfinite(obj)
    if isinstance(obj, dict):
        return all(all_finite(v) for v in obj.values())
    if isinstance(obj, list):
        return all(all_finite(v) for v in obj)
    return True


def test_meta_and_quote(client):
    meta = client.get("/api/meta").json()
    assert [o["name"] for o in meta["outlooks"]] == list(OUTLOOKS)
    assert meta["timeframes"] == TIMEFRAMES
    assert len(meta["presets"]) == len(PRESETS) == 6
    q = client.get("/api/quote/nvda").json()
    assert q == q | {"ticker": "NVDA", "exchange": "NASDAQ", "price": 135.0, "vol_pct": 50.0, "is_live": False}
    assert client.get("/api/quote/%3F%3F!").status_code == 422


@pytest.mark.parametrize("timeframe", list(TIMEFRAMES))
@pytest.mark.parametrize("outlook", list(OUTLOOKS))
def test_simulate_every_strategy_is_finite(client, outlook, timeframe):
    r = client.post("/api/simulate", json=body(outlook=outlook, timeframe=timeframe, target=199, days_passed=5, iv_shift=30))
    assert r.status_code == 200
    d = r.json()
    assert all_finite(d)
    assert "NaN" not in r.text and "Infinity" not in r.text
    assert len(d["payoff"]["x"]) == len(d["payoff"]["today"]) == len(d["payoff"]["expiry"])
    assert len(d["comparison"]) == 4 and len(d["presets"]) == 6
    assert 0 < d["analysis"]["win_rate"] < 100


def test_whatif_matches_engine(client):
    d = client.post("/api/simulate", json=body(outlook="Stay in a Calm Range", target=176.5, days_passed=10, iv_shift=-5)).json()
    T = 30 / 365
    legs = build_strategy("Stay in a Calm Range", 185, T, 0.045, 0.28)
    expected = price_strategy(legs, np.array([176.5]), T - 10 / 365, 0.045, 0.23).pnl[0]
    assert d["whatif"]["pnl"] == pytest.approx(expected, abs=1e-3)
    assert d["whatif"]["pnl_pct"] == pytest.approx(expected / d["analysis"]["capital_at_risk"] * 100, abs=1e-3)
    row = next(c for c in d["comparison"] if c["outlook"] == "Stay in a Calm Range")
    assert row["whatif_pnl"] == pytest.approx(expected, abs=1e-3)
    assert [(l["action"], l["type"], l["strike"]) for l in row["legs"]] == [
        ("Buy" if leg.position > 0 else "Sell", leg.option_type, leg.strike) for leg in legs
    ]


def test_today_at_spot_is_breakeven_and_presets_match(client):
    d = client.post("/api/simulate", json=body(outlook="Crash Protection")).json()
    assert abs(d["whatif"]["pnl"]) <= 0.5 * len(d["strategy"]["legs"])  # cent-rounded premiums
    preset = next(p for p in d["presets"] if p["id"] == "nothing_happens")
    legs = build_strategy("Crash Protection", 185, 30 / 365, 0.045, 0.28)
    assert preset["days_passed"] == 30
    assert preset["pnl"] == pytest.approx(expiration_pnl(legs, [185.0])[0], abs=1e-3)


def test_inputs_are_clamped_and_validated(client):
    d = client.post("/api/simulate", json=body(target=10_000, days_passed=200, timeframe="2W")).json()
    assert d["inputs"]["target"] == pytest.approx(185 * 1.25)
    assert d["inputs"]["days_passed"] == 14
    for bad in (body(outlook="Moon"), body(timeframe="1Y"), body(vol_pct=0), body(spot=-5), body(iv_shift=99)):
        assert client.post("/api/simulate", json=bad).status_code == 422


def test_seed_controls_monte_carlo(client):
    a = client.post("/api/simulate", json=body(seed=1)).json()
    b = client.post("/api/simulate", json=body(seed=1)).json()
    c = client.post("/api/simulate", json=body(seed=2)).json()
    assert a["analysis"]["win_rate"] == b["analysis"]["win_rate"]
    assert a["forecast"]["bands"] == b["forecast"]["bands"]
    assert a["forecast"]["bands"] != c["forecast"]["bands"]


def test_forecast_bars_and_reward_risk():
    d = run_scenario(ScenarioInputs.create(185, 28, 4.5, "Big Move Either Way", "3M"))
    bars = d["forecast"]["bars"]
    assert len(bars) == 20
    assert all(b["low"] <= b["q1"] <= b["median"] <= b["q3"] <= b["high"] for b in bars)
    rr = d["analysis"]["reward_risk"]
    assert rr["basis"] == "p90" and rr["ratio"] > 0  # straddle upside is uncapped
    bull = run_scenario(ScenarioInputs.create(185, 28, 4.5, "Steady Rise", "1M"))["analysis"]
    assert bull["reward_risk"]["ratio"] == pytest.approx(bull["max_profit"] / bull["max_loss"], rel=1e-3)
    json.dumps(d)  # fully serialisable


def test_search_offline_matches_quick_picks(client):
    res = client.get("/api/search", params={"q": "micro"}).json()["results"]
    assert [r["symbol"] for r in res] == ["MSFT"]
    assert res[0]["name"] == "Microsoft" and res[0]["exchange"] == "NASDAQ"
    assert client.get("/api/search", params={"q": "nv"}).json()["results"][0]["symbol"] == "NVDA"
    assert client.get("/api/search", params={"q": ""}).json() == {"results": []}


def test_unknown_symbol_is_404_but_quick_picks_fall_back(monkeypatch):
    import data_loader

    monkeypatch.delenv("TRADE_LAB_OFFLINE", raising=False)
    clear_snapshot_cache()

    def no_data(symbol):
        raise data_loader.TickerNotFound(symbol)

    monkeypatch.setattr(data_loader, "_fetch_live", no_data)
    c = TestClient(app)
    r = c.get("/api/quote/ZZZQXQ")
    assert r.status_code == 404 and "ZZZQXQ" in r.json()["detail"]
    ok = c.get("/api/quote/AAPL")
    assert ok.status_code == 200 and ok.json()["is_live"] is False and ok.json()["name"] == "Apple"
    clear_snapshot_cache()


def test_network_failure_still_falls_back(monkeypatch):
    import data_loader

    monkeypatch.delenv("TRADE_LAB_OFFLINE", raising=False)
    clear_snapshot_cache()
    monkeypatch.setattr(data_loader, "_fetch_live", lambda s: (_ for _ in ()).throw(ConnectionError("down")))
    r = TestClient(app).get("/api/quote/AMD")
    assert r.status_code == 200 and r.json()["is_live"] is False
    clear_snapshot_cache()


def legs_body(legs, **kw):
    return body(spot=100, vol_pct=30, target=100, legs=legs, **kw)


def test_custom_legs_are_priced_and_change_every_metric(client):
    default = client.post("/api/simulate", json=legs_body(None)).json()
    moved = client.post("/api/simulate", json=legs_body([
        {"type": "call", "position": 1, "strike": 100, "quantity": 1},
        {"type": "call", "position": -1, "strike": 115, "quantity": 1},
    ])).json()
    assert [l["strike"] for l in moved["strategy"]["legs"]] == [100, 115]
    assert [l["position"] for l in moved["strategy"]["legs"]] == [1, -1]
    for key in ("entry_cost", "max_profit", "breakevens", "win_rate"):
        assert moved["analysis"][key] != default["analysis"][key], key
    assert moved["payoff"]["expiry"] != default["payoff"]["expiry"]
    # The comparison row for the current outlook reflects the edited strikes too.
    row = next(c for c in moved["comparison"] if c["outlook"] == "Steady Rise")
    assert [l["strike"] for l in row["legs"]] == [100, 115]
    # Max profit = width - debit for a bull call spread.
    assert moved["analysis"]["max_profit"] == pytest.approx(1500 - moved["analysis"]["entry_cost"], abs=1e-6)


def test_template_legs_match_default_strategy(client):
    default = client.post("/api/simulate", json=legs_body(None)).json()
    same = client.post("/api/simulate", json=legs_body([
        {"type": l["type"], "position": l["position"], "strike": l["strike"], "quantity": l["quantity"]}
        for l in default["strategy"]["legs"]
    ])).json()
    assert same["analysis"] == default["analysis"]
    assert same["greeks"] == default["greeks"]


@pytest.mark.parametrize("legs", [
    [],
    [{"type": "call", "position": 1, "strike": 100}] * 5,
    [{"type": "swap", "position": 1, "strike": 100}],
    [{"type": "call", "position": 2, "strike": 100}],
    [{"type": "call", "position": 1, "strike": 0}],
    [{"type": "call", "position": 1, "strike": 100, "quantity": 0}],
])
def test_bad_legs_are_rejected(client, legs):
    assert client.post("/api/simulate", json=legs_body(legs)).status_code == 422


def test_simple_mode_long_call_and_long_put(client):
    call = client.post("/api/simulate", json=legs_body(None, mode="simple")).json()
    assert call["strategy"]["name"] == "Long Call"
    assert [(l["type"], l["position"], l["strike"]) for l in call["strategy"]["legs"]] == [("call", 1, 100)]
    premium = call["strategy"]["legs"][0]["entry_price"]
    a = call["analysis"]
    assert a["max_profit"] == "Unlimited"
    assert a["max_loss"] == pytest.approx(premium * 100)
    assert a["breakevens"] == [pytest.approx(100 + premium)]
    assert a["reward_risk"]["basis"] == "p90"

    put = client.post("/api/simulate", json=legs_body(None, mode="simple", outlook="Crash Protection")).json()
    assert put["strategy"]["name"] == "Long Put"
    p = put["strategy"]["legs"][0]["entry_price"]
    b = put["analysis"]
    assert b["max_profit"] == pytest.approx((100 - p) * 100)  # bounded: strike minus premium
    assert b["max_loss"] == pytest.approx(p * 100)
    assert b["breakevens"] == [pytest.approx(100 - p)]
    assert 0 < b["win_rate"] < 100

    # Simple mode only swaps the two outlooks that have a one-leg version.
    names = {c["outlook"]: c["strategy"] for c in put["comparison"]}
    assert names == {"Steady Rise": "Long Call", "Big Move Either Way": "Long Straddle",
                     "Stay in a Calm Range": "Iron Condor", "Crash Protection": "Long Put"}


def test_simple_mode_win_rate_matches_monte_carlo(client):
    """Win rate for one leg comes from the same simulated terminal prices as every other strategy."""
    res = client.post("/api/simulate", json=legs_body(None, mode="simple")).json()
    inp = ScenarioInputs.create(spot=100, vol_pct=30, rate_pct=4.5, outlook="Steady Rise", timeframe="1M", mode="simple")
    assert run_scenario(inp)["analysis"]["win_rate"] == res["analysis"]["win_rate"]


def test_meta_lists_simple_variants(client):
    outlooks = {o["name"]: o["simple_strategy"] for o in client.get("/api/meta").json()["outlooks"]}
    assert outlooks == {"Steady Rise": "Long Call", "Big Move Either Way": None,
                        "Stay in a Calm Range": None, "Crash Protection": "Long Put"}


def test_bad_mode_is_rejected(client):
    assert client.post("/api/simulate", json=legs_body(None, mode="fancy")).status_code == 422
