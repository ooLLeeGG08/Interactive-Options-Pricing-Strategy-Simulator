import { ChartArea, ChartCandlestick, ChevronRight, Minus, Plus } from "lucide-react";
import { useState } from "react";
import type { Meta, PresetResult, SimResult } from "../api";
import { moodLabel, money, pct, SHORT_OUTLOOK, usd } from "../format";
import { describeGreek, formatGreek, GREEK_KINDS, greekUnit } from "../greeks";
import { stepStrike, strikeGroups, type LegSpec, type Mode } from "../strategy";
import { ForecastChart, WinGauge } from "./charts";
import { Card, CardTitle, InfoTip, ModeToggle, Slider, UnderlineTabs } from "./ui";

export function OutlookPills({
  outlooks,
  value,
  onChange,
  mode,
  onMode,
}: {
  outlooks: Meta["outlooks"];
  value: string;
  onChange: (v: string) => void;
  mode: Mode;
  onMode: (m: Mode) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">Market Outlook</h2>
        <ModeToggle value={mode} onChange={onMode} />
      </div>
    <div role="radiogroup" aria-label="Your hunch" className="no-scrollbar -mx-5 mt-2 flex gap-2 overflow-x-auto px-5 py-1">
      {outlooks.map((o) => {
        const on = o.name === value;
        return (
          <button
            key={o.name}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.name)}
            className={`h-11 shrink-0 rounded-full px-4 text-sm font-medium transition-[color,background-color,border-color] duration-200 ${
              on ? "bg-ink text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-ink"
            }`}
          >
            {SHORT_OUTLOOK[o.name] ?? o.name}
          </button>
        );
      })}
    </div>
    </div>
  );
}

const strikeFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });

/**
 * The strike chip with a quiet −/+ pair around each strike ("Buy − $100C + / Sell − $105C +").
 * Legs that share a strike (a straddle) move together. Buttons disable at the ordering limit.
 */
