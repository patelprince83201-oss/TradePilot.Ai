import { memo, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Coins,
  RefreshCw,
  Star,
} from 'lucide-react';
import type { MarketInstrument, QuoteSnapshot } from '../types';
import { IconButton, LoadingSkeleton, PriceDisplay, SearchInput } from './ui';

type SelectorSection = 'ALL' | 'CRYPTO' | 'STOCKS' | 'FAVORITES' | 'WATCHLIST';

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

function formatInstrumentPrice(
  inst: MarketInstrument | undefined,
  q: QuoteSnapshot | undefined,
  showInr: boolean
): { numeric: number | null; text: string } {
  if (!q) return { numeric: null, text: '—' };
  const isCrypto = !inst || inst.market === 'CRYPTO';
  const useInr = !isCrypto || (showInr && q.inrPrice !== null);
  const val = isCrypto ? (useInr ? q.inrPrice : q.price) : q.price;
  if (val === null || val === undefined) {
    return { numeric: null, text: isCrypto ? 'Unavailable' : 'Key Req.' };
  }
  const prefix = useInr ? '₹' : '$';
  const maxDigits = val < 0.001 ? 7 : val < 0.01 ? 6 : val < 1 ? 4 : val < 100 ? 3 : 2;
  return {
    numeric: val,
    text: `${prefix}${val.toLocaleString(useInr ? 'en-IN' : 'en-US', {
      minimumFractionDigits: val >= 10 ? 2 : 0,
      maximumFractionDigits: maxDigits,
    })}`,
  };
}

