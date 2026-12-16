import type { LucideIcon } from "lucide-react";
import { Check, Info, Pencil, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { PriceStatus } from "../api";
import type { Mode } from "../strategy";
import { usd } from "../format";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-100 bg-white p-4 shadow-sm ${className}`}>{children}</section>;
}

export function CardTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-3 flex min-h-8 items-center justify-between gap-3">
      <h2 className="text-[15px] font-semibold text-ink [text-wrap:balance]">{children}</h2>
      {aside}
    </div>
  );
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number | "any";
  display: React.ReactNode;
  valueText: string;
  hint?: string;
  onChange: (v: number) => void;
}

export function Slider({ label, value, min, max, step, display, valueText, hint, onChange }: SliderProps) {
  const id = useId();
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-slate-700">
          {label}
        </label>
        <span className="num shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-ink">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        style={{ "--fill": `${fill}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <p className="-mt-1 text-xs text-slate-600">{hint}</p>}
    </div>
  );
}

interface TabsProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}

/** Underlined segmented tabs (2W / 1M / 3M). */
export function UnderlineTabs<T extends string>({ options, value, onChange, label }: TabsProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl bg-slate-50 p-1">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`relative h-11 flex-1 rounded-lg text-sm font-semibold transition-[color,background-color,border-color] duration-200 ${
              active ? "text-ink" : "text-slate-500 hover:text-slate-600"
            }`}
          >
            {o.label}
            <span
              aria-hidden="true"
              className={`absolute bottom-1.5 left-1/2 h-0.5 w-5 -translate-x-1/2 rounded-full bg-royal transition-opacity duration-200 ${
                active ? "opacity-100" : "opacity-0"
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}

