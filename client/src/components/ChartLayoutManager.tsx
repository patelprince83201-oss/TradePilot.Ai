import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  FolderOpen,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SavedChartLayout } from '../types';

interface ChartLayoutManagerProps {
  layouts: SavedChartLayout[];
  onSaveLayout: (name: string) => Promise<void>;
  onLoadLayout: (layout: SavedChartLayout) => void;
  onDeleteLayout: (id: string) => Promise<void>;
  onResetLayout: () => void;
  onDefaultLayout: () => void;
}

export function ChartLayoutManager({
  layouts,
  onSaveLayout,
  onLoadLayout,
  onDeleteLayout,
  onResetLayout,
  onDefaultLayout,
}: ChartLayoutManagerProps) {
  const [openMenu, setOpenMenu] = useState<'save' | 'layouts' | null>(null);
  const [layoutName, setLayoutName] = useState('');
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenMenu(null);
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, []);

  async function handleSaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!layoutName.trim()) return;
    setSaving(true);
    try {
      await onSaveLayout(layoutName.trim());
      setLayoutName('');
      setOpenMenu(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={containerRef} className="inline-flex items-center gap-1.5 relative">
      {/* Save Layout */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === 'save' ? null : 'save'))}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border tp-border tp-inset text-[11px] font-medium tp-text hover:border-emerald-500/40 cursor-pointer"
          title="Save active chart indicators, drawings & layout"
        >
          <Bookmark className="w-3 h-3 text-emerald-500" />
          Save Layout
        </button>

        {openMenu === 'save' && (
          <form
            onSubmit={handleSaveSubmit}
            className="absolute right-0 mt-1.5 z-40 w-64 rounded-xl border tp-border tp-surface p-3 shadow-2xl space-y-2"
          >
            <div className="text-xs font-semibold tp-text">
              Save Chart Layout + Indicators + Drawings
            </div>
            <input
              type="text"
              required
              autoFocus
              maxLength={60}
              value={layoutName}
              onChange={(e) => setLayoutName(e.target.value)}
              placeholder="e.g. BTC 1H Clean Breakout"
              className="w-full px-2.5 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-text focus:outline-none focus:border-emerald-500"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setOpenMenu(null)}
                className="px-2.5 py-1 rounded text-xs tp-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1 rounded bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Load / Reset / Default Layouts */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === 'layouts' ? null : 'layouts'))}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border tp-border tp-inset text-[11px] font-medium tp-text hover:border-sky-500/40 cursor-pointer"
          title="Load, Reset, or apply Default Chart Layout"
        >
          <FolderOpen className="w-3 h-3 text-sky-500" />
          Layouts ({layouts.length})
        </button>

        {openMenu === 'layouts' && (
          <div className="absolute right-0 mt-1.5 z-40 w-72 rounded-xl border tp-border tp-surface p-2 shadow-2xl space-y-2">
            {/* Quick Reset & Default Actions */}
            <div className="grid grid-cols-2 gap-1.5 pb-2 border-b tp-border">
              <button
                type="button"
                onClick={() => {
                  onDefaultLayout();
                  setOpenMenu(null);
                }}
                className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border tp-border tp-inset text-[11px] font-medium tp-text hover:border-sky-500/40 cursor-pointer"
                title="Apply clean default chart layout (no auto indicators)"
              >
                <Sparkles className="w-3 h-3 text-sky-400" />
                Default Layout
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetLayout();
                  setOpenMenu(null);
                }}
                className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border tp-border tp-inset text-[11px] font-medium tp-text hover:border-amber-500/40 cursor-pointer"
                title="Reset active chart indicators & drawings"
              >
                <RotateCcw className="w-3 h-3 text-amber-400" />
                Reset Layout
              </button>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1">
              {layouts.length === 0 ? (
                <div className="p-3 text-xs tp-muted text-center">
                  No saved custom layouts yet.
                </div>
              ) : (
                layouts.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-500/10"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onLoadLayout(l);
                        setOpenMenu(null);
                      }}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="text-xs font-medium tp-text truncate">{l.name}</div>
                      <div className="text-[10px] font-mono tp-dim">
                        {l.symbol} · {l.timeframe} · {l.drawings?.length || 0} drawings ·{' '}
                        {l.indicators?.length || 0} ind
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteLayout(l.id)}
                      className="p-1 tp-dim hover:text-rose-500 cursor-pointer"
                      title="Delete saved layout"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
