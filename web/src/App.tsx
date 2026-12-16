import { Bookmark, LayoutGrid, ListChecks } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMeta, fetchQuote, simulate, type Meta, type PresetResult, type PriceStatus, type Quote, type SavedScenario, type SimResult } from "./api";
import { TradeTicket } from "./components/TradeTicket";
import { Hero } from "./components/Hero";
import { ControlCard, ForecastCard, OutlookPills, RewardCard } from "./components/Simulator";
import { ProTab, ScenariosTab, WatchlistTab } from "./components/Tabs";
import { BottomNav, type NavItem } from "./components/ui";
import { DesktopApp } from "./components/Desktop";
import { useMediaQuery } from "./useMediaQuery";
import { isLegs, scaleStrikes, templateLegs, type LegSpec, type Mode } from "./strategy";
import { usd } from "./format";

type Tab = "sim" | "watch" | "scen" | "pro";

/** Mobile has no strategy rail, so it keeps a Compare tab. Pro Greeks open from the controls card. */
const NAV: NavItem<Tab>[] = [
  { id: "sim", label: "Simulator", icon: LayoutGrid },
  { id: "watch", label: "Compare", icon: ListChecks },
  { id: "scen", label: "Saved", icon: Bookmark },
];

const DESKTOP_NAV: NavItem<Tab>[] = [
  { id: "sim", label: "Simulator", icon: LayoutGrid },
  { id: "scen", label: "Saved Scenarios", icon: Bookmark },
];

const TITLES: Record<Tab, string> = {
  sim: "Simulator",
  watch: "Compare Strategies",
  scen: "Saved Scenarios",
  pro: "Pro Greeks",
};

const DEFAULT_RATE = 4.5;
/** Learners start from a round number; the live quote is an opt-in. */
const DEFAULT_CUSTOM_PRICE = 100;
const TABS: Tab[] = ["sim", "watch", "scen", "pro"];
const slug = (outlook: string) => outlook.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

/** Deep-link state: ?ticker=AAPL&outlook=steady-rise&tf=1M&mode=simple&tab=sim */
function readUrl() {
  const p = new URLSearchParams(window.location.search);
  const tab = p.get("tab") as Tab | null;
  return {
    tab: tab && TABS.includes(tab) ? tab : "sim",
    ticker: p.get("ticker")?.toUpperCase() ?? "",
    outlook: p.get("outlook") ?? "",
    tf: p.get("tf") ?? "",
    mode: (p.get("mode") === "simple" ? "simple" : "spreads") as Mode,
  };
}

function urlFor(state: { ticker?: string; outlook: string; tf: string; mode: Mode; tab: Tab }) {
  const p = new URLSearchParams();
  if (state.ticker) p.set("ticker", state.ticker);
  p.set("outlook", slug(state.outlook));
  p.set("tf", state.tf);
  if (state.mode === "simple") p.set("mode", "simple");
  if (state.tab !== "sim") p.set("tab", state.tab);
  return `?${p.toString()}`;
}

const INITIAL = readUrl();

const SAVED_KEY = "tradelab.saved.v1";
const WATCH_KEY = "tradelab.watchlist.v1";
const MAX_WATCH = 12;

function loadWatch(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(WATCH_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, MAX_WATCH) : [];
  } catch {
    return [];
  }
}
const MAX_SAVED = 20;