function StrikeSteppers({ legs, spot, onLegs }: { legs: LegSpec[]; spot: number; onLegs: (legs: LegSpec[]) => void }) {
  const groups = strikeGroups(legs);
  // Read left to right like the old chip: buys before sells for spreads; strike order for the condor.
  const shown = groups.length === 4 ? groups.map((_, g) => g) : groups.map((_, g) => g).sort((a, b) => legs[groups[b].legs[0]].position - legs[groups[a].legs[0]].position);
  const btn =
    "grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate-500 transition-[color,background-color] duration-200 hover:bg-white hover:text-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <span className="flex flex-wrap items-center gap-1" role="group" aria-label="Strikes">
      {shown.map((g, n) => {
        const group = groups[g];
        const members = group.legs.map((i) => legs[i]);
        const action = members.every((l) => l.position > 0) ? "Buy" : members.every((l) => l.position < 0) ? "Sell" : "";
        const types = [...new Set(members.map((l) => (l.type === "call" ? "C" : "P")))].join("+");
        const name = `${action ? `${action.toLowerCase()} ` : ""}${members.map((l) => l.type).join(" and ")} strike`;
        const down = stepStrike(legs, g, -1, spot);
        const up = stepStrike(legs, g, 1, spot);
        return (
          <span key={group.legs.join("-")} className="flex items-center">
            {n > 0 && groups.length < 4 && <span aria-hidden="true" className="px-0.5 text-[12px] text-slate-400">/</span>}
            <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 py-0.5 pl-0.5 pr-0.5 font-mono text-[12px] font-medium tracking-tight text-slate-700" translate="no">
              <button type="button" className={btn} disabled={!down} onClick={() => down && onLegs(down)} aria-label={`Lower ${name}, now ${strikeFmt.format(group.strike)}`}>
                <Minus size={12} aria-hidden="true" />
              </button>
              <span className="num whitespace-nowrap px-0.5">
                {groups.length < 4 && action && <span className={action === "Buy" ? "text-emerald-700" : "text-red-600"}>{action} </span>}
                <span className={groups.length === 4 && action ? (action === "Buy" ? "text-emerald-700" : "text-red-600") : undefined}>
                  {strikeFmt.format(group.strike)}
                  {types}
                </span>
              </span>
              <button type="button" className={btn} disabled={!up} onClick={() => up && onLegs(up)} aria-label={`Raise ${name}, now ${strikeFmt.format(group.strike)}`}>
                <Plus size={12} aria-hidden="true" />
              </button>
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Calm summary: strategy title with an info tip, three plain numbers and the win-rate gauge. */
export function RewardCard({ data, legs, onLegs, wide = false }: { data: SimResult; legs: LegSpec[]; onLegs: (legs: LegSpec[]) => void; wide?: boolean }) {
  const a = data.analysis;
  const debit = a.entry_cost >= 0;
  const stats = [
    { label: "Max Profit", value: money(a.max_profit), tone: "text-ink" },
    { label: "Max Loss", value: money(a.max_loss), tone: "text-red-600" },
    { label: debit ? "Cost to Enter" : "Cash Received", value: usd(Math.abs(a.entry_cost)), tone: "text-ink" },
  ];
  return (
    <Card className={wide ? "shrink-0 px-5 py-4" : ""}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <h2 className="text-[15px] font-semibold text-ink">{data.strategy.name}</h2>
        <InfoTip label={`What is a ${data.strategy.name}?`}>
          {data.strategy.explanation} Win rate is the share of {data.forecast.n_paths.toLocaleString("en-US")} simulated futures that end in profit at expiration.
        </InfoTip>
        {legs.length > 0 && <StrikeSteppers legs={legs} spot={data.inputs.spot} onLegs={onLegs} />}
      </div>
      <div className={`flex items-center justify-between ${wide ? "mt-3 gap-4 xl:gap-8" : "mt-4 gap-4"}`}>
        <dl className={`num grid min-w-0 flex-1 ${wide ? "grid-cols-1 gap-2 xl:grid-cols-3 xl:gap-6" : "grid-cols-1 gap-3"}`}>
          {stats.map((st) => (
            <div key={st.label} className={wide ? "flex items-baseline justify-between gap-3 xl:block" : "flex items-baseline justify-between gap-3"}>
              <dt className="whitespace-nowrap text-sm text-slate-600">{st.label}</dt>
              <dd className={`whitespace-nowrap font-semibold ${st.tone} ${wide ? "text-[15px] xl:mt-1 xl:text-xl" : "text-[15px]"}`}>{st.value}</dd>
            </div>
          ))}
        </dl>
        <WinGauge value={a.win_rate} />
      </div>
    </Card>
  );
}

function ProGreeksToggle({ data, onOpenPro }: { data: SimResult; onOpenPro?: () => void }) {
  const [open, setOpen] = useState(false);
  const w = data.whatif;
  const atExpiry = w.days_left <= 0;
  return (
    <div className="mt-3 border-t border-slate-100 pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="pro-greeks"
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 items-center gap-1.5 text-sm font-medium text-slate-600 transition-[color,background-color,border-color] duration-200 hover:text-ink"
      >
        <ChevronRight size={16} aria-hidden="true" className={`transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
        {open ? "Hide Pro Greeks" : "Show Pro Greeks"}
      </button>
      {open && (
        <div id="pro-greeks" className="pb-1">
          {/* Net position Greeks at the sliders' what-if: target price, days passed, volatility. */}
          <p className="num mb-2 text-[11px] text-slate-500">
            Whole position at {usd(w.price)} · {atExpiry ? "expiration" : `${w.days_left} day${w.days_left === 1 ? "" : "s"} left`} · {w.vol_pct.toFixed(0)}% vol
          </p>
          <dl className="grid grid-cols-2 gap-2">
            {GREEK_KINDS.map((k) => (
              <div key={k} className="min-w-0 rounded-xl bg-slate-50 px-2.5 py-2">
                <dt className="flex items-baseline justify-between gap-1 text-[11px] text-slate-600">
                  <span className="font-semibold capitalize text-slate-700">{k}</span>
                  <span className="truncate">{greekUnit(k)}</span>
                </dt>
                <dd className="num text-sm font-bold text-ink">{formatGreek(k, data.greeks[k])}</dd>
                <dd className="mt-0.5 text-[11px] leading-snug text-slate-600">{describeGreek(k, data.greeks[k], atExpiry)}</dd>
              </div>
            ))}
          </dl>
          {onOpenPro && (
            <button type="button" onClick={onOpenPro} className="mt-2 flex h-10 items-center gap-1 text-xs font-semibold text-royal hover:underline">
              Contracts, inputs and formulas <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface ControlsProps {
  data: SimResult;
  timeframes: Record<string, number>;
  timeframe: string;
  target: number;
  days: number;
  ivShift: number;
  ivRange: [number, number];
  presets: PresetResult[];
  onTimeframe: (t: string) => void;
  onTarget: (v: number) => void;
  onDays: (v: number) => void;
  onIv: (v: number) => void;
  onPreset: (p: PresetResult) => void;
  onAllScenarios: () => void;
  /** Desktop panel: wrap preset chips instead of scrolling, extra content at the bottom. */
  wrapPresets?: boolean;
  className?: string;
  children?: React.ReactNode;
  /** Pinned below the scrolling content (desktop Reset / Simulate Trade). */
  footer?: React.ReactNode;
  /** Opens the full Pro view (contracts, inputs, formulas). */
  onOpenPro?: () => void;
  /** Desktop panel: tighter spacing and smaller preset chips. */
  compact?: boolean;
}

export function ControlCard(p: ControlsProps) {
  const { inputs } = p.data;
  const move = (p.target / inputs.spot - 1) * 100;
  const vol = Math.max(inputs.vol_pct + p.ivShift, 1);
  const expiry = p.timeframes[p.timeframe];
  return (
    <Card className={p.className}>
      <div className={p.footer ? "-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4" : undefined}>
      <CardTitle>What-If Controls</CardTitle>
      <UnderlineTabs
        label="Time until the options expire"
        value={p.timeframe}
        onChange={p.onTimeframe}
        options={Object.keys(p.timeframes).map((k) => ({ value: k, label: k }))}
      />
      <div className={p.compact ? "mt-3 space-y-1" : "mt-4 space-y-2"}>
        <Slider
          label="Target Price ($)"
          value={p.target}
          min={inputs.target_min}
          max={inputs.target_max}
          step="any"
          display={`${usd(p.target)} · ${pct(move)}`}
          valueText={`${usd(p.target)}, ${pct(move)} versus today`}
          onChange={(v) => p.onTarget(Math.round(v * 100) / 100)}
        />
        <Slider
          label="Fast-Forward Time (Days)"
          value={p.days}
          min={0}
          max={expiry}
          step={1}
          display={`${p.days} / ${expiry} d`}
          valueText={`${p.days} of ${expiry} days passed`}
          onChange={p.onDays}
        />
        <Slider
          label="Market Hype / Volatility (%)"
          value={p.ivShift}
          min={p.ivRange[0]}
          max={p.ivRange[1]}
          step={1}
          display={`${p.ivShift > 0 ? "+" : ""}${p.ivShift} pts · ${vol.toFixed(0)}%`}
          valueText={`${moodLabel(p.ivShift)}: volatility ${vol.toFixed(0)} percent`}
          hint="Left: calm, after earnings. Right: panic or big hype."
          onChange={p.onIv}
        />
      </div>
      <div className={p.wrapPresets ? "mt-3 flex flex-wrap gap-2 py-1" : "no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 py-1"} aria-label="Quick scenarios">
        {p.presets.slice(0, 3).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => p.onPreset(s)}
            className={`${p.compact ? "h-9 py-1.5" : "h-11"} shrink-0 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-[color,background-color,border-color] duration-200 hover:border-slate-300 hover:bg-slate-50`}
          >
            {s.label}
          </button>
        ))}
        <button
          type="button"
          onClick={p.onAllScenarios}
          className={`flex ${p.compact ? "h-9" : "h-11"} shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold text-royal transition-[color,background-color,border-color] duration-200 hover:bg-blue-50`}
        >
          All <span className="num">{p.presets.length}</span> <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
      <ProGreeksToggle data={p.data} onOpenPro={p.onOpenPro} />
      {p.children}
      </div>
      {p.footer}
    </Card>
  );
}

export function ForecastCard({ data, ticker, mode, onMode }: { data: SimResult; ticker: string; mode: "area" | "bars"; onMode: () => void }) {
  const f = data.forecast;
  const last = (k: "10" | "50" | "90") => f.bands[k][f.bands[k].length - 1];
  const stats = [
    { label: "Today", value: usd(data.inputs.spot) },
    { label: "Middle", value: usd(last("50")) },
    { label: "Low 1-in-10", value: usd(last("10")) },
    { label: "High 1-in-10", value: usd(last("90")) },
  ];
  return (
    <Card>
      <CardTitle
        aside={
          <button
            type="button"
            onClick={onMode}
            aria-pressed={mode === "bars"}
            aria-label={mode === "area" ? "Show range bars" : "Show smooth area chart"}
            title={mode === "area" ? "Range bars" : "Smooth area"}
            className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-slate-600 transition-[color,background-color,border-color] duration-200 hover:bg-slate-50 hover:text-ink"
          >
            {mode === "area" ? <ChartCandlestick size={18} aria-hidden="true" /> : <ChartArea size={18} aria-hidden="true" />}
          </button>
        }
      >
        Where <span translate="no">{ticker}</span> Could Be by Day <span className="num">{data.inputs.expiry_days}</span>
      </CardTitle>
      <ForecastChart
        days={f.days}
        bands={f.bands}
        bars={f.bars}
        mode={mode}
        breakevens={data.analysis.breakevens}
        spot={data.inputs.spot}
        expiryDays={data.inputs.expiry_days}
        whatIf={{ day: data.whatif.days_passed, price: data.whatif.price }}
      />
      <p className="mt-1 text-[11px] text-slate-600">
        {mode === "area"
          ? "Line: middle outcome. Darker band: middle 50% of simulations, lighter band: 80%."
          : "Bars: middle 50% of simulations, thin lines: 80%. Green: middle outcome is in your profit zone at expiration."}{" "}
        Blue dot: your what-if.
      </p>
      <dl className="mt-3 grid grid-cols-4 gap-2 border-t border-slate-100 pt-3">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0">
            <dt className="truncate text-[11px] text-slate-600">{s.label}</dt>
            <dd className="num truncate text-[13px] font-semibold text-ink">{s.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
