import { useEffect, useMemo, useState } from 'react';
import { Bookmark, ChevronDown, ChevronUp, Coins, RefreshCw, Search, Star, X } from 'lucide-react';
import type { MarketInstrument, QuoteSnapshot } from '../types';

type SelectorSection = 'ALL' | 'FAVORITES' | 'WATCHLIST';

interface CryptoMarketSelectorProps {
  instruments: MarketInstrument[];
  quotesMap: Record<string, QuoteSnapshot>;
  selectedSymbol: string;
  watchlist: Set<string>;
  showInr: boolean;
  loading?: boolean;
  onSelectSymbol: (symbol: string) => void;
  onToggleWatchlist: (symbol: string) => void;
  onToggleCurrency: () => void;
  onRefreshQuotes: () => void;
}

const FAVORITES_KEY = 'tradepilot_crypto_favorites_v1';
const COLLAPSED_KEY = 'tradepilot_crypto_selector_collapsed_v1';

function readStoredFavorites(): Set<string> {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT']);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.map((s) => String(s).toUpperCase()))
      : new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  } catch {
    return new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  }
}

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function formatCryptoPrice(q: QuoteSnapshot | undefined, showInr: boolean): string {
  if (!q) return '—';
  const val = showInr && q.inrPrice !== null ? q.inrPrice : q.price;
  if (val === null || val === undefined) return 'Unavailable';
  const prefix = showInr && q.inrPrice !== null ? '₹' : '$';
  const maxDigits = val < 0.01 ? 6 : val < 1 ? 4 : val < 100 ? 3 : 2;
  return `${prefix}${val.toLocaleString(showInr ? 'en-IN' : 'en-US', {
    minimumFractionDigits: val >= 10 ? 2 : 0,
    maximumFractionDigits: maxDigits,
  })}`;
}

