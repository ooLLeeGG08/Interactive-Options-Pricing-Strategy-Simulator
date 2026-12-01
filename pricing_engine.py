"""Pure quantitative backend for What-If Trade Lab.

Everything in this module is UI-free and vectorized with NumPy:

* European Black-Scholes-Merton (BSM) pricing and Greeks
* Multi-leg option strategy valuation (dollar values, 100-share multiplier)
* Geometric Brownian Motion (GBM) Monte Carlo path simulation

Accounting conventions used throughout the project
--------------------------------------------------
* Prices returned by :func:`bsm_price` are **per share**.
* Every dollar figure for a strategy is multiplied by ``CONTRACT_MULTIPLIER``
  (100 shares per contract) and by each leg's quantity.
* ``entry_cost`` is the signed cash paid to open the position:
  positive = net debit (you paid), negative = net credit (you received).
* ``position value`` is the signed liquidation value of all legs
  (long legs count positive, short legs negative).
* ``P&L = position value - entry_cost``. At expiration this equals the
  classic payoff diagram; before expiration it uses BSM fair values.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, NamedTuple, Sequence

import numpy as np
from numpy.typing import ArrayLike, NDArray
from scipy.stats import norm

CONTRACT_MULTIPLIER: int = 100
DAYS_PER_YEAR: float = 365.0
_EPS: float = 1e-12

OptionType = Literal["call", "put"]
FloatOrArray = float | NDArray[np.float64]


# --------------------------------------------------------------------------- #
# Validation helpers
# --------------------------------------------------------------------------- #
def _normalize_option_type(option_type: str) -> OptionType:
    """Return ``"call"`` or ``"put"`` or raise ``ValueError``."""
    if not isinstance(option_type, str):
        raise ValueError(f"option_type must be 'call' or 'put', got {option_type!r}")
    value = option_type.strip().lower()
    if value not in ("call", "put"):
        raise ValueError(f"option_type must be 'call' or 'put', got {option_type!r}")
    return value  # type: ignore[return-value]


def _finite_array(x: ArrayLike, name: str) -> NDArray[np.float64]:
    """Convert to a float array and reject NaN / infinity."""
    try:
        arr = np.asarray(x, dtype=float)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be numeric") from exc
    if not np.all(np.isfinite(arr)):
        raise ValueError(f"{name} must be finite (no NaN or infinity)")
    return arr


def _finite_scalar(x: float, name: str) -> float:
    arr = _finite_array(x, name)
    if arr.ndim != 0:
        raise ValueError(f"{name} must be a scalar")
    return float(arr)


def _prepare_inputs(
    S: ArrayLike, K: ArrayLike, T: ArrayLike, r: float, sigma: ArrayLike
) -> tuple[NDArray, NDArray, NDArray, float, NDArray, bool]:
    """Validate, clip and broadcast BSM inputs.

    * ``S`` must be >= 0, ``K`` must be > 0.
    * ``T <= 0`` is treated as expiration (T = 0).
    * ``sigma <= 0`` is treated as the zero-volatility limit.
    """
    S_arr = _finite_array(S, "S")
    K_arr = _finite_array(K, "K")
    T_arr = _finite_array(T, "T")
    sig_arr = _finite_array(sigma, "sigma")
    r_val = _finite_scalar(r, "r")

    if np.any(S_arr < 0):
        raise ValueError("S (stock price) cannot be negative")
    if np.any(K_arr <= 0):
        raise ValueError("K (strike) must be positive")

    is_scalar = all(a.ndim == 0 for a in (S_arr, K_arr, T_arr, sig_arr))
    S_b, K_b, T_b, sig_b = np.broadcast_arrays(
        S_arr, K_arr, np.maximum(T_arr, 0.0), np.maximum(sig_arr, 0.0)
    )
    return S_b.astype(float), K_b.astype(float), T_b.astype(float), r_val, sig_b.astype(float), is_scalar


def _out(x: NDArray, is_scalar: bool) -> FloatOrArray:
    return float(x) if is_scalar else x


def _d1_d2(S: NDArray, K: NDArray, T: NDArray, r: float, sigma: NDArray):
    """Return (live_mask, d1, d2, sqrtT) with safe values where not live."""
    sqrt_T = np.sqrt(T)
    vol_sqrt = sigma * sqrt_T
    live = (vol_sqrt > _EPS) & (S > 0)
    safe_vs = np.where(live, vol_sqrt, 1.0)
    safe_S = np.where(live, S, 1.0)
    d1 = (np.log(safe_S / K) + (r + 0.5 * sigma**2) * T) / safe_vs
    d2 = d1 - safe_vs
    return live, d1, d2, sqrt_T


# --------------------------------------------------------------------------- #
# Black-Scholes-Merton
# --------------------------------------------------------------------------- #
def bsm_price(
    S: ArrayLike,
    K: ArrayLike,
    T: ArrayLike,
    r: float,
    sigma: ArrayLike,
    option_type: str = "call",
) -> FloatOrArray:
    """Vectorized European Black-Scholes-Merton price (per share).

    Args:
        S: Spot price(s) of the underlying, >= 0.
        K: Strike price(s), > 0.
        T: Time to expiration in years. ``T <= 0`` returns exact intrinsic value.
        r: Continuously-compounded risk-free rate (annual, decimal).
        sigma: Annualized volatility (decimal). ``sigma <= 0`` returns the
            deterministic (zero-volatility) value ``max(S - K e^{-rT}, 0)``
            for calls / ``max(K e^{-rT} - S, 0)`` for puts.
        option_type: ``"call"`` or ``"put"``.

    Returns:
        A float if all numeric inputs are scalars, otherwise an array with the
        broadcast shape of the inputs.
    """
    kind = _normalize_option_type(option_type)
    S_, K_, T_, r_, sig_, is_scalar = _prepare_inputs(S, K, T, r, sigma)

    disc_K = K_ * np.exp(-r_ * T_)
    live, d1, d2, _ = _d1_d2(S_, K_, T_, r_, sig_)

    if kind == "call":
        live_val = S_ * norm.cdf(d1) - disc_K * norm.cdf(d2)
        dead_val = np.maximum(S_ - disc_K, 0.0)
    else:
        live_val = disc_K * norm.cdf(-d2) - S_ * norm.cdf(-d1)
        dead_val = np.maximum(disc_K - S_, 0.0)

    price = np.where(live, live_val, dead_val)
    # Guard against tiny negative values from floating-point cancellation.
    price = np.maximum(price, 0.0)
    return _out(price, is_scalar)


@dataclass(frozen=True)
class Greeks:
    """Per-share option Greeks.

    Attributes:
        delta: dV/dS.
        gamma: d²V/dS².
        theta: Value change per **calendar day** (annual theta / 365).
        vega: Value change per **1 percentage point** of volatility (vega / 100).
    """

    delta: FloatOrArray
    gamma: FloatOrArray
    theta: FloatOrArray
    vega: FloatOrArray


def bsm_greeks(
    S: ArrayLike,
    K: ArrayLike,
    T: ArrayLike,
    r: float,
    sigma: ArrayLike,
    option_type: str = "call",
) -> Greeks:
    """Vectorized BSM Greeks (per share).

    Edge cases (expiration or zero volatility) use the deterministic limit:
    delta is a step function, gamma and vega are 0, and theta reflects only
    the discounting of the strike.
    """
    kind = _normalize_option_type(option_type)
    S_, K_, T_, r_, sig_, is_scalar = _prepare_inputs(S, K, T, r, sigma)

    disc = np.exp(-r_ * T_)
    disc_K = K_ * disc
    live, d1, d2, sqrt_T = _d1_d2(S_, K_, T_, r_, sig_)
    pdf_d1 = norm.pdf(d1)
    safe_S = np.where(live, S_, 1.0)
    safe_sqrt_T = np.where(live, sqrt_T, 1.0)

    gamma_denom = np.where(live, safe_S * sig_ * safe_sqrt_T, 1.0)
    gamma_live = pdf_d1 / gamma_denom
    vega_live = S_ * pdf_d1 * sqrt_T
    decay = -S_ * pdf_d1 * sig_ / (2.0 * safe_sqrt_T)

    itm_call = S_ > disc_K
    itm_put = S_ < disc_K
    at_money = ~(itm_call | itm_put)
    has_time = T_ > 0

    if kind == "call":
        delta_live = norm.cdf(d1)
        theta_live = decay - r_ * disc_K * norm.cdf(d2)
        delta_dead = np.where(itm_call, 1.0, np.where(at_money, 0.5, 0.0))
        theta_dead = np.where(itm_call & has_time, -r_ * disc_K, 0.0)
    else:
        delta_live = norm.cdf(d1) - 1.0
        theta_live = decay + r_ * disc_K * norm.cdf(-d2)
        delta_dead = np.where(itm_put, -1.0, np.where(at_money, -0.5, 0.0))
        theta_dead = np.where(itm_put & has_time, r_ * disc_K, 0.0)

    delta = np.where(live, delta_live, delta_dead)
    gamma = np.where(live, gamma_live, 0.0)
    theta = np.where(live, theta_live, theta_dead) / DAYS_PER_YEAR
    vega = np.where(live, vega_live, 0.0) / 100.0

    return Greeks(
        delta=_out(delta, is_scalar),
        gamma=_out(gamma, is_scalar),
        theta=_out(theta, is_scalar),
        vega=_out(vega, is_scalar),
    )


# --------------------------------------------------------------------------- #
# Multi-leg strategies
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class OptionLeg:
    """One option contract line in a strategy.

    Attributes:
        option_type: ``"call"`` or ``"put"``.
        position: ``+1`` for long (bought), ``-1`` for short (sold).
        strike: Strike price, > 0.
        quantity: Number of contracts, >= 1 (each controls 100 shares).
        entry_price: Premium per share paid/received when opening, >= 0.
    """

    option_type: OptionType
    position: int
    strike: float
    quantity: int
    entry_price: float

    def __post_init__(self) -> None:
        object.__setattr__(self, "option_type", _normalize_option_type(self.option_type))
        if self.position not in (1, -1):
            raise ValueError("position must be +1 (long) or -1 (short)")
        if not np.isfinite(self.strike) or self.strike <= 0:
            raise ValueError("strike must be a positive finite number")
        if int(self.quantity) != self.quantity or self.quantity < 1:
            raise ValueError("quantity must be a positive integer")
        if not np.isfinite(self.entry_price) or self.entry_price < 0:
            raise ValueError("entry_price must be a non-negative finite number")

    @property
    def signed_contracts(self) -> int:
        """position x quantity (e.g. -2 for two short contracts)."""
        return self.position * int(self.quantity)

    @property
    def entry_cash(self) -> float:
        """Signed dollars paid to open this leg (debit > 0, credit < 0)."""
        return self.signed_contracts * self.entry_price * CONTRACT_MULTIPLIER


@dataclass(frozen=True)
class NetGreeks:
    """Position-level Greeks in **dollars** (already x100 x quantity x position).

    Attributes:
        delta: $ P&L change for a +$1 move in the stock (= share-equivalent exposure).
        gamma: Change in dollar delta for a +$1 move in the stock.
        theta: $ P&L change per calendar day that passes.
        vega: $ P&L change per +1 percentage point of implied volatility.
    """

    delta: float
    gamma: float
    theta: float
    vega: float


@dataclass(frozen=True)
class StrategyValuation:
    """Result of :func:`price_strategy`."""

    values: NDArray[np.float64]
    pnl: NDArray[np.float64]
    entry_cost: float
    greeks: NetGreeks | None


def strategy_entry_cost(legs: Sequence[OptionLeg]) -> float:
    """Net dollars paid to open the strategy (debit > 0, credit < 0)."""
    if not legs:
        raise ValueError("A strategy needs at least one leg")
    return float(sum(leg.entry_cash for leg in legs))


def price_strategy(
    legs: Sequence[OptionLeg],
    S_grid: ArrayLike,
    T_remaining: float,
    r: float,
    sigma: float,
    spot: float | None = None,
) -> StrategyValuation:
    """Value a multi-leg strategy across a grid of stock prices.

    Args:
        legs: Strategy legs.
        S_grid: 1-D array of hypothetical stock prices (>= 0).
        T_remaining: Years left until expiration (<= 0 means at expiration).
        r: Risk-free rate (decimal).
        sigma: Implied volatility used for valuation (decimal).
        spot: Optional scalar stock price at which to aggregate net Greeks.

    Returns:
        :class:`StrategyValuation` with dollar ``values`` and ``pnl`` arrays
        aligned to ``S_grid``, the signed ``entry_cost`` and optional
        position-level :class:`NetGreeks`.
    """
    S_arr = _finite_array(S_grid, "S_grid")
    if S_arr.ndim != 1:
        raise ValueError("S_grid must be a 1-D array")
    T_val = _finite_scalar(T_remaining, "T_remaining")
    sig_val = _finite_scalar(sigma, "sigma")
    entry_cost = strategy_entry_cost(legs)

    values = np.zeros_like(S_arr, dtype=float)
    for leg in legs:
        px = bsm_price(S_arr, leg.strike, T_val, r, sig_val, leg.option_type)
        values += leg.signed_contracts * CONTRACT_MULTIPLIER * np.asarray(px)

    greeks: NetGreeks | None = None
    if spot is not None:
        spot_val = _finite_scalar(spot, "spot")
        totals = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
        for leg in legs:
            g = bsm_greeks(spot_val, leg.strike, T_val, r, sig_val, leg.option_type)
            scale = leg.signed_contracts * CONTRACT_MULTIPLIER
            for name in totals:
                totals[name] += scale * float(getattr(g, name))
        greeks = NetGreeks(**totals)

    return StrategyValuation(values=values, pnl=values - entry_cost, entry_cost=entry_cost, greeks=greeks)


# --------------------------------------------------------------------------- #
# Monte Carlo
# --------------------------------------------------------------------------- #
class GBMSimulation(NamedTuple):
    """Result of :func:`simulate_gbm_paths` (unpackable as a tuple)."""

    paths: NDArray[np.float64]  # shape (n_paths, n_steps + 1)
    times: NDArray[np.float64]  # shape (n_steps + 1,), in years
    percentiles: dict[int, NDArray[np.float64]]  # {10, 25, 50, 75, 90} -> (n_steps + 1,)


PERCENTILE_LEVELS: tuple[int, ...] = (10, 25, 50, 75, 90)


def simulate_gbm_paths(
    S0: float,
    T: float,
    r: float,
    sigma: float,
    n_paths: int = 3000,
    n_steps: int = 60,
    seed: int | None = 42,
) -> GBMSimulation:
    """Simulate stock price paths with Geometric Brownian Motion.

    ``S_{t+dt} = S_t * exp((r - 0.5 sigma^2) dt + sigma sqrt(dt) Z)``

    Args:
        S0: Starting price (> 0).
        T: Horizon in years. ``T <= 0`` returns flat paths at ``S0``.
        r: Drift (risk-free rate, decimal).
        sigma: Volatility (decimal). Values <= 0 give deterministic growth.
        n_paths: Number of simulated paths (>= 1).
        n_steps: Number of time steps (>= 1).
        seed: Seed for reproducible results (``None`` for random).
    """
    S0_val = _finite_scalar(S0, "S0")
    T_val = max(_finite_scalar(T, "T"), 0.0)
    r_val = _finite_scalar(r, "r")
    sig_val = max(_finite_scalar(sigma, "sigma"), 0.0)
    if S0_val <= 0:
        raise ValueError("S0 must be positive")
    if int(n_paths) < 1 or int(n_steps) < 1:
        raise ValueError("n_paths and n_steps must be >= 1")
    n_paths, n_steps = int(n_paths), int(n_steps)

    times = np.linspace(0.0, T_val, n_steps + 1)
    if T_val == 0.0:
        paths = np.full((n_paths, n_steps + 1), S0_val)
    else:
        dt = T_val / n_steps
        rng = np.random.default_rng(seed)
        z = rng.standard_normal((n_paths, n_steps))
        increments = (r_val - 0.5 * sig_val**2) * dt + sig_val * np.sqrt(dt) * z
        log_paths = np.concatenate(
            [np.zeros((n_paths, 1)), np.cumsum(increments, axis=1)], axis=1
        )
        paths = S0_val * np.exp(log_paths)

    pct_values = np.percentile(paths, PERCENTILE_LEVELS, axis=0)
    percentiles = {lvl: pct_values[i] for i, lvl in enumerate(PERCENTILE_LEVELS)}
    return GBMSimulation(paths=paths, times=times, percentiles=percentiles)
