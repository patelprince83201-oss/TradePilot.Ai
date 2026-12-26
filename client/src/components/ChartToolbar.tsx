import { useState } from 'react';
import {
  Activity,
  Bell,
  ChevronLeft,
  Eye,
  EyeOff,
  MoreVertical,
  Trash2,
} from 'lucide-react';
import type { IndicatorConfig } from '../indicators/types';
import type {
  AiAnalysisResult,
  HistoricalRangePreset,
  MarketInstrument,
  SavedChartLayout,
  Timeframe,
} from '../types';
import { ChartFullscreenControls } from './ChartFullscreen';
import { ChartLayoutManager } from './ChartLayoutManager';

interface ChartToolbarProps {
  symbol: string;
  instrument?: MarketInstrument;
  timeframe: Timeframe;
  supportedTimeframes: Timeframe[];
  onTimeframeChange: (tf: Timeframe) => void;
  historicalRange: HistoricalRangePreset;
  onHistoricalRangeChange: (range: HistoricalRangePreset) => void;
  hasMoreHistory?: boolean;
  earliestBarTime?: number;
  loadingOlderHistory?: boolean;
  onLoadOlderHistory?: (beforeTimeSec: number) => Promise<void>;
  indicatorConfigs: IndicatorConfig[];
  onOpenIndicators: () => void;
  alertSelectMode?: boolean;
  hasActiveAlert?: boolean;
  onToggleAlertSelectMode?: () => void;
  aiAnalysis?: AiAnalysisResult | null;
  aiDrawingsActive?: boolean;
  showAiLevels?: boolean;
  showAiTp1?: boolean;
  showAiTp2?: boolean;
  showAiSl?: boolean;
  onHideAiDrawings?: () => void;
  onShowAiDrawings?: () => void;
  onToggleAiLevels?: () => void;
  showAiBoxes?: boolean;
  onToggleAiBoxes?: () => void;
  onRemoveAiAnalysis?: () => void;
  layouts: SavedChartLayout[];
  onSaveLayout: (name: string) => Promise<void>;
  onLoadLayout: (layout: SavedChartLayout) => void;
  onDeleteLayout: (id: string) => Promise<void>;
  onResetLayout: () => void;
  onDefaultLayout: () => void;
  activeFullscreen: boolean;
  onEnterFullscreen: () => void;
  onExitFullscreen: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

const HISTORICAL_RANGES: Array<{ id: HistoricalRangePreset; label: string }> = [
  { id: '1D', label: '1D' },
  { id: '1W', label: '1W' },
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '1Y', label: '1Y' },
  { id: '2Y', label: '2Y' },
  { id: '3Y', label: '3Y' },
  { id: '5Y', label: '5Y' },
  { id: 'ALL', label: 'ALL' },
];

const TF_LABEL: Record<Timeframe, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
};

