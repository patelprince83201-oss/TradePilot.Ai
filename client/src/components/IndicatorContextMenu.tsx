import {
  ArrowDownUp,
  Copy,
  Eye,
  EyeOff,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { INDICATOR_CATALOG, type IndicatorConfig } from '../indicators/types';

interface IndicatorContextMenuProps {
  config: IndicatorConfig;
  onEditSettings: () => void;
  onToggleVisibility: () => void;
  onDuplicate: () => void;
  onMovePane: () => void;
  onResetSettings: () => void;
  onDelete: () => void;
}

export function IndicatorContextMenu({
  config,
  onEditSettings,
  onToggleVisibility,
  onDuplicate,
  onMovePane,
  onResetSettings,
  onDelete,
}: IndicatorContextMenuProps) {
  const meta = INDICATOR_CATALOG.find((e) => e.kind === config.kind);
  const canMovePane = Boolean(meta?.canMovePane);
  const targetPaneLabel =
    config.placement === 'OVERLAY' ? 'Move to Separate Pane' : 'Move to Main Price Chart';

  return (
    <div
      role="menu"
      aria-label={`${config.label} options`}
      className="w-52 rounded-xl border tp-border tp-surface shadow-2xl py-1.5 text-xs z-40"
    >
      <button
        type="button"
        role="menuitem"
        onClick={onEditSettings}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left tp-text hover:bg-sky-500/10 cursor-pointer"
      >
        <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
        Edit Settings
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={onToggleVisibility}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left tp-text hover:bg-sky-500/10 cursor-pointer"
      >
        {config.visible ? (
          <>
            <EyeOff className="w-3.5 h-3.5 text-amber-400" />
            Hide Indicator
          </>
        ) : (
          <>
            <Eye className="w-3.5 h-3.5 text-emerald-400" />
            Show Indicator
          </>
        )}
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={onDuplicate}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left tp-text hover:bg-sky-500/10 cursor-pointer"
      >
        <Copy className="w-3.5 h-3.5 text-sky-400" />
        Duplicate
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!canMovePane}
        onClick={onMovePane}
        title={canMovePane ? targetPaneLabel : 'Pane placement is fixed for this indicator scale'}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left tp-text hover:bg-sky-500/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        <ArrowDownUp className="w-3.5 h-3.5 text-purple-400" />
        <span className="truncate">{canMovePane ? targetPaneLabel : 'Fixed Scale Pane'}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={onResetSettings}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left tp-text hover:bg-sky-500/10 cursor-pointer"
      >
        <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
        Reset Settings
      </button>

      <div className="my-1 border-t tp-border" />

      <button
        type="button"
        role="menuitem"
        onClick={onDelete}
        className="tp-indicator-clickable w-full px-3 py-1.5 flex items-center gap-2 text-left text-rose-400 hover:bg-rose-500/15 cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
        Delete Indicator
      </button>
    </div>
  );
}
