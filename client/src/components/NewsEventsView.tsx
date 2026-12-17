import { useEffect, useState } from 'react';
import { CalendarClock, ExternalLink, Newspaper, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api';
import type { MarketNewsItem, NewsCategory } from '../types';

interface NewsEventsViewProps {
  compact?: boolean;
  activeSymbol?: string;
  baseAsset?: string;
  onOpenSettings?: () => void;
}

const CATEGORY_TABS: Array<{ id: 'ALL' | NewsCategory; label: string }> = [
  { id: 'ALL', label: 'All Intelligence' },
  { id: 'INDIAN_STOCK_MARKET', label: 'Indian Stock Market News' },
  { id: 'GLOBAL_FINANCIAL', label: 'Global Financial News' },
  { id: 'CRYPTO', label: 'Crypto News' },
  { id: 'COMPANY_SPECIFIC', label: 'Company-Specific News' },
  { id: 'SECTOR', label: 'Sector News' },
  { id: 'ECONOMIC_CALENDAR', label: 'Economic Calendar' },
];

export function NewsEventsView({
  compact = false,
  activeSymbol,
  baseAsset,
}: NewsEventsViewProps) {
  const [items, setItems] = useState<MarketNewsItem[]>([]);
  const [category, setCategory] = useState<'ALL' | NewsCategory>('ALL');
  const [coinOnly, setCoinOnly] = useState(Boolean(activeSymbol));
  const [counts, setCounts] = useState<Record<NewsCategory, number>>({
    INDIAN_STOCK_MARKET: 0,
    GLOBAL_FINANCIAL: 0,
    CRYPTO: 0,
    COMPANY_SPECIFIC: 0,
    SECTOR: 0,
    ECONOMIC_CALENDAR: 0,
  });
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function loadNews(selectedCat: 'ALL' | NewsCategory) {
    setLoading(true);
    setError('');
    try {
      const res = await api.getNews(selectedCat === 'ALL' ? undefined : selectedCat);
      setItems(res.items);
      setCounts(res.categoryCounts);
      setTotalCount(res.totalCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load market intelligence.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNews(category);
  }, [category]);

  useEffect(() => {
    setCoinOnly(Boolean(activeSymbol));
  }, [activeSymbol]);

  const coinFilteredItems = coinOnly && (activeSymbol || baseAsset)
    ? items.filter((it) => {
        const hay = `${it.title} ${it.relatedAsset} ${it.confirmedFactSummary}`.toLowerCase();
        const assetNeedle = (baseAsset || '').toLowerCase();
        const symNeedle = (activeSymbol || '').toLowerCase();
        return (
          (assetNeedle && hay.includes(assetNeedle)) ||
          (symNeedle && hay.includes(symNeedle)) ||
          it.category === 'CRYPTO'
        );
      })
    : items;

  const visibleItems = compact
    ? (coinFilteredItems.length > 0 ? coinFilteredItems : items).slice(0, 6)
    : coinFilteredItems.length > 0
      ? coinFilteredItems
      : items;

  const sentimentClass = (s: MarketNewsItem['sentiment']) =>
    s === 'BULLISH'
      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
      : s === 'BEARISH'
        ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
        : 'tp-inset tp-muted tp-border';

  const impactClass = (imp: MarketNewsItem['impact']) =>
    imp === 'HIGH'
      ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
      : imp === 'MEDIUM'
        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
        : 'tp-inset tp-dim tp-border';

  return (
    <div className="rounded-xl border tp-surface p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-sky-500" />
            <h3 className="text-sm font-semibold tp-text">
              News & Market Intelligence ({totalCount})
            </h3>
          </div>
          <p className="text-[11px] tp-muted mt-0.5">
            Deduplicated publisher feeds with IST timestamps. Confirmed facts are strictly separated from AI impact interpretation.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {activeSymbol && (
            <button
              type="button"
              onClick={() => setCoinOnly((v) => !v)}
              className={`px-2.5 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                coinOnly
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-border tp-inset tp-muted'
              }`}
            >
              {coinOnly ? `${baseAsset || activeSymbol} / Crypto` : 'All Feeds'}
            </button>
          )}
          <button
            onClick={() => loadNews(category)}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border tp-border tp-inset text-xs tp-muted hover:tp-text cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {CATEGORY_TABS.map((tab) => {
          const active = category === tab.id;
          const cnt = tab.id === 'ALL' ? totalCount : counts[tab.id];
          return (
            <button
              key={tab.id}
              onClick={() => setCategory(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                active
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-500'
                  : 'tp-inset tp-border tp-muted hover:tp-text'
              }`}
            >
              {tab.label} ({cnt})
            </button>
          );
        })}
      </div>

      {loading && (
        <div className="py-8 text-center text-xs font-mono tp-muted">
          Fetching & deduplicating live news feeds...
        </div>
      )}

      {!loading && error && (
        <div className="py-4 text-center text-xs text-rose-500">{error}</div>
      )}

      {!loading && !error && visibleItems.length === 0 && (
        <div className="py-8 text-center text-xs tp-muted">
          No news items available in this category right now.
        </div>
      )}

      {!loading && !error && visibleItems.length > 0 && (
        <div
          className={`grid gap-3 ${
            compact ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
          {visibleItems.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border tp-border tp-inset p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="space-y-2">
                {/* Metadata row */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-sky-500">{item.source}</span>
                    <span className="tp-dim">·</span>
                    <span className="inline-flex items-center gap-1 tp-muted">
                      <CalendarClock className="w-3 h-3" />
                      {item.publishedAtIst}
                    </span>
                  </div>
                  <span className="px-1.5 py-0.5 rounded border tp-border tp-surface tp-text">
                    {item.relatedAsset}
                  </span>
                </div>

                {/* Original Headline */}
                <h4 className="text-xs sm:text-sm font-semibold tp-text leading-snug">
                  {item.title}
                </h4>

                {/* Sentiment & Impact Badges */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className={`px-2 py-0.5 rounded border ${sentimentClass(item.sentiment)}`}>
                    {item.sentiment}
                  </span>
                  <span className={`px-2 py-0.5 rounded border ${impactClass(item.impact)}`}>
                    Impact: {item.impact}
                  </span>
                  <span className="px-2 py-0.5 rounded border tp-border tp-dim">
                    {item.category.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Confirmed News Facts (Publisher) */}
                <div className="rounded-lg border tp-border tp-surface p-2.5">
                  <div className="text-[10px] font-mono uppercase text-emerald-500 mb-0.5">
                    Confirmed Fact (Publisher)
                  </div>
                  <p className="text-[11px] tp-muted leading-relaxed">
                    {item.confirmedFactSummary}
                  </p>
                </div>

                {/* AI Interpretation (Explicitly Separated) */}
                {!compact && (
                  <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5">
                    <div className="text-[10px] font-mono uppercase text-sky-500 mb-0.5 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      AI Impact Interpretation
                    </div>
                    <p className="text-[11px] tp-muted leading-relaxed">
                      {item.aiImpactExplanation}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-1 border-t tp-border text-[11px]">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sky-500 hover:underline font-medium"
                >
                  Original Article ({item.source}) <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
