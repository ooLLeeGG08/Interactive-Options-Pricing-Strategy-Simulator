"""Plain-English market outlooks -> multi-leg option strategies + risk metrics.

No UI code lives here. All dollar figures use the 100-share contract
multiplier and the accounting conventions documented in ``pricing_engine``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np
from numpy.typing import ArrayLike

from pricing_engine import (
    CONTRACT_MULTIPLIER,
    OptionLeg,
    bsm_price,
    price_strategy,
    strategy_entry_cost,
)

UNLIMITED = "Unlimited"
_TOL = 1e-9


@dataclass(frozen=True)
class Outlook:
    """A trader-friendly market view and the strategy that expresses it."""

    name: str
    strategy_name: str
    emoji: str
    tagline: str
    explanation: str


OUTLOOKS: dict[str, Outlook] = {
    "Steady Rise": Outlook(
        name="Steady Rise",
        strategy_name="Bull Call Spread",
        emoji="📈",
        tagline="I think it drifts up a bit",
        explanation=(
            "Buy a call at today’s price and sell a call about 5% higher. "
            "You pay less up front, and in exchange your profit is capped at the higher strike."
        ),
    ),
    "Big Move Either Way": Outlook(
        name="Big Move Either Way",
        strategy_name="Long Straddle",
        emoji="💥",
        tagline="A big move is coming, up or down",
        explanation=(
            "Buy a call and a put at today’s price. You win if the stock moves far "
            "in either direction, and lose if it sits still."
        ),
    ),
    "Stay in a Calm Range": Outlook(
        name="Stay in a Calm Range",
        strategy_name="Iron Condor",
        emoji="😌",
        tagline="I think it goes nowhere",
        explanation=(
            "Sell options about 5% above and below today’s price and buy cheaper "
            "protection 10% away. You collect cash up front and keep it if the stock stays in the range."
        ),
    ),
    "Crash Protection": Outlook(
        name="Crash Protection",
        strategy_name="Bear Put Spread",
        emoji="🛡️",
        tagline="I’m worried it drops",
        explanation=(
            "Buy a put at today’s price and sell a put about 8% lower. "
            "It gains value as the stock falls, down to the lower strike."
        ),
    ),
}


MODES: tuple[str, ...] = ("spreads", "simple")

# "Simple" mode swaps two outlooks for a single option. Big Move and Calm Range have
# no one-leg equivalent and keep their spreads.
SIMPLE_OUTLOOKS: dict[str, Outlook] = {
    "Steady Rise": Outlook(
        name="Steady Rise",
        strategy_name="Long Call",
        emoji="📈",
        tagline=OUTLOOKS["Steady Rise"].tagline,
        explanation=(
            "Buy one call at today’s price. You profit if the stock ends above the strike plus "
            "what you paid; the most you can lose is that premium, and the upside has no cap."
        ),
    ),
    "Crash Protection": Outlook(
        name="Crash Protection",
        strategy_name="Long Put",
        emoji="🛡️",
        tagline=OUTLOOKS["Crash Protection"].tagline,
        explanation=(
            "Buy one put at today’s price. It gains value as the stock falls below the strike; "
            "the most you can lose is the premium, and the most you can make is the strike minus it."
        ),
    ),
}


def outlook_for(outlook: str, mode: str = "spreads") -> Outlook:
    """The strategy behind ``outlook`` in ``mode`` ("spreads" or "simple")."""
    if outlook not in OUTLOOKS:
        raise ValueError(f"Unknown outlook {outlook!r}. Choose one of {list(OUTLOOKS)}")
    if mode not in MODES:
        raise ValueError(f"mode must be one of {list(MODES)}")
    return SIMPLE_OUTLOOKS.get(outlook, OUTLOOKS[outlook]) if mode == "simple" else OUTLOOKS[outlook]


def strike_increment(S0: float) -> float:
    """Return a realistic strike spacing for a stock trading at ``S0``."""
    if not np.isfinite(S0) or S0 <= 0:
        raise ValueError("S0 must be a positive finite number")
    if S0 < 5:
        return 0.1
    if S0 < 25:
        return 0.5
    if S0 < 250:
        return 1.0
    if S0 < 1000:
        return 5.0
    return 10.0


def round_strike(price: float, increment: float) -> float:
    """Round ``price`` to the nearest ``increment`` (never below one increment)."""
    rounded = round(round(price / increment) * increment, 2)
    return max(rounded, round(increment, 2))


def _bump(value: float, increment: float, steps: int) -> float:
    return round(value + steps * increment, 2)


def strategy_strikes(outlook: str, S0: float, mode: str = "spreads") -> list[tuple[str, int, float]]:
    """Return ``(option_type, position, strike)`` tuples for an outlook.

    Strikes are rounded to clean increments and forced to be distinct and
    correctly ordered even for very cheap stocks.
    """
    strategy = outlook_for(outlook, mode).strategy_name
    inc = strike_increment(S0)
    atm = round_strike(S0, inc)

    if strategy == "Long Call":
        return [("call", 1, atm)]
    if strategy == "Long Put":
        return [("put", 1, atm)]

    if outlook == "Steady Rise":
        k_short = round_strike(1.05 * S0, inc)
        if k_short <= atm:
            k_short = _bump(atm, inc, 1)
        return [("call", 1, atm), ("call", -1, k_short)]

    if outlook == "Big Move Either Way":
        return [("call", 1, atm), ("put", 1, atm)]

    if outlook == "Stay in a Calm Range":
        kp_short = round_strike(0.95 * S0, inc)
        kc_short = round_strike(1.05 * S0, inc)
        if kp_short >= atm:
            kp_short = max(_bump(atm, inc, -1), round(inc, 2))
        if kc_short <= atm:
            kc_short = _bump(atm, inc, 1)
        kp_long = round_strike(0.90 * S0, inc)
        kc_long = round_strike(1.10 * S0, inc)
        if kp_long >= kp_short:
            kp_long = _bump(kp_short, inc, -1)
        if kc_long <= kc_short:
            kc_long = _bump(kc_short, inc, 1)
        if kp_long <= 0:
            raise ValueError("Stock price too low to build an iron condor")
        return [
            ("put", 1, kp_long),
            ("put", -1, kp_short),
            ("call", -1, kc_short),
            ("call", 1, kc_long),
        ]

    # "Crash Protection"
    k_short = round_strike(0.92 * S0, inc)
    if k_short >= atm:
        k_short = _bump(atm, inc, -1)
    if k_short <= 0:
        raise ValueError("Stock price too low to build a bear put spread")
    return [("put", 1, atm), ("put", -1, k_short)]


LegSpec = tuple[str, int, float, int]
"""``(option_type, position, strike, quantity)`` for one leg, before pricing."""


def price_legs(
    specs: Sequence[LegSpec],
    S0: float,
    T: float,
    r: float,
    sigma: float,
) -> list[OptionLeg]:
    """Price any set of legs at today's market (the client-owned legs array).

    Entry premiums are BSM fair values at today's price ``S0``, time to
    expiration ``T`` (years), rate ``r`` and volatility ``sigma``, rounded to
    whole cents per share (``round(price, 2)``). Entry cost, max profit/loss,
    break-evens and P&L are all computed from these rounded premiums.
    """
    if not np.isfinite(T) or T <= 0:
        raise ValueError("T (time to expiration) must be positive")
    if not np.isfinite(sigma) or sigma <= 0:
        raise ValueError("sigma (volatility) must be positive")
    if not specs:
        raise ValueError("A strategy needs at least one leg")
    legs = []
    for option_type, position, strike, quantity in specs:
        # Quote premiums in whole cents, like a real option chain, so the per-share
        # prices shown to the user add up exactly to the strategy's entry cost.
        premium = round(float(bsm_price(S0, strike, T, r, sigma, option_type)), 2)
        legs.append(
            OptionLeg(
                option_type=option_type,  # type: ignore[arg-type]
                position=position,
                strike=strike,
                quantity=quantity,
                entry_price=premium,
            )
        )
    return legs


def build_strategy(
    outlook: str,
    S0: float,
    T: float,
    r: float,
    sigma: float,
    quantity: int = 1,
    mode: str = "spreads",
) -> list[OptionLeg]:
    """Build and price the default legs for a plain-English outlook (see :func:`price_legs`)."""
    specs = [(t, pos, k, quantity) for t, pos, k in strategy_strikes(outlook, S0, mode)]
    return price_legs(specs, S0, T, r, sigma)


@dataclass(frozen=True)
class StrategyAnalysis:
    """Risk summary for a strategy held to expiration.

    Attributes:
        entry_cost: Net $ to open (debit > 0, credit < 0).
        max_loss: Worst-case $ loss at expiration as a positive number
            (0 if no loss is possible) or ``"Unlimited"``.
        max_profit: Best-case $ profit at expiration or ``"Unlimited"``.
        breakevens: Sorted stock prices where expiration P&L crosses $0.
        win_rate: % of simulated terminal prices with expiration P&L > $0.
    """

    entry_cost: float
    max_loss: float | str
    max_profit: float | str
    breakevens: list[float]
    win_rate: float


def expiration_pnl(legs: Sequence[OptionLeg], S: ArrayLike) -> np.ndarray:
    """Dollar P&L at expiration for each stock price in ``S``."""
    S_arr = np.atleast_1d(np.asarray(S, dtype=float))
    # r and sigma are irrelevant at T = 0 (pure intrinsic value).
    return price_strategy(legs, S_arr, 0.0, 0.0, 0.0).pnl


def _right_tail_slope(legs: Sequence[OptionLeg]) -> float:
    """$ P&L change per +$1 stock move beyond the highest strike."""
    return float(
        sum(leg.signed_contracts for leg in legs if leg.option_type == "call") * CONTRACT_MULTIPLIER
    )


def find_breakevens(legs: Sequence[OptionLeg]) -> list[float]:
    """Exact break-even prices of the (piecewise-linear) expiration payoff."""
    strikes = sorted({leg.strike for leg in legs})
    knots = np.array([0.0, *strikes])
    pnl = expiration_pnl(legs, knots)
    slope = _right_tail_slope(legs)

    found: list[float] = []
    for i in range(len(knots) - 1):
        a, b, pa, pb = knots[i], knots[i + 1], pnl[i], pnl[i + 1]
        if abs(pa) <= _TOL and a > 0:
            found.append(float(a))
        elif pa * pb < 0 and abs(pb) > _TOL:
            found.append(float(a + (b - a) * (-pa) / (pb - pa)))
    k_max, p_last = knots[-1], pnl[-1]
    if abs(p_last) <= _TOL:
        found.append(float(k_max))
    elif abs(slope) > _TOL and p_last * slope < 0:
        found.append(float(k_max - p_last / slope))

    unique: list[float] = []
    for be in sorted(found):
        if not unique or abs(be - unique[-1]) > 1e-6:
            unique.append(be)
    return unique


def analyze_strategy(
    legs: Sequence[OptionLeg],
    S0: float,
    T: float,
    r: float,
    sigma: float,
    terminal_prices: ArrayLike,
) -> StrategyAnalysis:
    """Compute entry cost, max loss/profit, break-evens and win rate.

    Max profit/loss are exact: the expiration payoff is piecewise linear, so
    its extremes lie at S = 0, at a strike, or in the open-ended right tail.
    ``S0``, ``T``, ``r`` and ``sigma`` are validated for consistency with the
    caller's market inputs (entry prices are already stored on the legs).
    """
    for name, val in (("S0", S0), ("T", T), ("r", r), ("sigma", sigma)):
        if not np.isfinite(val):
            raise ValueError(f"{name} must be finite")
    if S0 <= 0:
        raise ValueError("S0 must be positive")

    terminal = np.asarray(terminal_prices, dtype=float).ravel()
    if terminal.size == 0:
        raise ValueError("terminal_prices must not be empty")
    if not np.all(np.isfinite(terminal)) or np.any(terminal < 0):
        raise ValueError("terminal_prices must be finite and non-negative")

    entry_cost = strategy_entry_cost(legs)
    strikes = sorted({leg.strike for leg in legs})
    knot_pnl = expiration_pnl(legs, np.array([0.0, *strikes]))
    slope = _right_tail_slope(legs)

    max_profit: float | str = UNLIMITED if slope > _TOL else float(knot_pnl.max())
    if slope < -_TOL:
        max_loss: float | str = UNLIMITED
    else:
        max_loss = float(max(0.0, -knot_pnl.min()))

    win_rate = float(np.mean(expiration_pnl(legs, terminal) > 0.0) * 100.0)

    return StrategyAnalysis(
        entry_cost=entry_cost,
        max_loss=max_loss,
        max_profit=max_profit,
        breakevens=find_breakevens(legs),
        win_rate=win_rate,
    )


def capital_at_risk(analysis: StrategyAnalysis) -> float | None:
    """Dollars at risk used as the base for P&L percentages.

    Uses the finite max loss when there is one (covers both debit spreads and
    credit trades such as the iron condor), otherwise the net debit paid.
    Returns ``None`` when no sensible base exists.
    """
    if isinstance(analysis.max_loss, float) and analysis.max_loss > _TOL:
        return analysis.max_loss
    if analysis.entry_cost > _TOL:
        return analysis.entry_cost
    return None


def price_grid(
    S0: float,
    legs: Sequence[OptionLeg],
    breakevens: Sequence[float] = (),
    extra_points: Sequence[float] = (),
    n_points: int = 401,
    pad: float = 0.30,
) -> np.ndarray:
    """Stock-price grid for charts: +/-``pad`` around ``S0`` widened to include
    every strike, break-even and extra point, plus those exact points."""
    if not np.isfinite(S0) or S0 <= 0:
        raise ValueError("S0 must be a positive finite number")
    anchors = [S0, *(leg.strike for leg in legs), *breakevens, *extra_points]
    lo = max(min(min(anchors) * 0.95, S0 * (1 - pad)), 0.01)
    hi = max(max(anchors) * 1.05, S0 * (1 + pad))
    grid = np.linspace(lo, hi, n_points)
    return np.unique(np.concatenate([grid, np.asarray(anchors, dtype=float)]))
