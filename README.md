Trade Lab

An interactive options strategy and scenario simulator for everyday traders. Pick a stock, pick a hunch
("Steady Rise", "Big Move Either Way", …), then drag sliders to see what the trade would be worth if the price
moves, time passes, or market hype changes. No quant background needed.

## Two front ends

| | Web app (recommended) | Streamlit app |
|---|---|---|
| Look | Mobile-first fintech design (dark hero, bottom sheet, tab bar) | Classic dashboard |
| Stack | React 19 + Vite + Tailwind CSS 4 + lucide-react, served by FastAPI | Streamlit + Plotly |
| Start | `uvicorn api:app` | `streamlit run app.py` |

Both use the same engine (`pricing_engine.py`, `strategies.py`); the web app reaches it through `scenario.py` and `api.py`.

### Web app

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cd web && npm install && npm run build && cd ..
uvicorn api:app --port 8000          # open http://localhost:8000
```

For front-end development with hot reload, run `uvicorn api:app --port 8000` and, in a second terminal,
`cd web && npm run dev` (http://localhost:5173, `/api` is proxied to port 8000).

**Layouts.** Below 1024 px the app is the mobile design (dark hero, bottom sheet, sticky Reset / Simulate bar,
bottom tab bar). From 1024 px it becomes a desktop workstation: a top bar with search, quick picks and tabs; a
left rail with the four outlooks (risk, reward, win rate) and a quick watchlist with 30-day sparklines (live data
only); a center chart card that switches between the payoff curve (hover for values, click or drag to set the
price) and the Monte Carlo cone or range bars; and a sticky right panel with the sliders, presets, Greeks summary
and actions. Scenarios open in a side drawer.

Navigation: **Simulator** and **Saved Scenarios** (phones also get **Compare**, since they have no strategy rail).
Greeks stay hidden behind **Show Pro Greeks** in the controls card, which also links to the full Pro view
(contracts, volatility and rate inputs, formulas). Each strategy card shows a title and one plain-English line;
the strategy's explanation sits in the (i) tip next to its name.

The reward-to-risk badge is max profit ÷ max loss; for uncapped upside (the straddle) the best 1-in-10 simulated
outcome stands in for max profit. In the range-bar view a bar is green when the middle simulated price at that
time sits in the trade's profit zone at expiration.

### Streamlit app (quick start)

```bash
cd what-if-trade-lab
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
streamlit run app.py
```

Open the URL Streamlit prints (usually http://localhost:8501).

**Offline mode:** the app falls back automatically to built-in sample data when Yahoo Finance is unreachable.
To skip the network entirely:

```bash
TRADE_LAB_OFFLINE=1 streamlit run app.py
```

## Using the app

1. **Ticker & outlook:** type a ticker or tap a quick pick. The price and 30-day volatility load automatically,
   and you can edit both. Choose your hunch and a timeframe (2 weeks, 1 month or 3 months).
2. **Summary cards:** max risk, max profit, break-even price(s) and the simulated win rate
   (the share of 3,000 simulated futures that end profitable at expiration).
3. **What-if sidebar:** set a target stock price (±25%), fast-forward time, and shift market mood (implied
   volatility, −20 to +40 percentage points). The one-click stress tests set all three at once.
4. **Charts:**
   - *P&L Scenario Map*: payoff at expiration (dashed) vs. value on your what-if day (solid), with profit/loss
     shading, break-even lines and your what-if point.
   - *Probability Cone*: 75 sample price paths with the 50% and 80% outcome bands and your break-evens.
5. **Pro Mode:** contract-level table, net Greeks in plain English, and the formulas used.

| Hunch | Strategy | Legs |
|---|---|---|
| 📈 Steady Rise | Bull call spread | +1 call at ~S₀, −1 call at ~1.05·S₀ |
| 💥 Big Move Either Way | Long straddle | +1 call and +1 put at ~S₀ |
| 😌 Stay in a Calm Range | Iron condor | +1 put 0.90·S₀, −1 put 0.95·S₀, −1 call 1.05·S₀, +1 call 1.10·S₀ |
| 🛡️ Crash Protection | Bear put spread | +1 put at ~S₀, −1 put at ~0.92·S₀ |

Strikes are rounded to realistic increments ($0.10 / $0.50 / $1 / $5 / $10, depending on price).

## Project layout

```text
api.py              FastAPI: /api/meta, /api/quote/{ticker}, /api/simulate; serves web/dist
scenario.py         Builds the web payload from the engine (curves, forecast, comparison, presets)
web/                React + Tailwind front end (src/components: Hero, Simulator, Tabs, charts, ui)
pricing_engine.py   Vectorized BSM prices & Greeks, multi-leg valuation, GBM Monte Carlo (no UI code)
strategies.py       Outlook → legs mapping, exact max profit/loss, break-evens, win rate
data_loader.py      yfinance price + 30-day realized vol, 5-minute cache, offline fallback
app.py              Streamlit + Plotly interface
tests/              pytest suite: engine/strategy math + headless app smoke tests
```

## Conventions & assumptions

- Every dollar figure includes the **100-share contract multiplier**.
- **Entry cost** > 0 means you paid (debit); < 0 means you collected cash (credit).
  **P&L = current position value − entry cost**, used the same way in the cards, charts and table.
- Entry premiums are Black-Scholes fair values at today's price and baseline volatility, so P&L is $0 at today's
  price on day 0 with no IV shift.
- **Market mood** shifts volatility by *percentage points* (28% + 10 pts = 38%), floored at 1%.
- **P&L %** is measured against capital at risk (the max loss; for debit trades that equals the premium paid).
- The Monte Carlo uses risk-neutral GBM (drift = risk-free rate, baseline volatility, seed 42), so the
  win rate is a model estimate, not a forecast. It is cached and re-runs only when price, volatility,
  timeframe or rate change; it does not re-run when you move the what-if sliders.
- European-style options, no dividends, fees, bid/ask spreads or early assignment.

## Tests

```bash
pytest                      # engine, strategies, Greeks edge cases, API
cd web && npm run check     # typecheck (tsc) + lint (oxlint) + unit tests (Vitest)
```

The web client owns the strategy as a legs array (`web/src/strategy.ts`): tiles load a template, strike
steppers and price changes edit it, and `/api/simulate` prices exactly those legs. Templates are checked
against `strategies.py` through a shared fixture (`web/src/__fixtures__/templates.json`).

Covers put-call parity (≤1e-6), intrinsic value at expiry, zero/negative volatility, invalid inputs, Greeks vs.
finite differences, analytical max profit/loss/break-evens for all four strategies, Monte Carlo reproducibility and
mean, offline data fallback, and headless app runs (all outlooks × timeframes, sliders, presets, ticker switching).

*Educational tool, not financial advice.*

## Deploy (Vercel)

Live: https://trade-lab-kohl.vercel.app

`vercel.json` uses [Vercel Services](https://vercel.com/docs/services) (beta): the `web` service builds the Vite app,
the `api` service runs `api:app` (FastAPI) as a Python function, `/api/*` goes to the API and everything else to
the front end. Vercel installs only `requirements.txt` (runtime); `requirements-dev.txt` adds the local server,
Streamlit and test tools. Deploy a preview with `vercel deploy`, production with `vercel deploy --prod`.
