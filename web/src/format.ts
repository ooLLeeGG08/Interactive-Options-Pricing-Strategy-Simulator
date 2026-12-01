import type { Money, StrikeLeg } from "./api";

const usdFmt = new Map<string, Intl.NumberFormat>();

function fmt(decimals: number, signed: boolean): Intl.NumberFormat {
  const key = `${decimals}-${signed}`;
  let f = usdFmt.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      signDisplay: signed ? "exceptZero" : "auto",
    });
    usdFmt.set(key, f);
  }
  return f;
}

/** "$1,234.56"; signed adds "+" for gains. Negative zero prints as "$0.00". */
export function usd(x: number, opts: { signed?: boolean; decimals?: number } = {}): string {
  const v = Math.abs(x) < 0.005 ? 0 : x;
  return fmt(opts.decimals ?? 2, opts.signed ?? false).format(v);
}

export function money(x: Money, decimals = 2): string {
  return x === "Unlimited" ? "Unlimited" : usd(x, { decimals });
}

/** Split "$185.40" into ["$185", ".40"] for dimmed decimals. */
export function splitUsd(x: number): [string, string] {
  const s = usd(x);
  const i = s.lastIndexOf(".");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i)];
}

const pctFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1, signDisplay: "exceptZero" });
const pctPlain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export const pct = (x: number, signed = true) => `${(signed ? pctFmt : pctPlain).format(Math.abs(x) < 0.05 ? 0 : x)}%`;

export const tone = (x: number) => (x > 0.005 ? "up" : x < -0.005 ? "down" : "flat");

export function moodLabel(shift: number): string {
  if (shift <= -10) return "Calm";
  if (shift < 0) return "Quiet";
  if (shift === 0) return "Normal";
  if (shift <= 15) return "Excited";
  return "Hyped";
}

export const SHORT_OUTLOOK: Record<string, string> = {
  "Steady Rise": "Steady Rise",
  "Big Move Either Way": "Big Move",
  "Stay in a Calm Range": "Calm Range",
  "Crash Protection": "Crash Protection",
};

const strikeFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const k = (x: number) => strikeFmt.format(x);
const t = (leg: StrikeLeg) => (leg.type === "call" ? "C" : "P");

/** Compact strike badge: "Buy $355C / Sell $370C", "Buy $355C + $355P", "$335/$345P · $365/$375C". */
export function strikeLabel(legs: StrikeLeg[]): string {
  if (!legs.length) return "";
  const puts = legs.filter((l) => l.type === "put").sort((a, b) => a.strike - b.strike);
  const calls = legs.filter((l) => l.type === "call").sort((a, b) => a.strike - b.strike);
  if (puts.length === 2 && calls.length === 2) {
    return `${k(puts[0].strike)}/${k(puts[1].strike)}P · ${k(calls[0].strike)}/${k(calls[1].strike)}C`;
  }
  const buys = legs.filter((l) => l.action === "Buy");
  const sells = legs.filter((l) => l.action === "Sell");
  const buyText = buys.length ? `Buy ${buys.map((l) => `${k(l.strike)}${t(l)}`).join(" + ")}` : "";
  const sellText = sells.length ? `Sell ${sells.map((l) => `${k(l.strike)}${t(l)}`).join(" + ")}` : "";
  return [buyText, sellText].filter(Boolean).join(" / ");
}

/** "today", "in 10 days", or "at expiration (30 days)" when the time slider reaches expiry. */
export function whenLabel(daysPassed: number, expiryDays: number, style: "in" | "day" = "in"): string {
  if (daysPassed <= 0) return "today";
  if (daysPassed >= expiryDays) return `at expiration (${expiryDays} days)`;
  return style === "in" ? `in ${daysPassed} day${daysPassed === 1 ? "" : "s"}` : `day ${daysPassed} of ${expiryDays}`;
}
