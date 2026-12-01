import { BookmarkPlus, Check } from "lucide-react";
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
  custom: "your custom price",
};

/** Clean trade summary: the setup, what happens at your what-if, break-even, and a save button. */
export function TradeTicket({ data, ticker, status, saved, onSave, onClose }: TicketProps) {
  const a = data.analysis;
  const w = data.whatif;
  const i = data.inputs;
  const debit = a.entry_cost >= 0;
  const up = w.pnl > 0.005;
  const down = w.pnl < -0.005;
  const when = whenLabel(w.days_passed, i.expiry_days);
  const hype = i.iv_shift === 0 ? "" : ` with ${moodLabel(i.iv_shift).toLowerCase()} markets (${i.iv_shift > 0 ? "+" : ""}${i.iv_shift} pts IV)`;

  return (
    <Modal
      title="Your Trade"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-12 flex-1 rounded-full border border-slate-200 bg-white text-[15px] font-semibold text-slate-800 transition-[background-color,transform] duration-200 hover:bg-slate-50 active:scale-[0.98]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saved}
            className="flex h-12 flex-[1.6] items-center justify-center gap-2 rounded-full bg-royal text-[15px] font-semibold text-white shadow-lg shadow-blue-600/25 transition-[background-color,transform] duration-200 hover:bg-royal-dark active:scale-[0.98] disabled:bg-emerald-600 disabled:shadow-none"
          >
            {saved ? <Check size={17} aria-hidden="true" /> : <BookmarkPlus size={17} aria-hidden="true" />}
            {saved ? "Saved" : "Save to Saved Scenarios"}
          </button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        <span className="font-semibold text-ink">{data.strategy.name}</span> on{" "}
        <span className="font-semibold text-ink" translate="no">
          {ticker}
        </span>
        , expiring in <span className="num">{i.expiry_days}</span> days. Based on the {STATUS_TEXT[status]} of <span className="num">{usd(i.spot)}</span>.
      </p>

      <ul className="num mt-4 divide-y divide-slate-100 rounded-2xl bg-white px-4 shadow-sm ring-1 ring-slate-100">
        {data.strategy.legs.map((l, idx) => (
          <li key={idx} className="flex items-center justify-between gap-3 py-3 text-sm">
            <span className="text-ink">
              <span className={`font-semibold ${l.action === "Buy" ? "text-emerald-700" : "text-red-600"}`}>{l.action}</span> {l.quantity} {usd(l.strike)}{" "}
              {l.type === "call" ? "Call" : "Put"}
            </span>
            <span className="text-slate-600">{usd(l.entry_price)} / share</span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 py-3 text-sm font-semibold text-ink">
          <span>{debit ? "Cost to Enter" : "Cash Received"}</span>
          <span>{usd(Math.abs(a.entry_cost))}</span>
        </li>
      </ul>

      <div className="mt-4 rounded-2xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-100">
        <p className="text-sm text-slate-600">
          If <span translate="no">{ticker}</span> is <span className="num font-semibold text-ink">{usd(w.price)}</span> {when}
          {hype}
        </p>
        <p className={`num mt-1 text-3xl font-bold tracking-tight ${up ? "text-emerald-700" : down ? "text-red-600" : "text-ink"}`}>
          {usd(w.pnl, { signed: true })}
        </p>
        {w.pnl_pct !== null && <p className="num text-sm text-slate-600">{pct(w.pnl_pct)} of the money at risk</p>}
      </div>

      <dl className="num mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-100">
          <dt className="text-xs text-slate-600">Break-Even</dt>
          <dd className="mt-0.5 font-semibold text-ink">{a.breakevens.length ? a.breakevens.map((b) => usd(b)).join(" / ") : "None"}</dd>
        </div>
        <div className="rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-100">
          <dt className="text-xs text-slate-600">Win Rate</dt>
          <dd className="mt-0.5 font-semibold text-ink">{a.win_rate.toFixed(0)}%</dd>
        </div>
      </dl>
      <p className="mt-3 text-center text-[11px] text-slate-500">A simulation, not an order. Nothing is sent to a broker.</p>
    </Modal>
  );
}
