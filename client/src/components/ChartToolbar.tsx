import { useState } from 'react';
import {
  Activity,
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
    aiAnalysis && aiAnalysis.symbol === symbol && aiAnalysis.signal !== 'WAIT' && aiDrawingsActive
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
        {/* Step 8: Three-dot navigation menu button inside chart workspace */}
        {onToggleSidebar && !activeFullscreen && (
          <>
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label="Toggle workspace navigation sidebar"
              title="Open / Close Navigation Sidebar"
              className={`p-1.5 rounded border cursor-pointer ${
                sidebarOpen
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-border tp-inset tp-muted hover:tp-text'
              }`}
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
            <div className="h-4 w-px bg-slate-500/30" />
          </>
        )}

        {/* Selected Coin Identity at Top-Left of Chart Area (Always Visible, Normal & Fullscreen) */}
        <div
          aria-label="Chart Active Coin Header"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border tp-border tp-inset shrink-0"
        >
          <span className="text-xs font-semibold tp-text">{coinLabel}</span>
          {instrument?.exchange && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-400 uppercase">
              {instrument.exchange}
            </span>
          )}
        </div>
        <div className="h-4 w-px bg-slate-500/30" />

        <div className="flex flex-wrap items-center gap-0.5" title="Candle Interval">
          {supportedTimeframes.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`px-2 py-1 rounded text-xs font-mono font-medium cursor-pointer ${
                timeframe === tf
                  ? 'bg-emerald-500/20 text-emerald-500 border border-emerald-500/40'
                  : 'tp-muted hover:tp-text'
              }`}
            >
              {TF_LABEL[tf]}
            </button>
          ))}
        </div>

        {!activeFullscreen && (
          <>
            <div className="h-4 w-px bg-slate-500/30" />

            <div className="flex flex-wrap items-center gap-0.5" title="Historical Lookback Range">
              {HISTORICAL_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onHistoricalRangeChange(r.id)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    historicalRange === r.id
                      ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40 font-semibold'
                      : 'tp-dim hover:tp-text'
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
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border tp-border tp-inset text-[10px] font-mono tp-muted hover:tp-text cursor-pointer disabled:opacity-50"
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
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 font-medium text-[11px] cursor-pointer"
        >
          <Activity className="w-3.5 h-3.5" />
          Indicators{indicatorConfigs.length > 0 ? ` (${indicatorConfigs.length})` : ''}
        </button>

        {/* Separate AI Drawings Visibility Controls */}
        {!activeFullscreen && hasValidAiSetup && (
          <div className="inline-flex flex-wrap items-center gap-1 relative">
            <button
              type="button"
              disabled={!anyAiVisible}
              onClick={() => (onHideAiDrawings ? onHideAiDrawings() : onToggleAiLevels?.())}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border tp-border tp-inset tp-text hover:border-amber-500/50 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Hide AI Entry, SL, TP1/TP2 lines and Risk/Reward boxes"
            >
              <EyeOff className="w-3 h-3" />
              Hide AI Drawings
            </button>
            <button
              type="button"
              disabled={allAiVisible}
              onClick={() => (onShowAiDrawings ? onShowAiDrawings() : onToggleAiLevels?.())}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Restore all hidden AI drawings cleanly"
            >
              <Eye className="w-3 h-3" />
              Show AI Drawings
            </button>
            {onToggleAiBoxes && (
              <button
                type="button"
                onClick={onToggleAiBoxes}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/35 text-rose-400 hover:bg-rose-500/10 text-[11px] font-medium cursor-pointer"
                title="Permanently remove AI drawings (keeps report & manual drawings)"
                aria-label="Remove AI drawings"
              >
                <Trash2 className="w-3 h-3" />
                Remove
              </button>
            )}
            {onRemoveAiAnalysis && confirmRemoveOpen && (
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/50 bg-rose-500/10 text-[10px]">
                <span className="text-rose-300 font-medium">Remove AI drawings?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRemoveOpen(false);
                    onRemoveAiAnalysis();
                  }}
                  className="px-1.5 py-0.5 rounded bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveOpen(false)}
                  className="px-1.5 py-0.5 rounded tp-inset tp-muted cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {!activeFullscreen && (
          <>
            <div className="h-4 w-px bg-slate-500/30 mx-0.5" />

            <ChartLayoutManager
              layouts={layouts}
              onSaveLayout={onSaveLayout}
              onLoadLayout={onLoadLayout}
              onDeleteLayout={onDeleteLayout}
              onResetLayout={onResetLayout}
              onDefaultLayout={onDefaultLayout}
            />

            <div className="h-4 w-px bg-slate-500/30 mx-0.5" />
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
