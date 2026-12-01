"""What-If Trade Lab: Streamlit UI.

Run with:  streamlit run app.py

All math lives in ``pricing_engine`` and ``strategies``; this file only
collects inputs, calls the backend and draws the results.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from data_loader import DEFAULT_TICKER, QUICK_PICKS, fetch_market_data, normalize_ticker
from pricing_engine import DAYS_PER_YEAR, GBMSimulation, price_strategy, simulate_gbm_paths
from strategies import (
    OUTLOOKS,
    UNLIMITED,
    analyze_strategy,
    build_strategy,
    capital_at_risk,
    price_grid,
)

st.set_page_config(page_title="Trade Lab", page_icon="🧪", layout="wide")

TIMEFRAMES: dict[str, int] = {"2 Weeks": 14, "1 Month": 30, "3 Months": 91}
MIN_SCENARIO_VOL = 0.01
N_SAMPLE_PATHS = 75
GREEN, RED, BLUE, GREY = "#16a34a", "#dc2626", "#2563eb", "#6b7280"

st.markdown(
    """
    <style>
      .block-container {padding-top: 2rem; padding-bottom: 2rem;}
      div[data-testid="stMetricValue"] {font-size: 1.55rem;}
      @media (max-width: 640px) {
        .block-container {padding-left: .75rem; padding-right: .75rem;}
        div[data-testid="stMetricValue"] {font-size: 1.25rem;}
      }
    </style>
    """,
    unsafe_allow_html=True,
)


# --------------------------------------------------------------------------- #
# Formatting helpers (presentation only)
# --------------------------------------------------------------------------- #
def money(x: float, signed: bool = False) -> str:
    sign = "+" if signed and x > 0 else ("-" if x < 0 else "")
    return f"{sign}${abs(x):,.2f}"


def money_or_text(x: float | str) -> str:
    return x if isinstance(x, str) else money(x)


# --------------------------------------------------------------------------- #
# Session state & callbacks
# --------------------------------------------------------------------------- #
ss = st.session_state
_DEFAULTS = {
    "ticker": DEFAULT_TICKER,
    "quick_pick": DEFAULT_TICKER,
    "outlook": next(iter(OUTLOOKS)),
    "timeframe": "1 Month",
    "days_passed": 0,
    "iv_shift": 0,
    "rate_pct": 4.5,
    "loaded_ticker": None,
}
for _k, _v in _DEFAULTS.items():
    ss.setdefault(_k, _v)


def on_ticker_change() -> None:
    cleaned = (ss.ticker or "").strip().upper()
    ss.ticker = cleaned
    ss.quick_pick = cleaned if cleaned in QUICK_PICKS else None


def on_quick_pick() -> None:
    if ss.quick_pick:
        ss.ticker = ss.quick_pick


def refresh_data() -> None:
    fetch_market_data.clear()
    ss.loaded_ticker = None


def reset_scenario(spot: float) -> None:
    ss.target_price = round(spot, 2)
    ss.scenario_anchor = spot
    ss.days_passed = 0
    ss.iv_shift = 0


def apply_preset(price_mult: float, time_frac: float, iv_shift: int, spot: float, expiry_days: int) -> None:
    ss.target_price = round(spot * price_mult, 2)
    ss.days_passed = int(round(expiry_days * time_frac))
    ss.iv_shift = iv_shift


PRESETS = [
    ("📉 Surprise Earnings Drop", "-10% price, -15 pts IV", 0.90, 0.0, -15),
    ("🐢 Slow Grind Up", "+6% price, half the time gone", 1.06, 0.5, 0),
    ("🌪️ Volatility Spike", "-5% price, +25 pts IV", 0.95, 0.0, 25),
    ("↩️ Reset to Today", "today's price, no time passed", 1.00, 0.0, 0),
]


# --------------------------------------------------------------------------- #
# Load market data when the ticker changes (before widgets render)
# --------------------------------------------------------------------------- #
ticker = normalize_ticker(ss.ticker)
if not ticker and "spot" not in ss:
    ticker = DEFAULT_TICKER
if ticker and ss.loaded_ticker != ticker:
    with st.spinner(f"Loading {ticker}…"):
        snap = fetch_market_data(ticker)
    ss.spot = float(snap.price)
    ss.vol_pct = round(snap.volatility * 100, 1)
    ss.market_note = snap.note
    ss.market_live = snap.is_live
    ss.loaded_ticker = ticker
    reset_scenario(ss.spot)


# --------------------------------------------------------------------------- #
# 1. Header: ticker & outlook
# --------------------------------------------------------------------------- #
st.title("🧪 Trade Lab")
st.caption("Pick a stock and a hunch. See how an options trade could play out before you risk a dollar.")

c1, c2, c3 = st.columns([1.4, 1, 1])
with c1:
    st.text_input("Stock ticker", key="ticker", on_change=on_ticker_change, max_chars=12)
    st.pills("Quick picks", list(QUICK_PICKS), key="quick_pick", on_change=on_quick_pick)
with c2:
    st.number_input("Starting stock price ($)", key="spot", min_value=0.5, max_value=100_000.0, step=0.5, format="%.2f")
with c3:
    st.number_input(
        "Baseline volatility (%)",
        key="vol_pct",
        min_value=1.0,
        max_value=300.0,
        step=0.5,
        format="%.1f",
        help="How much the stock typically swings in a year. 20% is calm, 50%+ is wild.",
    )

if not normalize_ticker(ss.ticker):
    st.warning(f"“{ss.ticker}” doesn't look like a ticker symbol. Still showing {ss.loaded_ticker}.")
note_col, btn_col = st.columns([5, 1])
with note_col:
    st.caption(("🟢 " if ss.get("market_live") else "⚪ ") + ss.get("market_note", ""))
with btn_col:
    st.button("↻ Refresh", on_click=refresh_data, help="Fetch the latest live price and volatility")

o1, o2 = st.columns([3, 1])
with o1:
    st.radio(
        "What's your hunch?",
        list(OUTLOOKS),
        key="outlook",
        horizontal=True,
        format_func=lambda k: f"{OUTLOOKS[k].emoji} {k}",
        captions=[OUTLOOKS[k].tagline for k in OUTLOOKS],
    )
with o2:
    st.radio("Timeframe", list(TIMEFRAMES), key="timeframe", horizontal=True)

outlook = OUTLOOKS[ss.outlook]
st.info(f"**{outlook.strategy_name}:** {outlook.explanation}")

# --------------------------------------------------------------------------- #
# Core inputs & baseline (scenario-independent) calculations
# --------------------------------------------------------------------------- #
S0 = float(ss.spot)
sigma = float(ss.vol_pct) / 100.0
r = float(ss.rate_pct) / 100.0
expiry_days = TIMEFRAMES[ss.timeframe]
T = expiry_days / DAYS_PER_YEAR


@st.cache_data(max_entries=64, show_spinner=False)
def run_monte_carlo(S0: float, T: float, r: float, sigma: float) -> GBMSimulation:
    """Cached: only re-simulates when price, time, rate or volatility change."""
    return simulate_gbm_paths(S0, T, r, sigma, n_paths=3000, n_steps=60, seed=42)


legs = build_strategy(ss.outlook, S0, T, r, sigma)
sim = run_monte_carlo(S0, T, r, sigma)
analysis = analyze_strategy(legs, S0, T, r, sigma, sim.paths[:, -1])
risk_base = capital_at_risk(analysis)

# Keep scenario controls valid for the current price / timeframe.
lo_px, hi_px = round(S0 * 0.75, 2), round(S0 * 1.25, 2)
if ss.get("scenario_anchor") != S0 or not (lo_px <= ss.get("target_price", S0) <= hi_px):
    ss.target_price = round(S0, 2)
    ss.scenario_anchor = S0
ss.days_passed = min(int(ss.days_passed), expiry_days)

# --------------------------------------------------------------------------- #
# 3. Sidebar: what-if controls
# --------------------------------------------------------------------------- #
with st.sidebar:
    st.header("🔮 What-If Controls")
    st.slider("Target stock price ($)", min_value=lo_px, max_value=hi_px, step=0.01, key="target_price", format="$%.2f")
    move_pct = (ss.target_price / S0 - 1) * 100
    st.caption(f"{move_pct:+.1f}% vs. today's ${S0:,.2f}")

    st.slider(
        "Fast-forward time (days passed)",
        min_value=0,
        max_value=expiry_days,
        key="days_passed",
        help=f"0 = today, {expiry_days} = expiration day",
    )
    st.slider(
        "Market mood / hype (IV shift)",
        min_value=-20,
        max_value=40,
        key="iv_shift",
        format="%+d pts",
        help="−20 = calm, post-earnings lull · +40 = panic or high hype. "
        "Shifts the volatility used to price the options by this many percentage points.",
    )
    scen_sigma = max(sigma + ss.iv_shift / 100.0, MIN_SCENARIO_VOL)
    st.caption(f"Options priced at {scen_sigma * 100:.1f}% volatility")

    st.subheader("⚡ Stress tests")
    for label, desc, mult, frac, iv in PRESETS:
        st.button(
            label,
            help=desc,
            on_click=apply_preset,
            args=(mult, frac, iv, S0, expiry_days),
            width="stretch",
        )

    with st.expander("Assumptions"):
        st.number_input("Risk-free interest rate (%)", key="rate_pct", min_value=0.0, max_value=20.0, step=0.25)

# --------------------------------------------------------------------------- #
# Scenario calculations (always computed from the live slider values)
# --------------------------------------------------------------------------- #
target = float(ss.target_price)
days_passed = int(ss.days_passed)
T_rem = max(T - days_passed / DAYS_PER_YEAR, 0.0)

grid = price_grid(S0, legs, analysis.breakevens, extra_points=[target])
scenario_curve = price_strategy(legs, grid, T_rem, r, scen_sigma)
expiry_curve = price_strategy(legs, grid, 0.0, r, scen_sigma)
point = price_strategy(legs, np.array([target]), T_rem, r, scen_sigma, spot=target)
point_pnl = float(point.pnl[0])
point_pct = point_pnl / risk_base * 100 if risk_base else None

with st.sidebar:
    st.divider()
    st.metric(
        f"Simulated P&L on day {days_passed}",
        money(point_pnl, signed=True),
        delta=f"{point_pct:+.1f}% of capital at risk" if point_pct is not None else None,
        delta_color="normal" if point_pnl != 0 else "off",
        border=True,
    )

# --------------------------------------------------------------------------- #
# 2. KPI row
# --------------------------------------------------------------------------- #
k1, k2, k3, k4 = st.columns(4)
cost_note = (
    f"You pay {money(analysis.entry_cost)} up front"
    if analysis.entry_cost > 0
    else f"You collect {money(-analysis.entry_cost)} up front"
)
k1.metric("Max risk / cost", money_or_text(analysis.max_loss), help=cost_note + ". Max risk is the most you can lose if held to expiration.", border=True)
k2.metric("Max potential profit", money_or_text(analysis.max_profit), help="Best case if held to expiration.", border=True)
k3.metric(
    "Break-even price(s)",
    " / ".join(f"${b:,.2f}" for b in analysis.breakevens) or "—",
    help="Stock price(s) at expiration where you neither make nor lose money.",
    border=True,
)
k4.metric(
    "Simulated win rate",
    f"{analysis.win_rate:.1f}%",
    help="Share of 3,000 simulated futures where the trade ends with a profit at expiration "
    "(assumes the stock drifts at the risk-free rate with your baseline volatility).",
    border=True,
)
st.caption(cost_note + f" · {len(legs)} option contract{'s' if len(legs) > 1 else ''}, 100 shares each · expires in {expiry_days} days")

# --------------------------------------------------------------------------- #
# 4. Charts
# --------------------------------------------------------------------------- #
CHART_CONFIG = {"displaylogo": False, "responsive": True}


def pnl_figure() -> go.Figure:
    y = scenario_curve.pnl
    fig = go.Figure()
    fig.add_trace(go.Scatter(x=grid, y=np.maximum(y, 0), fill="tozeroy", fillcolor="rgba(22,163,74,0.18)",
                             line=dict(width=0), hoverinfo="skip", showlegend=False))
    fig.add_trace(go.Scatter(x=grid, y=np.minimum(y, 0), fill="tozeroy", fillcolor="rgba(220,38,38,0.18)",
                             line=dict(width=0), hoverinfo="skip", showlegend=False))
    fig.add_trace(go.Scatter(x=grid, y=expiry_curve.pnl, name="At expiration",
                             line=dict(color=GREY, dash="dash", width=2),
                             hovertemplate="Stock $%{x:,.2f}<br>At expiration: $%{y:,.0f}<extra></extra>"))
    fig.add_trace(go.Scatter(x=grid, y=y, name=f"Day {days_passed} (what-if)",
                             line=dict(color=BLUE, width=3),
                             hovertemplate="Stock $%{x:,.2f}<br>Day " + str(days_passed) + ": $%{y:,.0f}<extra></extra>"))
    fig.add_hline(y=0, line=dict(color=GREY, width=1))
    fig.add_vline(x=S0, line=dict(color=GREY, width=1), annotation_text="Today", annotation_position="bottom right")
    for be in analysis.breakevens:
        fig.add_vline(x=be, line=dict(color="#f59e0b", dash="dot", width=2),
                      annotation_text=f"Break-even ${be:,.2f}", annotation_position="top")
    color = GREEN if point_pnl >= 0 else RED
    fig.add_trace(go.Scatter(x=[target], y=[point_pnl], mode="markers", name="Your what-if",
                             marker=dict(size=15, color=color, line=dict(color="white", width=2)),
                             hovertemplate="What-if: stock $%{x:,.2f}<br>P&L $%{y:,.0f}<extra></extra>"))
    fig.add_annotation(x=target, y=point_pnl, text=f"<b>What-if</b><br>${target:,.2f} → {money(point_pnl, signed=True)}",
                       showarrow=True, arrowhead=2, ax=0, ay=-55, bgcolor="rgba(255,255,255,0.85)", bordercolor=color)
    fig.update_layout(height=470, margin=dict(l=10, r=10, t=40, b=10), hovermode="closest",
                      legend=dict(orientation="h", yanchor="bottom", y=1.02, x=0),
                      xaxis=dict(title="Stock price", tickprefix="$"),
                      yaxis=dict(title="Profit / loss", tickprefix="$", tickformat=",.0f"))
    return fig


def cone_figure() -> go.Figure:
    days_axis = sim.times * DAYS_PER_YEAR
    sample = sim.paths[:N_SAMPLE_PATHS]
    xs = np.concatenate([np.append(days_axis, np.nan) for _ in sample])
    ys = np.concatenate([np.append(p, np.nan) for p in sample])
    pct = sim.percentiles
    fig = go.Figure()
    fig.add_trace(go.Scatter(x=xs, y=ys, mode="lines", line=dict(color="rgba(100,116,139,0.18)", width=1),
                             name=f"{N_SAMPLE_PATHS} sample futures", hoverinfo="skip"))
    fig.add_trace(go.Scatter(x=days_axis, y=pct[90], line=dict(width=0), showlegend=False, hoverinfo="skip"))
    fig.add_trace(go.Scatter(x=days_axis, y=pct[10], fill="tonexty", fillcolor="rgba(37,99,235,0.13)",
                             line=dict(width=0), name="80% of outcomes", hoverinfo="skip"))
    fig.add_trace(go.Scatter(x=days_axis, y=pct[75], line=dict(width=0), showlegend=False, hoverinfo="skip"))
    fig.add_trace(go.Scatter(x=days_axis, y=pct[25], fill="tonexty", fillcolor="rgba(37,99,235,0.28)",
                             line=dict(width=0), name="50% of outcomes", hoverinfo="skip"))
    fig.add_trace(go.Scatter(x=days_axis, y=pct[50], line=dict(color=BLUE, width=2), name="Middle outcome",
                             hovertemplate="Day %{x:.0f}<br>Median $%{y:,.2f}<extra></extra>"))
    for be in analysis.breakevens:
        fig.add_hline(y=be, line=dict(color="#f59e0b", dash="dot", width=2),
                      annotation_text=f"Break-even ${be:,.2f}", annotation_position="top left")
    fig.add_trace(go.Scatter(x=[days_passed], y=[target], mode="markers", name="Your what-if",
                             marker=dict(size=14, symbol="star", color=GREEN if point_pnl >= 0 else RED,
                                         line=dict(color="white", width=1.5)),
                             hovertemplate="What-if: day %{x}<br>stock $%{y:,.2f}<extra></extra>"))
    fig.update_layout(height=470, margin=dict(l=10, r=10, t=40, b=10), hovermode="closest",
                      legend=dict(orientation="h", yanchor="bottom", y=1.02, x=0),
                      xaxis=dict(title="Days from today", range=[0, expiry_days]),
                      yaxis=dict(title="Stock price", tickprefix="$", tickformat=",.0f"))
    return fig


tab1, tab2 = st.tabs(["📊 Profit & Loss Scenario Map", "🌫️ Future Price Probability Cone"])
with tab1:
    st.plotly_chart(pnl_figure(), config=CHART_CONFIG, key="pnl_chart")
    st.caption("Dashed: what you'd make or lose at expiration. Solid: what the trade would be worth on your "
               "chosen what-if day if you closed it then. Green = profit zone, red = loss zone.")
with tab2:
    st.plotly_chart(cone_figure(), config=CHART_CONFIG, key="cone_chart")
    st.caption("3,000 simulated price paths. The dark band holds the middle 50% of outcomes, the light band 80%. "
               "Orange lines are your break-even prices; the star is your what-if point.")

# --------------------------------------------------------------------------- #
# 5. Pro Mode
# --------------------------------------------------------------------------- #
with st.expander("Pro Mode: Inspect Option Contracts & Greeks"):
    rows = []
    for leg in legs:
        leg_now = price_strategy([leg], np.array([target]), T_rem, r, scen_sigma)
        rows.append({
            "Action": "Buy" if leg.position > 0 else "Sell",
            "Type": leg.option_type.title(),
            "Strike": leg.strike,
            "Contracts": leg.quantity,
            "Entry premium / share": leg.entry_price,
            "Entry cash ($)": leg.entry_cash,
            "What-if value ($)": float(leg_now.values[0]),
            "What-if P&L ($)": float(leg_now.pnl[0]),
        })
    st.dataframe(
        pd.DataFrame(rows),
        hide_index=True,
        column_config={
            "Strike": st.column_config.NumberColumn(format="$%.2f"),
            "Entry premium / share": st.column_config.NumberColumn(format="$%.2f"),
            "Entry cash ($)": st.column_config.NumberColumn(format="$%.2f", help="Positive = paid, negative = received"),
            "What-if value ($)": st.column_config.NumberColumn(format="$%.2f"),
            "What-if P&L ($)": st.column_config.NumberColumn(format="$%.2f"),
        },
    )

    g = point.greeks
    assert g is not None
    st.markdown(f"**Net Greeks at your what-if point** (stock ${target:,.2f}, day {days_passed}, {scen_sigma * 100:.1f}% IV)")
    gc1, gc2, gc3, gc4 = st.columns(4)
    gc1.metric("Net Delta", f"{g.delta:+,.1f}")
    gc2.metric("Daily Theta", f"{money(g.theta, signed=True)}/day")
    gc3.metric("Vega", f"{money(g.vega, signed=True)} / 1% IV")
    gc4.metric("Gamma", f"{g.gamma:+,.2f}")

    def direction(x: float, up: str, down: str) -> str:
        return up if x >= 0 else down

    st.markdown(
        f"""
