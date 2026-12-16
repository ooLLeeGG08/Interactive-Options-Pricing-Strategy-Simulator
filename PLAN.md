# Plan: four Trade Lab enhancements

## Where the code differs from the spec

| Spec says | Codebase reality | What I'll do |
| --- | --- | --- |
| React/Next.js, all pricing client-side | React 19 + **Vite** SPA. Black-Scholes, strategies, Greeks and the Monte Carlo win rate live in **Python** (`pricing_engine.py`, `strategies.py`, `scenario.py`) behind FastAPI `/api/simulate`. | Keep the Python engine as the single source of truth (the spec also says "reuse the engine and win-rate calc, don't rewrite"). The client owns the **legs array** and sends it with every request; the server prices exactly those legs. Each strike click is one ~50–150 ms request (latest wins, older ones aborted). |
| Lint + tests | Only `tsc` (TypeScript 7) and pytest existed. `typescript-eslint` does not support TS 7 yet. | Added **oxlint** (free, TS-aware, react-hooks rules) and **Vitest**. Scripts: `npm run lint`, `npm test`, `npm run check`. The React-Compiler-only rules (`set-state-in-effect`, `refs`, effect/memo deps) are off because existing code intentionally uses those patterns. |
| App defaults to Custom Price $100 | Code currently starts at the ticker's quoted price; "Custom" appears only after editing the price. | Step 4 makes $100 custom the default and live price an opt-in. |
| Delta at expiry is 0 or ±1 | Engine returns ±0.5 when the stock is **exactly** at the strike at expiry (the average of the two one-sided slopes). | Keep the engine's convention, test it, and flag it. |
| Strike step tiers $1 / $5 / $10 | Engine strike grid (`strike_increment`): $0.10 < $5, $0.50 < $25, $1 < $250, $5 < $1,000, $10 above. | Stepper step: $0.50 < $10, $1 < $50, $5 < $200, $10 above. Clamping snaps to the engine grid, so a stepper can land one grid step from a neighbour (e.g. $104 next to $105). |

## State shape (web/src/App.tsx)

```ts
type Mode = "spreads" | "simple";
interface LegSpec { type: "call" | "put"; position: 1 | -1; strike: number; quantity: number }

mode: Mode                          // Simple | Spreads toggle
legs: LegSpec[]                     // the strategy; everything reads from this
priceSource: "custom" | "live"      // Step 4
custom: { spot: number; legs: LegSpec[] }  // remembered custom price + strikes
```

Strike groups are derived from the legs (sorted by strike; equal strikes form one group, e.g. a straddle's
shared strike). Groups must stay strictly ascending, which is how ordering is enforced for 1, 2 and 4 legs.

## New pure helpers (unit-tested)

- `web/src/strategy.ts`: `strikeIncrement`, `roundStrike`, `templateLegs(outlook, mode, spot)` (mirrors `strategies.strategy_strikes`), `strikeGroups`, `strikeStep`, `stepStrike` (clamp/disable), `scaleStrikes` (re-price + re-round + nudge apart), `legsLabel`.
- `web/src/greeks.ts`: `describeGreek(kind, value, atExpiry)` plain-English lines.
- Python: `strategies.price_legs` (premiums for any legs), Simple variants (Long Call / Long Put), `mode` and `legs` in `ScenarioInputs` and `/api/simulate`. Greek edge-case tests in `tests/test_pricing.py`.

## Files

- Python: `strategies.py`, `scenario.py`, `api.py`, `tests/test_pricing.py`, `tests/test_api.py`.
- Web: `App.tsx`, `api.ts`, `format.ts`, `strategy.ts` (new), `greeks.ts` (new), tests (new),
  `components/Simulator.tsx` (summary bar steppers, outlook pills + toggle, Greeks drawer, pinned footer),
  `components/Desktop.tsx` (outlook rail toggle + live label, live-price action), `components/Hero.tsx`
  (break-evens, live-price action), `components/TradeTicket.tsx` + `components/ui.tsx` (Modal scroll body),
  `components/Tabs.tsx` (Simple-mode names).

## Order (one commit each)

0. Tooling + legs state (foundation). 1. Strike steppers. 2. Simple mode + modal. 3. Pro Greeks drawer. 4. Live price option.
