/**
 * Plain-English lines for the net position Greeks.
 *
 * Unit conventions (computed by the Python engine, `pricing_engine.NetGreeks`, at the current
 * Target Price, Fast-Forward Time and Volatility sliders). Every value is position-level dollars:
 * per-share Greek x 100 shares per contract x quantity x (+1 long / -1 short), summed over all legs.
 *   delta: $ change for a +$1 move in the stock.
 *   gamma: change in that dollar delta for a +$1 move in the stock.
 *   theta: $ change per calendar day that passes (annual theta / 365).
 *   vega:  $ change per +1 point of implied volatility (the slider's "pts").
 * At expiration the engine uses intrinsic-value limits: gamma, theta and vega are 0 and delta is
 * 0 or ±$100 per contract by moneyness (±$50 exactly at the strike, the average of the two sides).
 */
import { usd } from "./format";

export type GreekKind = "delta" | "gamma" | "theta" | "vega";

export const GREEK_KINDS: GreekKind[] = ["delta", "gamma", "theta", "vega"];

/** Below half a cent a value prints as $0.00, so the wording treats it as zero. */
const isZero = (x: number) => !Number.isFinite(x) || Math.abs(x) < 0.005;
const amount = (x: number) => usd(Math.abs(x));

const UNIT: Record<GreekKind, string> = { delta: "per $1", gamma: "per $1", theta: "per day", vega: "per vol pt" };

export function greekUnit(kind: GreekKind): string {
  return UNIT[kind];
}

/** Compact value for the drawer tiles: "+$52.31", "−$4.12/day", "+$11.20/pt". */
export function formatGreek(kind: GreekKind, value: number): string {
  const v = isZero(value) ? 0 : value;
  const s = usd(v, { signed: true });
  return kind === "theta" ? `${s}/day` : kind === "vega" ? `${s}/pt` : s;
}

/** One sentence explaining the live value. `atExpiry` adjusts the zero cases. */
export function describeGreek(kind: GreekKind, value: number, atExpiry = false): string {
  const zero = isZero(value);
  const up = value > 0;
  switch (kind) {
    case "delta":
      if (zero) return atExpiry ? "At expiration a small move in the stock no longer changes your position’s value." : "A $1 move in the stock barely changes your position’s value right now.";
      return `Your position ${up ? "gains" : "loses"} roughly ${amount(value)} for every $1 the stock rises${up ? "" : ", and gains about that much for every $1 it falls"}.`;
    case "gamma":
      if (zero) return atExpiry ? "At expiration your delta no longer shifts as the stock moves." : "Your delta stays about the same as the stock moves.";
      return up
        ? `Each $1 rise in the stock adds about ${amount(value)} to your delta, so moves in your favor build on themselves.`
        : `Each $1 rise in the stock lowers your delta by about ${amount(value)}, so big moves in either direction work against you.`;
    case "theta":
      if (zero) return atExpiry ? "At expiration there is no time value left to decay." : "Time passing barely changes your position’s value right now.";
      return `Time decay changes your position value by ${usd(value, { signed: true })} per day if the stock stays flat${up ? ", so waiting works for you" : ""}.`;
    case "vega":
      if (zero) return atExpiry ? "At expiration volatility no longer affects your position." : "Changes in volatility barely affect your position right now.";
      return `Your position ${up ? "gains" : "loses"} about ${amount(value)} for each 1 pt rise in volatility${up ? "" : ", and gains when volatility falls"}.`;
  }
}
