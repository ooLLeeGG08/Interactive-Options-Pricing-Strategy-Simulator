"""Tests for the quantitative engine, strategy mapper and data fallback."""

from __future__ import annotations

import numpy as np
import pytest

from data_loader import QUICK_PICKS, fallback_snapshot, fetch_market_data, normalize_ticker, realized_volatility
from pricing_engine import (
    CONTRACT_MULTIPLIER,
    OptionLeg,
    bsm_greeks,
    bsm_price,
    price_strategy,
    simulate_gbm_paths,
)
from strategies import (
    OUTLOOKS,
    UNLIMITED,
    analyze_strategy,
    build_strategy,
    capital_at_risk,
    expiration_pnl,
    price_grid,
    strategy_strikes,
    strike_increment,
)

R = 0.045


# --------------------------------------------------------------------------- #
# Black-Scholes-Merton
# --------------------------------------------------------------------------- #
def test_known_reference_values():
    # Hull, classic example: S=K=100, T=1, r=5%, sigma=20%
    assert bsm_price(100, 100, 1.0, 0.05, 0.2, "call") == pytest.approx(10.450583572185565, abs=1e-9)
    assert bsm_price(100, 100, 1.0, 0.05, 0.2, "put") == pytest.approx(5.573526022256971, abs=1e-9)


def test_put_call_parity_vectorized():
    rng = np.random.default_rng(0)
    S = rng.uniform(10, 500, 2000)
    K = rng.uniform(10, 500, 2000)
    T = rng.uniform(0.001, 3, 2000)
    sigma = rng.uniform(0.01, 1.5, 2000)
    r = 0.04
    lhs = bsm_price(S, K, T, r, sigma, "call") - bsm_price(S, K, T, r, sigma, "put")
    rhs = S - K * np.exp(-r * T)
    assert np.max(np.abs(lhs - rhs)) < 1e-6


@pytest.mark.parametrize("T", [0.0, -0.5])
def test_expiration_equals_intrinsic(T):
    S = np.linspace(0, 300, 61)
    K = 150.0
    np.testing.assert_allclose(bsm_price(S, K, T, R, 0.3, "call"), np.maximum(S - K, 0), atol=1e-12)
    np.testing.assert_allclose(bsm_price(S, K, T, R, 0.3, "put"), np.maximum(K - S, 0), atol=1e-12)


def test_zero_and_negative_volatility_is_safe():
    S = np.array([80.0, 100.0, 120.0])
    with np.errstate(all="raise"):
        call = bsm_price(S, 100, 0.5, R, 0.0, "call")
        put = bsm_price(S, 100, 0.5, R, -0.2, "put")
        greeks = bsm_greeks(S, 100, 0.5, R, 0.0, "call")
    disc_K = 100 * np.exp(-R * 0.5)
    np.testing.assert_allclose(call, np.maximum(S - disc_K, 0))
    np.testing.assert_allclose(put, np.maximum(disc_K - S, 0))
    for arr in (greeks.delta, greeks.gamma, greeks.theta, greeks.vega):
        assert np.all(np.isfinite(arr))


def test_zero_stock_price():
    assert bsm_price(0.0, 100, 1.0, R, 0.3, "call") == 0.0
    assert bsm_price(0.0, 100, 1.0, R, 0.3, "put") == pytest.approx(100 * np.exp(-R))


def test_price_bounds_and_scalar_return():
    c = bsm_price(100, 110, 0.25, R, 0.3)
    assert isinstance(c, float)
    assert 0 <= c <= 100
    p = bsm_price(100, 110, 0.25, R, 0.3, "put")
    assert p >= max(110 * np.exp(-R * 0.25) - 100, 0)


@pytest.mark.parametrize(
    "kwargs",
    [
        dict(S=np.nan, K=100, T=1, r=R, sigma=0.2),
        dict(S=100, K=np.inf, T=1, r=R, sigma=0.2),
        dict(S=-1, K=100, T=1, r=R, sigma=0.2),
        dict(S=100, K=0, T=1, r=R, sigma=0.2),
        dict(S=100, K=100, T=1, r=np.nan, sigma=0.2),
    ],
)
def test_invalid_inputs_raise(kwargs):
    with pytest.raises(ValueError):
        bsm_price(**kwargs)


