import { BookmarkPlus, Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import type { PriceStatus, SimResult } from "../api";
import { moodLabel, pct, usd, whenLabel } from "../format";
import { Modal } from "./ui";

interface TicketProps {
  data: SimResult;
  ticker: string;
  status: PriceStatus;
  saved: boolean;
  onSave: () => void;
  onClose: () => void;
}

const STATUS_TEXT: Record<PriceStatus, string> = {
  live: "live price",
  demo: "demo price",
  custom: "your price",
};

const toneOf = (x: number) => (x > 0.005 ? "text-emerald-700" : x < -0.005 ? "text-red-600" : "text-ink");

/** Compact trade summary: setup, what-if result, an optional calculation receipt, save. */
export function TradeTicket({ data, ticker, status, saved, onSave, onClose }: TicketProps) {
  const [showCalc, setShowCalc] = useState(false);
  const calcId = useId();
  const a = data.analysis;
  const w = data.whatif;
  const i = data.inputs;
  const debit = a.entry_cost >= 0;
  const when = whenLabel(w.days_passed, i.expiry_days);
  const hype = i.iv_shift === 0 ? "" : ` with ${moodLabel(i.iv_shift).toLowerCase()} markets (${i.iv_shift > 0 ? "+" : ""}${i.iv_shift} pts IV)`;

  // Accounting: Net P&L = initial cash flow (−debit / +credit) + current liquidation value of all legs.
  const initialCash = -a.entry_cost;
  const atExpiry = w.days_left <= 0;
  const multi = data.strategy.legs.length > 1;

  return (
    <Modal
      title="Your Trade"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-11 flex-1 rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-800 transition-[background-color,transform] duration-200 hover:bg-slate-50 active:scale-[0.98]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saved}
            className="flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-royal text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition-[background-color,transform] duration-200 hover:bg-royal-dark active:scale-[0.98] disabled:bg-emerald-600 disabled:shadow-none"
          >
            {saved ? <Check size={16} aria-hidden="true" /> : <BookmarkPlus size={16} aria-hidden="true" className="max-[359px]:hidden" />}
            {saved ? "Saved" : "Save Scenario"}
          </button>
        </>
      }
    >
      <p className="text-xs text-slate-600">
        <span className="font-semibold text-ink">{data.strategy.name}</span> on{" "}
        <span className="font-semibold text-ink" translate="no">
          {ticker}
        </span>{" "}
        · <span className="num">{i.expiry_days}</span> days · {STATUS_TEXT[status]} <span className="num">{usd(i.spot)}</span>
      </p>

      <ul className="num divide-y divide-slate-200/70 rounded-2xl bg-slate-50 px-3.5 text-sm">
        {data.strategy.legs.map((l, idx) => (
          <li key={idx} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-ink">
              <span className={`font-semibold ${l.action === "Buy" ? "text-emerald-700" : "text-red-600"}`}>{l.action}</span> {l.quantity} {usd(l.strike)}{" "}
              {l.type === "call" ? "Call" : "Put"}
            </span>
            <span className="shrink-0 text-xs text-slate-600">{usd(l.entry_price)}/sh</span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 py-2 font-semibold text-ink">
          <span>{debit ? "Cost to Enter" : "Cash Received"}</span>
          <span>{usd(Math.abs(a.entry_cost))}</span>
        </li>
      </ul>

      <div className="rounded-2xl bg-slate-50 px-4 py-3 text-center">
        <p className="text-xs text-slate-600">
          If <span translate="no">{ticker}</span> is <span className="num font-semibold text-ink">{usd(w.price)}</span> {when}
          {hype}
        </p>
        <p className={`num mt-0.5 text-[28px] font-bold leading-tight tracking-tight ${toneOf(w.pnl)}`}>{usd(w.pnl, { signed: true })}</p>
        {w.pnl_pct !== null && <p className="num text-xs text-slate-600">{pct(w.pnl_pct)} of the money at risk</p>}
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowCalc((v) => !v)}
          aria-expanded={showCalc}
          aria-controls={calcId}
          className="flex h-8 items-center gap-1 text-xs font-medium text-slate-500 transition-[color,background-color,border-color] duration-200 hover:text-slate-800"
        >
          How is this calculated?
          <ChevronDown size={14} aria-hidden="true" className={`transition-transform duration-200 ${showCalc ? "rotate-180" : ""}`} />
        </button>
        <div
          id={calcId}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ${showCalc ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
          inert={!showCalc}
        >
          <div className="overflow-hidden">
            <dl className="num mt-1 space-y-2.5 rounded-2xl border border-slate-200 px-3.5 py-3 text-sm">
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-700">Contract Value at Target</dt>
                  <dd className="font-semibold text-ink">{usd(w.value, { signed: true })}</dd>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                  Option value × 100 shares per contract
                  {atExpiry
                    ? " (intrinsic value at expiration)."
                    : ` with ${w.days_left} day${w.days_left === 1 ? "" : "s"} left at ${w.vol_pct.toFixed(1)}% IV (intrinsic + remaining time value).`}
                  {multi && " Longs add, shorts subtract:"}
                </p>
                {/* One row per leg, straight from the legs array; a single leg needs no itemised list. */}
                {multi && (
                  <ul className="mt-1 space-y-0.5 text-[11px] text-slate-600">
                    {data.strategy.legs.map((l, idx) => (
                      <li key={idx} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0">
                          {l.action} {l.quantity} {usd(l.strike)} {l.type === "call" ? "Call" : "Put"}
                        </span>
                        <span className="shrink-0">{usd(l.whatif_value, { signed: true })}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-700">{debit ? "Minus Cost to Enter" : "Plus Credit Received"}</dt>
                  <dd className="font-semibold text-ink">{usd(initialCash, { signed: true })}</dd>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                  {multi ? `Premiums ${debit ? "paid" : "collected"}` : `Premium ${debit ? "paid" : "collected"}`} × 100 (1 contract = 100 shares).
                </p>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-slate-200 pt-2.5">
                <dt className="font-semibold text-ink">Net Simulated P&amp;L</dt>
                <dd className={`font-bold ${toneOf(w.pnl)}`}>{usd(w.pnl, { signed: true })}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      <dl className="num grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-slate-50 px-3 py-2">
          <dt className="text-[11px] text-slate-600">Break-Even</dt>
          <dd className="font-semibold text-ink">
            {a.breakevens.length
              ? a.breakevens.map((b) => (
                  <span key={b} className="block">
                    {usd(b)}
                  </span>
                ))
              : "None"}
          </dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2">
          <dt className="text-[11px] text-slate-600">Win Rate</dt>
          <dd className="font-semibold text-ink">{a.win_rate.toFixed(0)}%</dd>
        </div>
      </dl>
    </Modal>
  );
}
