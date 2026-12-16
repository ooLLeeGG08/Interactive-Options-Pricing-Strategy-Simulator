/**
 * Pure strategy helpers: strike grids, strategy templates and labels.
 *
 * The legs array is the single description of a strategy on the client. The
 * Python engine prices exactly these legs (premiums, payoff, Greeks, win rate),
 * so nothing in here does any option pricing.
 */
import type { StrikeLeg } from "./api";
import { strikeLabel } from "./format";

export type OptionType = "call" | "put";

/** One option line: +1 long (bought) or -1 short (sold), quantity in contracts of 100 shares. */
export interface LegSpec {
  type: OptionType;
  position: 1 | -1;
  strike: number;
  quantity: number;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Python's round(): ties go to the even neighbour, so templates match `strategies.py`. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Realistic strike spacing for a stock at `spot` (mirrors `strategies.strike_increment`). */
export function strikeIncrement(spot: number): number {
  if (!Number.isFinite(spot) || spot <= 0) throw new Error("spot must be a positive finite number");
  if (spot < 5) return 0.1;
  if (spot < 25) return 0.5;
  if (spot < 250) return 1;
  if (spot < 1000) return 5;
  return 10;
}

/** Nearest multiple of `inc`, never below one increment (mirrors `strategies.round_strike`). */
export function roundStrike(price: number, inc: number): number {
  return Math.max(round2(roundHalfEven(price / inc) * inc), round2(inc));
}

const bump = (value: number, inc: number, steps: number) => round2(value + steps * inc);
const leg = (type: OptionType, position: 1 | -1, strike: number): LegSpec => ({ type, position, strike, quantity: 1 });

/**
 * Default legs for an outlook at `spot` (mirrors `strategies.strategy_strikes`):
 * ATM for the main leg, the other strikes a fixed % away, snapped to the strike grid
 * and forced apart so cheap stocks still get distinct, ordered strikes.
 */
export function templateLegs(outlook: string, spot: number): LegSpec[] {
  const inc = strikeIncrement(spot);
  const atm = roundStrike(spot, inc);
  switch (outlook) {
    case "Steady Rise": {
      let kShort = roundStrike(1.05 * spot, inc);
      if (kShort <= atm) kShort = bump(atm, inc, 1);
      return [leg("call", 1, atm), leg("call", -1, kShort)];
    }
    case "Big Move Either Way":
      return [leg("call", 1, atm), leg("put", 1, atm)];
    case "Stay in a Calm Range": {
      let kpShort = roundStrike(0.95 * spot, inc);
      let kcShort = roundStrike(1.05 * spot, inc);
      if (kpShort >= atm) kpShort = Math.max(bump(atm, inc, -1), round2(inc));
      if (kcShort <= atm) kcShort = bump(atm, inc, 1);
      let kpLong = roundStrike(0.9 * spot, inc);
      let kcLong = roundStrike(1.1 * spot, inc);
      if (kpLong >= kpShort) kpLong = bump(kpShort, inc, -1);
      if (kcLong <= kcShort) kcLong = bump(kcShort, inc, 1);
      if (kpLong <= 0) throw new Error("Stock price too low to build an iron condor");
      return [leg("put", 1, kpLong), leg("put", -1, kpShort), leg("call", -1, kcShort), leg("call", 1, kcLong)];
    }
    case "Crash Protection": {
      let kShort = roundStrike(0.92 * spot, inc);
      if (kShort >= atm) kShort = bump(atm, inc, -1);
      if (kShort <= 0) throw new Error("Stock price too low to build a bear put spread");
      return [leg("put", 1, atm), leg("put", -1, kShort)];
    }
    default:
      throw new Error(`Unknown outlook ${outlook}`);
  }
}

/** The badge format used across the UI: "Buy $100C / Sell $105C", "$90/$95P · $105/$110C". */
export function legsLabel(legs: LegSpec[]): string {
  return strikeLabel(legs.map(toStrikeLeg));
}

export function toStrikeLeg(l: LegSpec): StrikeLeg {
  return { action: l.position > 0 ? "Buy" : "Sell", type: l.type, strike: l.strike, quantity: l.quantity };
}

/** Runtime guard for legs read from storage. */
export function isLegs(x: unknown): x is LegSpec[] {
  return (
    Array.isArray(x) &&
    x.length >= 1 &&
    x.length <= 4 &&
    x.every(
      (l) =>
        l &&
        (l.type === "call" || l.type === "put") &&
        (l.position === 1 || l.position === -1) &&
        Number.isFinite(l.strike) &&
        l.strike > 0 &&
        Number.isInteger(l.quantity) &&
        l.quantity >= 1,
    )
  );
}