export function CryptoMarketSelector({
  instruments,
  quotesMap,
  selectedSymbol,
  watchlist,
  showInr,
  loading = false,
  onSelectSymbol,
  onToggleWatchlist,
  onToggleCurrency,
  onRefreshQuotes,
}: CryptoMarketSelectorProps) {
  const [search, setSearch] = useState('');
  const [section, setSection] = useState<SelectorSection>('ALL');
  const [favorites, setFavorites] = useState<Set<string>>(() => readStoredFavorites());
  const [collapsed, setCollapsed] = useState<boolean>(() => readStoredCollapsed());

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(Array.from(favorites)));
    } catch {
      // Ignore storage quota
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, String(collapsed));
    } catch {
      // Ignore storage quota
    }
  }, [collapsed]);

  const cryptoInstruments = useMemo(
    () => instruments.filter((inst) => inst.market === 'CRYPTO'),
    [instruments]
  );

  const favoritesCount = useMemo(
    () => cryptoInstruments.filter((inst) => favorites.has(inst.symbol)).length,
    [cryptoInstruments, favorites]
  );

  const watchlistCount = useMemo(
    () => cryptoInstruments.filter((inst) => watchlist.has(inst.symbol)).length,
    [cryptoInstruments, watchlist]
  );

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cryptoInstruments.filter((inst) => {
      if (section === 'FAVORITES' && !favorites.has(inst.symbol)) return false;
      if (section === 'WATCHLIST' && !watchlist.has(inst.symbol)) return false;
      if (!q) return true;
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.baseAsset.toLowerCase().includes(q) ||
        inst.displayName.toLowerCase().includes(q)
      );
    });
  }, [cryptoInstruments, section, favorites, watchlist, search]);

  function toggleFavorite(symbol: string) {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  }

  const activeInst =
    cryptoInstruments.find((c) => c.symbol === selectedSymbol) ||
    instruments.find((c) => c.symbol === selectedSymbol);
  const activeQuote = quotesMap[selectedSymbol];
  const activePct = activeQuote?.changePercent;

  return (
    <section
      aria-label="Centralized Crypto Market Selector"
      className="rounded-xl border tp-border tp-surface transition-all duration-200 overflow-hidden"
    >
      {/* Compact Header Bar (Always Accessible) */}
      <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b tp-border">
        <div className="flex items-center gap-2 min-w-0">
          <Coins className="w-4 h-4 text-sky-400 shrink-0" />
          <h3 className="text-xs font-semibold uppercase tracking-wider tp-text">
            Crypto Markets
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full border tp-border tp-inset tp-muted">
            {cryptoInstruments.length} Coins
          </span>
          {activeInst && (
            <div className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono pl-2 border-l tp-border truncate">
              <span className="font-bold text-sky-400">{activeInst.symbol}</span>
              <span className="tp-text tabular-nums">{formatCryptoPrice(activeQuote, showInr)}</span>
              {activePct !== null && activePct !== undefined && (
                <span className={activePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {activePct >= 0 ? '+' : ''}
                  {activePct.toFixed(2)}%
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleCurrency}
            className="px-2 py-1 rounded-md border tp-border tp-inset text-[10px] font-mono text-sky-400 hover:border-sky-500/40 cursor-pointer"
            title="Switch USD / INR display"
          >
            {showInr ? 'INR' : 'USD'}
          </button>
          <button
            type="button"
            onClick={onRefreshQuotes}
            className="p-1.5 rounded-md border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
            title="Refresh live crypto market quotes"
            aria-label="Refresh crypto quotes"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand Market Selector' : 'Collapse Market Selector'}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border tp-border tp-inset text-[11px] tp-text hover:border-sky-500/40 cursor-pointer"
          >
            {collapsed ? (
              <>
                <span>Expand</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>Collapse</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expandable Search + Tabs + Smooth Scrollable Coin List */}
      {!collapsed && (
        <div className="p-3 space-y-2.5">
          {/* Sticky Controls Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 tp-dim absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search crypto symbol or coin name (BTC, ETH, SOL, XRP, BNB...)"
                aria-label="Search cryptocurrency symbols"
                className="w-full pl-8 pr-7 py-1.5 rounded-lg border tp-border tp-inset tp-text text-xs focus:outline-none focus:border-sky-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear market search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 tp-dim hover:tp-text cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All Markets (${cryptoInstruments.length})` },
                  { id: 'FAVORITES', label: `Favorites (${favoritesCount})` },
                  { id: 'WATCHLIST', label: `Watchlist (${watchlistCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSection(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                    section === tab.id
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                      : 'tp-border tp-inset tp-muted hover:tp-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Market Cards Grid (Moderate Height so Chart Stays Prominent Below) */}
          {loading && cryptoInstruments.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-14 rounded-lg border tp-border tp-inset animate-pulse"
                />
              ))}
            </div>
          ) : filteredList.length === 0 ? (
            <div className="py-6 text-center rounded-lg border tp-border tp-inset text-xs tp-muted space-y-1.5">
              <div>
                {section === 'FAVORITES'
                  ? 'No favorite coins match your search.'
                  : section === 'WATCHLIST'
                    ? 'No Watchlist crypto symbols match your search. Star or bookmark coins to add them.'
                    : `No cryptocurrency matches "${search}".`}
              </div>
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="text-sky-400 hover:underline cursor-pointer text-[11px]"
                >
                  Reset Search
                </button>
              )}
            </div>
          ) : (
            <div
              role="listbox"
              aria-label="Cryptocurrency symbols list"
              className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 max-h-[168px] overflow-y-auto scroll-smooth pr-1"
            >
              {filteredList.map((inst) => {
                const quote = quotesMap[inst.symbol];
                const isSelected = inst.symbol === selectedSymbol;
                const isFav = favorites.has(inst.symbol);
                const isInWatchlist = watchlist.has(inst.symbol);
                const pct = quote?.changePercent;
                const cleanName = inst.displayName.replace(/\s*\(Delta\)\s*/i, '');

                return (
                  <div
                    key={inst.symbol}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => onSelectSymbol(inst.symbol)}
                    className={`group rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-all ${
                      isSelected
                        ? 'border-sky-500/70 bg-sky-500/15 ring-1 ring-sky-500/35'
                        : 'tp-border tp-inset hover:border-sky-500/40'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(inst.symbol);
                        }}
                        aria-label={isFav ? `Remove ${inst.symbol} from favorites` : `Add ${inst.symbol} to favorites`}
                        title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
                        className="p-0.5 rounded hover:bg-slate-500/15 cursor-pointer shrink-0"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            isFav ? 'text-amber-400 fill-amber-400' : 'tp-dim hover:text-amber-400'
                          }`}
                        />
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-mono font-bold tp-text truncate">
                            {inst.symbol}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWatchlist(inst.symbol);
                            }}
                            aria-label={`Toggle ${inst.symbol} watchlist`}
                            title={isInWatchlist ? 'In Watchlist (click to remove)' : 'Add to Watchlist'}
                            className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                          >
                            <Bookmark
                              className={`w-2.5 h-2.5 ${
                                isInWatchlist ? 'text-sky-400 fill-sky-400' : 'tp-dim'
                              }`}
                            />
                          </button>
                        </div>
                        <div className="text-[10px] tp-dim truncate">{cleanName}</div>
                      </div>
                    </div>

                    <div className="text-right font-mono shrink-0">
                      <div className="text-xs font-semibold tp-text tabular-nums">
                        {formatCryptoPrice(quote, showInr)}
                      </div>
                      <div
                        className={`text-[10px] font-medium tabular-nums ${
                          pct === null || pct === undefined
                            ? 'tp-dim'
                            : pct >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {pct !== null && pct !== undefined
                          ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
                          : '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
