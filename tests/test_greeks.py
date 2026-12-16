"""Edge cases for the position Greeks shown in the Pro Greeks drawer.

Conventions (pricing_engine.NetGreeks): every value is position-level dollars,
already x100 shares x quantity x (+1 long / -1 short), summed across legs.
delta: $ per +$1 stock move. gamma: change in that delta per +$1.
theta: $ per calendar day (annual theta / 365). vega: $ per +1 point of IV.
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from pricing_engine import CONTRACT_MULTIPLIER, OptionLeg, bsm_greeks, price_strategy
from scenario import ScenarioInputs, run_scenario
from strategies import OUTLOOKS, build_strategy

R = 0.045
NAMES = ("delta", "gamma", "theta", "vega")


def net(legs, spot, T, sigma=0.3):
    g = price_strategy(legs, np.array([spot]), T, R, sigma, spot=spot).greeks
    assert g is not None
    return {k: getattr(g, k) for k in NAMES}


def finite(d):
    return all(math.isfinite(v) for v in d.values())


# ---------------------------------------------------------------- t = 0
@pytest.mark.parametrize(
    "kind,S,delta",
    [("call", 110, 1.0), ("call", 90, 0.0), ("put", 90, -1.0), ("put", 110, 0.0)],
)
def test_expiry_uses_intrinsic_limits(kind, S, delta):
    g = bsm_greeks(S, 100, 0.0, R, 0.3, kind)
    assert g.delta == delta
    assert g.gamma == 0.0 and g.vega == 0.0 and g.theta == 0.0


def test_expiry_exactly_at_the_strike_is_the_midpoint():
    """At S == K on expiry the payoff has a kink; the engine reports the average slope (±0.5)."""
    assert bsm_greeks(100, 100, 0.0, R, 0.3, "call").delta == 0.5
    assert bsm_greeks(100, 100, 0.0, R, 0.3, "put").delta == -0.5


@pytest.mark.parametrize("T", [0.0, -1e-9])
def test_position_greeks_at_expiry_are_finite(T):
    legs = build_strategy("Stay in a Calm Range", 100, 30 / 365, R, 0.3)
    g = net(legs, 100, T)
    assert finite(g)
    assert g["gamma"] == g["vega"] == g["theta"] == 0.0
    assert g["delta"] == 0.0  # 100 sits between the short strikes: every leg expires worthless


def test_fast_forward_to_expiry_in_the_api_layer():
    for outlook in OUTLOOKS:
        for mode in ("spreads", "simple"):
            inp = ScenarioInputs.create(spot=100, vol_pct=30, rate_pct=4.5, outlook=outlook, timeframe="1M",
                                        target=112, days_passed=30, mode=mode)
            g = run_scenario(inp)["greeks"]
            assert all(math.isfinite(v) for v in g.values())
            assert g["gamma"] == g["vega"] == g["theta"] == 0.0


# ---------------------------------------------------------------- sigma -> 0, t -> 0
@pytest.mark.parametrize("sigma", [1e-12, 1e-6, 1e-3])
@pytest.mark.parametrize("T", [1e-12, 1e-6, 1 / 365])
@pytest.mark.parametrize("S", [80.0, 99.999, 100.0, 100.001, 120.0])
def test_tiny_vol_and_time_never_produce_nan(sigma, T, S):
    for kind in ("call", "put"):
        g = bsm_greeks(S, 100, T, R, sigma, kind)
        vals = [float(getattr(g, k)) for k in NAMES]
        assert all(math.isfinite(v) for v in vals), (kind, S, T, sigma, vals)
        assert -1.0 <= float(g.delta) <= 1.0


def test_tiny_vol_converges_to_intrinsic_delta():
    assert bsm_greeks(120, 100, 0.1, R, 1e-9, "call").delta == pytest.approx(1.0)
    assert bsm_greeks(80, 100, 0.1, R, 1e-9, "call").delta == pytest.approx(0.0)
    assert bsm_greeks(80, 100, 0.1, R, 1e-9, "put").delta == pytest.approx(-1.0)


# ---------------------------------------------------------------- signs and netting
def test_short_leg_flips_every_sign():
    long_ = net([OptionLeg("call", 1, 100, 1, 4.0)], 100, 0.1)
    short = net([OptionLeg("call", -1, 100, 1, 4.0)], 100, 0.1)
    for k in NAMES:
        assert short[k] == pytest.approx(-long_[k])
    assert long_["delta"] > 0 and long_["gamma"] > 0 and long_["vega"] > 0 and long_["theta"] < 0


@pytest.mark.parametrize("outlook", list(OUTLOOKS))
@pytest.mark.parametrize("mode", ["spreads", "simple"])
def test_spreads_and_condor_net_leg_by_leg(outlook, mode):
    S, T, sig = 103.0, 20 / 365, 0.35
    legs = build_strategy(outlook, 100, 30 / 365, R, 0.3, mode=mode)
    total = net(legs, S, T, sig)
    for k in NAMES:
        expected = sum(
            leg.position * leg.quantity * CONTRACT_MULTIPLIER * float(getattr(bsm_greeks(S, leg.strike, T, R, sig, leg.option_type), k))
            for leg in legs
        )
        assert total[k] == pytest.approx(expected)


def test_condor_is_short_vol_and_long_theta_near_the_money():
    g = net(build_strategy("Stay in a Calm Range", 100, 30 / 365, R, 0.3), 100, 20 / 365)
    assert g["vega"] < 0 and g["gamma"] < 0 and g["theta"] > 0
    assert abs(g["delta"]) < 5


def test_units_theta_per_day_vega_per_point():
    leg = [OptionLeg("call", 1, 100, 2, 4.0)]
    g = net(leg, 100, 0.25)
    up = price_strategy(leg, np.array([100.0]), 0.25, R, 0.31).values[0]
    base = price_strategy(leg, np.array([100.0]), 0.25, R, 0.30).values[0]
    assert g["vega"] == pytest.approx(up - base, rel=2e-2)  # one vol point, x100 x2 contracts
    tomorrow = price_strategy(leg, np.array([100.0]), 0.25 - 1 / 365, R, 0.3).values[0]
    assert g["theta"] == pytest.approx(tomorrow - base, rel=2e-2)  # one calendar day
