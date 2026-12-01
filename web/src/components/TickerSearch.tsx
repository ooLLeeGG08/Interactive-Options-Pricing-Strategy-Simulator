import { Search } from "lucide-react";
import { forwardRef, useEffect, useId, useRef, useState } from "react";
import { searchSymbols, type SymbolMatch } from "../api";

interface TickerSearchProps {
  /** Load a ticker; reject with an Error whose message is shown under the field. */
  onPick: (symbol: string) => Promise<void>;
  /** Shown as one-tap chips while the field is focused and empty. */
  quickPicks: string[];
  variant: "mobile" | "desktop";
}

/** Ticker search with live suggestions (symbol or company name), keyboard navigable. */
export const TickerSearch = forwardRef<HTMLInputElement, TickerSearchProps>(function TickerSearch({ onPick, quickPicks, variant }, ref) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SymbolMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listId = useId();
  const errId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const desktop = variant === "desktop";

  // Debounced suggestions; only the latest query's answer is kept.
  useEffect(() => {
    const q = text.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      searchSymbols(q, ctrl.signal)
        .then((r) => {
          setResults(r.results);
          setActive(r.results.length ? 0 : -1);
        })
        .catch(() => !ctrl.signal.aborted && setResults([]))
        .finally(() => !ctrl.signal.aborted && setSearching(false));
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [text]);

  // Close when clicking outside.
  useEffect(() => {
    const onDown = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  async function pick(symbol: string) {
    const s = symbol.trim().toUpperCase();
    if (!s) {
      setError("Type a company or ticker, for example Nvidia or NVDA.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onPick(s);
      setText("");
      setResults([]);
      setOpen(false);
      (ref as React.RefObject<HTMLInputElement>)?.current?.blur();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t load that ticker. Check the symbol and try again.");
    } finally {
      setBusy(false);
    }
  }

  const q = text.trim();
  const showList = open && q.length > 0;
  const showChips = open && !q && quickPicks.length > 0;

  return (
    <div ref={wrap} className={`relative ${desktop ? "" : "w-full"}`}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void pick(active >= 0 && results[active] ? results[active].symbol : q);
        }}
        className="relative"
      >
        <Search size={desktop ? 16 : 17} aria-hidden="true" className={`pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 text-slate-400 ${desktop ? "left-3.5" : "left-4"}`} />
        <input
          ref={ref}
          name="ticker"
          type="text"
          role="combobox"
          aria-label="Search stocks by ticker or company name"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError("");
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && results.length) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % results.length);
            } else if (e.key === "ArrowUp" && results.length) {
              e.preventDefault();
              setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={desktop ? "Search stocks…" : "Search a company or ticker…"}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={40}
          className={
            desktop
              ? "h-10 w-56 rounded-full bg-white/10 pl-10 pr-4 text-sm text-white placeholder-slate-400 transition-[color,background-color,border-color] duration-200 focus:bg-white/15 2xl:w-80"
              : "h-12 w-full rounded-full bg-white/10 pl-11 pr-4 text-[15px] text-white placeholder-slate-400 backdrop-blur-md transition-[color,background-color,border-color] duration-200 focus:bg-white/15"
          }
        />
        <span role="status" className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-300">
          {busy ? "Loading…" : ""}
        </span>
      </form>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching stocks"
          className={`absolute left-0 z-50 mt-2 max-h-80 overflow-y-auto overscroll-contain rounded-2xl bg-white p-1.5 text-ink shadow-2xl ring-1 ring-slate-200 ${desktop ? "w-96" : "w-full"}`}
        >
          {results.map((r, i) => (
            <li
              key={r.symbol}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => void pick(r.symbol)}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ${i === active ? "bg-slate-100" : ""}`}
            >
              <span className="w-16 shrink-0 text-sm font-semibold" translate="no">
                {r.symbol}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{r.name}</span>
              <span className="shrink-0 text-[11px] text-slate-500">
                {r.kind === "ETF" ? "ETF · " : ""}
                {r.exchange}
              </span>
            </li>
          ))}
          {!results.length && (
            <li className="px-3 py-2.5 text-sm text-slate-600" role="presentation">
              {searching ? "Searching…" : `No US stocks match “${q}”. Press Enter to try it as a ticker.`}
            </li>
          )}
        </ul>
      )}

      {showChips && (
        <div className={`no-scrollbar flex gap-2 overflow-x-auto py-1 ${desktop ? "absolute left-0 top-12 z-50 max-w-[22rem] flex-wrap rounded-2xl bg-ink p-2 shadow-2xl min-[1400px]:hidden" : "mt-2"}`} aria-label="Your tickers">
          {quickPicks.map((t) => (
            <button
              key={t}
              type="button"
              translate="no"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void pick(t)}
              className="h-9 shrink-0 rounded-full border border-white/15 px-3.5 text-xs font-semibold text-slate-200 transition-[color,background-color,border-color] duration-200 hover:bg-white/10"
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p id={errId} role="alert" className={desktop ? "absolute left-0 top-12 z-50 w-80 rounded-xl bg-ink px-3 py-2 text-xs text-red-200 shadow-lg" : "mt-2 px-2 text-xs text-red-300"}>
          {error}
        </p>
      )}
    </div>
  );
});