def test_invalid_option_type():
    with pytest.raises(ValueError):
        bsm_price(100, 100, 1, R, 0.2, "straddle")


@pytest.mark.parametrize("kind", ["call", "put"])
def test_greeks_match_finite_differences(kind):
    S, K, T, sig = 105.0, 100.0, 0.4, 0.27
    g = bsm_greeks(S, K, T, R, sig, kind)
    h = 1e-3
    f = lambda s=S, t=T, v=sig: bsm_price(s, K, t, R, v, kind)  # noqa: E731
    assert g.delta == pytest.approx((f(s=S + h) - f(s=S - h)) / (2 * h), rel=1e-5)
    assert g.gamma == pytest.approx((f(s=S + h) - 2 * f() + f(s=S - h)) / h**2, rel=1e-3)
    # theta per calendar day: value lost as one day passes
    dt = 1 / 365
    assert g.theta == pytest.approx(f(t=T - dt) - f(), rel=2e-2)
    # vega per 1 vol point
    assert g.vega == pytest.approx((f(v=sig + 0.01) - f(v=sig - 0.01)) / 2, rel=1e-3)


# --------------------------------------------------------------------------- #
# Multi-leg valuation and accounting
# --------------------------------------------------------------------------- #
def test_option_leg_validation():
    with pytest.raises(ValueError):
        OptionLeg("call", 2, 100, 1, 1.0)
    with pytest.raises(ValueError):
        OptionLeg("call", 1, -100, 1, 1.0)
    with pytest.raises(ValueError):
        OptionLeg("call", 1, 100, 0, 1.0)
    with pytest.raises(ValueError):
        OptionLeg("call", 1, 100, 1, np.nan)


def test_price_strategy_accounting():
    legs = [OptionLeg("call", 1, 100, 2, 5.0), OptionLeg("call", -1, 110, 2, 2.0)]
    res = price_strategy(legs, np.array([90.0, 105.0, 130.0]), 0.0, R, 0.3, spot=105.0)
    assert res.entry_cost == pytest.approx((5 - 2) * 2 * CONTRACT_MULTIPLIER)
    np.testing.assert_allclose(res.values, [0, 5 * 200, 10 * 200])
    np.testing.assert_allclose(res.pnl, res.values - 600)
    assert res.greeks is not None


@pytest.mark.parametrize("outlook", list(OUTLOOKS))
def test_pnl_is_zero_today_at_entry_price(outlook):
    T, sig = 30 / 365, 0.28
    legs = build_strategy(outlook, 185.0, T, R, sig)
    res = price_strategy(legs, np.array([185.0]), T, R, sig)
    # Premiums are rounded to cents: at most $0.005/share x 100 shares off per leg.
    assert abs(res.pnl[0]) <= 0.5 * len(legs) + 1e-9


@pytest.mark.parametrize("outlook", list(OUTLOOKS))
def test_premiums_are_cents_and_add_up_to_entry_cost(outlook):
    legs = build_strategy(outlook, 187.37, 45 / 365, R, 0.33)
    for leg in legs:
        assert leg.entry_price == round(leg.entry_price, 2)
    shown = sum(leg.position * leg.quantity * leg.entry_price * 100 for leg in legs)
    a = analyze_strategy(legs, 187.37, 45 / 365, R, 0.33, np.array([187.37]))
    assert round(a.entry_cost, 2) == round(shown, 2)
    # integer cents: no fractional-cent residue in the displayed total
    assert abs(a.entry_cost * 100 - round(a.entry_cost * 100)) < 1e-6


def test_net_greeks_are_dollar_scaled():
    leg = OptionLeg("call", -1, 100, 3, 4.0)
    g1 = bsm_greeks(100, 100, 0.5, R, 0.3, "call")
    res = price_strategy([leg], np.array([100.0]), 0.5, R, 0.3, spot=100.0)
    assert res.greeks.delta == pytest.approx(-3 * 100 * g1.delta)
    assert res.greeks.theta == pytest.approx(-3 * 100 * g1.theta)
    assert res.greeks.vega == pytest.approx(-3 * 100 * g1.vega)