export function ChartToolbar({
  symbol,
  instrument,
  timeframe,
  supportedTimeframes,
  onTimeframeChange,
  historicalRange,
  onHistoricalRangeChange,
  hasMoreHistory = false,
  earliestBarTime,
  loadingOlderHistory = false,
  onLoadOlderHistory,
  indicatorConfigs,
  onOpenIndicators,
  alertSelectMode = false,
  hasActiveAlert = false,
  onToggleAlertSelectMode,
  aiAnalysis = null,
  aiDrawingsActive = true,
  showAiLevels = true,
  showAiTp1 = true,
  showAiTp2 = true,
  showAiSl = true,
  onHideAiDrawings,
  onShowAiDrawings,
  onToggleAiLevels,
  showAiBoxes = true,
  onToggleAiBoxes,
  onRemoveAiAnalysis,
  layouts,
  onSaveLayout,
  onLoadLayout,
  onDeleteLayout,
  onResetLayout,
  onDefaultLayout,
  activeFullscreen,
  onEnterFullscreen,
  onExitFullscreen,
  sidebarOpen = false,
  onToggleSidebar,
}: ChartToolbarProps) {
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  const hasValidAiSetup = Boolean(
    aiAnalysis &&
      aiAnalysis.symbol === symbol &&
      aiAnalysis.timeframe === timeframe &&
      aiAnalysis.signal !== 'WAIT' &&
      aiDrawingsActive
  );
  const anyAiVisible = Boolean(showAiLevels && (showAiTp1 || showAiTp2 || showAiSl)) || Boolean(showAiBoxes);
  const allAiVisible = Boolean(showAiLevels && showAiTp1 && showAiTp2 && showAiSl && showAiBoxes);

  const coinLabel = (() => {
    const raw = instrument?.displayName?.trim();
    if (!raw) return symbol;
    const cleaned = raw
      .replace(/\s*\(Delta\)\s*$/i, '')
      .split('/')[0]
      .trim();
    return cleaned && cleaned.toUpperCase() !== symbol.toUpperCase()
      ? `${cleaned} (${symbol})`
      : symbol;
  })();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b tp-border px-3 py-2 tp-elevated">
      <div className="flex flex-wrap items-center gap-2">
        {/* Three-dot navigation menu button inside chart workspace */}
        {onToggleSidebar && !activeFullscreen && (
          <>
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label="Toggle workspace navigation sidebar"
              title="Open / Close Navigation Sidebar"
              className={`tp-press h-7 w-7 inline-flex items-center justify-center rounded-md border cursor-pointer ${
                sidebarOpen
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-border tp-inset tp-muted hover:tp-text hover:border-sky-500/40'
              }`}
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
            <div className="h-4 w-px bg-slate-500/25" />
          </>
        )}

        {/* Selected Coin Identity at Top-Left of Chart Area (Always Visible, Normal & Fullscreen) */}
        <div
          aria-label="Chart Active Coin Header"
          className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border tp-border tp-inset shrink-0"
        >
          <span className="text-xs font-semibold tp-text">{coinLabel}</span>
          {instrument?.exchange && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-500/30 text-sky-400 uppercase leading-none">
              {instrument.exchange}
            </span>
          )}
        </div>
        <div className="h-4 w-px bg-slate-500/25" />

        <div
          className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border tp-border tp-inset p-0.5"
          title="Candle Interval"
        >
          {supportedTimeframes.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`tp-press h-6 px-2 rounded-md text-[11px] font-mono font-semibold cursor-pointer ${
                timeframe === tf
                  ? 'bg-emerald-500/18 text-emerald-400 border border-emerald-500/40 shadow-xs'
                  : 'tp-muted hover:tp-text border border-transparent'
              }`}
            >
              {TF_LABEL[tf]}
            </button>
          ))}
        </div>

        {!activeFullscreen && (
          <>
            <div className="h-4 w-px bg-slate-500/25" />

            <div
              className="hidden sm:inline-flex flex-wrap items-center gap-0.5 rounded-lg border tp-border tp-inset p-0.5"
              title="Historical Lookback Range"
            >
              {HISTORICAL_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onHistoricalRangeChange(r.id)}
                  className={`tp-press h-6 px-1.5 rounded-md text-[11px] font-mono cursor-pointer ${
                    historicalRange === r.id
                      ? 'bg-sky-500/18 text-sky-400 border border-sky-500/40 font-semibold'
                      : 'tp-dim hover:tp-text border border-transparent'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {hasMoreHistory && onLoadOlderHistory && earliestBarTime !== undefined && (
              <button
                type="button"
                disabled={loadingOlderHistory}
                onClick={() => onLoadOlderHistory(earliestBarTime - 1)}
                className="tp-press h-7 inline-flex items-center gap-0.5 px-2 rounded-md border tp-border tp-inset text-[10px] font-mono tp-muted hover:tp-text cursor-pointer disabled:opacity-50"
                title="Load older historical candles"
              >
                <ChevronLeft className="w-3 h-3" />
                {loadingOlderHistory ? 'Loading...' : 'Older'}
              </button>
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {/* Indicators Button */}
        <button
          type="button"
          onClick={onOpenIndicators}
          className="tp-press h-7 inline-flex items-center gap-1.5 px-2.5 rounded-md border border-sky-500/40 bg-sky-500/14 text-sky-400 hover:bg-sky-500/24 font-medium text-[11px] cursor-pointer"
        >
          <Activity className="w-3.5 h-3.5" />
          Indicators{indicatorConfigs.length > 0 ? ` (${indicatorConfigs.length})` : ''}
        </button>

        {/* Interactive Price Alert Button (right beside Indicators) */}
        {onToggleAlertSelectMode && (
          <button
            type="button"
            data-testid="chart-toolbar-alert-btn"
            onClick={onToggleAlertSelectMode}
            title={
              alertSelectMode
                ? 'Click chart to pick an alert price (or click again to cancel)'
                : hasActiveAlert
                  ? 'Click to select a new price alert level (replaces active alert on confirm)'
                  : 'Place an interactive price alert on the chart'
            }
            aria-pressed={alertSelectMode}
            className={`tp-press h-7 inline-flex items-center gap-1.5 px-2.5 rounded-md border font-medium text-[11px] cursor-pointer transition-colors ${
              alertSelectMode
                ? 'border-amber-400 bg-amber-400 text-slate-950 font-semibold shadow-sm'
                : hasActiveAlert
                  ? 'border-amber-500/50 bg-amber-500/16 text-amber-400 hover:bg-amber-500/26'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            Alert
            {hasActiveAlert && !alertSelectMode && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-400"
                aria-label="Active alert set"
              />
            )}
          </button>
        )}

        {/* Separate AI Drawings Visibility Controls */}
        {!activeFullscreen && hasValidAiSetup && (
          <div className="inline-flex flex-wrap items-center gap-1 relative">
            <button
              type="button"
              disabled={!anyAiVisible}
              onClick={() => (onHideAiDrawings ? onHideAiDrawings() : onToggleAiLevels?.())}
              className="tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border tp-border tp-inset tp-text hover:border-amber-500/50 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Hide AI Entry, SL, TP1/TP2 lines and Risk/Reward boxes"
            >
              <EyeOff className="w-3 h-3" />
              Hide AI Drawings
            </button>
            <button
              type="button"
              disabled={allAiVisible}
              onClick={() => (onShowAiDrawings ? onShowAiDrawings() : onToggleAiLevels?.())}
              className="tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Restore all hidden AI drawings cleanly"
            >
              <Eye className="w-3 h-3" />
              Show AI Drawings
            </button>
            {onToggleAiBoxes && (
              <button
                type="button"
                onClick={onToggleAiBoxes}
                className={`tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border text-[11px] font-medium cursor-pointer ${
                  showAiBoxes
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                    : 'tp-border tp-inset tp-muted'
                }`}
                title="Show or hide transparent Red Risk & Green Reward boxes"
              >
                {showAiBoxes ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                Boxes
              </button>
            )}
            {onRemoveAiAnalysis && !confirmRemoveOpen && (
              <button
                type="button"
                onClick={() => setConfirmRemoveOpen(true)}
                className="tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border border-rose-500/35 text-rose-400 hover:bg-rose-500/12 text-[11px] font-medium cursor-pointer"
                title="Permanently remove AI drawings (keeps report & manual drawings)"
                aria-label="Remove AI drawings"
              >
                <Trash2 className="w-3 h-3" />
                Remove
              </button>
            )}
            {onRemoveAiAnalysis && confirmRemoveOpen && (
              <div className="tp-animate-scale-in h-7 inline-flex items-center gap-1 px-2 rounded-md border border-rose-500/50 bg-rose-500/12 text-[10px]">
                <span className="text-rose-300 font-medium">Remove AI drawings?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRemoveOpen(false);
                    onRemoveAiAnalysis();
                  }}
                  className="tp-press px-1.5 py-0.5 rounded bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveOpen(false)}
                  className="tp-press px-1.5 py-0.5 rounded tp-inset tp-muted cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {!activeFullscreen && (
          <>
            <div className="h-4 w-px bg-slate-500/25 mx-0.5" />

            <ChartLayoutManager
              layouts={layouts}
              onSaveLayout={onSaveLayout}
              onLoadLayout={onLoadLayout}
              onDeleteLayout={onDeleteLayout}
              onResetLayout={onResetLayout}
              onDefaultLayout={onDefaultLayout}
            />

            <div className="h-4 w-px bg-slate-500/25 mx-0.5" />
          </>
        )}

        <ChartFullscreenControls
          activeFullscreen={activeFullscreen}
          onEnterFullscreen={onEnterFullscreen}
          onExitFullscreen={onExitFullscreen}
        />
      </div>
    </div>
  );
}
