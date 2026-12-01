import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Anchor,
  ArrowDownRight,
  ArrowLeftRight,
  ChevronRight,
  Hourglass,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { PresetResult, Quote, SavedScenario, SimResult } from "../api";
import { moodLabel, money, pct, SHORT_OUTLOOK, usd } from "../format";
import { Sparkline } from "./charts";
import { Card, CardTitle } from "./ui";

export const OUTLOOK_ICON: Record<string, { icon: LucideIcon; tint: string }> = {
  "Steady Rise": { icon: TrendingUp, tint: "bg-emerald-100 text-emerald-600" },
  "Big Move Either Way": { icon: ArrowLeftRight, tint: "bg-amber-100 text-amber-600" },
  "Stay in a Calm Range": { icon: Anchor, tint: "bg-sky-100 text-sky-600" },
  "Crash Protection": { icon: ShieldCheck, tint: "bg-rose-100 text-rose-600" },
};

const PRESET_ICON: Record<string, LucideIcon> = {
  earnings_drop: TrendingDown,
  slow_grind: TrendingUp,
  vol_spike: Activity,
  big_rally: Rocket,
  slow_bleed: ArrowDownRight,
  nothing_happens: Hourglass,
};

function whatIfLine(data: SimResult) {
  const w = data.whatif;
  return `${usd(w.price)} · ${w.days_passed === 0 ? "today" : `day ${w.days_passed}`} · ${moodLabel(data.inputs.iv_shift)} hype`;
}