# --------------------------------------------------------------------------- #
# Strategies: analytical bounds
# --------------------------------------------------------------------------- #
@pytest.fixture(scope="module")
def terminal():
    return simulate_gbm_paths(185.0, 30 / 365, R, 0.28, seed=7).paths[:, -1]


def _setup(outlook, terminal, S0=185.0, T=30 / 365, sig=0.28):
    legs = build_strategy(outlook, S0, T, R, sig)
    return legs, analyze_strategy(legs, S0, T, R, sig, terminal)


def test_bull_call_spread_bounds(terminal):
    legs, a = _setup("Steady Rise", terminal)
    k1, k2 = legs[0].strike, legs[1].strike
    debit = legs[0].entry_price - legs[1].entry_price
    assert a.entry_cost == pytest.approx(debit * 100)
    assert a.max_loss == pytest.approx(debit * 100)
    assert a.max_profit == pytest.approx((k2 - k1 - debit) * 100)
    assert a.breakevens == pytest.approx([k1 + debit])


def test_iron_condor_bounds(terminal):
    legs, a = _setup("Stay in a Calm Range", terminal)
    kp_long, kp_short, kc_short, kc_long = (leg.strike for leg in legs)
    credit = -sum(leg.position * leg.entry_price for leg in legs)
    assert credit > 0
    assert a.entry_cost == pytest.approx(-credit * 100)
    assert a.max_profit == pytest.approx(credit * 100)
    width = max(kp_short - kp_long, kc_long - kc_short)
    assert a.max_loss == pytest.approx((width - credit) * 100)
    assert a.breakevens == pytest.approx([kp_short - credit, kc_short + credit])


def test_long_straddle_bounds(terminal):
    legs, a = _setup("Big Move Either Way", terminal)
    k = legs[0].strike
    debit = legs[0].entry_price + legs[1].entry_price
    assert a.max_profit == UNLIMITED
    assert a.max_loss == pytest.approx(debit * 100)
    assert a.breakevens == pytest.approx([k - debit, k + debit])


def test_bear_put_spread_bounds(terminal):
    legs, a = _setup("Crash Protection", terminal)
    k1, k2 = legs[0].strike, legs[1].strike
    debit = legs[0].entry_price - legs[1].entry_price
    assert a.max_loss == pytest.approx(debit * 100)
    assert a.max_profit == pytest.approx((k1 - k2 - debit) * 100)
    assert a.breakevens == pytest.approx([k1 - debit])


@pytest.mark.parametrize("outlook", list(OUTLOOKS))
def test_breakevens_have_zero_pnl_and_win_rate_matches(outlook, terminal):
    legs, a = _setup(outlook, terminal)
    np.testing.assert_allclose(expiration_pnl(legs, a.breakevens), 0.0, atol=1e-6)
    expected = np.mean(expiration_pnl(legs, terminal) > 0) * 100
    assert a.win_rate == pytest.approx(expected)
    assert 0 < a.win_rate < 100
    assert capital_at_risk(a) > 0


def test_uncapped_short_call_reports_unlimited_loss(terminal):
    legs = [OptionLeg("call", -1, 190, 1, 3.0)]
    a = analyze_strategy(legs, 185, 0.1, R, 0.3, terminal)
    assert a.max_loss == UNLIMITED
    assert a.max_profit == pytest.approx(300)
    assert a.breakevens == pytest.approx([193.0])


@pytest.mark.parametrize("S0", [3.7, 18.0, 185.0, 560.0, 2400.0])
@pytest.mark.parametrize("outlook", list(OUTLOOKS))
def test_strikes_clean_distinct_and_ordered(outlook, S0):
    inc = strike_increment(S0)
    strikes = [k for _, _, k in strategy_strikes(outlook, S0)]
    for k in strikes:
        assert k > 0
        assert abs(k / inc - round(k / inc)) < 1e-6
    if outlook == "Stay in a Calm Range":
        assert strikes == sorted(strikes) and len(set(strikes)) == 4
    elif outlook == "Big Move Either Way":
        assert strikes[0] == strikes[1]
    else:
        assert len(set(strikes)) == 2


