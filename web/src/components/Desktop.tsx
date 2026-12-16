import type { LucideIcon } from "lucide-react";
import { ChartArea, ChartCandlestick, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchQuote, type Meta, type PresetResult, type PriceStatus, type Quote, type SimResult } from "../api";
import { pct, SHORT_OUTLOOK, splitUsd, usd, whenLabel } from "../format";
import { legsLabel, type LegSpec, type Mode } from "../strategy";
import { ForecastChart, PayoffChart, Sparkline } from "./charts";
import { HeroStats } from "./Hero";
import { ControlCard, RewardCard } from "./Simulator";
import { OUTLOOK_ICON } from "./Tabs";
import { TickerSearch } from "./TickerSearch";
import { Card, CardTitle, ModeToggle, PriceEdit, PriceSwitchButton, StatusPill, type PriceSwitch } from "./ui";

export type Tab = "sim" | "watch" | "scen" | "pro";

export interface DesktopNavItem {
  id: Tab;
  label: string;
  icon: LucideIcon;
}

export interface DesktopProps {
  meta: Meta | null;
  quote: Quote | null;
  data: SimResult | null;
  tab: Tab;
  nav: DesktopNavItem[];
  outlook: string;
  timeframe: string;
  target: number;
  days: number;
  iv: number;
  chartMode: "area" | "bars";
  simError: string;
  /** Content for the Watchlist / Scenarios / Pro tabs (shared with mobile). */
  tabContent: React.ReactNode;
  hrefFor: (t: Tab) => string;
  goTab: (t: Tab) => void;
  onSearch: (ticker: string) => Promise<void>;
  onOutlook: (o: string) => void;
  /** The current strategy's legs (strike chip and the selected tile's label). */
  legs: LegSpec[];
  onLegs: (legs: LegSpec[]) => void;
  mode: Mode;
  onMode: (m: Mode) => void;
  onTimeframe: (t: string) => void;
  onTarget: (v: number) => void;
  onDays: (v: number) => void;
  onIv: (v: number) => void;
  onPreset: (p: PresetResult) => void;
  onReset: () => void;
  onSimulate: () => void;
  onChartMode: () => void;
  status: PriceStatus | null;
  onPrice: (spot: number) => void;
  /** Opt-in: start from the ticker's quote, or go back to the custom price. */
  priceSwitch: PriceSwitch | null;
  /** Watchlist: default tickers then the ones the user searched for. */
  watchlist: { ticker: string; removable: boolean }[];
  onRemoveTicker: (ticker: string) => void;
  /** Scenarios list for the drawer; `close` dismisses the drawer. */
  scenariosPanel: (close: () => void) => React.ReactNode;
}

export function DesktopApp(p: DesktopProps) {
  const [drawer, setDrawer] = useState(false);
  const ready = p.data && p.meta && p.quote;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-sheet font-sans text-ink">
      <TopBar {...p} />
      <main
        id="main"
        tabIndex={-1}
        className={`mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col p-4 ${p.tab === "sim" && ready ? "overflow-hidden" : "overflow-y-auto"}`}
      >
        {p.simError && (
          <p role="alert" className="mb-3 shrink-0 rounded-xl bg-coral-soft px-4 py-3 text-sm text-red-700">
            {p.simError}
          </p>
        )}
        {!ready ? (
          <div className="grid min-h-0 flex-1 grid-cols-12 gap-4" aria-busy="true" aria-label="Loading simulation">
            {[3, 6, 3].map((span, i) => (
              <div key={i} className="h-full animate-pulse rounded-2xl bg-white" style={{ gridColumn: `span ${span} / span ${span}` }} />
            ))}
          </div>
        ) : p.tab === "sim" ? (
          <SimulatorGrid {...p} data={p.data!} meta={p.meta!} quote={p.quote!} onOpenScenarios={() => setDrawer(true)} />
        ) : (
          <div className="mx-auto max-w-3xl">{p.tabContent}</div>
        )}
      </main>
      {drawer && p.data && <ScenarioDrawer onClose={() => setDrawer(false)}>{p.scenariosPanel(() => setDrawer(false))}</ScenarioDrawer>}
    </div>
  );
}