function PnlCell({ pnl, pctValue }: { pnl: number; pctValue: number | null }) {
  const color = pnl > 0.005 ? "text-emerald-700" : pnl < -0.005 ? "text-red-600" : "text-slate-600";
  return (
    <div className="shrink-0 text-right">
      <p className="num text-[15px] font-semibold text-ink">{usd(pnl, { signed: true })}</p>
      {pctValue !== null && (
        <p className={`num text-xs font-medium ${color}`}>
          <span aria-hidden="true">{pnl > 0.005 ? "▲ " : pnl < -0.005 ? "▼ " : ""}</span>
          {pct(pctValue)}
        </p>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- watchlist */

export function WatchlistTab({ data, onPick }: { data: SimResult; onPick: (outlook: string) => void }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Each strategy at your what-if: <span className="num font-medium text-ink">{whatIfLine(data)}</span>. Lines show profit at expiration as the price moves ±20%.
      </p>
      <Card className="p-2">
        <ul className="divide-y divide-slate-100">
          {data.comparison.map((c) => {
            const { icon: Icon, tint } = OUTLOOK_ICON[c.outlook] ?? { icon: TrendingUp, tint: "bg-slate-100 text-slate-600" };
            const active = c.outlook === data.strategy.outlook;
            return (
              <li key={c.outlook}>
                <button
                  type="button"
                  onClick={() => onPick(c.outlook)}
                  aria-current={active ? "true" : undefined}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-3 text-left transition-[color,background-color,border-color] duration-200 hover:bg-slate-50 ${active ? "bg-slate-50" : ""}`}
                >
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${tint}`}>
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold leading-tight text-ink">{SHORT_OUTLOOK[c.outlook] ?? c.outlook}</span>
                    <span className="mt-0.5 block truncate text-xs text-slate-600">
                      <span className="num">{Math.round(c.win_rate)}%</span> win rate
                    </span>
                  </span>
                  <Sparkline values={c.spark} positive={c.whatif_pnl >= 0} />
                  <PnlCell pnl={c.whatif_pnl} pctValue={c.whatif_pct} />
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card>
        <CardTitle>At a Glance</CardTitle>
        <div className="-mx-1 overflow-x-auto">
          <table className="num w-full text-left text-xs">
            <thead className="text-slate-600">
              <tr>
                <th className="px-1 py-1.5 font-medium">Strategy</th>
                <th className="px-1 py-1.5 text-right font-medium">Cost</th>
                <th className="px-1 py-1.5 text-right font-medium">Profit cap</th>
                <th className="px-1 py-1.5 text-right font-medium">Max loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-ink">
              {data.comparison.map((c) => (
                <tr key={c.outlook}>
                  <td className="px-1 py-2 font-medium">{SHORT_OUTLOOK[c.outlook] ?? c.outlook}</td>
                  <td className="px-1 py-2 text-right">{c.entry_cost >= 0 ? usd(c.entry_cost, { decimals: 0 }) : `${usd(-c.entry_cost, { decimals: 0 })} in`}</td>
                  <td className="px-1 py-2 text-right">{money(c.max_profit, 0)}</td>
                  <td className="px-1 py-2 text-right text-red-600">{money(c.max_loss, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-600">“in” = cash you collect up front.</p>
      </Card>
    </div>
  );
}

/* --------------------------------------------------------------- scenarios */

export function ScenariosTab({
  data,
  presets,
  current,
  onApply,
  onReset,
  saved = [],
  onLoad,
  onRemove,
}: {
  data: SimResult;
  presets: PresetResult[];
  current: { target: number; days: number; iv: number };
  onApply: (p: PresetResult) => void;
  onReset: () => void;
  saved?: SavedScenario[];
  onLoad?: (s: SavedScenario) => void;
  onRemove?: (id: string) => void;
}) {
  return (
    <div className="space-y-4">
      {onLoad && onRemove && <SavedScenarios saved={saved} onLoad={onLoad} onRemove={onRemove} />}
      <p className="text-sm text-slate-600">
        One tap sets price, time and hype together. Results are for your <span className="font-medium text-ink">{data.strategy.name}</span>.
      </p>
      <Card className="p-2">
        <ul className="divide-y divide-slate-100">
          {presets.map((p) => {
            const Icon = PRESET_ICON[p.id] ?? Activity;
            const active = Math.abs(p.target - current.target) < 0.01 && p.days_passed === current.days && p.iv_shift === current.iv;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onApply(p)}
                  aria-current={active ? "true" : undefined}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left transition-[color,background-color,border-color] duration-200 hover:bg-slate-50 ${active ? "bg-blue-50/70" : ""}`}
                >
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${active ? "bg-royal text-white" : "bg-slate-100 text-slate-600"}`}>
                    <Icon size={19} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-ink">{p.label}</span>
                    <span className="block text-xs text-slate-600">{p.description}</span>
                  </span>
                  <PnlCell pnl={p.pnl} pctValue={p.pnl_pct} />
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={onReset} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left transition-[color,background-color,border-color] duration-200 hover:bg-slate-50">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                <RotateCcw size={19} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-ink">Back to Today</span>
                <span className="block text-xs text-slate-600">Today’s price, no time passed, normal hype</span>
              </span>
              <ChevronRight size={18} className="text-slate-500" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </Card>
    </div>
  );
}

function SavedScenarios({ saved, onLoad, onRemove }: { saved: SavedScenario[]; onLoad: (s: SavedScenario) => void; onRemove: (id: string) => void }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(null), 3000);
    return () => clearTimeout(t);
  }, [confirm]);

  return (
    <Card className="p-2">
      <div className="px-2 pb-1 pt-2">
        <CardTitle aside={saved.length ? <span className="num text-xs text-slate-600">{saved.length} saved</span> : undefined}>Saved Scenarios</CardTitle>
      </div>
      {saved.length === 0 ? (
        <p className="px-2 pb-3 text-sm text-slate-600">Tap Simulate Trade, then Save to Scenarios. Saved setups appear here so you can compare them side by side.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {saved.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onLoad(s)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-3 text-left transition-[color,background-color,border-color] duration-200 hover:bg-slate-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink">
                    <span translate="no">{s.ticker}</span> · {SHORT_OUTLOOK[s.outlook] ?? s.outlook}
                  </span>
                  <span className="num block truncate text-xs text-slate-600">
                    {usd(s.target)} · day {s.days} · {s.iv > 0 ? "+" : ""}
                    {s.iv} pts IV · {s.timeframe} · win {Math.round(s.winRate)}%
                  </span>
                </span>
                <PnlCell pnl={s.pnl} pctValue={s.pnlPct} />
              </button>
              <button
                type="button"
                onClick={() => (confirm === s.id ? onRemove(s.id) : setConfirm(s.id))}
                aria-label={confirm === s.id ? `Confirm removing ${s.ticker} ${s.outlook}` : `Remove ${s.ticker} ${s.outlook}`}
                className={`grid h-11 shrink-0 place-items-center rounded-full text-xs font-semibold transition-[color,background-color,border-color] duration-200 ${
                  confirm === s.id ? "w-20 bg-red-600 text-white" : "w-11 text-slate-500 hover:bg-red-50 hover:text-red-600"
                }`}
              >
                {confirm === s.id ? "Remove" : <Trash2 size={17} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- pro greeks */

interface ProProps {
  data: SimResult;
  quote: Quote;
  rate: number;
  onMarket: (m: { spot: number; vol: number; rate: number }) => void;
  onRefresh: () => Promise<void>;
}

export function ProTab({ data, quote, rate, onMarket, onRefresh }: ProProps) {
  const g = data.greeks;
  const greekCards = [
    {
      name: "Delta",
      value: g.delta.toFixed(1),
      text: `Acts like owning ${Math.abs(g.delta) < 10 ? g.delta.toFixed(1) : Math.round(g.delta)} shares: a $1 rise ${g.delta >= 0 ? "adds" : "costs"} about ${usd(Math.abs(g.delta))}.`,
    },
    {
      name: "Theta",
      value: `${usd(g.theta, { signed: true })}/day`,
      text: `Each day that passes ${g.theta >= 0 ? "adds" : "takes"} about ${usd(Math.abs(g.theta))}, all else equal.`,
    },
    {
      name: "Vega",
      value: `${usd(g.vega, { signed: true })}`,
      text: `If hype (implied volatility) rises 1 point, the trade ${g.vega >= 0 ? "gains" : "loses"} about ${usd(Math.abs(g.vega))}.`,
    },
    {
      name: "Gamma",
      value: g.gamma.toFixed(2),
      text: `Each $1 move up changes your share-equivalent exposure by ${g.gamma >= 0 ? "+" : ""}${g.gamma.toFixed(2)}.`,
    },
  ];
  return (
    <div className="space-y-4">
      <MarketInputs quote={quote} spot={data.inputs.spot} vol={data.inputs.vol_pct} rate={rate} onMarket={onMarket} onRefresh={onRefresh} />

      <Card>
        <CardTitle>Option Contracts</CardTitle>
        <p className="-mt-1 mb-3 text-sm text-slate-600">
          {data.strategy.name}: {data.strategy.explanation}
        </p>
        <ul className="space-y-2">
          {data.strategy.legs.map((l, i) => (
            <li key={i} className="rounded-xl bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink">
                  <span className={l.action === "Buy" ? "text-emerald-700" : "text-red-600"}>{l.action}</span> {l.quantity} {l.type === "call" ? "Call" : "Put"}{" "}
                  <span className="num">{usd(l.strike)}</span>
                </p>
                <p className={`num text-sm font-semibold ${l.whatif_pnl > 0.005 ? "text-emerald-700" : l.whatif_pnl < -0.005 ? "text-red-600" : "text-slate-600"}`}>
                  {usd(l.whatif_pnl, { signed: true })}
                </p>
              </div>
              <dl className="num mt-2 grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <dt className="text-slate-600">Premium/share</dt>
                  <dd className="font-medium text-ink">{usd(l.entry_price)}</dd>
                </div>
                <div>
                  <dt className="text-slate-600">{l.entry_cash >= 0 ? "Paid" : "Collected"}</dt>
                  <dd className="font-medium text-ink">{usd(Math.abs(l.entry_cash))}</dd>
                </div>
                <div>
                  <dt className="text-slate-600">What-if value</dt>
                  <dd className="font-medium text-ink">{usd(l.whatif_value)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardTitle>Net Greeks at Your What-If</CardTitle>
        <p className="num -mt-1 mb-3 text-xs text-slate-600">
          {whatIfLine(data)} · {data.whatif.vol_pct.toFixed(1)}% IV · dollars for the whole position
        </p>
        <div className="grid grid-cols-2 gap-2">
          {greekCards.map((c) => (
            <div key={c.name} className="rounded-xl bg-slate-50 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-600">{c.name}</p>
              <p className="num mt-0.5 text-lg font-bold text-ink">{c.value}</p>
              <p className="mt-1 text-xs leading-snug text-slate-600">{c.text}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardTitle>Models Used</CardTitle>
        <div className="space-y-2 overflow-x-auto rounded-xl bg-ink p-3 font-mono text-[12px] leading-relaxed text-slate-200">
          <p>C = S·N(d₁) − K·e^(−rT)·N(d₂)</p>
          <p>P = K·e^(−rT)·N(−d₂) − S·N(−d₁)</p>
          <p>d₁ = [ln(S/K) + (r + σ²/2)·T] / (σ·√T), d₂ = d₁ − σ·√T</p>
          <p>S(t+Δt) = S(t)·exp[(r − σ²/2)·Δt + σ·√Δt·Z]</p>
        </div>
        <p className="num mt-3 text-xs leading-relaxed text-slate-600">
          European-style options, no dividends, fees or early assignment. Risk-free rate {rate.toFixed(2)}%. Monte Carlo:{" "}
          {data.forecast.n_paths.toLocaleString("en-US")} paths, seed {data.inputs.seed}. Educational simulator, not financial advice.
        </p>
      </Card>
    </div>
  );
}

function MarketInputs({ quote, spot, vol, rate, onMarket, onRefresh }: Omit<ProProps, "data"> & { spot: number; vol: number }) {
  const [form, setForm] = useState({ spot: String(spot), vol: String(vol), rate: String(rate) });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<"spot" | "vol" | "rate" | null>(null);
  useEffect(() => setForm({ spot: String(spot), vol: String(vol), rate: String(rate) }), [spot, vol, rate]);

  const fields = [
    { key: "spot" as const, label: "Stock price ($)", min: 0.5, max: 100000 },
    { key: "vol" as const, label: "Volatility (%)", min: 1, max: 300 },
    { key: "rate" as const, label: "Interest rate (%)", min: 0, max: 20 },
  ];

  function apply(e: React.FormEvent) {
    e.preventDefault();
    const parse = (s: string) => Number(s.trim().replace(",", "."));
    const vals = { spot: parse(form.spot), vol: parse(form.vol), rate: parse(form.rate) };
    for (const f of fields) {
      const v = vals[f.key];
      if (!Number.isFinite(v) || v < f.min || v > f.max) {
        setError(`${f.label} must be between ${f.min} and ${f.max.toLocaleString("en-US")}. Enter a number in that range.`);
        setInvalid(f.key);
        (e.currentTarget as HTMLFormElement).elements.namedItem(f.key) instanceof HTMLInputElement &&
          ((e.currentTarget as HTMLFormElement).elements.namedItem(f.key) as HTMLInputElement).focus();
        return;
      }
    }
    setError("");
    setInvalid(null);
    onMarket(vals);
  }

  return (
    <Card>
      <CardTitle
        aside={
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onRefresh();
              } finally {
                setBusy(false);
              }
            }}
            className="flex h-11 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-royal transition-[color,background-color,border-color] duration-200 hover:bg-blue-50 disabled:opacity-60"
          >
            <RefreshCw size={14} aria-hidden="true" className={busy ? "animate-spin" : ""} />
            {busy ? "Refreshing…" : "Refresh Quote"}
          </button>
        }
      >
        Market Inputs
      </CardTitle>
      <p className="-mt-1 mb-3 text-xs text-slate-600">{quote.note}</p>
      <form onSubmit={apply} noValidate>
        <div className="grid grid-cols-3 gap-2">
          {fields.map((f) => (
            <label key={f.key} className="min-w-0 text-[11px] font-medium text-slate-600">
              {f.label}
              <input
                name={f.key}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={form[f.key]}
                aria-invalid={invalid === f.key ? true : undefined}
                aria-describedby={invalid === f.key ? "market-error" : undefined}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                className="num mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-ink"
              />
            </label>
          ))}
        </div>
        <p id="market-error" role="alert" className={`mt-2 text-xs text-red-600 ${error ? "" : "hidden"}`}>
          {error}
        </p>
        <button type="submit" className="mt-3 h-11 w-full rounded-full bg-slate-100 text-sm font-semibold text-ink transition-[color,background-color,border-color] duration-200 hover:bg-slate-200">
          Apply Inputs
        </button>
      </form>
    </Card>
  );
}