- **Delta:** the trade acts like owning **{g.delta:+,.0f} shares**. If the stock goes up $1, you
  {direction(g.delta, "make", "lose")} about **{money(abs(g.delta))}**.
- **Theta:** each day that passes, the trade {direction(g.theta, "gains", "loses")} about **{money(abs(g.theta))}**,
  all else equal.
- **Vega:** if market hype (implied volatility) rises 1 point, the trade {direction(g.vega, "gains", "loses")} about
  **{money(abs(g.vega))}**.
- **Gamma:** for each $1 the stock moves up, your share-equivalent exposure changes by **{g.gamma:+,.2f}**.
"""
    )
    st.markdown("**Models used**")
    st.latex(r"C = S\,N(d_1) - K e^{-rT} N(d_2),\quad P = K e^{-rT} N(-d_2) - S\,N(-d_1)")
    st.latex(r"d_1 = \frac{\ln(S/K) + (r + \tfrac12\sigma^2)T}{\sigma\sqrt{T}},\quad d_2 = d_1 - \sigma\sqrt{T}")
    st.latex(r"S_{t+\Delta t} = S_t \exp\!\left((r - \tfrac12\sigma^2)\Delta t + \sigma\sqrt{\Delta t}\,Z\right)")
    st.caption(f"Risk-free rate {r * 100:.2f}% · European-style options · no dividends, fees or early assignment.")

st.caption("Educational simulator, not financial advice. Real option prices include bid/ask spreads, dividends "
           "and early-exercise effects this model ignores.")