/* -------------------------------------------------------------- top bar */

function TopBar(p: DesktopProps) {
  const q = p.quote;
  return (
    <header className="on-dark z-40 shrink-0 bg-midnight text-white">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-4 px-6">
        <div className="flex min-w-0 shrink-0 items-center gap-3">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#0F2342" />
            <path d="M6 21c4 0 5-9 10-9s6 6 10 6" fill="none" stroke="#38BDF8" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="26" cy="18" r="2.5" fill="#2DD4BF" />
          </svg>
          <h1 className="whitespace-nowrap text-[15px] font-bold tracking-tight">Trade Lab</h1>
        </div>
        {q && (
          <span className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold min-[1200px]:inline-flex" translate="no">
            <span>
              {q.ticker}
              {q.exchange && ` • ${q.exchange}`} •{" "}
            </span>
            {p.status && <StatusPill bare status={p.status} title={p.status === "custom" ? `${q.ticker} selected. The simulator starts from your own price.` : q.note} />}
          </span>
        )}

        <DesktopSearch tickers={p.watchlist.map((w) => w.ticker)} defaults={(p.meta?.quick_picks ?? []).slice(0, 4).map((x) => x.ticker)} active={q?.ticker ?? ""} onSearch={p.onSearch} />

        <nav aria-label="Main" className="ml-auto flex shrink-0 items-center gap-1">
          {p.nav.map(({ id, label, icon: Icon }) => {
            const on = id === p.tab;
            return (
              <a
                key={id}
                href={p.hrefFor(id)}
                aria-current={on ? "page" : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  p.goTab(id);
                }}
                className={`flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-[color,background-color,border-color] duration-200 ${
                  on ? "bg-white/12 text-white" : "text-slate-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon size={16} aria-hidden="true" className="hidden 2xl:block" />
                {label}
              </a>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

function DesktopSearch({ tickers, defaults, active, onSearch }: { tickers: string[]; defaults: string[]; active: string; onSearch: (t: string) => Promise<void> }) {
  const [chipError, setChipError] = useState("");
  return (
    <div className="relative flex min-w-0 items-center gap-2">
      <TickerSearch variant="desktop" quickPicks={tickers} onPick={onSearch} />
      <div className="hidden items-center gap-1.5 min-[1400px]:flex" aria-label="Popular tickers">
        {defaults.map((ticker) => (
          <button
            key={ticker}
            type="button"
            translate="no"
            aria-pressed={ticker === active}
            onClick={() => onSearch(ticker).then(() => setChipError("")).catch((e) => setChipError(e instanceof Error ? e.message : "Couldn’t load that ticker."))}
            className={`h-8 rounded-full px-3 text-xs font-semibold transition-[color,background-color,border-color] duration-200 ${
              ticker === active ? "bg-white text-ink" : "border border-white/15 text-slate-300 hover:bg-white/10"
            }`}
          >
            {ticker}
          </button>
        ))}
      </div>
      {chipError && (
        <p role="alert" className="absolute left-0 top-12 z-50 w-72 rounded-xl bg-ink px-3 py-2 text-xs text-red-200 shadow-lg">
          {chipError}
        </p>
      )}
    </div>
  );
}

/* --------------------------------------------------------- simulator grid */

type GridProps = DesktopProps & { data: SimResult; meta: Meta; quote: Quote; onOpenScenarios: () => void };

function SimulatorGrid(p: GridProps) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
      <aside className="col-span-3 flex h-full min-h-0 flex-col gap-3 overflow-y-auto" aria-label="Strategies and watchlist">
        <OutlookRail meta={p.meta} value={p.outlook} legs={p.legs} onChange={p.onOutlook} mode={p.mode} onMode={p.onMode} />
        <QuickWatchlist meta={p.meta} items={p.watchlist} active={p.quote} onPick={p.onSearch} onRemove={p.onRemoveTicker} />
      </aside>

      <section className="col-span-5 flex h-full min-h-0 flex-col gap-3 xl:col-span-6" aria-label="Chart and analytics">
        <ChartCard {...p} />
        <RewardCard data={p.data} legs={p.legs} onLegs={p.onLegs} wide />
      </section>

      <aside className="col-span-4 h-full min-h-0 xl:col-span-3" aria-label="What-if controls">
        <ControlCard
          data={p.data}
          timeframes={p.meta.timeframes}
          timeframe={p.timeframe}
          target={p.target}
          days={p.days}
          ivShift={p.iv}
          ivRange={p.meta.iv_shift_range}
          presets={p.data.presets}
          onTimeframe={p.onTimeframe}
          onTarget={p.onTarget}
          onDays={p.onDays}
          onIv={p.onIv}
          onPreset={p.onPreset}
          onAllScenarios={p.onOpenScenarios}
          wrapPresets
          compact
          className="flex h-full min-h-0 flex-col p-4"
          onOpenPro={() => p.goTab("pro")}
          footer={
          <div className="flex shrink-0 gap-2.5 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={p.onReset}
              className="h-11 flex-1 rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-800 transition-[background-color,transform] duration-200 hover:bg-slate-50 active:scale-[0.98]"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={p.onSimulate}
              className="h-11 flex-[1.6] rounded-full bg-royal text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition-[background-color,transform] duration-200 hover:bg-royal-dark active:scale-[0.98]"
            >
              Simulate Trade
            </button>
          </div>
          }
        />
      </aside>
    </div>
  );
}

function OutlookRail({
  meta,
  value,
  legs,
  onChange,
  mode,
  onMode,
}: {
  meta: Meta;
  value: string;
  legs: LegSpec[];
  onChange: (o: string) => void;
  mode: Mode;
  onMode: (m: Mode) => void;
}) {
  return (
    <Card className="shrink-0 p-3.5">
      <CardTitle aside={<ModeToggle value={mode} onChange={onMode} />}>Market Outlook</CardTitle>
      <div role="radiogroup" aria-label="Your hunch" className="space-y-2">
        {meta.outlooks.map((o) => {
          const on = o.name === value;
          const { icon: Icon, tint } = OUTLOOK_ICON[o.name];
          return (
            <button
              key={o.name}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.name)}
              className={`w-full rounded-xl border px-3 py-2.5 text-left transition-[color,background-color,border-color] duration-200 ${
                on ? "border-ink bg-ink text-white" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${on ? "bg-white/15 text-white" : tint}`}>
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold leading-tight">{SHORT_OUTLOOK[o.name]}</span>
                  <span className={`block text-xs leading-snug xl:truncate ${on ? "text-slate-300" : "text-slate-600"}`} title={o.tagline}>
                    {o.tagline}
                  </span>
                </span>
              </span>
              {on && legs.length > 0 && (
                <span
                  className={`mt-1.5 inline-block rounded-md px-2 py-0.5 font-mono text-[11px] font-medium tracking-tight ${on ? "bg-white/10 text-white" : "bg-slate-100 text-slate-700"}`}
                  translate="no"
                >
                  {legsLabel(legs)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function QuickWatchlist({
  meta,
  items,
  active,
  onPick,
  onRemove,
}: {
  meta: Meta;
  items: { ticker: string; removable: boolean }[];
  active: Quote;
  onPick: (t: string) => Promise<void>;
  onRemove: (t: string) => void;
}) {
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const key = items.map((i) => i.ticker).join(",");

  useEffect(() => {
    let alive = true;
    for (const { ticker } of items) {
      if (quotes[ticker]) continue;
      fetchQuote(ticker)
        .then((res) => alive && setQuotes((prev) => ({ ...prev, [ticker]: res })))
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const nameFor = (ticker: string) => quotes[ticker]?.name || meta.quick_picks.find((q) => q.ticker === ticker)?.name || (ticker === active.ticker ? active.name : "");

  return (
    <Card className="flex min-h-0 flex-1 flex-col p-3.5">
      <CardTitle aside={<span className="hidden text-[11px] text-slate-500 xl:inline">30-day trend</span>}>Quick Watchlist</CardTitle>
      <ul className="-mx-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain">
        {items.map(({ ticker, removable }) => {
          const q = ticker === active.ticker ? (quotes[ticker] ?? active) : quotes[ticker];
          const hist = q?.history ?? [];
          const change = hist.length > 1 ? (hist[hist.length - 1] / hist[0] - 1) * 100 : null;
          const on = ticker === active.ticker;
          return (
            <li key={ticker} className="group relative">
              <button
                type="button"
                onClick={() => void onPick(ticker).catch(() => undefined)}
                aria-current={on ? "true" : undefined}
                className={`flex h-11 w-full items-center gap-2 rounded-xl px-2 text-left transition-[color,background-color,border-color] duration-200 hover:bg-slate-50 ${on ? "bg-slate-100 ring-1 ring-slate-300" : ""}`}
              >
                <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                  <span className="text-sm font-semibold text-ink" translate="no">
                    {ticker}
                  </span>
                  <span className="hidden truncate text-[11px] text-slate-600 xl:inline">{nameFor(ticker)}</span>
                </span>
                {hist.length > 1 ? (
                  <Sparkline values={hist} positive={(change ?? 0) >= 0} />
                ) : (
                  <span className="w-16 text-center text-[10px] text-slate-500">{q ? "Offline" : "…"}</span>
                )}
                <span className={`w-[72px] shrink-0 text-right leading-tight ${removable ? "transition-opacity duration-200 group-hover:opacity-0 group-focus-within:opacity-0" : ""}`}>
                  <span className="num block text-[13px] font-semibold text-ink">{q ? usd(q.price) : "—"}</span>
                  {change !== null && (
                    <span className={`num block text-[11px] font-medium ${change >= 0 ? "text-emerald-700" : "text-red-600"}`}>{pct(change)}</span>
                  )}
                </span>
              </button>
              {removable && (
                <button
                  type="button"
                  onClick={() => onRemove(ticker)}
                  aria-label={`Remove ${ticker} from watchlist`}
                  className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-slate-500 opacity-0 transition-opacity duration-200 hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 shrink-0 text-[11px] text-slate-500">Search any US stock above to add it here.</p>
    </Card>
  );
}

function ChartCard(p: GridProps) {
  const [view, setView] = useState<"payoff" | "cone">("payoff");
  // The canvas fills whatever height the column leaves it; charts redraw at that size.
  const chartBox = useRef<HTMLDivElement>(null);
  const [chartH, setChartH] = useState(0);
  useEffect(() => {
    const el = chartBox.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setChartH(Math.max(Math.floor(entry.contentRect.height), 140)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { data, quote } = p;
  const w = data.whatif;
  const up = w.pnl >= 0;
  const flat = Math.abs(w.pnl) < 0.005;
  const [whole, cents] = splitUsd(Math.abs(w.pnl));
  const sign = flat ? "" : up ? "+" : "−";
  const dayText = whenLabel(w.days_passed, data.inputs.expiry_days, "day");

  return (
    <section className="on-dark flex min-h-0 flex-1 flex-col rounded-2xl bg-gradient-to-b from-[#070D19] to-[#132E52] p-4 text-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="text-sm text-slate-400">Simulated return</p>
          <p className="num mt-1 flex items-baseline gap-3">
            <span className="whitespace-nowrap text-4xl font-bold tracking-tight">
              {sign}
              {whole}
              <span className="text-[26px] text-slate-500">{cents}</span>
            </span>
            <span className={`whitespace-nowrap text-sm font-semibold ${flat ? "text-slate-300" : up ? "text-emerald-300" : "text-red-300"}`}>
              <span aria-hidden="true">{flat ? "•" : up ? "▲" : "▼"}</span> {w.pnl_pct !== null ? pct(w.pnl_pct) : ""}
            </span>
          </p>
          <p className="num mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-400">
            <span>
              <span translate="no">{quote.ticker}</span> start
            </span>
            <PriceEdit value={data.inputs.spot} onSave={p.onPrice} />
            <span>
              → what-if {usd(w.price)} ({pct(w.move_pct)}) · {dayText}
            </span>
            {p.priceSwitch && <PriceSwitchButton action={p.priceSwitch} />}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {view === "cone" && (
            <button
              type="button"
              onClick={p.onChartMode}
              aria-pressed={p.chartMode === "bars"}
              aria-label={p.chartMode === "area" ? "Show range bars" : "Show smooth bands"}
              title={p.chartMode === "area" ? "Range bars" : "Smooth bands"}
              className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-slate-200 transition-[color,background-color,border-color] duration-200 hover:bg-white/20"
            >
              {p.chartMode === "area" ? <ChartCandlestick size={17} aria-hidden="true" /> : <ChartArea size={17} aria-hidden="true" />}
            </button>
          )}
          <div role="radiogroup" aria-label="Chart" className="flex rounded-full bg-white/10 p-1">
            {(
              [
                ["payoff", "Payoff Curve"],
                ["cone", "Monte Carlo Cone"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={view === id}
                onClick={() => setView(id)}
                className={`h-9 rounded-full px-3.5 text-xs font-semibold transition-[color,background-color,border-color] duration-200 ${
                  view === id ? "bg-white text-ink" : "text-slate-300 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div ref={chartBox} className="mt-2 min-h-[140px] flex-1 overflow-hidden">
        {chartH === 0 ? null : view === "payoff" ? (
          <PayoffChart
            x={data.payoff.x}
            today={data.payoff.today}
            expiry={data.payoff.expiry}
            spot={data.inputs.spot}
            target={w.price}
            pnl={w.pnl}
            breakevens={data.analysis.breakevens}
            targetMin={data.inputs.target_min}
            targetMax={data.inputs.target_max}
            dayLabel={w.days_passed === 0 ? "today" : `day ${w.days_passed}`}
            onTarget={p.onTarget}
            height={chartH}
            hoverTooltip
          />
        ) : (
          <ForecastChart
            days={data.forecast.days}
            bands={data.forecast.bands}
            bars={data.forecast.bars}
            mode={p.chartMode}
            breakevens={data.analysis.breakevens}
            spot={data.inputs.spot}
            expiryDays={data.inputs.expiry_days}
            whatIf={{ day: w.days_passed, price: w.price }}
            theme="dark"
            height={chartH}
          />
        )}
      </div>
      <p className="mt-2 flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
        {view === "payoff" ? (
          <>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-cyan shadow-[0_0_6px_#38BDF8]" />
              Value {w.days_passed === 0 ? "today" : `on day ${w.days_passed}`}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="w-4 border-t border-dotted border-slate-400" />
              At expiration
            </span>
            <span className="ml-auto">Drag or click the chart to set the what-if price</span>
          </>
        ) : p.chartMode === "area" ? (
          <span>
            {data.forecast.n_paths.toLocaleString("en-US")} simulated paths. Line: middle outcome; darker band: middle 50%; lighter band: 80%. White dot: your what-if.
          </span>
        ) : (
          <span>Bars: middle 50% of simulations, thin lines: 80%. Green: middle outcome is in your profit zone at expiration.</span>
        )}
      </p>
      <div className="mt-3 shrink-0 border-t border-white/10 pt-3">
        <HeroStats data={data} />
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- drawer */

function ScenarioDrawer({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-midnight/50 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        tabIndex={-1}
        className="absolute inset-y-0 right-0 flex w-[440px] max-w-full flex-col bg-sheet shadow-2xl outline-none"
      >
        <div className="flex h-16 shrink-0 items-center justify-between bg-midnight px-5 text-white">
          <h2 id="drawer-title" className="text-base font-semibold">
            Stress-Test Scenarios
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scenarios"
            className="on-dark grid h-10 w-10 place-items-center rounded-full bg-white/10 transition-[color,background-color,border-color] duration-200 hover:bg-white/20"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-5">{children}</div>
      </div>
    </div>
  );
}
