import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, MoreVertical } from 'lucide-react';
import {
  formatIndicatorLabel,
  INDICATOR_CATALOG,
  type IndicatorConfig,
} from '../indicators/types';
import { IndicatorContextMenu } from './IndicatorContextMenu';
import { IndicatorSettings } from './IndicatorSettings';

interface ActiveIndicatorsProps {
  configs: IndicatorConfig[];
  onConfigsChange: (next: IndicatorConfig[]) => void;
  hasRealVolume: boolean;
  isChartReady: boolean;
}

export function ActiveIndicators({
  configs,
  onConfigsChange,
  hasRealVolume,
  isChartReady,
}: ActiveIndicatorsProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
        setEditingId(null);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenMenuId(null);
        setEditingId(null);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  if (configs.length === 0) return null;

  const editingConfig = configs.find((c) => c.id === editingId) || null;

  function updateOne(nextCfg: IndicatorConfig) {
    onConfigsChange(configs.map((c) => (c.id === nextCfg.id ? nextCfg : c)));
  }

  function removeOne(id: string) {
    onConfigsChange(configs.filter((c) => c.id !== id));
    if (openMenuId === id) setOpenMenuId(null);
    if (editingId === id) setEditingId(null);
  }

  function duplicateOne(cfg: IndicatorConfig) {
    const copy: IndicatorConfig = {
      ...cfg,
      id: `${cfg.kind.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      params: { ...cfg.params },
    };
    onConfigsChange([...configs, copy]);
    setOpenMenuId(null);
    setEditingId(copy.id);
  }

  function resetOne(cfg: IndicatorConfig) {
    const meta = INDICATOR_CATALOG.find((e) => e.kind === cfg.kind);
    if (!meta) return;
    updateOne({
      ...cfg,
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
      label: formatIndicatorLabel(cfg.kind, meta.defaultParams),
    });
    setOpenMenuId(null);
  }

  return (
    <div ref={containerRef} className="relative border-b tp-border tp-inset px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-mono uppercase tp-dim mr-1">Active:</span>
        {configs.map((cfg) => {
          const volUnavailable =
            !hasRealVolume &&
            isChartReady &&
            (cfg.kind === 'VWAP' ||
              cfg.kind === 'VOLUME' ||
              cfg.kind === 'OBV' ||
              cfg.kind === 'VOLUME_PROFILE');
          const menuOpen = openMenuId === cfg.id;
          const isEditing = editingId === cfg.id;

          return (
            <div key={cfg.id} className="relative inline-flex items-center">
              <div
                data-indicator-pill={cfg.id}
                className={`tp-indicator-clickable inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-mono transition ${
                  isEditing
                    ? 'border-sky-500 bg-sky-500/15 tp-text'
                    : cfg.visible
                      ? 'tp-border tp-surface tp-text hover:border-sky-500/50'
                      : 'tp-border opacity-55 tp-dim hover:border-sky-500/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    setEditingId((prev) => (prev === cfg.id ? null : cfg.id));
                  }}
                  title="Click to configure indicator"
                  className="tp-indicator-clickable inline-flex items-center gap-1.5 cursor-pointer hover:text-sky-400"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: cfg.color }}
                  />
                  <span>{cfg.label}</span>
                  {volUnavailable && (
                    <span className="text-[9px] text-amber-500">(No Vol)</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => updateOne({ ...cfg, visible: !cfg.visible })}
                  title={cfg.visible ? 'Hide indicator' : 'Show indicator'}
                  className="tp-indicator-clickable p-0.5 tp-muted hover:tp-text cursor-pointer"
                >
                  {cfg.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                </button>

                <button
                  type="button"
                  aria-label={`${cfg.label} menu`}
                  title="Indicator menu"
                  onClick={() => {
                    setEditingId(null);
                    setOpenMenuId((prev) => (prev === cfg.id ? null : cfg.id));
                  }}
                  className={`tp-indicator-clickable p-0.5 rounded cursor-pointer ${
                    menuOpen ? 'text-sky-400 bg-sky-500/15' : 'tp-muted hover:tp-text'
                  }`}
                >
                  <MoreVertical className="w-3 h-3" />
                </button>
              </div>

              {menuOpen && (
                <div className="absolute left-0 top-full mt-1 z-40">
                  <IndicatorContextMenu
                    config={cfg}
                    onEditSettings={() => {
                      setOpenMenuId(null);
                      setEditingId(cfg.id);
                    }}
                    onToggleVisibility={() => {
                      updateOne({ ...cfg, visible: !cfg.visible });
                      setOpenMenuId(null);
                    }}
                    onDuplicate={() => duplicateOne(cfg)}
                    onMovePane={() => {
                      updateOne({
                        ...cfg,
                        placement: cfg.placement === 'OVERLAY' ? 'PANE' : 'OVERLAY',
                      });
                      setOpenMenuId(null);
                    }}
                    onResetSettings={() => resetOne(cfg)}
                    onDelete={() => removeOne(cfg.id)}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Inline Popover Settings Editor (Desktop & Mobile responsive) */}
      {editingConfig && (
        <div className="mt-2 sm:max-w-md z-30">
          <IndicatorSettings
            config={editingConfig}
            onChange={updateOne}
            onRemove={removeOne}
            onClose={() => setEditingId(null)}
            compact
          />
        </div>
      )}
    </div>
  );
}