export const CryptoMarketSelector = memo(function CryptoMarketSelector({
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

  const cryptoCount = useMemo(
    () => instruments.filter((inst) => inst.market === 'CRYPTO').length,
    [instruments]
  );

  const stockCount = useMemo(
    () => instruments.filter((inst) => inst.market !== 'CRYPTO').length,
    [instruments]
  );

  const favoritesCount = useMemo(
    () => instruments.filter((inst) => favorites.has(inst.symbol)).length,
    [instruments, favorites]
  );

  const watchlistCount = useMemo(
    () => instruments.filter((inst) => watchlist.has(inst.symbol)).length,
    [instruments, watchlist]
  );

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return instruments.filter((inst) => {
      if (section === 'CRYPTO' && inst.market !== 'CRYPTO') return false;
      if (section === 'STOCKS' && inst.market === 'CRYPTO') return false;
      if (section === 'FAVORITES' && !favorites.has(inst.symbol)) return false;
      if (section === 'WATCHLIST' && !watchlist.has(inst.symbol)) return false;
      if (!q) return true;
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.baseAsset.toLowerCase().includes(q) ||
        inst.displayName.toLowerCase().includes(q) ||
        inst.exchange.toLowerCase().includes(q)
      );
    });
  }, [instruments, section, favorites, watchlist, search]);

  function toggleFavorite(symbol: string) {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  }

  const activeInst = instruments.find((c) => c.symbol === selectedSymbol);
  const activeQuote = quotesMap[selectedSymbol];
  const activePct = activeQuote?.changePercent;
  const activePrice = formatInstrumentPrice(activeInst, activeQuote, showInr);

  return (
    <section
      aria-label="Centralized Crypto Market Selector"
      className="rounded-xl border tp-border tp-surface transition-all duration-200 overflow-hidden"
    >
      {/* Compact Header Bar */}
      <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b tp-border tp-elevated">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-6 w-6 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <Coins className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <h3 className="text-xs font-semibold uppercase tracking-wider tp-text whitespace-nowrap">
            Markets
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full border tp-border tp-inset tp-muted whitespace-nowrap">
            {instruments.length} Pairs
          </span>
          {activeInst && (
            <div className="hidden sm:inline-flex items-center gap-2 text-[11px] font-mono pl-2.5 border-l tp-border truncate">
              <span className="font-bold text-sky-400">{activeInst.symbol}</span>
              <PriceDisplay
                price={activePrice.numeric}
                formatted={activePrice.text}
                className="tp-text font-semibold"
              />
              {activePct !== null && activePct !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    activePct >= 0
                      ? 'bg-emerald-500/12 text-emerald-400'
                      : 'bg-rose-500/12 text-rose-400'
                  }`}
                >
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
            className="tp-press h-7 px-2 rounded-md border tp-border tp-inset text-[10px] font-mono font-semibold text-sky-400 hover:border-sky-500/45 cursor-pointer"
            title="Switch USD / INR display for Crypto"
          >
            {showInr ? 'INR' : 'USD'}
          </button>
          <IconButton
            size="xs"
            onClick={onRefreshQuotes}
            title="Refresh live market quotes"
            aria-label="Refresh crypto quotes"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </IconButton>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand Market Selector' : 'Collapse Market Selector'}
            className="tp-press h-7 inline-flex items-center gap-1 px-2.5 rounded-md border tp-border tp-inset text-[11px] font-medium tp-text hover:border-sky-500/45 cursor-pointer"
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

      {/* Expandable Search + Tabs + Smooth Scrollable Pair List */}
      {!collapsed && (
        <div className="p-3 space-y-2.5 tp-animate-fade-up">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
              containerClassName="flex-1 max-w-md"
              placeholder="Search crypto pairs or stocks (BTC, ETH, SOL, RELIANCE, NIFTY...)"
              aria-label="Search cryptocurrency symbols"
            />

            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'ALL', label: `All (${instruments.length})` },
                  { id: 'CRYPTO', label: `Crypto (${cryptoCount})` },
                  { id: 'STOCKS', label: `Stocks (${stockCount})` },
                  { id: 'FAVORITES', label: `Favorites (${favoritesCount})` },
                  { id: 'WATCHLIST', label: `Watchlist (${watchlistCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSection(tab.id)}
                  className={`tp-press h-7 px-2.5 rounded-md text-[11px] font-medium border cursor-pointer ${
                    section === tab.id
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-400 shadow-xs'
                      : 'tp-border tp-inset tp-muted hover:tp-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading && instruments.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2">
              {Array.from({ length: 10 }).map((_, idx) => (
                <LoadingSkeleton key={idx} className="h-14 rounded-lg" />
              ))}
            </div>
          ) : filteredList.length === 0 ? (
            <div className="py-5 text-center rounded-lg border tp-border tp-inset text-xs tp-muted space-y-1.5">
              <div>
                {section === 'FAVORITES'
                  ? 'No favorite instruments match your search.'
                  : section === 'WATCHLIST'
                    ? 'No Watchlist instruments match your search. Bookmark assets to track them here.'
                    : `No trading pair matches "${search}".`}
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
              className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 max-h-[156px] overflow-y-auto scroll-smooth pr-1"
            >
              {filteredList.map((inst) => {
                const quote = quotesMap[inst.symbol];
                const isSelected = inst.symbol === selectedSymbol;
                const isFav = favorites.has(inst.symbol);
                const isInWatchlist = watchlist.has(inst.symbol);
                const pct = quote?.changePercent;
                const cleanName = inst.displayName.replace(/\s*\(Delta\)\s*/i, '');
                const formattedPrice = formatInstrumentPrice(inst, quote, showInr);

                return (
                  <div
                    key={inst.symbol}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => onSelectSymbol(inst.symbol)}
                    className={`tp-press group rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-all ${
                      isSelected
                        ? 'border-sky-500/75 bg-sky-500/12 ring-1 ring-sky-500/35 shadow-sm'
                        : 'tp-border tp-inset hover:border-sky-500/45 hover:bg-slate-500/5'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(inst.symbol);
                        }}
                        aria-label={
                          isFav
                            ? `Remove ${inst.symbol} from favorites`
                            : `Add ${inst.symbol} to favorites`
                        }
                        title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
                        className="p-0.5 rounded hover:bg-slate-500/15 cursor-pointer shrink-0"
                      >
                        <Star
                          className={`w-3.5 h-3.5 transition-colors ${
                            isFav ? 'text-amber-400 fill-amber-400' : 'tp-dim hover:text-amber-400'
                          }`}
                        />
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-mono font-bold tp-text truncate">
                            {inst.symbol}
                          </span>
                          <span className="text-[9px] font-mono px-1 rounded tp-surface border tp-border tp-dim shrink-0">
                            {inst.exchange}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWatchlist(inst.symbol);
                            }}
                            aria-label={`Toggle ${inst.symbol} watchlist`}
                            title={
                              isInWatchlist ? 'In Watchlist (click to remove)' : 'Add to Watchlist'
                            }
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
                      <PriceDisplay
                        price={formattedPrice.numeric}
                        formatted={formattedPrice.text}
                        className="block text-xs font-semibold tp-text"
                      />
                      <div
                        className={`text-[10px] font-semibold tabular-nums ${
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
});
