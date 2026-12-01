import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RangeBar } from "../api";
import { usd } from "../format";

/* ------------------------------------------------------------------ utils */

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) =>
  d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);

function linePath(xs: number[], ys: number[], sx: (v: number) => number, sy: (v: number) => number): string {
  let d = "";
  for (let i = 0; i < xs.length; i++) d += `${i ? "L" : "M"}${sx(xs[i]).toFixed(1)},${sy(ys[i]).toFixed(1)}`;
  return d;
}

function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo;
  if (span <= 0) return [lo];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

/* ------------------------------------------------------ dark payoff chart */

interface PayoffProps {
  x: number[];
  today: number[];
  expiry: number[];
  spot: number;
  target: number;
  pnl: number;
  breakevens: number[];
  targetMin: number;
  targetMax: number;
  dayLabel: string;
  onTarget: (price: number) => void;
  height?: number;
  /** Show a crosshair tooltip while a mouse hovers the chart. */
  hoverTooltip?: boolean;
}

export function PayoffChart(p: PayoffProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const uid = useId().replace(/:/g, "");
  const H = p.height ?? 176;
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 4, r: 4, t: 14, b: 22 };
  const dragging = useRef(false);

  const yAll = [...p.today, ...p.expiry, 0];
  let yMin = Math.min(...yAll);
  let yMax = Math.max(...yAll);
  const ySpan = yMax - yMin || 1;
  yMin -= ySpan * 0.12;
  yMax += ySpan * 0.12;
  const x0 = p.x[0];
  const x1 = p.x[p.x.length - 1];
  const sx = scale(x0, x1, pad.l, width - pad.r);
  const sy = scale(yMin, yMax, H - pad.b, pad.t);

  const setFromPointer = useCallback(
    (clientX: number, el: Element) => {
      const rect = el.getBoundingClientRect();
      const frac = (clientX - rect.left - pad.l) / Math.max(rect.width - pad.l - pad.r, 1);
      const price = x0 + frac * (x1 - x0);
      p.onTarget(Math.round(Math.min(Math.max(price, p.targetMin), p.targetMax) * 100) / 100);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [x0, x1, p.targetMin, p.targetMax, p.onTarget],
  );

  const todayPath = width ? linePath(p.x, p.today, sx, sy) : "";
  const areaPath = width ? `${todayPath}L${sx(x1).toFixed(1)},${sy(yMin)}L${sx(x0).toFixed(1)},${sy(yMin)}Z` : "";
  const tx = sx(p.target);
  const ty = sy(p.pnl);
  const positive = p.pnl >= 0;

  const nearestIndex = (clientX: number, el: Element) => {
    const rect = el.getBoundingClientRect();
    const price = x0 + ((clientX - rect.left - pad.l) / Math.max(rect.width - pad.l - pad.r, 1)) * (x1 - x0);
    let best = 0;
    for (let i = 1; i < p.x.length; i++) if (Math.abs(p.x[i] - price) < Math.abs(p.x[best] - price)) best = i;
    return best;
  };
  const hx = hover === null ? 0 : sx(p.x[hover]);

  return (
    <div ref={wrapRef} className="relative w-full select-none" style={{ height: H }}>
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={`Profit and loss chart. At ${usd(p.target)} on ${p.dayLabel} the trade shows ${usd(p.pnl, { signed: true })}. Drag to change the what-if price.`}
          className="cursor-ew-resize overflow-visible"
          style={{ touchAction: "pan-y" }}
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            setFromPointer(e.clientX, e.currentTarget);
          }}
          onPointerMove={(e) => {
            if (dragging.current) setFromPointer(e.clientX, e.currentTarget);
            if (p.hoverTooltip && e.pointerType === "mouse") setHover(nearestIndex(e.clientX, e.currentTarget));
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <defs>
            <linearGradient id={`fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
            </linearGradient>
            <filter id={`glow-${uid}`} x="-20%" y="-50%" width="140%" height="200%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
          </defs>

          {/* zero line */}
          <line x1={pad.l} x2={width - pad.r} y1={sy(0)} y2={sy(0)} stroke="white" strokeOpacity="0.14" strokeDasharray="3 4" />
          <text x={width - pad.r} y={sy(0) - 5} textAnchor="end" className="fill-slate-400 text-[10px]">$0</text>

          {/* break-evens */}
          {p.breakevens.map((be) => (
            <line key={be} x1={sx(be)} x2={sx(be)} y1={pad.t} y2={H - pad.b} stroke="#2DD4BF" strokeOpacity="0.35" strokeDasharray="2 4" />
          ))}

          <path d={areaPath} fill={`url(#fill-${uid})`} />
          <path d={linePath(p.x, p.expiry, sx, sy)} fill="none" stroke="#94A3B8" strokeOpacity="0.75" strokeWidth="1.5" strokeDasharray="2 4" strokeLinecap="round" />
          <path d={todayPath} fill="none" stroke="#38BDF8" strokeWidth="6" strokeOpacity="0.45" filter={`url(#glow-${uid})`} />
          <path d={todayPath} fill="none" stroke="#38BDF8" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" />

          {/* what-if marker */}
          <line x1={tx} x2={tx} y1={pad.t} y2={H - pad.b} stroke="white" strokeOpacity="0.18" />
          <circle cx={tx} cy={ty} r="9" fill={positive ? "#2DD4BF" : "#F87171"} opacity="0.35" className="origin-center animate-halo motion-reduce:hidden" style={{ transformBox: "fill-box" }} />
          <circle cx={tx} cy={ty} r="10" fill={positive ? "#2DD4BF" : "#F87171"} opacity="0.18" />
          <circle cx={tx} cy={ty} r="5" fill="white" stroke={positive ? "#2DD4BF" : "#F87171"} strokeWidth="2.5" />

          {/* x axis */}
          {[
            { v: x0, label: usd(x0, { decimals: 0 }), anchor: "start" as const },
            { v: p.spot, label: "Today", anchor: "middle" as const },
            { v: x1, label: usd(x1, { decimals: 0 }), anchor: "end" as const },
          ].map((t) => (
            <text key={t.label} x={sx(t.v)} y={H - 5} textAnchor={t.anchor} className="num fill-slate-400 text-[10px]">
              {t.label}
            </text>
          ))}
          <line x1={sx(p.spot)} x2={sx(p.spot)} y1={H - pad.b} y2={H - pad.b + 4} stroke="#94A3B8" />

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={hx} x2={hx} y1={pad.t} y2={H - pad.b} stroke="white" strokeOpacity="0.45" strokeDasharray="3 3" />
              <circle cx={hx} cy={sy(p.today[hover])} r="4" fill="#38BDF8" stroke="white" strokeWidth="1.5" />
              <circle cx={hx} cy={sy(p.expiry[hover])} r="3" fill="#94A3B8" />
            </g>
          )}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div
          aria-hidden="true"
          className="num pointer-events-none absolute top-2 z-10 w-44 rounded-xl border border-white/10 bg-midnight/90 px-3 py-2 text-xs shadow-lg backdrop-blur"
          style={{ left: Math.min(Math.max(hx + 12, 0), width - 188) }}
        >
          <p className="font-semibold text-white">Stock at {usd(p.x[hover])}</p>
          <p className="mt-1 flex justify-between text-slate-300">
            <span>{p.dayLabel === "today" ? "Today" : p.dayLabel[0].toUpperCase() + p.dayLabel.slice(1)}</span>
            <span className={p.today[hover] >= 0 ? "text-emerald-300" : "text-red-300"}>{usd(p.today[hover], { signed: true })}</span>
          </p>
          <p className="flex justify-between text-slate-300">
            <span>At expiration</span>
            <span className={p.expiry[hover] >= 0 ? "text-emerald-300" : "text-red-300"}>{usd(p.expiry[hover], { signed: true })}</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">Click to set what-if price</p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------- light forecast chart */

interface ForecastProps {
  days: number[];
  bands: Record<"10" | "25" | "50" | "75" | "90", number[]>;
  bars: RangeBar[];
  mode: "area" | "bars";
  breakevens: number[];
  spot: number;
  expiryDays: number;
  whatIf: { day: number; price: number };
  theme?: "light" | "dark";
  height?: number;
}

const FORECAST_THEME = {
  light: { band: "#10B981", grid: "#E2E8F0", tick: "fill-slate-500", be: "#F59E0B", beText: "fill-amber-600", halo: "white", dot: "#2563EB", dotRing: "white" },
  dark: { band: "#38BDF8", grid: "rgba(255,255,255,0.08)", tick: "fill-slate-400", be: "#2DD4BF", beText: "fill-teal-300", halo: "#0B1A31", dot: "white", dotRing: "#38BDF8" },
};

export function ForecastChart(p: ForecastProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const uid = useId().replace(/:/g, "");
  const H = p.height ?? 200;
  const th = FORECAST_THEME[p.theme ?? "light"];
  const pad = { l: 4, r: 46, t: 10, b: 24 };

  const values = [...p.bands["10"], ...p.bands["90"], p.whatIf.price, ...p.breakevens.filter((b) => b > 0)];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const span = hi - lo || 1;
  lo -= span * 0.06;
  hi += span * 0.06;
  const sx = scale(0, p.expiryDays, pad.l + 6, width - pad.r - 6);
  const sy = scale(lo, hi, H - pad.b, pad.t);
  const ticks = niceTicks(lo, hi, 4);
  const xTicks = [0, Math.round(p.expiryDays / 2), p.expiryDays];
  const median = p.bands["50"];

  const band = (a: number[], b: number[]) =>
    width
      ? `${linePath(p.days, a, sx, sy)}${b
          .map((v, i) => [p.days[i], v] as const)
          .reverse()
          .map(([d, v]) => `L${sx(d).toFixed(1)},${sy(v).toFixed(1)}`)
          .join("")}Z`
      : "";

  const barW = width ? Math.max(3, Math.min(12, ((width - pad.l - pad.r) / Math.max(p.bars.length, 1)) * 0.5)) : 0;

  return (
    <div ref={wrapRef} className="w-full" style={{ height: H }}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`Simulated stock price over the next ${p.expiryDays} days. Middle outcome at expiration ${usd(median[median.length - 1])}; 8 in 10 simulations end between ${usd(p.bands["10"].at(-1)!)} and ${usd(p.bands["90"].at(-1)!)}.`}>
          <defs>
            <linearGradient id={`mint-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={th.band} stopOpacity="0.28" />
              <stop offset="100%" stopColor={th.band} stopOpacity="0.04" />
            </linearGradient>
          </defs>

          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={sy(t)} y2={sy(t)} stroke={th.grid} strokeDasharray="2 4" />
              <text x={width - pad.r + 6} y={sy(t) + 3} className={`num ${th.tick} text-[10px]`}>{usd(t, { decimals: t >= 1000 ? 0 : t >= 100 ? 0 : 2 })}</text>
            </g>
          ))}

          {p.mode === "area" ? (
            <>
              <path d={band(p.bands["90"], p.bands["10"])} fill={`url(#mint-${uid})`} />
              <path d={band(p.bands["75"], p.bands["25"])} fill={th.band} fillOpacity="0.16" />
              <path d={linePath(p.days, median, sx, sy)} fill="none" stroke={th.band} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={sx(p.days.at(-1)!)} cy={sy(median.at(-1)!)} r="4" fill={th.band} stroke={th.halo} strokeWidth="2" />
            </>
          ) : (
            p.bars.map((b) => {
              const c = b.profit ? "#10B981" : "#EF4444";
              const x = sx(b.day);
              return (
                <g key={b.day}>
                  <line x1={x} x2={x} y1={sy(b.high)} y2={sy(b.low)} stroke={c} strokeWidth="1.25" />
                  <rect x={x - barW / 2} width={barW} y={sy(b.q3)} height={Math.max(sy(b.q1) - sy(b.q3), 1)} rx="1.5" fill={c} />
                </g>
              );
            })
          )}

          {p.breakevens.map((be) => (
            <g key={be}>
              <line x1={pad.l} x2={width - pad.r} y1={sy(be)} y2={sy(be)} stroke={th.be} strokeWidth="1.25" strokeDasharray="4 4" />
              <text x={width - pad.r - 2} y={sy(be) - 5} textAnchor="end" stroke={th.halo} strokeWidth="3" paintOrder="stroke" strokeLinejoin="round" className={`num ${th.beText} text-[10px] font-semibold`}>Break-even {usd(be)}</text>
            </g>
          ))}

          <circle cx={sx(p.whatIf.day)} cy={sy(p.whatIf.price)} r="5.5" fill={th.dot} stroke={th.dotRing} strokeWidth="2" />

          {xTicks.map((d, i) => (
            <text key={d} x={sx(d)} y={H - 6} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} className={`num ${th.tick} text-[10px]`}>
              {d === 0 ? "Today" : `Day ${d}`}
            </text>
          ))}
        </svg>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- gauge */

export function WinGauge({ value }: { value: number }) {
  const v = Math.min(Math.max(value, 0), 100) / 100;
  const R = 52;
  const cx = 66;
  const cy = 62;
  const pt = (f: number, r = R) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)] as const;
  const [ex, ey] = pt(v);
  const [n1x, n1y] = pt(v, R - 13);
  const [n2x, n2y] = pt(v, R + 9);
  return (
    <div className="relative h-[84px] w-[132px]" role="img" aria-label={`Simulated win rate ${Math.round(value)} percent`}>
      <svg width="132" height="84" viewBox="0 0 132 84" aria-hidden="true">
        <path d={`M${cx - R},${cy} A${R},${R} 0 0 1 ${cx + R},${cy}`} fill="none" stroke="#E2E8F0" strokeWidth="9" strokeLinecap="round" />
        {v > 0.005 && (
          <path d={`M${cx - R},${cy} A${R},${R} 0 0 1 ${ex.toFixed(2)},${ey.toFixed(2)}`} fill="none" stroke="#93C5FD" strokeWidth="9" strokeLinecap="round" />
        )}
        <line x1={n1x} y1={n1y} x2={n2x} y2={n2y} stroke="#0F172A" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      <div className="absolute bottom-0 left-1/2 w-max -translate-x-1/2 text-center leading-none">
        <div className="num text-2xl font-bold tracking-tight text-ink">{Math.round(value)}%</div>
        <div className="mt-1 text-[11px] text-slate-600">Win Rate</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ sparkline */

export function Sparkline({ values, positive }: { values: number[]; positive: boolean }) {
  const uid = useId().replace(/:/g, "");
  const W = 64;
  const H = 32;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const sx = scale(0, values.length - 1, 2, W - 4);
  const sy = scale(lo, hi, H - 3, 3);
  const c = positive ? "#10B981" : "#EF4444";
  const d = values.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join("");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={`sp-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={c} stopOpacity="0.22" />
          <stop offset="100%" stopColor={c} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d}L${sx(values.length - 1)},${H}L${sx(0)},${H}Z`} fill={`url(#sp-${uid})`} />
      <path d={d} fill="none" stroke={c} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx(values.length - 1)} cy={sy(values.at(-1)!)} r="2.6" fill={c} stroke="white" strokeWidth="1.2" />
    </svg>
  );
}
