import { useEffect, useState } from 'react';
import { Clock, Plus, Search, SlidersHorizontal, Star, Trash2 } from 'lucide-react';
import {
  createIndicatorFromCatalog,
  INDICATOR_CATALOG,
  type IndicatorCatalogEntry,
  type IndicatorCategory,
  type IndicatorConfig,
  type IndicatorKind,
} from '../indicators/types';

interface IndicatorSelectorProps {
  configs: IndicatorConfig[];
  onConfigsChange: (next: IndicatorConfig[]) => void;
  onEditConfig: (id: string) => void;
}

const FAVORITES_KEY = 'tradepilot_fav_indicators_v1';
const RECENT_KEY = 'tradepilot_recent_indicators_v1';

const CATEGORIES: Array<{ id: 'ALL' | 'FAVORITES' | IndicatorCategory; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'FAVORITES', label: 'Favorites' },
  { id: 'TREND', label: 'Trend' },
  { id: 'MOMENTUM', label: 'Momentum' },
  { id: 'VOLATILITY', label: 'Volatility' },
  { id: 'VOLUME', label: 'Volume' },
];

const EMA_QUICK_PERIODS = [9, 20, 50, 100, 200];

export function IndicatorSelector({
  configs,
  onConfigsChange,
  onEditConfig,
}: IndicatorSelectorProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'ALL' | 'FAVORITES' | IndicatorCategory>('ALL');
  const [favorites, setFavorites] = useState<IndicatorKind[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [recent, setRecent] = useState<IndicatorKind[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
    } catch {
      // Ignore storage error
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      // Ignore storage error
    }
  }, [recent]);

  function recordRecent(kind: IndicatorKind) {
    setRecent((prev) => [kind, ...prev.filter((k) => k !== kind)].slice(0, 6));
  }

  function toggleFavorite(kind: IndicatorKind) {
    setFavorites((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [kind, ...prev]
    );
  }

  function handleAdd(entry: IndicatorCatalogEntry, customParams?: Record<string, number>, color?: string, width?: number) {
    const created = createIndicatorFromCatalog(entry, customParams, color, width ?? 2);
    onConfigsChange([...configs, created]);
    recordRecent(entry.kind);
    onEditConfig(created.id);
  }

  function handleAddQuickEma(period: number) {
    const existing = configs.find((c) => c.kind === 'EMA' && c.params.period === period);
    if (existing) {
      onEditConfig(existing.id);
      return;
    }
    const emaEntry = INDICATOR_CATALOG.find((e) => e.kind === 'EMA')!;
    const palette: Record<number, string> = {
      9: '#38BDF8',
      20: '#F59E0B',
      50: '#A855F7',
      100: '#10B981',
      200: '#EF4444',
    };
    handleAdd(emaEntry, { period }, palette[period] || emaEntry.defaultColor, period >= 100 ? 2 : 1);
  }

  const q = search.trim().toLowerCase();
  const filteredCatalog = INDICATOR_CATALOG.filter((entry) => {
    if (category === 'FAVORITES' && !favorites.includes(entry.kind)) return false;
    if (category !== 'ALL' && category !== 'FAVORITES' && entry.category !== category) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.kind.toLowerCase().includes(q) ||
      entry.description.toLowerCase().includes(q)
    );
  });

  const recentEntries = recent
    .map((k) => INDICATOR_CATALOG.find((e) => e.kind === k))
    .filter((e): e is IndicatorCatalogEntry => Boolean(e));

  return (
    <div className="space-y-3">
      {/* Search & Clear All */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 tp-dim absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search indicators (EMA, RSI, MACD, Supertrend...)"
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-text focus:outline-none focus:border-sky-500"
          />
        </div>
        {configs.length > 0 && (
          <button
            type="button"
            onClick={() => onConfigsChange([])}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
            title="Clear all active indicators"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All
          </button>
        )}
      </div>

      {/* Category Tabs */}
      <div className="flex flex-wrap gap-1">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
              category === c.id
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-400'
                : 'tp-inset tp-border tp-muted hover:tp-text'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Recently Used */}
      {recentEntries.length > 0 && !q && category === 'ALL' && (
        <div className="rounded-xl border tp-border tp-inset p-2.5 space-y-1.5">
          <div className="text-[10px] font-mono uppercase tp-dim flex items-center gap-1">
            <Clock className="w-3 h-3 text-sky-400" />
            Recently Used
          </div>
          <div className="flex flex-wrap gap-1.5">
            {recentEntries.map((entry) => {
              const active = configs.find((c) => c.kind === entry.kind);
              return (
                <button
                  key={entry.kind}
                  type="button"
                  onClick={() => (active ? onEditConfig(active.id) : handleAdd(entry))}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface text-[11px] font-mono tp-text hover:border-sky-500/50 cursor-pointer"
                >
                  {active ? (
                    <SlidersHorizontal className="w-2.5 h-2.5 text-emerald-400" />
                  ) : (
                    <Plus className="w-2.5 h-2.5 text-sky-400" />
                  )}
                  {entry.kind}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Quick EMA Presets */}
      {(category === 'ALL' || category === 'TREND') && !q && (
        <div className="rounded-xl border tp-border tp-inset p-2.5 space-y-1.5">
          <div className="text-[10px] font-mono uppercase tp-dim">Quick Add EMA Presets</div>
          <div className="flex flex-wrap gap-1.5">
            {EMA_QUICK_PERIODS.map((p) => {
              const existing = configs.find((c) => c.kind === 'EMA' && c.params.period === p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleAddQuickEma(p)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-mono cursor-pointer ${
                    existing
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                      : 'tp-border tp-surface tp-text hover:border-sky-500/50'
                  }`}
                >
                  {existing ? (
                    <SlidersHorizontal className="w-3 h-3" />
                  ) : (
                    <Plus className="w-3 h-3 text-sky-400" />
                  )}
                  EMA {p}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Catalog List */}
      <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
        {filteredCatalog.length === 0 ? (
          <div className="py-8 text-center text-xs tp-muted">
            No matching indicators found.
          </div>
        ) : (
          filteredCatalog.map((entry) => {
            const activeMatches = configs.filter((c) => c.kind === entry.kind);
            const firstMatch = activeMatches[0] || null;
            const isFav = favorites.includes(entry.kind);

            return (
              <div
                key={entry.kind}
                className="rounded-xl border tp-border tp-inset p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => toggleFavorite(entry.kind)}
                      title={isFav ? 'Remove from favorites' : 'Save to favorites'}
                      className={`p-0.5 rounded cursor-pointer ${
                        isFav ? 'text-amber-400' : 'tp-dim hover:text-amber-400'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => (firstMatch ? onEditConfig(firstMatch.id) : handleAdd(entry))}
                      className="tp-indicator-clickable text-xs font-semibold tp-text hover:text-sky-400 cursor-pointer text-left"
                    >
                      {entry.name}
                    </button>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded border tp-border tp-dim">
                      {entry.placement}
                    </span>
                    {activeMatches.length > 0 && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                        Active ({activeMatches.length})
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] tp-muted mt-0.5">{entry.description}</p>
                </div>

                {/* Step 5: Check active state — configure/remove instead of accidental duplicates */}
                {firstMatch ? (
                  <div className="shrink-0 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onEditConfig(firstMatch.id)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 text-xs font-medium cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Configure
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onConfigsChange(configs.filter((c) => c.kind !== entry.kind))
                      }
                      title="Remove active indicator"
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAdd(entry)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
