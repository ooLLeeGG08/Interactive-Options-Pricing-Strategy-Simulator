import { Search } from "lucide-react";
import type { PriceStatus, Quote, SimResult } from "../api";
import { moodLabel, pct, splitUsd, usd, whenLabel } from "../format";
import { PayoffChart } from "./charts";
import { PriceEdit, PriceSwitchButton, StatusPill, type PriceSwitch } from "./ui";
import { TickerSearch } from "./TickerSearch";

interface HeroProps {
  quote: Quote | null;
  data: SimResult | null;
  compact: boolean;
  title: string;
  /** Your tickers: shown as chips while the search box is focused. */
  quickPicks: string[];
  onSearch: (ticker: string) => Promise<void>;
  onTarget: (price: number) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  status: PriceStatus | null;
  onPrice: (spot: number) => void;
  priceSwitch: PriceSwitch | null;
}

export function Hero({ quote, data, compact, title, quickPicks, onSearch, onTarget, searchRef, status, onPrice, priceSwitch }: HeroProps) {
  return (
    <header
      className="on-dark relative px-5 pb-12 text-white"
      style={{
        background: "linear-gradient(180deg, #070D19 0%, #0F2342 65%, #163A5F 100%)",
        paddingTop: "max(env(safe-area-inset-top), 16px)",
      }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-cyan/10 blur-3xl" />
      </div>
      <TopBar quote={quote} status={status} onSearchClick={() => searchRef.current?.focus()} />

      {compact ? (
        <h1 className="mt-6 text-[28px] font-bold tracking-tight [text-wrap:balance]">{title}</h1>
      ) : (
        <>
          <h1 className="sr-only">Trade Lab</h1>
          <Readout data={data} quote={quote} onPrice={onPrice} priceSwitch={priceSwitch} />
          <div className="mt-3">
            {data ? (
              <PayoffChart
                x={data.payoff.x}
                today={data.payoff.today}
                expiry={data.payoff.expiry}
                spot={data.inputs.spot}
                target={data.whatif.price}
                pnl={data.whatif.pnl}
                breakevens={data.analysis.breakevens}
                targetMin={data.inputs.target_min}
                targetMax={data.inputs.target_max}
                dayLabel={data.whatif.days_passed === 0 ? "today" : `day ${data.whatif.days_passed}`}
                onTarget={onTarget}
              />
            ) : (
              <div className="h-[176px] animate-pulse rounded-xl bg-white/5" />
            )}
          </div>
          <Legend day={data?.whatif.days_passed ?? 0} />
          <HeroStats data={data} />
        </>
      )}

      <div className="mt-5">
        <TickerSearch ref={searchRef} variant="mobile" quickPicks={quickPicks} onPick={onSearch} />
      </div>
    </header>
  );
}

function TopBar({ quote, status, onSearchClick }: { quote: Quote | null; status: PriceStatus | null; onSearchClick: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold tracking-wide" translate="no">
          {quote ? `${quote.ticker}${quote.exchange ? ` • ${quote.exchange}` : ""}` : "Loading…"}
        </span>
        {quote && status && <StatusPill status={status} title={status === "custom" ? `${quote.ticker} selected. The simulator starts from your own price.` : quote.note} />}
      </div>
      <button
        type="button"
        aria-label="Search for a ticker"
        onClick={onSearchClick}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 transition-[color,background-color,border-color] duration-200 hover:bg-white/20"
      >
        <Search size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

function Readout({ data, quote, onPrice, priceSwitch }: { data: SimResult | null; quote: Quote | null; onPrice: (spot: number) => void; priceSwitch: PriceSwitch | null }) {
  if (!data || !quote) {
    return (
      <div className="mt-6 space-y-3" aria-hidden="true">
        <div className="h-4 w-40 animate-pulse rounded bg-white/10" />
        <div className="h-10 w-48 animate-pulse rounded bg-white/10" />
      </div>
    );
  }
  const { whatif } = data;
  const up = whatif.pnl >= 0;
  const [whole, cents] = splitUsd(whatif.price);
  const flat = Math.abs(whatif.pnl) < 0.005;
  return (
    <div className="mt-6">
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-slate-400">
        <span>Simulated return</span>
        <span className={`num font-semibold ${flat ? "text-slate-300" : up ? "text-emerald-300" : "text-red-300"}`}>
          <span aria-hidden="true">{flat ? "•" : up ? "▲" : "▼"}</span> {usd(whatif.pnl, { signed: true })}
          {whatif.pnl_pct !== null && ` · ${pct(whatif.pnl_pct)}`}
        </span>
      </p>
      <p className="num mt-1 text-4xl font-bold tracking-tight">
        {whole}
        <span className="text-[26px] text-slate-500">{cents}</span>
      </p>
      <p className="num mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-400">
        <span>
          What-if <span translate="no">{quote.ticker}</span> price · {pct(whatif.move_pct)} vs start
        </span>
        <PriceEdit value={data.inputs.spot} onSave={onPrice} />
        <span>· {whenLabel(whatif.days_passed, data.inputs.expiry_days, "day")}</span>
        {priceSwitch && <PriceSwitchButton action={priceSwitch} />}
      </p>
    </div>
  );
}

function Legend({ day }: { day: number }) {
  return (
    <div className="mt-1 flex items-center gap-4 whitespace-nowrap text-[11px] text-slate-400" aria-hidden="true">
      <span className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 rounded-full bg-cyan shadow-[0_0_6px_#38BDF8]" />
        <span className="num">{day === 0 ? "Today" : `Day ${day}`}</span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 border-t border-dotted border-slate-400" />
        Expiration
      </span>
      <span className="ml-auto">Drag chart to move price</span>
    </div>
  );
}

export function HeroStats({ data }: { data: SimResult | null }) {
  const a = data?.analysis;
  // Always cents: strikes move in small steps, so whole-dollar rounding would hide real changes.
  const be = a ? (a.breakevens.length ? a.breakevens.map((b) => usd(b)) : ["None"]) : ["—"];
  const risk = a ? (a.max_loss === "Unlimited" ? "Unlimited" : usd(a.max_loss, { decimals: 0 })) : "—";
  // Two break-evens (straddle, condor) stack, so neither is truncated on narrow screens.
  const mood = data ? moodLabel(data.inputs.iv_shift) : "—";
  const stats = [
    { label: "Break-Even", value: be, dot: "bg-teal" },
    { label: "Max Risk", value: [risk], dot: "bg-red-400" },
    { label: data ? `IV Mood ${Math.round(data.whatif.vol_pct)}%` : "IV Mood", value: [mood], dot: "bg-cyan" },
  ];
  return (
    <dl className="mt-4 grid grid-cols-3">
      {stats.map((s, i) => (
        <div key={s.label} className={`flex min-w-0 flex-col justify-end px-3 ${i ? "border-l border-white/15" : "pl-0"}`}>
          <dd className="num text-[clamp(13px,3.9vw,15px)] font-semibold leading-snug">
            {s.value.map((v) => (
              <span key={v} className="block truncate">
                {v}
              </span>
            ))}
          </dd>
          <dt className="mt-0.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-400">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
            {s.label}
          </dt>
        </div>
      ))}
    </dl>
  );
}
