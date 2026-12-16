import type { LegSpec, Mode } from "./strategy";

export type Money = number | "Unlimited";

export interface Meta {
  default_ticker: string;
  default_seed: number;
  /** `simple_strategy`: the one-leg strategy in Simple mode, or null when the outlook keeps its spread. */
  outlooks: { name: string; strategy: string; tagline: string; explanation: string; simple_strategy: string | null }[];
  timeframes: Record<string, number>;
  iv_shift_range: [number, number];
  presets: { id: string; label: string; description: string }[];
  quick_picks: { ticker: string; name: string; exchange: string }[];
}

export interface Quote {
  ticker: string;
  name: string;
  exchange: string;
  price: number;
  vol_pct: number;
  is_live: boolean;
  note: string;
  history: number[]; // recent daily closes; empty when offline
}

export interface SimRequest {
  spot: number;
  vol_pct: number;
  rate_pct: number;
  outlook: string;
  timeframe: string;
  target: number;
  days_passed: number;
  iv_shift: number;
  seed: number;
  legs: LegSpec[];
  mode: Mode;
}

export interface Leg {
  action: "Buy" | "Sell";
  position: 1 | -1;
  type: "call" | "put";
  strike: number;
  quantity: number;
  entry_price: number;
  entry_cash: number;
  whatif_value: number;
  whatif_pnl: number;
}

export interface RangeBar {
  day: number;
  low: number;
  q1: number;
  median: number;
  q3: number;
  high: number;
  profit: boolean; // middle outcome sits in the trade's profit zone at expiration
}

export interface Comparison {
  outlook: string;
  strategy: string;
  tagline: string;
  spark: number[];
  whatif_pnl: number;
  whatif_pct: number | null;
  entry_cost: number;
  win_rate: number;
  max_profit: Money;
  max_loss: Money;
  legs: StrikeLeg[];
}

export interface StrikeLeg {
  action: "Buy" | "Sell";
  type: "call" | "put";
  strike: number;
  quantity: number;
}

export type PriceStatus = "live" | "demo" | "custom";

export interface SavedScenario {
  id: string;
  savedAt: number;
  ticker: string;
  spot: number;
  vol: number;
  rate: number;
  outlook: string;
  /** Edited strikes; absent in scenarios saved before strikes were editable. */
  legs?: LegSpec[];
  mode?: Mode;
  strategy: string;
  timeframe: string;
  target: number;
  days: number;
  iv: number;
  seed: number;
  pnl: number;
  pnlPct: number | null;
  winRate: number;
  entryCost: number;
  maxLoss: Money;
  breakevens: number[];
}

export interface PresetResult {
  id: string;
  label: string;
  description: string;
  target: number;
  days_passed: number;
  iv_shift: number;
  pnl: number;
  pnl_pct: number | null;
}

export interface SimResult {
  inputs: SimRequest & { expiry_days: number; target_min: number; target_max: number };
  strategy: { outlook: string; mode: Mode; name: string; tagline: string; explanation: string; legs: Leg[] };
  analysis: {
    entry_cost: number;
    max_loss: Money;
    max_profit: Money;
    breakevens: number[];
    win_rate: number;
    capital_at_risk: number | null;
    reward_risk: { ratio: number | null; basis: "max" | "p90" | "none"; rating: string; note: string };
  };
  whatif: {
    price: number;
    move_pct: number;
    days_passed: number;
    days_left: number;
    vol_pct: number;
    pnl: number;
    pnl_pct: number | null;
    value: number;
  };
  greeks: { delta: number; gamma: number; theta: number; vega: number };
  payoff: { x: number[]; today: number[]; expiry: number[] };
  forecast: { days: number[]; bands: Record<"10" | "25" | "50" | "75" | "90", number[]>; bars: RangeBar[]; n_paths: number };
  comparison: Comparison[];
  presets: PresetResult[];
}

async function asJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* keep default */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const fetchMeta = () => fetch("/api/meta").then((r) => asJson<Meta>(r));

export const fetchQuote = (ticker: string, refresh = false) =>
  fetch(`/api/quote/${encodeURIComponent(ticker)}${refresh ? "?refresh=true" : ""}`).then((r) => asJson<Quote>(r));

export const simulate = (body: SimRequest, signal?: AbortSignal) =>
  fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).then((r) => asJson<SimResult>(r));

export interface SymbolMatch {
  symbol: string;
  name: string;
  exchange: string;
  kind: "Stock" | "ETF";
}

export const searchSymbols = (q: string, signal?: AbortSignal) =>
  fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal }).then((r) => asJson<{ results: SymbolMatch[] }>(r));