@pytest.mark.parametrize("outlook", list(OUTLOOKS))
@pytest.mark.parametrize("S0,sig,days", [(185.0, 0.28, 14), (135.0, 0.5, 91), (560.0, 0.15, 30), (4.2, 1.2, 30)])
def test_all_outputs_finite_across_scenarios(outlook, S0, sig, days):
    T = days / 365
    sim = simulate_gbm_paths(S0, T, R, sig)
    legs = build_strategy(outlook, S0, T, R, sig)
    a = analyze_strategy(legs, S0, T, R, sig, sim.paths[:, -1])
    grid = price_grid(S0, legs, a.breakevens)
    for t_rem in (T, T / 2, 0.0):
        for iv in (0.01, sig, sig + 0.4):
            res = price_strategy(legs, grid, t_rem, R, iv, spot=S0 * 1.1)
            assert np.all(np.isfinite(res.values)) and np.all(np.isfinite(res.pnl))
            assert all(np.isfinite(v) for v in vars(res.greeks).values())
    for v in (a.entry_cost, a.win_rate, *a.breakevens):
        assert np.isfinite(v)


def test_build_strategy_rejects_bad_inputs():
    with pytest.raises(ValueError):
        build_strategy("Moon Shot", 100, 0.1, R, 0.3)
    with pytest.raises(ValueError):
        build_strategy("Steady Rise", 100, 0.0, R, 0.3)
    with pytest.raises(ValueError):
        build_strategy("Steady Rise", np.nan, 0.1, R, 0.3)


# --------------------------------------------------------------------------- #
# Monte Carlo
# --------------------------------------------------------------------------- #
def test_gbm_shapes_and_reproducibility():
    a = simulate_gbm_paths(100, 0.5, R, 0.3, n_paths=500, n_steps=20, seed=1)
    b = simulate_gbm_paths(100, 0.5, R, 0.3, n_paths=500, n_steps=20, seed=1)
    assert a.paths.shape == (500, 21)
    assert a.times.shape == (21,)
    assert np.all(a.paths[:, 0] == 100)
    np.testing.assert_array_equal(a.paths, b.paths)
    p = a.percentiles
    assert set(p) == {10, 25, 50, 75, 90}
    assert np.all(p[10] <= p[25]) and np.all(p[25] <= p[50]) and np.all(p[50] <= p[75]) and np.all(p[75] <= p[90])


def test_gbm_martingale_mean():
    sim = simulate_gbm_paths(100, 1.0, R, 0.25, n_paths=200_000, n_steps=4, seed=3)
    assert sim.paths[:, -1].mean() == pytest.approx(100 * np.exp(R), rel=5e-3)


def test_gbm_degenerate_cases():
    flat = simulate_gbm_paths(50, 0.0, R, 0.3, n_paths=10, n_steps=5)
    assert np.all(flat.paths == 50)
    det = simulate_gbm_paths(50, 1.0, R, 0.0, n_paths=10, n_steps=5)
    np.testing.assert_allclose(det.paths[:, -1], 50 * np.exp(R))
    with pytest.raises(ValueError):
        simulate_gbm_paths(0, 1.0, R, 0.3)
    with pytest.raises(ValueError):
        simulate_gbm_paths(100, np.inf, R, 0.3)


# --------------------------------------------------------------------------- #
# Data loader (offline)
# --------------------------------------------------------------------------- #
def test_realized_volatility():
    rng = np.random.default_rng(5)
    rets = rng.normal(0, 0.02, 400)
    closes = 100 * np.exp(np.cumsum(rets))
    vol = realized_volatility(closes, window=400)
    assert vol == pytest.approx(0.02 * np.sqrt(252), rel=0.1)


def test_offline_fallback(monkeypatch):
    monkeypatch.setenv("TRADE_LAB_OFFLINE", "1")
    fetch_market_data.clear()
    snap = fetch_market_data("nvda")
    assert snap.ticker == "NVDA" and not snap.is_live
    assert snap.price == QUICK_PICKS["NVDA"].price
    unknown = fallback_snapshot("ZZZZ", "test")
    assert unknown.price > 0 and 0 < unknown.volatility < 1
    assert normalize_ticker("  brk.b ") == "BRK.B"
    assert normalize_ticker("not a ticker!") == ""
