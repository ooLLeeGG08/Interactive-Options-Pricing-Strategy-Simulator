"""Scenario assembly for the web UI (framework-free).

Combines ``pricing_engine`` and ``strategies`` into one JSON-ready payload:
payoff curves, Monte Carlo forecast bands and range bars, strategy comparison,
stress-test presets and the plain-English reward-to-risk rating. No pricing
math lives here; every number comes from the existing engine.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Sequence

import numpy as np

from pricing_engine import DAYS_PER_YEAR, GBMSimulation, price_strategy, simulate_gbm_paths
from strategies import (
    MODES,
    OUTLOOKS,
    UNLIMITED,
    StrategyAnalysis,
    analyze_strategy,
    LegSpec,
    build_strategy,
    capital_at_risk,
    expiration_pnl,
    outlook_for,
    price_grid,
    price_legs,
)

TIMEFRAMES: dict[str, int] = {"2W": 14, "1M": 30, "3M": 91, "6M": 182}
TARGET_RANGE = 0.25  # +/- 25% around today's price
IV_SHIFT_MIN, IV_SHIFT_MAX = -20, 40
MIN_SCENARIO_VOL = 0.01
DEFAULT_SEED = 42
N_PATHS, N_STEPS = 3000, 60
PAYOFF_POINTS = 161
SPARK_POINTS = 40
MAX_RANGE_BARS = 20
MAX_LEGS = 4
MAX_QUANTITY = 100
MAX_STRIKE = 1_000_000.0


@dataclass(frozen=True)
class Preset:
    id: str
    label: str
    description: str
    price_mult: float
    time_frac: float
    iv_shift: int


PRESETS: tuple[Preset, ...] = (
    Preset("earnings_drop", "Surprise Earnings Drop", "Price −10%, hype −15 pts, right away", 0.90, 0.0, -15),
    Preset("slow_grind", "Slow Grind Up", "Price +6% with half the time gone", 1.06, 0.5, 0),
    Preset("vol_spike", "Volatility Spike", "Price −5%, hype +25 pts, right away", 0.95, 0.0, 25),
    Preset("big_rally", "Big Rally", "Price +12% within a quarter of the time", 1.12, 0.25, 0),
    Preset("slow_bleed", "Slow Bleed Down", "Price −6% with half the time gone", 0.94, 0.5, 0),
    Preset("nothing_happens", "Nothing Happens", "Price unchanged on expiration day", 1.00, 1.0, 0),
)


@dataclass(frozen=True)
class ScenarioInputs:
    """Validated simulator inputs. Use :meth:`create` to clamp raw values."""

    spot: float
    vol: float  # decimal
    rate: float  # decimal
    outlook: str
    timeframe: str
    target: float
    days_passed: int
    iv_shift: int  # volatility percentage points
    seed: int
    legs: tuple[LegSpec, ...] | None = None  # client-owned legs; None = the outlook's template
    mode: str = "spreads"  # "simple": Steady Rise -> Long Call, Crash Protection -> Long Put

    @property
    def expiry_days(self) -> int:
        return TIMEFRAMES[self.timeframe]

    @property
    def T(self) -> float:
        return self.expiry_days / DAYS_PER_YEAR

    @classmethod
    def create(
        cls,
        spot: float,
        vol_pct: float,
        rate_pct: float,
        outlook: str,
        timeframe: str,
        target: float | None = None,
        days_passed: int = 0,
        iv_shift: int = 0,
        seed: int = DEFAULT_SEED,
        legs: Sequence[LegSpec] | None = None,
        mode: str = "spreads",
    ) -> "ScenarioInputs":
        """Validate and clamp. Raises ``ValueError`` for unusable values."""
        for name, val in (("spot", spot), ("vol_pct", vol_pct), ("rate_pct", rate_pct)):
            if val is None or not np.isfinite(val):
                raise ValueError(f"{name} must be a finite number")
        if not 0.5 <= spot <= 100_000:
            raise ValueError("spot must be between 0.5 and 100,000")
        if not 1 <= vol_pct <= 300:
            raise ValueError("vol_pct must be between 1 and 300")
        if not 0 <= rate_pct <= 20:
            raise ValueError("rate_pct must be between 0 and 20")
        if outlook not in OUTLOOKS:
            raise ValueError(f"outlook must be one of {list(OUTLOOKS)}")
        if mode not in MODES:
            raise ValueError(f"mode must be one of {list(MODES)}")
        if timeframe not in TIMEFRAMES:
            raise ValueError(f"timeframe must be one of {list(TIMEFRAMES)}")
        lo, hi = spot * (1 - TARGET_RANGE), spot * (1 + TARGET_RANGE)
        tgt = spot if target is None or not np.isfinite(target) else min(max(float(target), lo), hi)
        days = min(max(int(days_passed), 0), TIMEFRAMES[timeframe])
        shift = min(max(int(iv_shift), IV_SHIFT_MIN), IV_SHIFT_MAX)
        specs = None if legs is None else validate_legs(legs)
        return cls(float(spot), vol_pct / 100, rate_pct / 100, outlook, timeframe, tgt, days, shift, int(seed), specs, mode)


def validate_legs(legs: Sequence[LegSpec]) -> tuple[LegSpec, ...]:
    """Check a client-supplied legs array. Raises ``ValueError`` for unusable legs.

    Strike *ordering* is a property of each strategy and is enforced by the UI;
    here we only reject legs the engine cannot price.
    """
    if not 1 <= len(legs) <= MAX_LEGS:
        raise ValueError(f"A strategy needs 1 to {MAX_LEGS} legs")
    out: list[LegSpec] = []
    for option_type, position, strike, quantity in legs:
        if option_type not in ("call", "put"):
            raise ValueError("Leg type must be 'call' or 'put'")
        if position not in (1, -1):
            raise ValueError("Leg position must be 1 (long) or -1 (short)")
        if strike is None or not np.isfinite(strike) or not 0 < strike <= MAX_STRIKE:
            raise ValueError("Strikes must be positive finite numbers")
        if int(quantity) != quantity or not 1 <= quantity <= MAX_QUANTITY:
            raise ValueError(f"Quantity must be a whole number from 1 to {MAX_QUANTITY}")
        out.append((option_type, int(position), round(float(strike), 2), int(quantity)))
    return tuple(out)


@lru_cache(maxsize=64)
def _monte_carlo(spot: float, T: float, r: float, sigma: float, seed: int) -> GBMSimulation:
    sim = simulate_gbm_paths(spot, T, r, sigma, n_paths=N_PATHS, n_steps=N_STEPS, seed=seed)
    sim.paths.flags.writeable = False
    return sim


def reward_to_risk(analysis: StrategyAnalysis, terminal_pnl: np.ndarray) -> dict[str, Any]:
    """Max profit ÷ max loss, in plain English.

    For uncapped upside (e.g. a straddle) the 90th-percentile simulated profit
    stands in for max profit, and ``basis`` says so.
    """
    if not isinstance(analysis.max_loss, float) or analysis.max_loss <= 0:
        return {"ratio": None, "basis": "none", "rating": "Open-ended risk", "note": "Losses are not capped."}
    if analysis.max_profit == UNLIMITED:
        upside, basis = float(np.percentile(terminal_pnl, 90)), "p90"
    else:
        upside, basis = float(analysis.max_profit), "max"
    ratio = max(upside, 0.0) / analysis.max_loss
    if ratio >= 1.5:
        rating = "Strong reward vs. risk"
    elif ratio >= 0.8:
        rating = "Balanced reward vs. risk"
    else:
        rating = "Small reward vs. risk"
    win = analysis.win_rate
    if ratio >= 1 and win < 50:
        note = "Bigger payoff, but it wins less often."
    elif ratio < 1 and win >= 50:
        note = "Wins more often, but each win is smaller than the possible loss."
    elif ratio >= 1:
        note = "Good payoff and decent odds."
    else:
        note = "Small payoff and below-even odds."
    return {"ratio": ratio, "basis": basis, "rating": rating, "note": note}


def _num(x: float | str) -> float | str:
    return x if isinstance(x, str) else round(float(x), 4)


def _arr(a: np.ndarray, nd: int = 4) -> list[float]:
    return [round(float(v), nd) for v in np.asarray(a)]


def _whatif_pnl(legs, target: float, T_rem: float, r: float, sigma: float) -> float:
    return float(price_strategy(legs, np.array([target]), T_rem, r, sigma).pnl[0])


def _pct(pnl: float, base: float | None) -> float | None:
    return round(pnl / base * 100, 4) if base else None


def run_scenario(inp: ScenarioInputs) -> dict[str, Any]:
    """Everything the web UI needs for one set of inputs."""
    S0, T, r, sigma = inp.spot, inp.T, inp.rate, inp.vol
    sim = _monte_carlo(round(S0, 6), round(T, 10), round(r, 8), round(sigma, 8), inp.seed)
    terminal = sim.paths[:, -1]

    legs = price_legs(inp.legs, S0, T, r, sigma) if inp.legs else build_strategy(inp.outlook, S0, T, r, sigma, mode=inp.mode)
    analysis = analyze_strategy(legs, S0, T, r, sigma, terminal)
    risk_base = capital_at_risk(analysis)
    terminal_pnl = expiration_pnl(legs, terminal)

    scen_sigma = max(sigma + inp.iv_shift / 100, MIN_SCENARIO_VOL)
    T_rem = max(T - inp.days_passed / DAYS_PER_YEAR, 0.0)

    grid = price_grid(S0, legs, analysis.breakevens, extra_points=[inp.target], n_points=PAYOFF_POINTS)
    today_curve = price_strategy(legs, grid, T_rem, r, scen_sigma)
    expiry_curve = price_strategy(legs, grid, 0.0, r, scen_sigma)
    point = price_strategy(legs, np.array([inp.target]), T_rem, r, scen_sigma, spot=inp.target)
    point_pnl = float(point.pnl[0])
    greeks = point.greeks
    assert greeks is not None

    leg_rows = []
    for leg in legs:
        val = price_strategy([leg], np.array([inp.target]), T_rem, r, scen_sigma)
        leg_rows.append({
            "action": "Buy" if leg.position > 0 else "Sell",
            "position": leg.position,
            "type": leg.option_type,
            "strike": leg.strike,
            "quantity": leg.quantity,
            "entry_price": round(leg.entry_price, 4),
            "entry_cash": round(leg.entry_cash, 4),
            "whatif_value": round(float(val.values[0]), 4),
            "whatif_pnl": round(float(val.pnl[0]), 4),
        })

    # Forecast: percentile bands over time and range bars per time bucket.
    days_axis = sim.times * DAYS_PER_YEAR
    pct = sim.percentiles
    n_bars = min(inp.expiry_days, MAX_RANGE_BARS)
    edges = np.unique(np.round(np.linspace(0, N_STEPS, n_bars + 1)).astype(int))
    bar_medians = np.array([pct[50][i] for i in edges[1:]])
    bar_profit = expiration_pnl(legs, bar_medians) > 0
    bars = []
    for k, i1 in enumerate(edges[1:]):
        bars.append({
            "day": round(float(days_axis[i1]), 3),
            "low": round(float(pct[10][i1]), 4),
            "q1": round(float(pct[25][i1]), 4),
            "median": round(float(pct[50][i1]), 4),
            "q3": round(float(pct[75][i1]), 4),
            "high": round(float(pct[90][i1]), 4),
            "profit": bool(bar_profit[k]),
        })

    # Strategy comparison at the same what-if coordinates.
    spark_x = np.linspace(S0 * 0.8, S0 * 1.2, SPARK_POINTS)
    comparison = []
    for name in OUTLOOKS:
        outlook = outlook_for(name, inp.mode)
        o_legs = legs if name == inp.outlook else build_strategy(name, S0, T, r, sigma, mode=inp.mode)
        o_an = analysis if name == inp.outlook else analyze_strategy(o_legs, S0, T, r, sigma, terminal)
        o_pnl = _whatif_pnl(o_legs, inp.target, T_rem, r, scen_sigma)
        comparison.append({
            "outlook": name,
            "strategy": outlook.strategy_name,
            "tagline": outlook.tagline,
            "spark": _arr(expiration_pnl(o_legs, spark_x), 2),
            "whatif_pnl": round(o_pnl, 4),
            "whatif_pct": _pct(o_pnl, capital_at_risk(o_an)),
            "entry_cost": round(o_an.entry_cost, 4),
            "win_rate": round(o_an.win_rate, 4),
            "max_profit": _num(o_an.max_profit),
            "max_loss": _num(o_an.max_loss),
            "legs": [
                {"action": "Buy" if leg.position > 0 else "Sell", "type": leg.option_type, "strike": leg.strike, "quantity": leg.quantity}
                for leg in o_legs
            ],
        })

    # Stress-test presets evaluated for the current strategy.
    presets = []
    for p in PRESETS:
        p_target = S0 * p.price_mult
        p_days = int(round(inp.expiry_days * p.time_frac))
        p_T = max(T - p_days / DAYS_PER_YEAR, 0.0)
        p_sigma = max(sigma + p.iv_shift / 100, MIN_SCENARIO_VOL)
        p_pnl = _whatif_pnl(legs, p_target, p_T, r, p_sigma)
        presets.append({
            "id": p.id, "label": p.label, "description": p.description,
            "target": round(p_target, 2), "days_passed": p_days, "iv_shift": p.iv_shift,
            "pnl": round(p_pnl, 4), "pnl_pct": _pct(p_pnl, risk_base),
        })

    outlook = outlook_for(inp.outlook, inp.mode)
    return {
        "inputs": {
            "spot": S0, "vol_pct": round(sigma * 100, 4), "rate_pct": round(r * 100, 4),
            "outlook": inp.outlook, "timeframe": inp.timeframe, "expiry_days": inp.expiry_days,
            "target": round(inp.target, 4), "target_min": round(S0 * (1 - TARGET_RANGE), 2),
            "target_max": round(S0 * (1 + TARGET_RANGE), 2), "days_passed": inp.days_passed,
            "iv_shift": inp.iv_shift, "seed": inp.seed, "mode": inp.mode,
        },
        "strategy": {
            "outlook": inp.outlook, "mode": inp.mode, "name": outlook.strategy_name, "tagline": outlook.tagline,
            "explanation": outlook.explanation, "legs": leg_rows,
        },
        "analysis": {
            "entry_cost": round(analysis.entry_cost, 4),
            "max_loss": _num(analysis.max_loss),
            "max_profit": _num(analysis.max_profit),
            "breakevens": [round(b, 4) for b in analysis.breakevens],
            "win_rate": round(analysis.win_rate, 4),
            "capital_at_risk": None if risk_base is None else round(risk_base, 4),
            "reward_risk": {k: (round(v, 4) if isinstance(v, float) else v)
                            for k, v in reward_to_risk(analysis, terminal_pnl).items()},
        },
        "whatif": {
            "price": round(inp.target, 4),
            "move_pct": round((inp.target / S0 - 1) * 100, 4),
            "days_passed": inp.days_passed,
            "days_left": inp.expiry_days - inp.days_passed,
            "vol_pct": round(scen_sigma * 100, 4),
            "pnl": round(point_pnl, 4),
            "pnl_pct": _pct(point_pnl, risk_base),
            "value": round(float(point.values[0]), 4),
        },
        "greeks": {k: round(getattr(greeks, k), 4) for k in ("delta", "gamma", "theta", "vega")},
        "payoff": {"x": _arr(grid, 4), "today": _arr(today_curve.pnl, 2), "expiry": _arr(expiry_curve.pnl, 2)},
        "forecast": {
            "days": _arr(days_axis, 3),
            "bands": {str(k): _arr(v, 4) for k, v in pct.items()},
            "bars": bars,
            "n_paths": N_PATHS,
        },
        "comparison": comparison,
        "presets": presets,
    }
