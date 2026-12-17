import { RotateCcw, Trash2, Eye, EyeOff, X } from 'lucide-react';
import { DRAWING_COLORS } from '../drawings/types';
import {
  formatIndicatorLabel,
  INDICATOR_CATALOG,
  type IndicatorConfig,
  type IndicatorLineStyle,
  type IndicatorSource,
} from '../indicators/types';

interface IndicatorSettingsProps {
  config: IndicatorConfig;
  onChange: (next: IndicatorConfig) => void;
  onRemove: (id: string) => void;
  onClose?: () => void;
  compact?: boolean;
}

const SOURCES: Array<{ id: IndicatorSource; label: string }> = [
  { id: 'close', label: 'Close' },
  { id: 'open', label: 'Open' },
  { id: 'high', label: 'High' },
  { id: 'low', label: 'Low' },
  { id: 'hl2', label: 'HL2 (H+L)/2' },
  { id: 'hlc3', label: 'HLC3 (H+L+C)/3' },
];

const LINE_STYLES: Array<{ id: IndicatorLineStyle; label: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed' },
  { id: 'dotted', label: 'Dotted' },
];

export function IndicatorSettings({
  config,
  onChange,
  onRemove,
  onClose,
  compact = false,
}: IndicatorSettingsProps) {
  const meta = INDICATOR_CATALOG.find((e) => e.kind === config.kind);
  if (!meta) return null;

  function patch(partial: Partial<IndicatorConfig>) {
    const nextParams = partial.params ?? config.params;
    onChange({
      ...config,
      ...partial,
      label: formatIndicatorLabel(config.kind, nextParams),
    });
  }

  function resetToDefaults() {
    if (!meta) return;
    onChange({
      ...config,
      placement: meta.placement,
      visible: true,
      color: meta.defaultColor,
      secondaryColor: meta.secondaryColor,
      tertiaryColor: meta.tertiaryColor,
      lineWidth: 2,
      lineStyle: meta.defaultLineStyle || 'solid',
      opacity: 1,
      source: meta.supportsSource ? 'close' : undefined,
      precision: undefined,
      fillVisible: meta.supportsFill ? (meta.defaultFillVisible ?? true) : undefined,
      params: { ...meta.defaultParams },
      label: formatIndicatorLabel(config.kind, meta.defaultParams),
    });
  }

  const supportsThickness = meta.supportsThickness !== false;
  const supportsLineStyle = meta.supportsLineStyle !== false;

  return (
    <div
      className={`rounded-xl border border-sky-500/40 tp-surface shadow-xl space-y-3 ${
        compact ? 'p-3' : 'p-3.5'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b tp-border">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: config.color }}
          />
          <span className="text-xs font-semibold tp-text truncate">
            {config.label} Settings
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => patch({ visible: !config.visible })}
            title={config.visible ? 'Hide indicator' : 'Show indicator'}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-inset text-[11px] tp-muted hover:tp-text cursor-pointer"
          >
            {config.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-amber-500" />}
            {config.visible ? 'Visible' : 'Hidden'}
          </button>
          <button
            type="button"
            onClick={resetToDefaults}
            title="Reset indicator parameters and styles"
            className="p-1 rounded border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onRemove(config.id)}
            title="Delete indicator"
            className="p-1 rounded border border-rose-500/30 text-rose-500 hover:bg-rose-500/15 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close settings"
              className="p-1 tp-muted hover:tp-text cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Period Chips for EMA / SMA / WMA */}
      {meta.quickPeriods && meta.quickPeriods.length > 0 && (
        <div className="space-y-1">
          <span className="block text-[10px] font-mono uppercase tp-dim">Quick Period</span>
          <div className="flex flex-wrap gap-1">
            {meta.quickPeriods.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => patch({ params: { ...config.params, period: p } })}
                className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer ${
                  config.params.period === p
                    ? 'bg-sky-500/20 border-sky-500 text-sky-400 font-semibold'
                    : 'tp-border tp-inset tp-muted hover:tp-text'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Calculation Parameters */}
      {Object.keys(meta.paramLabels).length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {Object.entries(meta.paramLabels).map(([pKey, pMeta]) => (
            <div key={pKey}>
              <label className="block text-[10px] tp-muted mb-1">{pMeta.label}</label>
              <input
                type="number"
                min={pMeta.min}
                max={pMeta.max}
                step={pMeta.step ?? 1}
                value={config.params[pKey] ?? meta.defaultParams[pKey]}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (!Number.isFinite(raw)) return;
                  const clamped = Math.min(pMeta.max, Math.max(pMeta.min, raw));
                  patch({ params: { ...config.params, [pKey]: clamped } });
                }}
                className="w-full px-2.5 py-1 rounded border tp-border tp-inset text-xs font-mono tp-text focus:outline-none focus:border-sky-500"
              />
            </div>
          ))}
        </div>
      )}

      {/* Source & Precision (only when supported) */}
      {(meta.supportsSource || meta.supportsPrecision || meta.supportsFill) && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {meta.supportsSource && (
            <div>
              <label className="block text-[10px] tp-muted mb-1">Source</label>
              <select
                value={config.source || 'close'}
                onChange={(e) => patch({ source: e.target.value as IndicatorSource })}
                className="tp-indicator-clickable w-full px-2 py-1 rounded border tp-border tp-inset text-xs tp-text font-mono cursor-pointer"
              >
                {SOURCES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {meta.supportsPrecision && (
            <div>
              <label className="block text-[10px] tp-muted mb-1">Precision</label>
              <select
                value={config.precision === undefined ? 'auto' : String(config.precision)}
                onChange={(e) => {
                  const val = e.target.value;
                  patch({ precision: val === 'auto' ? undefined : Number(val) });
                }}
                className="tp-indicator-clickable w-full px-2 py-1 rounded border tp-border tp-inset text-xs tp-text font-mono cursor-pointer"
              >
                <option value="auto">Auto</option>
                {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                  <option key={p} value={p}>
                    {p} decimals
                  </option>
                ))}
              </select>
            </div>
          )}

          {meta.supportsFill && (
            <div className="flex items-end">
              <label className="flex items-center gap-2 px-2.5 py-1.5 rounded border tp-border tp-inset text-xs tp-text cursor-pointer w-full">
                <input
                  type="checkbox"
                  checked={config.fillVisible !== false}
                  onChange={(e) => patch({ fillVisible: e.target.checked })}
                  className="accent-sky-500 cursor-pointer"
                />
                <span>Show Zone / Fill</span>
              </label>
            </div>
          )}
        </div>
      )}

      {/* Colors */}
      <div className="space-y-2 pt-1 border-t tp-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] tp-muted">
            {meta.primaryColorLabel || 'Primary Color'}:
          </span>
          <div className="flex items-center gap-1.5">
            {DRAWING_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => patch({ color: col })}
                title={col}
                className={`w-4 h-4 rounded-full border cursor-pointer ${
                  config.color.toUpperCase() === col.toUpperCase()
                    ? 'ring-2 ring-sky-400 border-white'
                    : 'border-slate-600'
                }`}
                style={{ backgroundColor: col }}
              />
            ))}
            <input
              type="color"
              value={config.color.startsWith('#') ? config.color : '#38BDF8'}
              onChange={(e) => patch({ color: e.target.value })}
              title="Custom color picker"
              className="w-6 h-5 rounded border tp-border bg-transparent cursor-pointer"
            />
          </div>
        </div>

        {meta.secondaryColor && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] tp-muted">
              {meta.secondaryColorLabel || 'Secondary Color'}:
            </span>
            <div className="flex items-center gap-1.5">
              {DRAWING_COLORS.slice(0, 5).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => patch({ secondaryColor: col })}
                  className={`w-3.5 h-3.5 rounded-full border cursor-pointer ${
                    (config.secondaryColor || '').toUpperCase() === col.toUpperCase()
                      ? 'ring-2 ring-sky-400 border-white'
                      : 'border-slate-600'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
              <input
                type="color"
                value={
                  (config.secondaryColor || meta.secondaryColor).startsWith('#')
                    ? config.secondaryColor || meta.secondaryColor
                    : '#F59E0B'
                }
                onChange={(e) => patch({ secondaryColor: e.target.value })}
                title="Custom secondary color"
                className="w-6 h-5 rounded border tp-border bg-transparent cursor-pointer"
              />
            </div>
          </div>
        )}

        {meta.tertiaryColor && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] tp-muted">
              {meta.tertiaryColorLabel || 'Third Color'}:
            </span>
            <div className="flex items-center gap-1.5">
              {DRAWING_COLORS.slice(0, 5).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => patch({ tertiaryColor: col })}
                  className={`w-3.5 h-3.5 rounded-full border cursor-pointer ${
                    (config.tertiaryColor || meta.tertiaryColor || '').toUpperCase() ===
                    col.toUpperCase()
                      ? 'ring-2 ring-sky-400 border-white'
                      : 'border-slate-600'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
              <input
                type="color"
                value={
                  (config.tertiaryColor || meta.tertiaryColor).startsWith('#')
                    ? config.tertiaryColor || meta.tertiaryColor
                    : '#10B981'
                }
                onChange={(e) => patch({ tertiaryColor: e.target.value })}
                title="Custom third color"
                className="w-6 h-5 rounded border tp-border bg-transparent cursor-pointer"
              />
            </div>
          </div>
        )}
      </div>

      {/* Thickness Slider (1px - 5px), Line Style & Opacity */}
      <div className="space-y-2.5 pt-1 border-t tp-border">
        {supportsThickness && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="tp-muted">Line Thickness</span>
              <span className="font-mono font-semibold text-sky-400">
                {config.lineWidth}px
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono tp-dim">1px</span>
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                value={config.lineWidth}
                onChange={(e) => patch({ lineWidth: Number(e.target.value) })}
                aria-label="Indicator line thickness"
                className="flex-1 accent-sky-500 cursor-pointer"
              />
              <span className="text-[10px] font-mono tp-dim">5px</span>
            </div>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => patch({ lineWidth: w })}
                  className={`flex-1 py-0.5 rounded text-[10px] font-mono border cursor-pointer ${
                    config.lineWidth === w
                      ? 'bg-sky-500/20 border-sky-500 text-sky-400 font-semibold'
                      : 'tp-border tp-inset tp-muted hover:tp-text'
                  }`}
                >
                  {w}px
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {supportsLineStyle && (
            <div>
              <label className="block text-[10px] tp-muted mb-1">Line Style</label>
              <div className="flex rounded-lg border tp-border overflow-hidden">
                {LINE_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => patch({ lineStyle: st.id })}
                    className={`flex-1 py-1 text-[11px] font-medium cursor-pointer ${
                      (config.lineStyle || 'solid') === st.id
                        ? 'bg-sky-500/20 text-sky-400 font-semibold'
                        : 'tp-inset tp-muted hover:tp-text'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between text-[10px] tp-muted mb-1">
              <span>Opacity</span>
              <span className="font-mono text-sky-400">
                {Math.round((config.opacity ?? 1) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.1}
              value={config.opacity ?? 1}
              onChange={(e) => patch({ opacity: Number(e.target.value) })}
              aria-label="Indicator opacity"
              className="w-full accent-sky-500 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