function loadSaved(): SavedScenario[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.slice(0, MAX_SAVED) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [market, setMarket] = useState<{ spot: number; vol: number; rate: number } | null>(null);
  const [outlook, setOutlook] = useState("Steady Rise");
  /** The strategy itself. Tiles load a template; the chip, chart, metrics and modal all follow these legs. */
  const [legs, setLegs] = useState<LegSpec[]>([]);
  /** Simple (one option) vs Spreads for the outlooks that have a one-leg version. */
  const [mode, setMode] = useState<Mode>(INITIAL.mode);
  /** "custom": the user's own start price (default $100). "live": the selected ticker's quoted price. */
  const [priceSource, setPriceSource] = useState<"custom" | "live">("custom");
  /** Custom price and strikes to restore when the user switches back from live price. */
  const [customMemo, setCustomMemo] = useState<{ spot: number; legs: LegSpec[]; outlook: string; mode: Mode } | null>(null);
  const [timeframe, setTimeframe] = useState("1M");
  const [target, setTarget] = useState(0);
  const [days, setDays] = useState(0);
  const [iv, setIv] = useState(0);
  const [seed, setSeed] = useState(42);
  const [tab, setTab] = useState<Tab>(INITIAL.tab);
  const [chartMode, setChartMode] = useState<"area" | "bars">("area");
  const [data, setData] = useState<SimResult | null>(null);
  const [fatal, setFatal] = useState("");
  const [simError, setSimError] = useState("");
  const [toast, setToast] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [ticketSaved, setTicketSaved] = useState(false);
  const [saved, setSaved] = useState<SavedScenario[]>(loadSaved);
  const [added, setAdded] = useState<string[]>(loadWatch);
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  /** First load: the ticker's volatility with the default custom start price. */
  const startQuote = useCallback((q: Quote, forOutlook: string, forMode: Mode) => {
    setQuote(q);
    setMarket({ spot: DEFAULT_CUSTOM_PRICE, vol: q.vol_pct, rate: DEFAULT_RATE });
    setLegs(templateLegs(forOutlook, DEFAULT_CUSTOM_PRICE, forMode));
    setTarget(DEFAULT_CUSTOM_PRICE);
    setDays(0);
    setIv(0);
  }, []);

  const boot = useCallback(async () => {
    setFatal("");
    try {
      const m = await fetchMeta();
      setMeta(m);
      setSeed(m.default_seed);
      const fromUrl = m.outlooks.find((o) => slug(o.name) === INITIAL.outlook);
      const first = fromUrl?.name ?? "Steady Rise";
      setOutlook(first);
      if (INITIAL.tf in m.timeframes) setTimeframe(INITIAL.tf);
      let q: Quote;
      try {
        q = await fetchQuote(INITIAL.ticker || m.default_ticker);
      } catch {
        q = await fetchQuote(m.default_ticker);
      }
      startQuote(q, first, INITIAL.mode);
    } catch {
      setFatal("Can’t reach the simulator service. Start it with “uvicorn api:app” and try again.");
    }
  }, [startQuote]);

  useEffect(() => {
    void boot();
  }, [boot]);

  // Run the simulation whenever any input changes; only the latest response is kept.
  useEffect(() => {
    if (!market || !meta || !legs.length) return;
    const id = ++requestId.current;
    const ctrl = new AbortController();
    simulate(
      { spot: market.spot, vol_pct: market.vol, rate_pct: market.rate, outlook, timeframe, target, days_passed: days, iv_shift: iv, seed, legs, mode },
      ctrl.signal,
    )
      .then((res) => {
        if (id !== requestId.current) return;
        setData(res);
        setSimError("");
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted || id !== requestId.current) return;
        setSimError(e instanceof Error ? e.message : "Simulation failed. Try again.");
      });
    return () => ctrl.abort();
  }, [market, meta, outlook, mode, legs, timeframe, target, days, iv, seed]);

  // Mirror the main choices in the URL so any view can be shared or bookmarked.
  useEffect(() => {
    if (!meta) return;
    window.history.replaceState(null, "", urlFor({ ticker: quote?.ticker, outlook, tf: timeframe, mode, tab }));
  }, [meta, quote, outlook, timeframe, mode, tab]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(added));
    } catch {
      /* ignore */
    }
  }, [added]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
    } catch {
      /* storage full or disabled: keep the in-memory list */
    }
  }, [saved]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const goTab = (t: Tab) => {
    setTab(t);
    window.scrollTo({ top: 0 });
  };

  const onTimeframe = (tf: string) => {
    setTimeframe(tf);
    if (meta) setDays((d) => Math.min(d, meta.timeframes[tf]));
  };

  const applyPreset = (p: PresetResult) => {
    setTarget(p.target);
    setDays(p.days_passed);
    setIv(p.iv_shift);
    goTab("sim");
  };

  /** Picking a Market Outlook tile loads that strategy's template legs. */
  const chooseOutlook = (o: string) => {
    setOutlook(o);
    if (market) setLegs(templateLegs(o, market.spot, mode));
  };

  /** Simple | Spreads toggle: reload the current outlook's template in the new style. */
  const chooseMode = (m: Mode) => {
    setMode(m);
    if (market) setLegs(templateLegs(outlook, market.spot, m));
  };

  const reset = () => {
    if (!market || !meta) return;
    setLegs(templateLegs(outlook, market.spot, mode));
    setTarget(market.spot);
    setDays(0);
    setIv(0);
    setSeed(meta.default_seed);
  };

  const simulateTrade = () => {
    setTicketSaved(false);
    setTicketOpen(true);
  };

  /** Move the simulator to a new start price: strikes scale with it and the what-if re-centres. */
  const rebase = (m: { spot: number; vol: number; rate: number }) => {
    if (!market) return;
    const from = market.spot;
    if (m.spot !== from) setLegs((l) => scaleStrikes(l, from, m.spot));
    setMarket(m);
    setTarget(m.spot);
    setDays(0);
    setIv(0);
  };

  /** New market inputs (Pro tab or the inline price editor). Typing a price makes it the custom price. */
  const updateMarket = (m: { spot: number; vol: number; rate: number }) => {
    if (market && m.spot !== market.spot) {
      setPriceSource("custom");
      setCustomMemo(null);
      rebase(m);
    } else {
      setMarket(m);
    }
  };

  const onPrice = (spot: number) => market && updateMarket({ ...market, spot });

  /** A ticker was picked. Live price follows it; a custom price stays (only the volatility changes). */
  const selectQuote = (q: Quote) => {
    setQuote(q);
    if (!market) return;
    if (priceSource === "live") {
      rebase({ spot: q.price, vol: q.vol_pct, rate: market.rate });
    } else {
      setMarket({ ...market, vol: q.vol_pct });
      setTarget(market.spot);
      setDays(0);
      setIv(0);
    }
  };

  const goLive = () => {
    if (!quote || !market) return;
    setCustomMemo({ spot: market.spot, legs, outlook, mode });
    setPriceSource("live");
    rebase({ ...market, spot: quote.price });
  };

  /** Back to custom: the remembered price, and its strikes when the strategy is unchanged. */
  const goCustom = () => {
    if (!market) return;
    const memo = customMemo;
    const spot = memo?.spot ?? DEFAULT_CUSTOM_PRICE;
    setPriceSource("custom");
    if (memo && memo.outlook === outlook && memo.mode === mode) {
      setLegs(memo.legs);
      setMarket({ ...market, spot });
      setTarget(spot);
      setDays(0);
      setIv(0);
    } else {
      rebase({ ...market, spot });
    }
  };

  const saveScenario = () => {
    if (!data || !quote || !market) return;
    const entry: SavedScenario = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      savedAt: Date.now(),
      ticker: quote.ticker,
      spot: market.spot,
      vol: market.vol,
      rate: market.rate,
      outlook,
      mode,
      legs,
      strategy: data.strategy.name,
      timeframe,
      target: data.whatif.price,
      days: data.whatif.days_passed,
      iv: data.inputs.iv_shift,
      seed: data.inputs.seed,
      pnl: data.whatif.pnl,
      pnlPct: data.whatif.pnl_pct,
      winRate: data.analysis.win_rate,
      entryCost: data.analysis.entry_cost,
      maxLoss: data.analysis.max_loss,
      breakevens: data.analysis.breakevens,
    };
    setSaved((prev) => [entry, ...prev].slice(0, MAX_SAVED));
    setTicketSaved(true);
    setToast(`Saved ${entry.ticker} ${data.strategy.name} to Scenarios`);
  };

  const loadScenario = async (sc: SavedScenario) => {
    try {
      const q = quote?.ticker === sc.ticker ? quote : await fetchQuote(sc.ticker);
      setQuote(q);
      setMarket({ spot: sc.spot, vol: sc.vol, rate: sc.rate });
      setPriceSource("custom");
      setCustomMemo(null);
      setOutlook(sc.outlook);
      const scMode: Mode = sc.mode === "simple" ? "simple" : "spreads";
      setMode(scMode);
      setLegs(isLegs(sc.legs) ? sc.legs : templateLegs(sc.outlook, sc.spot, scMode));
      setTimeframe(sc.timeframe);
      setTarget(sc.target);
      setDays(sc.days);
      setIv(sc.iv);
      setSeed(sc.seed);
      goTab("sim");
    } catch {
      setToast("Couldn’t load that ticker. Try again.");
    }
  };

  const removeScenario = (id: string) => setSaved((prev) => prev.filter((x) => x.id !== id));

  const defaultTickers = (meta?.quick_picks ?? []).slice(0, 4).map((q) => q.ticker);

  const onSearch = async (ticker: string) => {
    const q = await fetchQuote(ticker);
    selectQuote(q);
    // Any stock you look up joins your watchlist (newest first), unless it's a default.
    if (!defaultTickers.includes(q.ticker)) {
      setAdded((prev) => [q.ticker, ...prev.filter((t) => t !== q.ticker)].slice(0, MAX_WATCH));
    }
    goTab("sim");
  };

  const removeTicker = (ticker: string) => setAdded((prev) => prev.filter((t) => t !== ticker));
  const watchlist = [
    ...defaultTickers.map((ticker) => ({ ticker, removable: false })),
    ...added.filter((t) => !defaultTickers.includes(t)).map((ticker) => ({ ticker, removable: true })),
  ];

  if (fatal) {
    return (
      <Shell>
        <div className="grid min-h-dvh place-items-center bg-midnight p-8 text-center text-white">
          <div>
            <p className="text-lg font-semibold">Simulator offline</p>
            <p className="mt-2 text-sm text-slate-400">{fatal}</p>
            <button type="button" onClick={() => void boot()} className="mt-5 h-11 rounded-full bg-royal px-6 text-sm font-semibold transition-[color,background-color,border-color] duration-200 hover:bg-royal-dark">
              Try Again
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  const ready = data && meta && quote && market;
  const status: PriceStatus | null = !quote || !market ? null : priceSource === "custom" ? "custom" : quote.is_live ? "live" : "demo";
  const priceSwitch =
    quote && market
      ? priceSource === "custom"
        ? {
            label: `Use ${quote.is_live ? "live" : "demo"} price (${usd(quote.price)})`,
            title: `Start the simulator at ${quote.ticker}’s ${quote.is_live ? "latest" : "sample"} price; strikes scale with it.`,
            onClick: goLive,
          }
        : {
            label: `Back to custom (${usd(customMemo?.spot ?? DEFAULT_CUSTOM_PRICE)})`,
            title: "Return to your own round-number start price and strikes.",
            onClick: goCustom,
          }
      : null;
  const scenariosFor = (after: () => void) =>
    data ? (
      <ScenariosTab
        data={data}
        presets={data.presets}
        current={{ target, days, iv }}
        onApply={(p) => {
          applyPreset(p);
          after();
        }}
        onReset={() => {
          reset();
          after();
        }}
        saved={saved}
        onLoad={(sc) => {
          void loadScenario(sc);
          after();
        }}
        onRemove={removeScenario}
      />
    ) : null;
  const ticket =
    ticketOpen && data && quote && status ? (
      <TradeTicket data={data} ticker={quote.ticker} status={status} saved={ticketSaved} onSave={saveScenario} onClose={() => setTicketOpen(false)} />
    ) : null;
  const hrefFor = (t: Tab) => urlFor({ ticker: quote?.ticker, outlook, tf: timeframe, mode, tab: t });

  const otherTab = !ready ? null : tab === "watch" ? (
    <WatchlistTab
      data={data}
      onPick={(o) => {
        chooseOutlook(o);
        goTab("sim");
      }}
    />
  ) : tab === "scen" ? (
    scenariosFor(() => undefined)
  ) : tab === "pro" ? (
    <ProTab
      data={data}
      quote={quote}
      rate={market.rate}
      onMarket={updateMarket}
      onRefresh={async () => selectQuote(await fetchQuote(quote.ticker, true))}
    />
  ) : null;

  const skipLink = (
    <a
      href="#main"
      className="sr-only z-50 rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
    >
      Skip to Simulator
    </a>
  );

  if (isDesktop) {
    return (
      <>
        {skipLink}
        <DesktopApp
          meta={meta}
          quote={quote}
          data={data}
          tab={tab}
          nav={DESKTOP_NAV}
          outlook={outlook}
          timeframe={timeframe}
          target={target}
          days={days}
          iv={iv}
          chartMode={chartMode}
          simError={simError}
          tabContent={otherTab}
          hrefFor={hrefFor}
          goTab={goTab}
          onSearch={onSearch}
          onOutlook={chooseOutlook}
          mode={mode}
          onMode={chooseMode}
          legs={legs}
          onLegs={setLegs}
          onTimeframe={onTimeframe}
          onTarget={setTarget}
          onDays={setDays}
          onIv={setIv}
          onPreset={applyPreset}
          onReset={reset}
          onSimulate={simulateTrade}
          onChartMode={() => setChartMode((m) => (m === "area" ? "bars" : "area"))}
          status={status}
          onPrice={onPrice}
          priceSwitch={priceSwitch}
          scenariosPanel={scenariosFor}
          watchlist={watchlist}
          onRemoveTicker={removeTicker}
        />
        {ticket}
        <div aria-live="polite" className="pointer-events-none fixed bottom-6 right-6 z-50">
          {toast && <p className="num rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</p>}
        </div>
      </>
    );
  }

  return (
    <Shell>
      {skipLink}
      <Hero
        quote={quote}
        data={data}
        compact={tab !== "sim"}
        title={TITLES[tab]}
        quickPicks={watchlist.map((w) => w.ticker)}
        onSearch={onSearch}
        onTarget={setTarget}
        searchRef={searchRef}
        status={status}
        onPrice={onPrice}
        priceSwitch={priceSwitch}
      />

      <main
        id="main"
        tabIndex={-1}
        className="relative z-10 -mt-6 min-h-[50dvh] rounded-t-[28px] bg-sheet px-5 pt-3"
        style={{ paddingBottom: `calc(${tab === "sim" ? 156 : 88}px + env(safe-area-inset-bottom))` }}
      >
        <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300" />
        {simError && (
          <p role="alert" className="mb-3 rounded-xl bg-coral-soft px-4 py-3 text-sm text-red-700">
            {simError}
          </p>
        )}

        {!ready ? (
          <div className="space-y-4" aria-busy="true" aria-label="Loading simulation">
            {[140, 260, 300].map((h) => (
              <div key={h} className="animate-pulse rounded-2xl bg-white" style={{ height: h }} />
            ))}
          </div>
        ) : tab === "sim" ? (
          <div className="space-y-4">
            <OutlookPills outlooks={meta.outlooks} value={outlook} onChange={chooseOutlook} mode={mode} onMode={chooseMode} />
            <RewardCard data={data} legs={legs} onLegs={setLegs} />
            <ControlCard
              data={data}
              timeframes={meta.timeframes}
              timeframe={timeframe}
              target={target}
              days={days}
              ivShift={iv}
              ivRange={meta.iv_shift_range}
              presets={data.presets}
              onTimeframe={onTimeframe}
              onTarget={setTarget}
              onDays={setDays}
              onIv={setIv}
              onPreset={applyPreset}
              onAllScenarios={() => goTab("scen")}
              onOpenPro={() => goTab("pro")}
            />
            <ForecastCard data={data} ticker={quote.ticker} mode={chartMode} onMode={() => setChartMode((m) => (m === "area" ? "bars" : "area"))} />
          </div>
        ) : (
          otherTab
        )}
      </main>

      {tab === "sim" && ready && (
        <div
          className="fixed left-1/2 z-30 w-full max-w-[440px] -translate-x-1/2 border-t border-slate-100 bg-white px-5 py-3"
          style={{ bottom: "calc(4rem + env(safe-area-inset-bottom))" }}
        >
          <div className="flex gap-3">
            <button
              type="button"
              onClick={reset}
              className="h-12 flex-1 rounded-full border border-slate-200 bg-white text-[15px] font-semibold text-slate-800 shadow-sm transition-[background-color,transform] duration-200 hover:bg-slate-50 active:scale-[0.98]"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={simulateTrade}
              className="h-12 flex-[2] rounded-full bg-royal text-[15px] font-semibold text-white shadow-lg shadow-blue-600/25 transition-[background-color,transform] duration-200 hover:bg-royal-dark active:scale-[0.98]"
            >
              Simulate Trade
            </button>
          </div>
        </div>
      )}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4" style={{ bottom: "calc(4rem + 92px + env(safe-area-inset-bottom))" }}>
        {toast && <p className="num rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</p>}
      </div>

      <BottomNav items={NAV} active={tab} onChange={goTab} hrefFor={hrefFor} />
      {ticket}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top,#0F2342_0%,#04070D_60%)]">
      <div className="relative mx-auto min-h-dvh w-full max-w-[440px] overflow-x-clip bg-sheet font-sans text-ink sm:shadow-2xl sm:shadow-black/60">
        {children}
      </div>
    </div>
  );
}
