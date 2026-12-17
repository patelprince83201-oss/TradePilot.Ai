import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BellPlus,
  CalendarRange,
  Circle,
  Columns3,
  Eye,
  EyeOff,
  GitCommitHorizontal,
  Info,
  Layers,
  Lock,
  Minus,
  MousePointer2,
  MoveDiagonal,
  Paintbrush,
  Pencil,
  Percent,
  Redo2,
  Ruler,
  Scale,
  SeparatorVertical,
  Square,
  TrendingUp,
  Type,
  Trash2,
  Undo2,
  Unlock,
} from 'lucide-react';
import {
  DRAWING_COLORS,
  type ChartDrawing,
  type DrawingStyle,
  type DrawingToolType,
} from '../drawings/types';

interface DrawingToolbarProps {
  activeTool: DrawingToolType;
  onSelectTool: (tool: DrawingToolType) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  hideAll: boolean;
  onToggleHideAll: () => void;
  onClearAll: () => void;
  drawingsCount: number;
}

const TOOL_GROUPS: Array<{
  group: string;
  tools: Array<{ id: DrawingToolType; label: string; icon: React.ReactNode }>;
}> = [
  {
    group: 'Basic',
    tools: [
      { id: 'select', label: 'Cursor / Crosshair', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
      { id: 'horizontal_line', label: 'Horizontal Line', icon: <Minus className="w-3.5 h-3.5" /> },
      { id: 'vertical_line', label: 'Vertical Line', icon: <SeparatorVertical className="w-3.5 h-3.5" /> },
      { id: 'trend_line', label: 'Trend Line', icon: <TrendingUp className="w-3.5 h-3.5" /> },
      { id: 'ray', label: 'Ray', icon: <MoveDiagonal className="w-3.5 h-3.5" /> },
      { id: 'extended_line', label: 'Extended Line', icon: <GitCommitHorizontal className="w-3.5 h-3.5" /> },
      { id: 'info_line', label: 'Info Line', icon: <Info className="w-3.5 h-3.5" /> },
    ],
  },
  {
    group: 'Advanced',
    tools: [
      { id: 'parallel_channel', label: 'Parallel Channel', icon: <Columns3 className="w-3.5 h-3.5" /> },
      { id: 'regression_trend', label: 'Regression Trend', icon: <Activity className="w-3.5 h-3.5" /> },
      { id: 'rectangle', label: 'Rectangle', icon: <Square className="w-3.5 h-3.5" /> },
      { id: 'circle', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
      { id: 'fib_retracement', label: 'Fibonacci Retracement', icon: <Percent className="w-3.5 h-3.5" /> },
      { id: 'fib_extension', label: 'Fibonacci Extension', icon: <Percent className="w-3.5 h-3.5 rotate-45" /> },
      { id: 'fib_channel', label: 'Fibonacci Channel', icon: <Columns3 className="w-3.5 h-3.5 text-sky-400" /> },
      { id: 'brush', label: 'Brush', icon: <Paintbrush className="w-3.5 h-3.5" /> },
      { id: 'text', label: 'Text Annotation', icon: <Type className="w-3.5 h-3.5" /> },
      { id: 'arrow', label: 'Arrow', icon: <ArrowRight className="w-3.5 h-3.5" /> },
      { id: 'price_range', label: 'Price Range', icon: <Ruler className="w-3.5 h-3.5" /> },
      { id: 'date_range', label: 'Date Range', icon: <CalendarRange className="w-3.5 h-3.5" /> },
    ],
  },
  {
    group: 'Trading',
    tools: [
      { id: 'long_position', label: 'Long Position Tool', icon: <ArrowUpRight className="w-3.5 h-3.5 text-emerald-500" /> },
      { id: 'short_position', label: 'Short Position Tool', icon: <ArrowDownRight className="w-3.5 h-3.5 text-rose-500" /> },
      { id: 'risk_reward', label: 'Risk/Reward Measurement', icon: <Scale className="w-3.5 h-3.5 text-sky-400" /> },
      { id: 'price_alert_line', label: 'Price Alert Line', icon: <BellPlus className="w-3.5 h-3.5 text-amber-400" /> },
      { id: 'sr_zone', label: 'Support/Resistance Zone', icon: <Layers className="w-3.5 h-3.5 text-emerald-400" /> },
    ],
  },
];

export function DrawingToolbar({
  activeTool,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  hideAll,
  onToggleHideAll,
  onClearAll,
  drawingsCount,
}: DrawingToolbarProps) {
  return (
    <div className="flex flex-row lg:flex-col flex-wrap items-center gap-1 p-1.5 border-b lg:border-b-0 lg:border-r tp-border tp-elevated max-h-[540px] lg:overflow-y-auto">
      {TOOL_GROUPS.map((grp, gIdx) => (
        <div
          key={grp.group}
          className="flex flex-row lg:flex-col flex-wrap items-center gap-0.5"
        >
          {gIdx > 0 && <div className="w-px h-5 lg:w-6 lg:h-px bg-slate-500/30 my-0.5" />}
          {grp.tools.map((t) => {
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                title={`${grp.group}: ${t.label}`}
                aria-label={t.label}
                onClick={() => onSelectTool(t.id)}
                className={`p-1.5 rounded border cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-500'
                    : 'border-transparent tp-muted hover:tp-text hover:bg-slate-500/10'
                }`}
              >
                {t.icon}
              </button>
            );
          })}
        </div>
      ))}

      <div className="w-px h-5 lg:w-6 lg:h-px bg-slate-500/30 my-0.5" />

      <button
        type="button"
        title="Undo (Ctrl+Z)"
        aria-label="Undo drawing"
        disabled={!canUndo}
        onClick={onUndo}
        className="p-1.5 rounded tp-muted hover:tp-text disabled:opacity-30 cursor-pointer"
      >
        <Undo2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        title="Redo (Ctrl+Y)"
        aria-label="Redo drawing"
        disabled={!canRedo}
        onClick={onRedo}
        className="p-1.5 rounded tp-muted hover:tp-text disabled:opacity-30 cursor-pointer"
      >
        <Redo2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        title={hideAll ? 'Show All Drawings' : 'Hide All Drawings'}
        aria-label={hideAll ? 'Show All Drawings' : 'Hide All Drawings'}
        onClick={onToggleHideAll}
        className={`p-1.5 rounded cursor-pointer ${
          hideAll ? 'bg-amber-500/20 text-amber-500' : 'tp-muted hover:tp-text'
        }`}
      >
        {hideAll ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        title="Delete All Drawings"
        aria-label="Delete All Drawings"
        disabled={drawingsCount === 0}
        onClick={onClearAll}
        className="p-1.5 rounded tp-muted hover:text-rose-500 disabled:opacity-30 cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

interface DrawingPropertiesBarProps {
  selectedDrawing: ChartDrawing | null;
  defaultStyle: DrawingStyle;
  onUpdateStyle: (style: Partial<DrawingStyle>) => void;
  onToggleLock: () => void;
  onToggleHidden: () => void;
  onEditText: () => void;
  onDeleteSelected: () => void;
}

export function DrawingPropertiesBar({
  selectedDrawing,
  defaultStyle,
  onUpdateStyle,
  onToggleLock,
  onToggleHidden,
  onEditText,
  onDeleteSelected,
}: DrawingPropertiesBarProps) {
  const activeStyle = selectedDrawing ? selectedDrawing.style : defaultStyle;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b tp-border tp-inset text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono uppercase tp-dim">
          {selectedDrawing ? `Selected: ${selectedDrawing.toolType.replace(/_/g, ' ')}` : 'Default Style'}
        </span>

        <div className="flex items-center gap-1">
          {DRAWING_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onUpdateStyle({ color: c })}
              title={`Color ${c}`}
              className={`w-4 h-4 rounded-full border cursor-pointer ${
                activeStyle.color === c ? 'ring-2 ring-sky-400 border-white' : 'border-slate-600'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>

        <select
          value={activeStyle.lineStyle}
          onChange={(e) =>
            onUpdateStyle({ lineStyle: e.target.value as DrawingStyle['lineStyle'] })
          }
          className="px-2 py-0.5 rounded border tp-border tp-surface tp-text font-mono text-[11px]"
          aria-label="Line style"
        >
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
          <option value="dotted">Dotted</option>
        </select>

        <select
          value={activeStyle.lineWidth}
          onChange={(e) => onUpdateStyle({ lineWidth: Number(e.target.value) })}
          className="px-2 py-0.5 rounded border tp-border tp-surface tp-text font-mono text-[11px]"
          aria-label="Line thickness"
        >
          {[1, 2, 3, 4].map((w) => (
            <option key={w} value={w}>
              {w}px
            </option>
          ))}
        </select>
      </div>

      {selectedDrawing && (
        <div className="flex items-center gap-1">
          {selectedDrawing.toolType === 'text' && (
            <button
              type="button"
              onClick={onEditText}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface tp-text cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
              Edit Text
            </button>
          )}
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
            {selectedDrawing.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            {selectedDrawing.locked ? 'Locked' : 'Lock'}
          </button>
          <button
            type="button"
            onClick={onToggleHidden}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border tp-border tp-surface tp-muted cursor-pointer"
          >
            {selectedDrawing.hidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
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
        </div>
      )}
    </div>
  );
}
