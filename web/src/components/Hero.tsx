import { Search } from "lucide-react";
import { forwardRef, useState } from "react";
import type { Meta, PriceStatus, Quote, SimResult } from "../api";
import { moodLabel, pct, splitUsd, usd, whenLabel } from "../format";
import { PayoffChart } from "./charts";
import { PriceEdit, StatusPill } from "./ui";

interface HeroProps {
  quote: Quote | null;
  data: SimResult | null;
  compact: boolean;
  title: string;
  quickPicks: Meta["quick_picks"];
  onSearch: (ticker: string) => Promise<void>;
  onTarget: (price: number) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  status: PriceStatus | null;
  onPrice: (spot: number) => void;
}

export function Hero({ quote, data, compact, title, quickPicks, onSearch, onTarget, searchRef, status, onPrice }: HeroProps) {
  return (
    <header
      className="on-dark relative overflow-hidden px-5 pb-12 text-white"
      style={{
        background: "linear-gradient(180deg, #070D19 0%, #0F2342 65%, #163A5F 100%)",
        paddingTop: "max(env(safe-area-inset-top), 16px)",
      }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-cyan/10 blur-3xl" />
      <TopBar quote={quote} status={status} onSearchClick={() => searchRef.current?.focus()} />

      {compact ? (
        <h1 className="mt-6 text-[28px] font-bold tracking-tight [text-wrap:balance]">{title}</h1>
      ) : (
        <>
          <h1 className="sr-only">Trade Lab</h1>
          <Readout data={data} quote={quote} onPrice={onPrice} />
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

      <SearchRow quickPicks={quickPicks} onSearch={onSearch} ref={searchRef} />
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
        {quote && status && <StatusPill status={status} title={status === "custom" ? "You set this stock price yourself." : quote.note} />}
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

function Readout({ data, quote, onPrice }: { data: SimResult | null; quote: Quote | null; onPrice: (spot: number) => void }) {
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
  const be = a ? (a.breakevens.length ? a.breakevens.map((b) => usd(b, { decimals: b >= 100 ? 0 : 2 })).join(" / ") : "None") : "—";
  const risk = a ? (a.max_loss === "Unlimited" ? "Unlimited" : usd(a.max_loss, { decimals: 0 })) : "—";
  const mood = data ? moodLabel(data.inputs.iv_shift) : "—";
  const stats = [
    { label: "Break-Even", value: be, dot: "bg-teal" },
    { label: "Max Risk", value: risk, dot: "bg-red-400" },
    { label: data ? `IV Mood ${Math.round(data.whatif.vol_pct)}%` : "IV Mood", value: mood, dot: "bg-cyan" },
  ];
  return (
    <dl className="mt-4 grid grid-cols-3">
      {stats.map((s, i) => (
        <div key={s.label} className={`min-w-0 px-3 ${i ? "border-l border-white/15" : "pl-0"}`}>
          <dd className="num truncate text-[clamp(13px,3.9vw,15px)] font-semibold">{s.value}</dd>
          <dt className="mt-0.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-400">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
            {s.label}
          </dt>
        </div>
      ))}
    </dl>
  );
}

interface SearchRowProps {
  quickPicks: Meta["quick_picks"];
  onSearch: (ticker: string) => Promise<void>;
}

const SearchRow = forwardRef<HTMLInputElement, SearchRowProps>(function SearchRow({ quickPicks, onSearch }, ref) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function submit(ticker: string) {
    const t = ticker.trim().toUpperCase();
    if (!t) {
      setError("Type a ticker symbol first, for example NVDA.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSearch(t);
      setText("");
      setOpen(false);
      (ref as React.RefObject<HTMLInputElement>).current?.blur();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load that ticker. Check the symbol and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5">
      <div className="flex gap-2.5">
        <form
          role="search"
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(text);
          }}
        >
          <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
          <label htmlFor="ticker-search" className="sr-only">
            Ticker symbol
          </label>
          <input
            ref={ref}
            id="ticker-search"
            name="ticker"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            placeholder="Search ticker, e.g. NVDA…"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={12}
            aria-describedby={error ? "ticker-error" : undefined}
            aria-invalid={error ? true : undefined}
            className="h-12 w-full rounded-full bg-white/10 pl-11 pr-4 text-[15px] text-white placeholder-slate-400 backdrop-blur-md transition-[color,background-color,border-color] duration-200 focus:bg-white/15"
          />
          <span role="status" className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-300">{busy ? "Loading…" : ""}</span>
        </form>
      </div>
      <p id="ticker-error" role="alert" className={`mt-2 px-2 text-xs text-red-300 ${error ? "" : "hidden"}`}>
        {error}
      </p>
      {open && (
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto py-1" aria-label="Popular tickers">
          {quickPicks.map((q) => (
            <button
              key={q.ticker}
              type="button"
              translate="no"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void submit(q.ticker)}
              className="h-9 shrink-0 rounded-full border border-white/15 px-3.5 text-xs font-semibold text-slate-200 transition-[color,background-color,border-color] duration-200 hover:bg-white/10"
            >
              {q.ticker}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
