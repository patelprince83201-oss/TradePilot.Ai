import { useEffect, useState } from 'react';
import {
  Bookmark,
  Copy,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { IndicatorConfig, IndicatorPreset } from '../indicators/types';
import { IndicatorSelector } from './IndicatorSelector';
import { IndicatorSettings } from './IndicatorSettings';

interface IndicatorsManagerModalProps {
  open: boolean;
  onClose: () => void;
  configs: IndicatorConfig[];
  onConfigsChange: (next: IndicatorConfig[]) => void;
  presets: IndicatorPreset[];
  onSavePreset: (name: string) => Promise<void>;
  onLoadPreset: (preset: IndicatorPreset) => void;
  onDeletePreset: (id: string) => Promise<void>;
  initialEditingId?: string | null;
}

export function IndicatorsManagerModal({
  open,
  onClose,
  configs,
  onConfigsChange,
  presets,
  onSavePreset,
  onLoadPreset,
  onDeletePreset,
  initialEditingId = null,
}: IndicatorsManagerModalProps) {
  const [editingId, setEditingId] = useState<string | null>(initialEditingId);
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  useEffect(() => {
    setEditingId(initialEditingId);
  }, [initialEditingId, open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  function updateOne(nextCfg: IndicatorConfig) {
    onConfigsChange(configs.map((c) => (c.id === nextCfg.id ? nextCfg : c)));
  }

  function duplicateOne(cfg: IndicatorConfig) {
    const copy: IndicatorConfig = {
      ...cfg,
      id: `${cfg.kind.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      params: { ...cfg.params },
    };
    onConfigsChange([...configs, copy]);
    setEditingId(copy.id);
  }

  function removeOne(id: string) {
    onConfigsChange(configs.filter((c) => c.id !== id));
    if (editingId === id) setEditingId(null);
  }

  async function handleSavePreset(e: React.FormEvent) {
    e.preventDefault();
    if (!presetName.trim()) return;
    setSavingPreset(true);
    try {
      await onSavePreset(presetName.trim());
      setPresetName('');
    } finally {
      setSavingPreset(false);
    }
  }

  const editingConfig = configs.find((c) => c.id === editingId) || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[90vh] rounded-2xl border tp-border tp-surface shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b tp-border tp-elevated flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tp-text">
              Technical Indicators Studio
            </h2>
            <p className="text-xs tp-muted">
              Search Trend, Momentum, Volatility & Volume tools. Customize parameters, line thickness (1–5px), styles & presets.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close indicators menu"
            className="p-1.5 rounded-lg tp-muted hover:tp-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: IndicatorSelector */}
          <div className="lg:col-span-6">
            <IndicatorSelector
              configs={configs}
              onConfigsChange={onConfigsChange}
              onEditConfig={(id) => setEditingId(id)}
            />
          </div>

          {/* Right: Active Indicators + IndicatorSettings + Presets */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-xl border tp-border tp-inset p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold tp-text">
                  Active Chart Indicators ({configs.length})
                </div>
                {configs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onConfigsChange([]);
                      setEditingId(null);
                    }}
                    className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {configs.length === 0 ? (
                <p className="text-xs tp-muted py-3 text-center">
                  Clean chart mode: no indicators active. Select any indicator on the left to add it.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {configs.map((cfg) => (
                    <div
                      key={cfg.id}
                      className={`tp-indicator-clickable flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                        editingId === cfg.id
                          ? 'border-sky-500/60 bg-sky-500/10'
                          : 'tp-border tp-surface hover:border-sky-500/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setEditingId(cfg.id)}
                        className="tp-indicator-clickable flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cfg.color }}
                        />
                        <span className="text-xs font-mono tp-text truncate">{cfg.label}</span>
                        <span className="text-[9px] font-mono tp-dim">{cfg.placement}</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateOne({ ...cfg, visible: !cfg.visible })}
                          className="p-1 tp-muted hover:tp-text cursor-pointer"
                          title={cfg.visible ? 'Hide' : 'Show'}
                        >
                          {cfg.visible ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-amber-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateOne(cfg)}
                          className="p-1 tp-muted hover:text-sky-400 cursor-pointer"
                          title="Duplicate indicator"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(cfg.id)}
                          className="p-1 tp-muted hover:text-sky-500 cursor-pointer"
                          title="Configure settings"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeOne(cfg.id)}
                          className="p-1 tp-dim hover:text-rose-500 cursor-pointer"
                          title="Remove"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {editingConfig && (
              <IndicatorSettings
                config={editingConfig}
                onChange={updateOne}
                onRemove={removeOne}
                onClose={() => setEditingId(null)}
              />
            )}

            {/* Save / Load Presets */}
            <div className="rounded-xl border tp-border tp-inset p-3.5 space-y-2.5">
              <div className="text-xs font-semibold tp-text flex items-center gap-1.5">
                <Bookmark className="w-3.5 h-3.5 text-emerald-500" />
                Saved Indicator Presets
              </div>
              <form onSubmit={handleSavePreset} className="flex gap-2">
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Preset name (e.g. Swing EMA + ADX)..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg border tp-border tp-surface text-xs tp-text"
                />
                <button
                  type="submit"
                  disabled={savingPreset || configs.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-40"
                >
                  Save Preset
                </button>
              </form>

              {presets.length > 0 && (
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {presets.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border tp-border tp-surface px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => onLoadPreset(p)}
                        className="text-left text-xs tp-text hover:text-sky-500 font-medium cursor-pointer flex-1 truncate"
                      >
                        {p.name}{' '}
                        <span className="text-[10px] font-mono tp-dim">
                          ({p.configs.length} indicators)
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePreset(p.id)}
                        className="p-1 tp-dim hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