/** Compact "Simple | Spreads" switch for the Market Outlook header. */
export function ModeToggle({ value, onChange, className = "" }: { value: Mode; onChange: (m: Mode) => void; className?: string }) {
  const options: { value: Mode; label: string; hint: string }[] = [
    { value: "simple", label: "Simple", hint: "One option: Long Call or Long Put" },
    { value: "spreads", label: "Spreads", hint: "Multi-leg spreads" },
  ];
  return (
    <div role="radiogroup" aria-label="Strategy style" className={`inline-flex shrink-0 rounded-full bg-slate-100 p-0.5 ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className={`h-8 rounded-full px-3 text-xs font-semibold transition-[color,background-color,box-shadow] duration-200 ${
              on ? "bg-white text-ink shadow-sm" : "text-slate-500 hover:text-ink"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

export function BottomNav<T extends string>({ items, active, onChange, hrefFor }: { items: NavItem<T>[]; active: T; onChange: (t: T) => void; hrefFor: (t: T) => string }) {
  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-1/2 z-40 w-full max-w-[440px] -translate-x-1/2 border-t border-slate-100 bg-white/95 backdrop-blur-md"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="flex h-16">
        {items.map(({ id, label, icon: Icon }) => {
          const on = id === active;
          return (
            <li key={id} className="flex-1">
              <a
                href={hrefFor(id)}
                aria-current={on ? "page" : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onChange(id);
                }}
                className={`flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-[color,background-color,border-color] duration-200 ${
                  on ? "text-ink" : "text-slate-500 hover:text-slate-600"
                }`}
              >
                <Icon size={21} strokeWidth={on ? 2.2 : 1.8} aria-hidden="true" />
                {label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}


const STATUS = {
  live: { label: "Live Price", pill: "bg-mint/15 text-emerald-300", dot: "bg-emerald-400" },
  demo: { label: "Demo Data", pill: "bg-amber-400/15 text-amber-200", dot: "bg-amber-300" },
  custom: { label: "Custom Price", pill: "bg-sky-400/15 text-sky-200", dot: "bg-sky-300" },
} as const;

/** Honest price-source badge for dark surfaces. */
export function StatusPill({ status, title, bare = false }: { status: PriceStatus; title?: string; bare?: boolean }) {
  const s = STATUS[status];
  return (
    <span title={title} className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold ${bare ? s.pill.split(" ")[1] : `${s.pill} rounded-full px-2.5 py-1.5`}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

export interface PriceSwitch {
  label: string;
  title: string;
  onClick: () => void;
}

/** Opt-in switch beside the start price: "Use live price ($332.67)" / "Back to custom ($100.00)". */
export function PriceSwitchButton({ action }: { action: PriceSwitch }) {
  return (
    <button
      type="button"
      onClick={action.onClick}
      title={action.title}
      className="num inline-flex h-7 items-center whitespace-nowrap rounded-full border border-white/20 px-2.5 text-xs font-semibold text-sky-200 transition-[color,background-color,border-color] duration-200 hover:border-white/40 hover:bg-white/10 hover:text-white"
    >
      {action.label}
    </button>
  );
}

/** Starting stock price with an inline pencil editor (dark surfaces). */
export function PriceEdit({ value, onSave, label = "starting stock price" }: { value: number; onSave: (v: number) => void; label?: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const errId = useId();

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const open = () => {
    setText(value.toFixed(2));
    setError("");
    setEditing(true);
  };
  const commit = () => {
    const raw = text.trim().replace(/[$\s]/g, "");
    // "1,234.50" / "1,234" -> 1234; "354,5" (decimal comma) -> 354.5
    const thousands = raw.includes(".") || /^\d{1,3}(,\d{3})+$/.test(raw);
    const v = Number(thousands ? raw.replace(/,/g, "") : raw.replace(",", "."));
    if (!Number.isFinite(v) || v < 0.5 || v > 100000) {
      setError("Enter a price from $0.50 to $100,000.");
      input.current?.focus();
      return;
    }
    setEditing(false);
    if (Math.abs(v - value) > 1e-9) onSave(Math.round(v * 100) / 100);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={open}
        aria-label={`Edit ${label}, now ${usd(value)}`}
        className="num inline-flex h-7 items-center gap-1 rounded-full bg-white/10 px-2.5 text-xs font-semibold text-white transition-[color,background-color,border-color] duration-200 hover:bg-white/20"
      >
        {usd(value)}
        <Pencil size={12} aria-hidden="true" className="text-slate-300" />
      </button>
    );
  }
  return (
    <span className="relative inline-flex items-center gap-1">
      <label htmlFor={`${errId}-in`} className="sr-only">
        {label[0].toUpperCase() + label.slice(1)} in dollars
      </label>
      <input
        ref={input}
        id={`${errId}-in`}
        name="spot"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setEditing(false);
        }}
        onBlur={() => !error && commit()}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        className="num h-7 w-24 rounded-full bg-white/15 px-2.5 text-xs font-semibold text-white"
      />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={commit} aria-label="Save price" className="grid h-7 w-7 place-items-center rounded-full bg-white/15 text-emerald-300 hover:bg-white/25">
        <Check size={14} aria-hidden="true" />
      </button>
      {error && (
        <span id={errId} role="alert" className="absolute left-0 top-8 z-20 w-56 rounded-lg bg-ink px-2.5 py-1.5 text-[11px] text-red-200 shadow-lg">
          {error}
        </span>
      )}
    </span>
  );
}

/** Accessible modal: a compact white card centred on every screen size. */
export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Keep the latest onClose without re-running the focus/scroll-lock effect on every parent render.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab" && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>("button, [href], input, [tabindex]:not([tabindex='-1'])");
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => closeRef.current()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-[360px] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl outline-none"
      >
        {/* Header and footer stay put; only the body scrolls, so Close / Save never leave the screen. */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4">
          <h2 id={titleId} className="text-base font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => closeRef.current()}
            aria-label="Close"
            className="-mr-2 grid h-10 w-10 place-items-center rounded-full text-slate-400 transition-[color,background-color,border-color] duration-200 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-3 pt-1">{children}</div>
        <div className="flex shrink-0 gap-2.5 border-t border-slate-100 px-5 py-4">{footer}</div>
      </div>
    </div>
  );
}

/** Small (i) button that reveals a short explanation on hover, focus or tap. */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="-m-1.5 grid h-9 w-9 place-items-center rounded-full text-slate-400 transition-[color,background-color,border-color] duration-200 hover:bg-slate-100 hover:text-ink"
      >
        <Info size={16} aria-hidden="true" />
      </button>
      {open && (
        <span role="tooltip" id={id} className="absolute left-1/2 top-8 z-30 w-64 -translate-x-1/2 rounded-xl bg-ink px-3 py-2.5 text-xs leading-relaxed text-white shadow-lg">
          {children}
        </span>
      )}
    </span>
  );
}
