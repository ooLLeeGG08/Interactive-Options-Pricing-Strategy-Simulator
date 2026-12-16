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

/** "simple": Steady Rise is a Long Call and Crash Protection a Long Put. Other outlooks keep their spreads. */
export type Mode = "spreads" | "simple";

/** Outlooks with a one-leg version in Simple mode (mirrors `strategies.SIMPLE_OUTLOOKS`). */
export const SIMPLE_LEG: Record<string, OptionType> = { "Steady Rise": "call", "Crash Protection": "put" };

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
export function templateLegs(outlook: string, spot: number, mode: Mode = "spreads"): LegSpec[] {
  const inc = strikeIncrement(spot);
  const atm = roundStrike(spot, inc);
  if (mode === "simple" && SIMPLE_LEG[outlook]) return [leg(SIMPLE_LEG[outlook], 1, atm)];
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

/* ------------------------------------------------------------------ strike steppers */

/** Strikes shared by one or more legs (e.g. a straddle's call and put), lowest first. */
export interface StrikeGroup {
  strike: number;
  /** Indices into the legs array. */
  legs: number[];
}

const SAME = 1e-6;

/**
 * Group legs by strike, ascending. Ordering is enforced on these groups: they must stay
 * strictly ascending, so every leg keeps its place relative to every other leg. That one rule
 * covers any structure: a long call (1 group), spreads (2), a straddle (1 shared strike)
 * and an iron condor (put-long < put-short < call-short < call-long).
 */
export function strikeGroups(legs: LegSpec[]): StrikeGroup[] {
  const order = legs.map((_, i) => i).sort((a, b) => legs[a].strike - legs[b].strike);
  const groups: StrikeGroup[] = [];
  for (const i of order) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(legs[i].strike - last.strike) < SAME) last.legs.push(i);
    else groups.push({ strike: legs[i].strike, legs: [i] });
  }
  return groups;
}

/** Stepper step size, scaled to the stock price. Always a multiple of the strike grid. */
export function strikeStep(spot: number): number {
  if (!Number.isFinite(spot) || spot <= 0) throw new Error("spot must be a positive finite number");
  if (spot < 10) return 0.5;
  if (spot < 50) return 1;
  if (spot < 200) return 5;
  return 10;
}

/** Highest strike a stepper may reach: twice the stock price, on the grid. */
export const maxStrike = (spot: number) => roundStrike(2 * spot, strikeIncrement(spot));

/** Inclusive range group `g` may move in: one grid step clear of its neighbours, within [one increment, maxStrike]. */
export function strikeBounds(groups: StrikeGroup[], g: number, spot: number): { lo: number; hi: number } {
  const inc = strikeIncrement(spot);
  const lo = g > 0 ? groups[g - 1].strike + inc : inc;
  const hi = g < groups.length - 1 ? groups[g + 1].strike - inc : maxStrike(spot);
  return { lo: round2(lo), hi: round2(hi) };
}

/**
 * Move strike group `g` one step up (`dir` = 1) or down (-1).
 * The result is snapped to the strike grid and clamped so it never touches or crosses a
 * neighbouring strike. Returns `null` when the strike cannot move (the button is disabled).
 */
export function stepStrike(legs: LegSpec[], g: number, dir: 1 | -1, spot: number): LegSpec[] | null {
  const groups = strikeGroups(legs);
  const group = groups[g];
  if (!group) return null;
  const { lo, hi } = strikeBounds(groups, g, spot);
  if (lo > hi) return null;
  const inc = strikeIncrement(spot);
  const wanted = roundStrike(group.strike + dir * strikeStep(spot), inc);
  const next = round2(Math.min(Math.max(wanted, lo), hi));
  if (dir > 0 ? next <= group.strike + SAME : next >= group.strike - SAME) return null;
  return legs.map((l, i) => (group.legs.includes(i) ? { ...l, strike: next } : l));
}

/** True when strikes are positive and every pair of legs keeps the order of `reference`. */
export function keepsOrder(legs: LegSpec[], reference: LegSpec[]): boolean {
  if (legs.length !== reference.length) return false;
  const sign = (x: number) => (Math.abs(x) < SAME ? 0 : Math.sign(x));
  for (let i = 0; i < legs.length; i++) {
    if (!(legs[i].strike > 0)) return false;
    for (let j = i + 1; j < legs.length; j++) {
      if (sign(legs[i].strike - legs[j].strike) !== sign(reference[i].strike - reference[j].strike)) return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------ price changes */

/**
 * Re-base a strategy on a new stock price: every strike is multiplied by `newSpot / oldSpot`,
 * rounded to the strike grid for the new price, then nudged apart (one grid step) wherever
 * rounding collapsed or crossed two strikes. Shared strikes (a straddle) stay shared.
 */
export function scaleStrikes(legs: LegSpec[], oldSpot: number, newSpot: number): LegSpec[] {
  if (!(oldSpot > 0) || !(newSpot > 0) || !Number.isFinite(oldSpot) || !Number.isFinite(newSpot)) {
    throw new Error("prices must be positive finite numbers");
  }
  const inc = strikeIncrement(newSpot);
  const ratio = newSpot / oldSpot;
  const groups = strikeGroups(legs);
  const strikes: number[] = [];
  let prev = 0;
  for (const g of groups) {
    let k = roundStrike(g.strike * ratio, inc);
    if (k <= prev + SAME) k = round2(prev + inc);
    strikes.push(k);
    prev = k;
  }
  const out = legs.map((l) => ({ ...l }));
  groups.forEach((g, n) => g.legs.forEach((i) => (out[i].strike = strikes[n])));
  return out;
}
