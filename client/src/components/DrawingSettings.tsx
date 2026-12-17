import {
  Copy,
  Eye,
  EyeOff,
  Lock,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import {
  DRAWING_COLORS,
  type ChartDrawing,
  type DrawingStyle,
} from '../drawings/types';

interface DrawingSettingsProps {
  selectedDrawing: ChartDrawing | null;
  defaultStyle: DrawingStyle;
  onUpdateStyle: (style: Partial<DrawingStyle>) => void;
  onToggleLock: () => void;
  onToggleHidden: () => void;
  onDuplicate: () => void;
  onEditText: () => void;
  onDeleteSelected: () => void;
  onCloseSelection: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

export function DrawingSettings({
  selectedDrawing,
  defaultStyle,
  onUpdateStyle,
  onToggleLock,
  onToggleHidden,
  onDuplicate,
  onEditText,
  onDeleteSelected,
  onCloseSelection,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: DrawingSettingsProps) {
  const activeStyle = selectedDrawing ? selectedDrawing.style : defaultStyle;
  const opacityPct = Math.round((activeStyle.opacity ?? 1) * 100);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b tp-border tp-inset text-[11px]">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono uppercase tp-dim">
          {selectedDrawing
            ? `Selected: ${selectedDrawing.toolType.replace(/_/g, ' ')}`
            : 'Default Drawing Style'}
        </span>

        {/* Color Swatches + Color Picker */}
        <div className="flex items-center gap-1">
          {DRAWING_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onUpdateStyle({ color: c })}
              title={`Color ${c}`}
              className={`w-4 h-4 rounded-full border cursor-pointer ${
                activeStyle.color.toUpperCase() === c.toUpperCase()
                  ? 'ring-2 ring-sky-400 border-white'
                  : 'border-slate-600'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
          <input
            type="color"
            value={activeStyle.color.startsWith('#') ? activeStyle.color : '#38BDF8'}
            onChange={(e) => onUpdateStyle({ color: e.target.value })}
            title="Custom drawing color"
            className="w-5 h-4 rounded border tp-border bg-transparent cursor-pointer"
          />
        </div>

        {/* Line Style: Solid / Dashed / Dotted */}
        <select
          value={activeStyle.lineStyle}
          onChange={(e) =>
            onUpdateStyle({ lineStyle: e.target.value as DrawingStyle['lineStyle'] })
          }
          className="px-2 py-0.5 rounded border tp-border tp-surface tp-text font-mono text-[11px]"
          aria-label="Drawing line style"
        >
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
          <option value="dotted">Dotted</option>
        </select>

        {/* 1px - 5px Thickness Slider */}
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded border tp-border tp-surface">
          <span className="tp-dim font-mono text-[10px]">Width</span>
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            value={activeStyle.lineWidth}
            onChange={(e) => onUpdateStyle({ lineWidth: Number(e.target.value) })}
            aria-label="Drawing line thickness"
            className="w-16 accent-sky-500 cursor-pointer"
          />
          <span className="font-mono text-sky-400 font-semibold w-6 text-right">
            {activeStyle.lineWidth}px
          </span>
        </div>

        {/* Opacity Control */}
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded border tp-border tp-surface">
          <span className="tp-dim font-mono text-[10px]">Alpha</span>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.1}
            value={activeStyle.opacity ?? 1}
            onChange={(e) => onUpdateStyle({ opacity: Number(e.target.value) })}
            aria-label="Drawing opacity"
            className="w-14 accent-sky-500 cursor-pointer"
          />
          <span className="font-mono tp-muted w-8 text-right">{opacityPct}%</span>
        </div>
      </div>

      {/* Contextual Actions for Selected Drawing + Undo/Redo */}
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          className="p-1 rounded border tp-border tp-surface tp-muted hover:tp-text disabled:opacity-30 cursor-pointer"
        >
          <Undo2 className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          className="p-1 rounded border tp-border tp-surface tp-muted hover:tp-text disabled:opacity-30 cursor-pointer"
        >
          <Redo2 className="w-3 h-3" />
        </button>

        {selectedDrawing && (
          <>
            {(selectedDrawing.toolType === 'text' ||
              selectedDrawing.toolType === 'price_alert_line') && (
              <button
                type="button"
                onClick={onEditText}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface tp-text cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={onDuplicate}
              title="Duplicate selected drawing"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface tp-text hover:border-sky-500/40 cursor-pointer"
            >
              <Copy className="w-3 h-3 text-sky-400" />
              Duplicate
            </button>
            <button
              type="button"
              onClick={onToggleLock}
              title={selectedDrawing.locked ? 'Unlock' : 'Lock'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer ${
                selectedDrawing.locked
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                  : 'tp-border tp-surface tp-muted'
              }`}
            >
              {selectedDrawing.locked ? (
                <Lock className="w-3 h-3" />
              ) : (
                <Unlock className="w-3 h-3" />
              )}
              {selectedDrawing.locked ? 'Locked' : 'Lock'}
            </button>
            <button
              type="button"
              onClick={onToggleHidden}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface tp-muted cursor-pointer"
            >
              {selectedDrawing.hidden ? (
                <EyeOff className="w-3 h-3" />
              ) : (
                <Eye className="w-3 h-3" />
              )}
              {selectedDrawing.hidden ? 'Hidden' : 'Hide'}
            </button>
            <button
              type="button"
              onClick={onDeleteSelected}
              disabled={selectedDrawing.locked}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/30 text-rose-500 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Delete
            </button>
            <button
              type="button"
              onClick={onCloseSelection}
              title="Deselect drawing"
              className="p-1 rounded tp-muted hover:tp-text cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
