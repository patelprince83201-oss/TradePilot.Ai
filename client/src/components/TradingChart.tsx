import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Bell,
  X,
} from 'lucide-react';
import {
  hitTestDrawings,
  pixelToPoint,
  pointToPixel,
  timeframeSeconds,
} from '../drawings/coords';
import {
  AlertLinePrimitive,
  formatAlertPriceText,
  isPointOnAlertHandle,
  snapAlertPriceToTick,
} from '../drawings/alertLinePrimitive';
import {
  CHART_SCALE_OPTIONS,
  CHART_SCROLL_OPTIONS,
  computeControlledZoomRange,
  computeInitialViewportRange,
  computeSmoothScrollRange,
  DEFAULT_CANDLE_SPACING_PX,
  DEFAULT_RIGHT_PAD_BARS,
  normalizeWheelDelta,
  type LogicalViewportRange,
} from '../drawings/chartViewport';
import { DrawingsSeriesPrimitive } from '../drawings/primitive';
import {
  DRAWING_COLORS,
  requiredPointsForTool,
  type ChartDrawing,
  type ChartPoint,
  type DrawingStyle,
  type DrawingToolType,
  type PersistedDrawingToolType,
} from '../drawings/types';
import { VolumeProfilePrimitive } from '../drawings/volumeProfilePrimitive';
import { AiLevelsPrimitive } from '../drawings/aiLevelsPrimitive';
import { validateAiTradeGeometry } from '../drawings/aiLevelsValidation';
import {
  calcBollinger,
  calcDema,
  calcDonchian,
  calcEma,
  calcIchimoku,
  calcKeltner,
  calcParabolicSar,
  calcSma,
  calcSupertrend,
  calcVolumeProfile,
  calcVwap,
  calcWma,
  extractSource,
} from '../indicators/engine';
import {
  applyColorOpacity,
  type IndicatorConfig,
  type IndicatorPreset,
} from '../indicators/types';
import { useTheme } from '../theme';
import type {
  AiAnalysisResult,
  CandlesResponse,
  HistoricalRangePreset,
  MarketInstrument,
  OhlcvBar,
  SavedChartLayout,
  Timeframe,
} from '../types';
import { ActiveIndicators } from './ActiveIndicators';
import { ChartToolbar } from './ChartToolbar';
import { DrawingSettings } from './DrawingSettings';
import { DrawingToolbar } from './DrawingToolbar';
import { IndicatorPane } from './IndicatorPane';
import { IndicatorsManagerModal } from './IndicatorsManagerModal';

interface TradingChartProps {
  symbol: string;
  candles: CandlesResponse | null;
  liveBarUpdate: { symbol: string; timeframe: Timeframe; bar: OhlcvBar; lastUpdated: string } | null;
  wsConnected: boolean;
  freshnessStatus: 'LIVE' | 'DELAYED' | 'DISCONNECTED' | 'UNCONFIGURED';
  freshnessSeconds: number | null;
  timeframe: Timeframe;
  supportedTimeframes: Timeframe[];
  onTimeframeChange: (tf: Timeframe) => void;
  historicalRange: HistoricalRangePreset;
  onHistoricalRangeChange: (range: HistoricalRangePreset) => void;
  loadingOlderHistory?: boolean;
  onLoadOlderHistory?: (beforeTimeSec: number) => Promise<void>;
  indicatorConfigs: IndicatorConfig[];
  onIndicatorConfigsChange: (next: IndicatorConfig[]) => void;
  indicatorPresets: IndicatorPreset[];
  onSaveIndicatorPreset: (name: string) => Promise<void>;
  onLoadIndicatorPreset: (preset: IndicatorPreset) => void;
  onDeleteIndicatorPreset: (id: string) => Promise<void>;
  drawings: ChartDrawing[];
  onDrawingsChange: (next: ChartDrawing[]) => void;
  layouts: SavedChartLayout[];
  onSaveLayout: (name: string) => Promise<void>;
  onLoadLayout: (layout: SavedChartLayout) => void;
  onDeleteLayout: (id: string) => Promise<void>;
  onResetLayout: () => void;
  onDefaultLayout: () => void;
  loading: boolean;
  fetchError: string | null;
  onRetry: () => void;
  onOpenLicensing: () => void;
  aiAnalysis?: AiAnalysisResult | null;
  aiDrawingsActive?: boolean;
  focusTimestamp?: number | null;
  onHideAiDrawings?: () => void;
  onShowAiDrawings?: () => void;
  onRemoveAiAnalysis?: () => void;
  showAiLevels?: boolean;
  onToggleAiLevels?: () => void;
  showAiTp1?: boolean;
  showAiTp2?: boolean;
  showAiSl?: boolean;
  showAiBoxes?: boolean;
  onToggleAiBoxes?: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  instrument?: MarketInstrument;
  activeSymbolAlert?: {
    id: string;
    symbol: string;
    threshold: number;
    referencePrice?: number | null;
  } | null;
  onSaveSymbolAlert?: (threshold: number, referencePrice?: number) => Promise<void>;
  onClearSymbolAlert?: () => Promise<void>;
}

const DEFAULT_STYLE: DrawingStyle = {
  color: DRAWING_COLORS[0],
  lineStyle: 'solid',
  lineWidth: 2,
  opacity: 1,
};

function toLineStyleEnum(style?: 'solid' | 'dashed' | 'dotted'): LineStyle {
  if (style === 'dashed') return LineStyle.Dashed;
  if (style === 'dotted') return LineStyle.Dotted;
  return LineStyle.Solid;
}

function renderCrosshairHud(
  el: HTMLDivElement | null,
  bar: { open: number; high: number; low: number; close: number; volume?: number } | null
): void {
  if (!el) return;
  if (!bar) {
    el.textContent = '';
    return;
  }
  const absC = Math.abs(bar.close);
  const d = absC < 0.0001 ? 8 : absC < 0.001 ? 7 : absC < 0.01 ? 6 : absC < 0.1 ? 5 : absC < 10 ? 4 : 2;
  const chgPct = bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0;
  const sign = chgPct >= 0 ? '+' : '';
  const volStr =
    bar.volume !== undefined && bar.volume > 0 ? ` · V ${Math.round(bar.volume).toLocaleString()}` : '';
  el.textContent = `O ${bar.open.toFixed(d)}  H ${bar.high.toFixed(d)}  L ${bar.low.toFixed(d)}  C ${bar.close.toFixed(d)}  (${sign}${chgPct.toFixed(2)}%)${volStr}`;
  el.style.color = chgPct >= 0 ? '#10B981' : '#EF4444';
}

export const TradingChart = memo(function TradingChart({
  symbol,
  candles,
  liveBarUpdate,
  wsConnected,
  freshnessStatus,
  freshnessSeconds,
  timeframe,
  supportedTimeframes,
  onTimeframeChange,
  historicalRange,
  onHistoricalRangeChange,
  loadingOlderHistory = false,
  onLoadOlderHistory,
  indicatorConfigs,
  onIndicatorConfigsChange,
  indicatorPresets,
  onSaveIndicatorPreset,
  onLoadIndicatorPreset,
  onDeleteIndicatorPreset,
  drawings,
  onDrawingsChange,
  layouts,
  onSaveLayout,
  onLoadLayout,
  onDeleteLayout,
  onResetLayout,
  onDefaultLayout,
  loading,
  fetchError,
  onRetry,
  onOpenLicensing,
  aiAnalysis = null,
  aiDrawingsActive = true,
  focusTimestamp = null,
  onHideAiDrawings,
  onShowAiDrawings,
  onRemoveAiAnalysis,
  showAiLevels = true,
  onToggleAiLevels,
  showAiTp1 = true,
  showAiTp2 = true,
  showAiSl = true,
  showAiBoxes = true,
  onToggleAiBoxes,
  sidebarOpen = false,
  onToggleSidebar,
  instrument,
  activeSymbolAlert = null,
  onSaveSymbolAlert,
  onClearSymbolAlert,
}: TradingChartProps) {
  const { resolved } = useTheme();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const chartCanvasWrapRef = useRef<HTMLDivElement | null>(null);
  const crosshairHudRef = useRef<HTMLDivElement | null>(null);
  const rightLabelsRailRef = useRef<HTMLDivElement | null>(null);
  const lastUpdatedSpanRef = useRef<HTMLSpanElement | null>(null);

  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const overlaySeriesMapRef = useRef<Map<string, Array<ISeriesApi<'Line'>>>>(new Map());
  const overlaySigMapRef = useRef<Map<string, string>>(new Map());
  const lastOverlayDatasetVersionRef = useRef<number>(-1);
  const primitiveRef = useRef<DrawingsSeriesPrimitive | null>(null);
  const vpPrimitiveRef = useRef<VolumeProfilePrimitive | null>(null);
  const aiPrimitiveRef = useRef<AiLevelsPrimitive | null>(null);
  const alertPrimitiveRef = useRef<AlertLinePrimitive | null>(null);
  const aiPriceLinesRef = useRef<{
    entry: IPriceLine | null;
    tp1: IPriceLine | null;
    tp2: IPriceLine | null;
    sl: IPriceLine | null;
  }>({ entry: null, tp1: null, tp2: null, sl: null });
  const lastAiScaleKeyRef = useRef<string>('');
  const lastRightLabelsSigRef = useRef<string>('');
  const barsRef = useRef<OhlcvBar[]>([]);
  const barByTimeRef = useRef<Map<number, OhlcvBar>>(new Map());
  const hasRealVolumeRef = useRef<boolean>(false);
  const interactingUntilRef = useRef<number>(0);
  const liveOverlayRafRef = useRef<number | null>(null);
  const lastVpComputeMsRef = useRef<number>(0);
  const transientDrawingsRef = useRef<ChartDrawing[] | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const loadedDatasetKeyRef = useRef<string>('');
  const loadedSeriesIdentityRef = useRef<string>('');
  const olderLoadTriggeredRef = useRef<number>(0);
  const isApplyingDatasetRef = useRef<boolean>(false);
  const olderCallbackRef = useRef(onLoadOlderHistory);
  olderCallbackRef.current = onLoadOlderHistory;
  const hasMoreHistoryRef = useRef(false);
  hasMoreHistoryRef.current = Boolean(candles?.historicalCoverage?.hasMoreHistory);
  const loadingOlderRef = useRef(false);
  loadingOlderRef.current = loadingOlderHistory;
  const indicatorConfigsRef = useRef(indicatorConfigs);
  indicatorConfigsRef.current = indicatorConfigs;

  // Dataset sequence counter (increments ONLY on full/historical candle dataset loads, never on live ticks)
  const [datasetVersion, setDatasetVersion] = useState(0);
  const [liveTickBar, setLiveTickBar] = useState<OhlcvBar | null>(null);

  // Indicators Manager modal state
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState(false);
  const [editingIndicatorId, setEditingIndicatorId] = useState<string | null>(null);

  // Drawing interaction state
  const [activeTool, setActiveTool] = useState<DrawingToolType>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [defaultStyle, setDefaultStyle] = useState<DrawingStyle>(DEFAULT_STYLE);
  const [hideAllDrawings, setHideAllDrawings] = useState(false);
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const draftRef = useRef<ChartDrawing | null>(null);
  const brushActiveRef = useRef(false);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([]);
  const [redoStack, setRedoStack] = useState<ChartDrawing[][]>([]);

  const dragStateRef = useRef<{
    drawingId: string;
    handleIndex: number | null;
    startPoint: ChartPoint;
    originalPoints: ChartPoint[];
    snapshotBeforeDrag: ChartDrawing[];
  } | null>(null);

  const [textModal, setTextModal] = useState<{
    mode: 'create' | 'edit';
    point?: ChartPoint;
    drawingId?: string;
    value: string;
  } | null>(null);

  // Interactive TradingView-style Chart Price Alert State
  const [alertSelectMode, setAlertSelectMode] = useState(false);
  const [pendingAlertPrice, setPendingAlertPrice] = useState<number | null>(null);
  const [alertDraggingPrice, setAlertDraggingPrice] = useState<number | null>(null);
  const [alertSaving, setAlertSaving] = useState(false);
  const alertDragRef = useRef<{ isPending: boolean; lastPrice: number } | null>(null);
  const alertHoveredRef = useRef(false);
  const alertDragRafRef = useRef<number | null>(null);

  // True Fullscreen Chart Mode (Chart Only: in-app full viewport + native Fullscreen API)
  const [inAppFullscreen, setInAppFullscreen] = useState(false);
  const [browserFullscreen, setBrowserFullscreen] = useState(false);
  const wasBrowserFsRef = useRef(false);
  const activeFullscreen = inAppFullscreen || browserFullscreen;

  // Clear undo/redo and transient tool/alert selection when switching active symbol
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    setSelectedId(null);
    draftRef.current = null;
    setDraftDrawing(null);
    setAlertSelectMode(false);
    setPendingAlertPrice(null);
    setAlertDraggingPrice(null);
    alertDragRef.current = null;
    alertHoveredRef.current = false;
  }, [symbol]);

  const isDark = resolved === 'dark';
  const chartBg = isDark ? '#0B111C' : '#FFFFFF';
  const chartText = isDark ? '#94A3B8' : '#475569';
  const chartGrid = isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(203, 213, 225, 0.55)';
  const chartBorder = isDark ? '#1E293B' : '#CBD5E1';

  const commitDrawings = (next: ChartDrawing[], recordHistory = true) => {
    if (recordHistory) {
      setUndoStack((prev) => [...prev.slice(-39), drawings]);
      setRedoStack([]);
    }
    onDrawingsChange(next);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, drawings]);
    onDrawingsChange(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, drawings]);
    onDrawingsChange(next);
  };

  const keydownStateRef = useRef({
    textModal,
    indicatorsModalOpen,
    activeFullscreen,
    activeTool,
    selectedId,
    drawings,
    alertSelectMode,
    pendingAlertPrice,
    commitDrawings,
    handleUndo,
    handleRedo,
    exitFullscreen,
  });
  keydownStateRef.current = {
    textModal,
    indicatorsModalOpen,
    activeFullscreen,
    activeTool,
    selectedId,
    drawings,
    alertSelectMode,
    pendingAlertPrice,
    commitDrawings,
    handleUndo,
    handleRedo,
    exitFullscreen,
  };

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const st = keydownStateRef.current;
      if (st.textModal || st.indicatorsModalOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.handleRedo();
        else st.handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.handleRedo();
      } else if (e.key === 'Escape') {
        if (st.pendingAlertPrice !== null) {
          setPendingAlertPrice(null);
          setAlertDraggingPrice(null);
        } else if (st.alertSelectMode) {
          setAlertSelectMode(false);
        } else if (draftRef.current) {
          draftRef.current = null;
          setDraftDrawing(null);
          setActiveTool('select');
        } else if (st.activeFullscreen) {
          setSelectedId(null);
          setActiveTool('select');
          void st.exitFullscreen();
        } else if (st.activeTool !== 'select' || st.selectedId) {
          setActiveTool('select');
          setSelectedId(null);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedId) {
        const target = st.drawings.find((d) => d.id === st.selectedId);
        if (target && !target.locked && document.activeElement?.tagName !== 'INPUT') {
          e.preventDefault();
          st.commitDrawings(st.drawings.filter((d) => d.id !== st.selectedId));
          setSelectedId(null);
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onFs = () => {
      const isFs = Boolean(document.fullscreenElement);
      setBrowserFullscreen(isFs);
      if (!isFs && wasBrowserFsRef.current) {
        setInAppFullscreen(false);
      }
      wasBrowserFsRef.current = isFs;
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    document.body.style.overflow = activeFullscreen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [activeFullscreen]);

  async function enterFullscreen() {
    setInAppFullscreen(true);
    const el = wrapperRef.current;
    if (el && !document.fullscreenElement && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // In-app 100% viewport fullscreen remains active if native fullscreen is unsupported/blocked
      }
    }
  }

  async function exitFullscreen() {
    setInAppFullscreen(false);
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try {
        await document.exitFullscreen();
      } catch {
        setBrowserFullscreen(false);
      }
    }
  }

  const isChartReady = Boolean(
    !fetchError && candles && candles.symbol === symbol && candles.status === 'LIVE' && candles.bars.length > 0
  );

  // 1. Create / Recreate Main Chart ONLY on theme or live readiness change
  useEffect(() => {
    const container = mainRef.current;
    if (!container || !isChartReady) return;

    const prevRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: chartBg },
        textColor: chartText,
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: chartGrid },
        horzLines: { color: chartGrid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: chartBorder },
      handleScroll: { ...CHART_SCROLL_OPTIONS },
      handleScale: { ...CHART_SCALE_OPTIONS },
      kineticScroll: { touch: true, mouse: true },
      timeScale: {
        borderColor: chartBorder,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: DEFAULT_RIGHT_PAD_BARS,
        barSpacing: DEFAULT_CANDLE_SPACING_PX,
        minBarSpacing: 0.5,
        shiftVisibleRangeOnNewBar: true,
      },
      width: container.clientWidth,
      height: container.clientHeight || 420,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
      priceLineVisible: true,
      lastValueVisible: true,
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const vpPrimitive = new VolumeProfilePrimitive();
    const aiPrimitive = new AiLevelsPrimitive();
    aiPrimitive.setOnRightLabelsUpdate((labels) => {
      const rail = rightLabelsRailRef.current;
      if (!rail) return;
      const sig = labels
        .map((item) => `${item.id}:${Math.round(item.lineY)}:${item.displayY}:${item.priceText}`)
        .join('|');
      if (lastRightLabelsSigRef.current === sig) return;
      lastRightLabelsSigRef.current = sig;
      rail.replaceChildren();
      for (const item of labels) {
        const tick = document.createElement('div');
        tick.style.position = 'absolute';
        tick.style.left = '0px';
        tick.style.top = `${Math.round(item.lineY)}px`;
        tick.style.width = '10px';
        tick.style.height = '1px';
        tick.style.backgroundColor = item.color;
        rail.appendChild(tick);

        const pill = document.createElement('div');
        pill.dataset.aiLabelId = item.id;
        pill.style.position = 'absolute';
        pill.style.left = '8px';
        pill.style.right = '6px';
        pill.style.top = `${item.displayY}px`;
        pill.style.height = `${item.pillHeight}px`;
        pill.style.backgroundColor = item.color;
        pill.style.color = '#FFFFFF';
        pill.style.borderRadius = '4px';
        pill.style.padding = '0 6px';
        pill.style.display = 'flex';
        pill.style.alignItems = 'center';
        pill.style.justifyContent = 'space-between';
        pill.style.gap = '4px';
        pill.style.fontFamily = 'JetBrains Mono, monospace';
        pill.style.fontSize = '10px';
        pill.style.fontWeight = '700';
        pill.style.lineHeight = '1';
        pill.style.whiteSpace = 'nowrap';
        pill.style.boxShadow = '0 1px 4px rgba(0,0,0,0.35)';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = item.label;
        const priceSpan = document.createElement('span');
        priceSpan.textContent = item.priceText;
        pill.appendChild(nameSpan);
        pill.appendChild(priceSpan);
        rail.appendChild(pill);
      }
    });
    const drawingsPrimitive = new DrawingsSeriesPrimitive();
    const alertPrimitive = new AlertLinePrimitive();
    candleSeries.attachPrimitive(vpPrimitive);
    candleSeries.attachPrimitive(aiPrimitive);
    candleSeries.attachPrimitive(drawingsPrimitive);
    candleSeries.attachPrimitive(alertPrimitive);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    vpPrimitiveRef.current = vpPrimitive;
    aiPrimitiveRef.current = aiPrimitive;
    primitiveRef.current = drawingsPrimitive;
    alertPrimitiveRef.current = alertPrimitive;
    overlaySeriesMapRef.current.clear();
    overlaySigMapRef.current.clear();
    lastOverlayDatasetVersionRef.current = -1;
    lastRightLabelsSigRef.current = '';

    if (barsRef.current.length > 0) {
      candleSeries.setData(
        barsRef.current.map((b) => ({
          time: b.time as UTCTimestamp,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
      if (prevRange) {
        chart.timeScale().setVisibleLogicalRange(prevRange);
      } else {
        chart.timeScale().fitContent();
      }
    }

    let resizeRafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        if (container && chartRef.current) {
          chartRef.current.applyOptions({
            width: container.clientWidth,
            height: container.clientHeight || 420,
          });
        }
      });
    });
    ro.observe(container);

    // Lazy-load older historical bars only when user pans/zooms near the left edge
    const onVisibleLogicalChange = (range: { from: number; to: number } | null) => {
      if (isApplyingDatasetRef.current) return;
      if (!range || !hasMoreHistoryRef.current || loadingOlderRef.current) return;
      const total = barsRef.current.length;
      if (total === 0) return;
      const span = range.to - range.from;
      const userScrolledOrZoomed = span < total * 0.85 || range.to < total - 8;
      if (range.from < 8 && userScrolledOrZoomed) {
        const earliest = barsRef.current[0].time;
        if (olderLoadTriggeredRef.current !== earliest && olderCallbackRef.current) {
          olderLoadTriggeredRef.current = earliest;
          olderCallbackRef.current(earliest - 1);
        }
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleLogicalChange);

    // Zero-rerender O(1) crosshair OHLCV HUD updater
    const onCrosshairMove = (param: {
      time?: unknown;
      seriesData: Map<unknown, unknown>;
    }) => {
      const barData = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (barData && typeof barData.close === 'number') {
        const matched = typeof param.time === 'number' ? barByTimeRef.current.get(param.time) : undefined;
        renderCrosshairHud(crosshairHudRef.current, { ...barData, volume: matched?.volume });
      } else {
        const lastBar = barsRef.current[barsRef.current.length - 1] ?? null;
        renderCrosshairHud(crosshairHudRef.current, lastBar);
      }
    };
    chart.subscribeCrosshairMove(onCrosshairMove as Parameters<typeof chart.subscribeCrosshairMove>[0]);
    if (barsRef.current.length > 0) {
      renderCrosshairHud(crosshairHudRef.current, barsRef.current[barsRef.current.length - 1]);
    }

    // Smooth rAF wheel controller: Wheel -> horizontal pan; Ctrl+Wheel -> gradual cursor zoom
    let wheelRafId: number | null = null;
    let pendingScrollPx = 0;
    let pendingZoomPx = 0;
    let lastCursorRatio = 0.7;

    const flushWheelMotion = () => {
      wheelRafId = null;
      const activeChart = chartRef.current;
      if (!activeChart || barsRef.current.length === 0) return;
      const ts = activeChart.timeScale();
      const visibleRange = ts.getVisibleLogicalRange();
      if (!visibleRange) return;
      let range: LogicalViewportRange = { from: visibleRange.from, to: visibleRange.to };
      const width = container.clientWidth || 800;

      if (pendingScrollPx !== 0) {
        range = computeSmoothScrollRange(range, pendingScrollPx, barsRef.current.length, width);
        pendingScrollPx = 0;
        ts.setVisibleLogicalRange(range);
      }
      if (pendingZoomPx !== 0) {
        range = computeControlledZoomRange(
          range,
          pendingZoomPx,
          lastCursorRatio,
          barsRef.current.length,
          width
        );
        pendingZoomPx = 0;
        ts.setVisibleLogicalRange(range);
      }
    };

    const onContainerWheel = (evt: WheelEvent) => {
      if (!chartRef.current || barsRef.current.length === 0) return;
      if (dragStateRef.current || brushActiveRef.current) return;
      const normDelta = normalizeWheelDelta(evt.deltaY, evt.deltaX, evt.deltaMode);
      if (normDelta === 0) return;

      evt.preventDefault();
      interactingUntilRef.current = performance.now() + 140;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0) {
        lastCursorRatio = (evt.clientX - rect.left) / rect.width;
      }

      if (evt.ctrlKey || evt.metaKey) {
        pendingZoomPx += normDelta;
      } else {
        pendingScrollPx += normDelta;
      }

      if (wheelRafId === null) {
        wheelRafId = requestAnimationFrame(flushWheelMotion);
      }
    };
    container.addEventListener('wheel', onContainerWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', onContainerWheel);
      if (wheelRafId !== null) cancelAnimationFrame(wheelRafId);
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      if (liveOverlayRafRef.current !== null) {
        cancelAnimationFrame(liveOverlayRafRef.current);
        liveOverlayRafRef.current = null;
      }
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
      chart.unsubscribeCrosshairMove(onCrosshairMove as Parameters<typeof chart.subscribeCrosshairMove>[0]);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleLogicalChange);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      vpPrimitiveRef.current = null;
      aiPrimitiveRef.current?.setOnRightLabelsUpdate(null);
      aiPrimitiveRef.current = null;
      aiPriceLinesRef.current = { entry: null, tp1: null, tp2: null, sl: null };
      primitiveRef.current = null;
      overlaySeriesMapRef.current.clear();
      overlaySigMapRef.current.clear();
      lastOverlayDatasetVersionRef.current = -1;
      lastRightLabelsSigRef.current = '';
      lastAiScaleKeyRef.current = '';
    };
  }, [isChartReady, chartBg, chartText, chartGrid, chartBorder]);

  // 2. Load Historical Dataset (preserves viewport offset smoothly when older candles prepend)
  useEffect(() => {
    if (!candles || candles.symbol !== symbol || candles.status !== 'LIVE' || candles.bars.length === 0) return;
    if (!candleSeriesRef.current || !chartRef.current) return;

    const prevBars = barsRef.current;
    const candleRangeTag = candles.historicalCoverage?.requestedRange ?? historicalRange;
    const seriesIdentity = `${candles.symbol}:${candles.timeframe}:${candleRangeTag}`;
    const isPrependOlder =
      loadedSeriesIdentityRef.current === seriesIdentity &&
      prevBars.length > 0 &&
      candles.bars.length > prevBars.length &&
      candles.bars[0].time < prevBars[0].time;

    const isAppendNew =
      loadedSeriesIdentityRef.current === seriesIdentity &&
      prevBars.length > 0 &&
      candles.bars.length >= prevBars.length &&
      candles.bars[0].time === prevBars[0].time &&
      candles.bars[candles.bars.length - 1].time >= prevBars[prevBars.length - 1].time;

    const prevRange =
      isPrependOlder || isAppendNew
        ? chartRef.current.timeScale().getVisibleLogicalRange()
        : null;
    const addedCount = isPrependOlder ? candles.bars.length - prevBars.length : 0;

    const datasetKey = `${seriesIdentity}:${candles.bars[0].time}:${candles.bars.length}`;
    barsRef.current = [...candles.bars];
    const barMap = new Map<number, OhlcvBar>();
    let hasVol = false;
    const seriesPoints: Array<{
      time: UTCTimestamp;
      open: number;
      high: number;
      low: number;
      close: number;
    }> = new Array(candles.bars.length);
    for (let i = 0; i < candles.bars.length; i++) {
      const b = candles.bars[i];
      barMap.set(b.time, b);
      if (!hasVol && b.volume > 0) hasVol = true;
      seriesPoints[i] = {
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      };
    }
    barByTimeRef.current = barMap;
    hasRealVolumeRef.current = hasVol;

    if (barsRef.current.length > 0) {
      renderCrosshairHud(crosshairHudRef.current, barsRef.current[barsRef.current.length - 1]);
    }
    if (lastUpdatedSpanRef.current) {
      lastUpdatedSpanRef.current.textContent = new Date(candles.lastUpdated).toLocaleTimeString();
    }

    const tick = candles.tickSize;
    if (tick && tick > 0 && tick < 1) {
      const decimals = Math.max(1, Math.min(8, Math.ceil(-Math.log10(tick))));
      candleSeriesRef.current.applyOptions({
        priceFormat: { type: 'price', precision: decimals, minMove: tick },
      });
    } else {
      candleSeriesRef.current.applyOptions({
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      });
    }

    isApplyingDatasetRef.current = true;
    candleSeriesRef.current.setData(seriesPoints);

    const containerWidth = mainRef.current?.clientWidth || 800;
    const initialViewport = computeInitialViewportRange(candles.bars.length, containerWidth);
    chartRef.current.timeScale().applyOptions({
      minBarSpacing: initialViewport.minBarSpacing,
    });

    if (isPrependOlder && prevRange) {
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: prevRange.from + addedCount,
        to: prevRange.to + addedCount,
      });
      requestAnimationFrame(() => {
        isApplyingDatasetRef.current = false;
      });
    } else if (isAppendNew && prevRange) {
      chartRef.current.timeScale().setVisibleLogicalRange(prevRange);
      requestAnimationFrame(() => {
        isApplyingDatasetRef.current = false;
      });
    } else if (loadedDatasetKeyRef.current !== datasetKey) {
      loadedSeriesIdentityRef.current = seriesIdentity;
      loadedDatasetKeyRef.current = datasetKey;
      olderLoadTriggeredRef.current = 0;
      const totalBars = candles.bars.length;
      const targetRange = initialViewport.range;
      chartRef.current.timeScale().setVisibleLogicalRange(targetRange);
      requestAnimationFrame(() => {
        if (chartRef.current && barsRef.current.length === totalBars) {
          chartRef.current.timeScale().setVisibleLogicalRange(targetRange);
        }
        isApplyingDatasetRef.current = false;
      });
    } else {
      isApplyingDatasetRef.current = false;
    }
    setDatasetVersion((v) => v + 1);
  }, [candles, isChartReady]);

  // 3. Apply Live WebSocket Candle Updates Incrementally (Zero React Re-renders for Overlay/Volume Ticks)
  useEffect(() => {
    if (!liveBarUpdate) return;
    if (liveBarUpdate.symbol !== symbol || liveBarUpdate.timeframe !== timeframe) return;
    if (!loadedSeriesIdentityRef.current.startsWith(`${symbol}:${timeframe}:`)) return;
    if (!candleSeriesRef.current) return;

    const bar = liveBarUpdate.bar;
    const prevBars = barsRef.current;
    if (prevBars.length === 0) return;

    const last = prevBars[prevBars.length - 1];
    if (bar.time < last.time) {
      return;
    }
    if (bar.time === last.time) {
      prevBars[prevBars.length - 1] = bar;
    } else {
      prevBars.push(bar);
    }
    barByTimeRef.current.set(bar.time, bar);
    if (!hasRealVolumeRef.current && bar.volume > 0) {
      hasRealVolumeRef.current = true;
    }

    candleSeriesRef.current.update({
      time: bar.time as UTCTimestamp,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
    });

    if (lastUpdatedSpanRef.current) {
      lastUpdatedSpanRef.current.textContent = new Date(liveBarUpdate.lastUpdated).toLocaleTimeString();
    }

    const activeConfigs = indicatorConfigsRef.current;
    if (activeConfigs.some((c) => c.visible && c.placement === 'PANE')) {
      setLiveTickBar(bar);
    }

    const scheduleTailUpdate = () => {
      if (liveOverlayRafRef.current !== null) return;
      liveOverlayRafRef.current = requestAnimationFrame(() => {
        liveOverlayRafRef.current = null;
        if (!chartRef.current || barsRef.current.length === 0) return;

        // Yield by one animation frame if user is actively scrolling/zooming/dragging
        if (performance.now() < interactingUntilRef.current) {
          scheduleTailUpdate();
          return;
        }

        const bars = barsRef.current;
        const latestBar = bars[bars.length - 1];
        const latestTs = latestBar.time as UTCTimestamp;
        const cfgs = indicatorConfigsRef.current;

        // 1) Incremental O(1) Volume bar update
        const volCfg = cfgs.find((c) => c.kind === 'VOLUME' && c.placement === 'OVERLAY');
        if (volumeSeriesRef.current && volCfg?.visible && hasRealVolumeRef.current) {
          const volAlpha = Math.max(0.15, Math.min(0.85, (volCfg.opacity ?? 1) * 0.45));
          const color = applyColorOpacity(
            latestBar.close >= latestBar.open ? volCfg.color : volCfg.secondaryColor || '#EF4444',
            volAlpha
          );
          volumeSeriesRef.current.update({
            time: latestTs,
            value: latestBar.volume,
            color,
          });
        }

        // 2) Throttled Volume Profile update (at most once every 2.5s on live ticks)
        const vpCfg = cfgs.find((c) => c.kind === 'VOLUME_PROFILE' && c.visible);
        if (vpCfg && vpPrimitiveRef.current && hasRealVolumeRef.current) {
          const nowPerf = performance.now();
          if (nowPerf - lastVpComputeMsRef.current >= 2500) {
            lastVpComputeMsRef.current = nowPerf;
            const vp = calcVolumeProfile(bars, vpCfg.params.bins ?? 24);
            vpPrimitiveRef.current.setState({
              visible: true,
              available: vp.available,
              buckets: vp.buckets,
              pocPrice: vp.pocPrice,
              color: applyColorOpacity(vpCfg.color, vpCfg.opacity ?? 1),
              pocColor: applyColorOpacity(vpCfg.secondaryColor || '#F59E0B', vpCfg.opacity ?? 1),
            });
          }
        }

        // 3) O(1) trailing-window incremental .update() on existing overlay line series
        const tailSlice = bars.length > 420 ? bars.slice(-420) : bars;
        const tLast = tailSlice.length - 1;

        for (const cfg of cfgs) {
          if (
            !cfg.visible ||
            cfg.placement !== 'OVERLAY' ||
            cfg.kind === 'VOLUME' ||
            cfg.kind === 'VOLUME_PROFILE'
          ) {
            continue;
          }
          const seriesList = overlaySeriesMapRef.current.get(cfg.id);
          if (!seriesList || seriesList.length === 0) continue;

          const op = cfg.opacity ?? 1;
          const src = extractSource(tailSlice, cfg.source || 'close');

          if (cfg.kind === 'EMA' || cfg.kind === 'DEMA' || cfg.kind === 'SMA' || cfg.kind === 'WMA') {
            const period = cfg.params.period ?? (cfg.kind === 'SMA' ? 50 : 20);
            const vals =
              cfg.kind === 'EMA'
                ? calcEma(src, period)
                : cfg.kind === 'DEMA'
                  ? calcDema(src, period)
                  : cfg.kind === 'WMA'
                    ? calcWma(src, period)
                    : calcSma(src, period);
            const v = vals[tLast];
            if (v !== null) seriesList[0].update({ time: latestTs, value: v });
          } else if (cfg.kind === 'VWAP') {
            // Binary search current UTC day start so VWAP only scans today's session bars
            const dayStartSec = Math.floor(latestBar.time / 86400) * 86400;
            let lo = 0;
            let hi = bars.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (bars[mid].time < dayStartSec) lo = mid + 1;
              else hi = mid;
            }
            const daySlice = lo < bars.length ? bars.slice(lo) : [latestBar];
            const vwap = calcVwap(daySlice);
            const v = vwap.values[vwap.values.length - 1];
            if (vwap.available && v !== null) seriesList[0].update({ time: latestTs, value: v });
          } else if (cfg.kind === 'SUPERTREND') {
            const st = calcSupertrend(tailSlice, cfg.params.period ?? 10, cfg.params.multiplier ?? 3);
            const v = st.supertrend[tLast];
            if (v !== null) {
              const bullCol = applyColorOpacity(cfg.color, op);
              const bearCol = applyColorOpacity(cfg.secondaryColor || '#EF4444', op);
              seriesList[0].update({
                time: latestTs,
                value: v,
                color: st.direction[tLast] === 1 ? bullCol : bearCol,
              } as Parameters<ISeriesApi<'Line'>['update']>[0]);
            }
          } else if (cfg.kind === 'PARABOLIC_SAR') {
            const psar = calcParabolicSar(tailSlice, cfg.params.step ?? 0.02, cfg.params.maxStep ?? 0.2);
            const v = psar.sar[tLast];
            if (v !== null) {
              const bullCol = applyColorOpacity(cfg.color, op);
              const bearCol = applyColorOpacity(cfg.secondaryColor || '#38BDF8', op);
              seriesList[0].update({
                time: latestTs,
                value: v,
                color: psar.trend[tLast] === 1 ? bullCol : bearCol,
              } as Parameters<ISeriesApi<'Line'>['update']>[0]);
            }
          } else if (cfg.kind === 'ICHIMOKU') {
            const ichi = calcIchimoku(
              tailSlice,
              cfg.params.tenkan ?? 9,
              cfg.params.kijun ?? 26,
              cfg.params.senkouB ?? 52
            );
            if (ichi.tenkan[tLast] !== null) seriesList[0]?.update({ time: latestTs, value: ichi.tenkan[tLast]! });
            if (ichi.kijun[tLast] !== null) seriesList[1]?.update({ time: latestTs, value: ichi.kijun[tLast]! });
            if (cfg.fillVisible !== false) {
              if (ichi.senkouA[tLast] !== null) seriesList[2]?.update({ time: latestTs, value: ichi.senkouA[tLast]! });
              if (ichi.senkouB[tLast] !== null) seriesList[3]?.update({ time: latestTs, value: ichi.senkouB[tLast]! });
            }
          } else if (cfg.kind === 'BOLLINGER') {
            const bb = calcBollinger(src, cfg.params.period ?? 20, cfg.params.stdDev ?? 2);
            if (bb.upper[tLast] !== null) seriesList[0]?.update({ time: latestTs, value: bb.upper[tLast]! });
            if (bb.middle[tLast] !== null) seriesList[1]?.update({ time: latestTs, value: bb.middle[tLast]! });
            if (bb.lower[tLast] !== null) seriesList[2]?.update({ time: latestTs, value: bb.lower[tLast]! });
          } else if (cfg.kind === 'KELTNER') {
            const kc = calcKeltner(
              tailSlice,
              cfg.params.emaPeriod ?? 20,
              cfg.params.atrPeriod ?? 10,
              cfg.params.multiplier ?? 2
            );
            if (kc.upper[tLast] !== null) seriesList[0]?.update({ time: latestTs, value: kc.upper[tLast]! });
            if (kc.middle[tLast] !== null) seriesList[1]?.update({ time: latestTs, value: kc.middle[tLast]! });
            if (kc.lower[tLast] !== null) seriesList[2]?.update({ time: latestTs, value: kc.lower[tLast]! });
          } else if (cfg.kind === 'DONCHIAN') {
            const dc = calcDonchian(tailSlice, cfg.params.period ?? 20);
            if (dc.upper[tLast] !== null) seriesList[0]?.update({ time: latestTs, value: dc.upper[tLast]! });
            if (dc.middle[tLast] !== null) seriesList[1]?.update({ time: latestTs, value: dc.middle[tLast]! });
            if (dc.lower[tLast] !== null) seriesList[2]?.update({ time: latestTs, value: dc.lower[tLast]! });
          }
        }
      });
    };

    scheduleTailUpdate();
  }, [liveBarUpdate, symbol, timeframe]);

  // 4. Compute & Render Overlay Indicators Incrementally by ID + Volume + Volume Profile (Dataset/Config changes ONLY)
  useEffect(() => {
    const chart = chartRef.current;
    const volSeries = volumeSeriesRef.current;
    if (!chart || !isChartReady) return;

    const bars = barsRef.current;
    if (bars.length === 0) {
      for (const list of overlaySeriesMapRef.current.values()) {
        for (const s of list) chart.removeSeries(s);
      }
      overlaySeriesMapRef.current.clear();
      overlaySigMapRef.current.clear();
      return;
    }

    const hasRealVolume = hasRealVolumeRef.current;
    const volCfg = indicatorConfigs.find((c) => c.kind === 'VOLUME' && c.placement === 'OVERLAY');
    if (volSeries) {
      if (volCfg && volCfg.visible && hasRealVolume) {
        const volAlpha = Math.max(0.15, Math.min(0.85, (volCfg.opacity ?? 1) * 0.45));
        const upColor = applyColorOpacity(volCfg.color, volAlpha);
        const downColor = applyColorOpacity(volCfg.secondaryColor || '#EF4444', volAlpha);
        volSeries.setData(
          bars.map((b) => ({
            time: b.time as UTCTimestamp,
            value: b.volume,
            color: b.close >= b.open ? upColor : downColor,
          }))
        );
      } else {
        volSeries.setData([]);
      }
    }

    // Volume Profile Primitive
    const vpCfg = indicatorConfigs.find((c) => c.kind === 'VOLUME_PROFILE');
    if (vpPrimitiveRef.current) {
      if (vpCfg && vpCfg.visible && hasRealVolume) {
        const vp = calcVolumeProfile(bars, vpCfg.params.bins ?? 24);
        lastVpComputeMsRef.current = performance.now();
        vpPrimitiveRef.current.setState({
          visible: true,
          available: vp.available,
          buckets: vp.buckets,
          pocPrice: vp.pocPrice,
          color: applyColorOpacity(vpCfg.color, vpCfg.opacity ?? 1),
          pocColor: applyColorOpacity(vpCfg.secondaryColor || '#F59E0B', vpCfg.opacity ?? 1),
        });
      } else {
        vpPrimitiveRef.current.setState({
          visible: false,
          available: false,
          buckets: [],
          pocPrice: null,
          color: '#38BDF8',
          pocColor: '#F59E0B',
        });
      }
    }

    const datasetChanged = lastOverlayDatasetVersionRef.current !== datasetVersion;
    lastOverlayDatasetVersionRef.current = datasetVersion;

    const activeOverlays = indicatorConfigs.filter(
      (cfg) =>
        cfg.visible &&
        cfg.placement === 'OVERLAY' &&
        cfg.kind !== 'VOLUME' &&
        cfg.kind !== 'VOLUME_PROFILE'
    );
    const activeIds = new Set(activeOverlays.map((c) => c.id));

    // Step 12: Remove ONLY series whose indicator ID was deleted, hidden, or moved to pane
    for (const [id, seriesList] of overlaySeriesMapRef.current.entries()) {
      if (!activeIds.has(id)) {
        for (const s of seriesList) chart.removeSeries(s);
        overlaySeriesMapRef.current.delete(id);
        overlaySigMapRef.current.delete(id);
      }
    }

    const toLineData = (arr: Array<number | null>) =>
      bars
        .map((b, i) => (arr[i] !== null ? { time: b.time as UTCTimestamp, value: arr[i]! } : null))
        .filter((x): x is { time: UTCTimestamp; value: number } => x !== null);

    for (const cfg of activeOverlays) {
      const sig = JSON.stringify({
        kind: cfg.kind,
        color: cfg.color,
        secondaryColor: cfg.secondaryColor,
        tertiaryColor: cfg.tertiaryColor,
        lineWidth: cfg.lineWidth,
        lineStyle: cfg.lineStyle,
        opacity: cfg.opacity,
        source: cfg.source,
        precision: cfg.precision,
        fillVisible: cfg.fillVisible,
        params: cfg.params,
        label: cfg.label,
      });

      if (!datasetChanged && overlaySigMapRef.current.get(cfg.id) === sig) {
        continue;
      }

      // Replace only this indicator's series while preserving chart visible logical range
      const prevSeries = overlaySeriesMapRef.current.get(cfg.id);
      if (prevSeries) {
        for (const s of prevSeries) chart.removeSeries(s);
      }

      const lw = Math.min(5, Math.max(1, cfg.lineWidth)) as unknown as LineWidth;
      const ls = toLineStyleEnum(cfg.lineStyle);
      const op = cfg.opacity ?? 1;
      const mainCol = applyColorOpacity(cfg.color, op);
      const secCol = applyColorOpacity(cfg.secondaryColor || '#94A3B8', op);
      const tertCol = applyColorOpacity(cfg.tertiaryColor || cfg.color, op);
      const priceFormat =
        cfg.precision !== undefined
          ? {
              type: 'price' as const,
              precision: cfg.precision,
              minMove: 1 / 10 ** cfg.precision,
            }
          : undefined;
      const srcValues = extractSource(bars, cfg.source || 'close');
      const created: Array<ISeriesApi<'Line'>> = [];

      if (cfg.kind === 'EMA' || cfg.kind === 'DEMA' || cfg.kind === 'SMA' || cfg.kind === 'WMA') {
        const period = cfg.params.period ?? (cfg.kind === 'SMA' ? 50 : 20);
        const vals =
          cfg.kind === 'EMA'
            ? calcEma(srcValues, period)
            : cfg.kind === 'DEMA'
              ? calcDema(srcValues, period)
              : cfg.kind === 'WMA'
                ? calcWma(srcValues, period)
                : calcSma(srcValues, period);
        const s = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: ls,
          title: cfg.label,
          priceFormat,
        });
        s.setData(toLineData(vals));
        created.push(s);
      } else if (cfg.kind === 'VWAP') {
        const vwap = calcVwap(bars);
        if (vwap.available) {
          const s = chart.addLineSeries({
            color: mainCol,
            lineWidth: lw,
            lineStyle: ls,
            title: 'VWAP',
            priceFormat,
          });
          s.setData(toLineData(vwap.values));
          created.push(s);
        }
      } else if (cfg.kind === 'SUPERTREND') {
        const st = calcSupertrend(bars, cfg.params.period ?? 10, cfg.params.multiplier ?? 3);
        const s = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: ls,
          title: cfg.label,
          priceFormat,
        });
        const bullCol = applyColorOpacity(cfg.color, op);
        const bearCol = applyColorOpacity(cfg.secondaryColor || '#EF4444', op);
        const points = bars
          .map((b, i) => {
            const v = st.supertrend[i];
            if (v === null) return null;
            return {
              time: b.time as UTCTimestamp,
              value: v,
              color: st.direction[i] === 1 ? bullCol : bearCol,
            };
          })
          .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null);
        s.setData(points);
        created.push(s);
      } else if (cfg.kind === 'PARABOLIC_SAR') {
        const psar = calcParabolicSar(
          bars,
          cfg.params.step ?? 0.02,
          cfg.params.maxStep ?? 0.2
        );
        const s = chart.addLineSeries({
          color: mainCol,
          lineWidth: 1,
          lineVisible: false,
          pointMarkersVisible: true,
          pointMarkersRadius: Math.max(2, Math.min(5, cfg.lineWidth)),
          title: cfg.label,
          priceFormat,
        });
        const bullCol = applyColorOpacity(cfg.color, op);
        const bearCol = applyColorOpacity(cfg.secondaryColor || '#38BDF8', op);
        const points = bars
          .map((b, i) => {
            const v = psar.sar[i];
            if (v === null) return null;
            return {
              time: b.time as UTCTimestamp,
              value: v,
              color: psar.trend[i] === 1 ? bullCol : bearCol,
            };
          })
          .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null);
        s.setData(points);
        created.push(s);
      } else if (cfg.kind === 'ICHIMOKU') {
        const ichi = calcIchimoku(
          bars,
          cfg.params.tenkan ?? 9,
          cfg.params.kijun ?? 26,
          cfg.params.senkouB ?? 52
        );
        const sTenkan = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: ls,
          title: 'Tenkan',
          priceFormat,
        });
        const sKijun = chart.addLineSeries({
          color: secCol,
          lineWidth: lw,
          lineStyle: ls,
          title: 'Kijun',
          priceFormat,
        });
        sTenkan.setData(toLineData(ichi.tenkan));
        sKijun.setData(toLineData(ichi.kijun));
        created.push(sTenkan, sKijun);

        if (cfg.fillVisible !== false) {
          const sSpanA = chart.addLineSeries({
            color: applyColorOpacity('#10B981', Math.min(0.75, op)),
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            title: 'Span A',
            priceFormat,
          });
          const sSpanB = chart.addLineSeries({
            color: applyColorOpacity('#EF4444', Math.min(0.75, op)),
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            title: 'Span B',
            priceFormat,
          });
          sSpanA.setData(toLineData(ichi.senkouA));
          sSpanB.setData(toLineData(ichi.senkouB));
          created.push(sSpanA, sSpanB);
        }
      } else if (cfg.kind === 'BOLLINGER') {
        const bb = calcBollinger(srcValues, cfg.params.period ?? 20, cfg.params.stdDev ?? 2);
        const bandStyle = cfg.lineStyle ? ls : LineStyle.Dashed;
        const up = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'BB Upper',
          priceFormat,
        });
        const mid = chart.addLineSeries({
          color: secCol,
          lineWidth: 1,
          lineStyle: ls,
          title: 'BB Mid',
          priceFormat,
        });
        const low = chart.addLineSeries({
          color: tertCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'BB Lower',
          priceFormat,
        });
        up.setData(toLineData(bb.upper));
        mid.setData(toLineData(bb.middle));
        low.setData(toLineData(bb.lower));
        created.push(up, mid, low);
      } else if (cfg.kind === 'KELTNER') {
        const kc = calcKeltner(
          bars,
          cfg.params.emaPeriod ?? 20,
          cfg.params.atrPeriod ?? 10,
          cfg.params.multiplier ?? 2
        );
        const bandStyle = cfg.lineStyle ? ls : LineStyle.Dashed;
        const up = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'KC Upper',
          priceFormat,
        });
        const mid = chart.addLineSeries({
          color: secCol,
          lineWidth: 1,
          lineStyle: ls,
          title: 'KC Mid',
          priceFormat,
        });
        const low = chart.addLineSeries({
          color: tertCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'KC Lower',
          priceFormat,
        });
        up.setData(toLineData(kc.upper));
        mid.setData(toLineData(kc.middle));
        low.setData(toLineData(kc.lower));
        created.push(up, mid, low);
      } else if (cfg.kind === 'DONCHIAN') {
        const dc = calcDonchian(bars, cfg.params.period ?? 20);
        const bandStyle = cfg.lineStyle ? ls : LineStyle.Dashed;
        const up = chart.addLineSeries({
          color: mainCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'DC Upper',
          priceFormat,
        });
        const mid = chart.addLineSeries({
          color: secCol,
          lineWidth: 1,
          lineStyle: ls,
          title: 'DC Mid',
          priceFormat,
        });
        const low = chart.addLineSeries({
          color: tertCol,
          lineWidth: lw,
          lineStyle: bandStyle,
          title: 'DC Lower',
          priceFormat,
        });
        up.setData(toLineData(dc.upper));
        mid.setData(toLineData(dc.middle));
        low.setData(toLineData(dc.lower));
        created.push(up, mid, low);
      }

      overlaySeriesMapRef.current.set(cfg.id, created);
      overlaySigMapRef.current.set(cfg.id, sig);
    }
  }, [indicatorConfigs, datasetVersion, isChartReady, chartBg]);

  // 5. Push Drawings State & AI Levels Overlay to Primitives
  useEffect(() => {
    primitiveRef.current?.setState({
      drawings,
      draft: draftDrawing,
      selectedId,
      hideAll: hideAllDrawings,
      bars: barsRef.current,
      timeframe,
    });
  }, [drawings, draftDrawing, selectedId, hideAllDrawings, timeframe, isChartReady, datasetVersion]);

  useEffect(() => {
    const activeAi = aiDrawingsActive && aiAnalysis && aiAnalysis.symbol === symbol ? aiAnalysis : null;
    lastRightLabelsSigRef.current = '';
    aiPrimitiveRef.current?.setState({
      visible: showAiLevels || showAiBoxes,
      showLevels: showAiLevels,
      showTp1: showAiTp1,
      showTp2: showAiTp2,
      showSl: showAiSl,
      showBoxes: showAiBoxes,
      currency: candles?.currency || 'USD',
      tickSize: candles?.tickSize ?? instrument?.tickSize,
      analysis: activeAi,
      bars: barsRef.current,
      timeframe,
      focusTimestamp,
    });

    const candleSeries = candleSeriesRef.current;
    if (candleSeries) {
      // Remove only previous AI-generated price lines by ID (never touches user drawings or indicators)
      for (const key of ['entry', 'tp1', 'tp2', 'sl'] as const) {
        const prevLine = aiPriceLinesRef.current[key];
        if (prevLine) {
          try {
            candleSeries.removePriceLine(prevLine);
          } catch {
            // Series already disposed
          }
          aiPriceLinesRef.current[key] = null;
        }
      }

      if (activeAi && (showAiLevels || showAiBoxes)) {
        const geom = validateAiTradeGeometry(activeAi);
        if (geom.valid) {
          // Draw crisp 1px horizontal Entry boundary line without adding cluttered center/right ENTRY text
          if (showAiLevels || showAiBoxes) {
            aiPriceLinesRef.current.entry = candleSeries.createPriceLine({
              price: geom.entry,
              color: '#38BDF8',
              lineWidth: 1,
              lineStyle: LineStyle.Solid,
              lineVisible: true,
              axisLabelVisible: false,
              title: '',
            });
          }
          if (showAiLevels && showAiTp1) {
            aiPriceLinesRef.current.tp1 = candleSeries.createPriceLine({
              price: geom.target1,
              color: '#10B981',
              lineWidth: 1,
              lineStyle: LineStyle.Solid,
              lineVisible: true,
              axisLabelVisible: true,
              title: '',
            });
          }
          if (showAiLevels && showAiTp2) {
            aiPriceLinesRef.current.tp2 = candleSeries.createPriceLine({
              price: geom.target2,
              color: '#16A34A',
              lineWidth: 1,
              lineStyle: LineStyle.Solid,
              lineVisible: true,
              axisLabelVisible: true,
              title: '',
            });
          }
          if (showAiLevels && showAiSl) {
            aiPriceLinesRef.current.sl = candleSeries.createPriceLine({
              price: geom.stopLoss,
              color: '#EF4444',
              lineWidth: 1,
              lineStyle: LineStyle.Solid,
              lineVisible: true,
              axisLabelVisible: true,
              title: '',
            });
          }
        }
      }
    }

    if (activeAi && (showAiLevels || showAiBoxes) && chartRef.current) {
      const key = `${activeAi.symbol}:${activeAi.generatedAt}:${timeframe}:${barsRef.current.length}:${barsRef.current.length > 0 ? barsRef.current[0].time : 0}:${showAiLevels}:${showAiTp1}:${showAiTp2}:${showAiSl}:${showAiBoxes}`;
      if (lastAiScaleKeyRef.current !== key) {
        lastAiScaleKeyRef.current = key;
        // Enable vertical price autoscale cleanly so Entry/TP1/TP2/SL fit inside viewport on every asset & timeframe
        chartRef.current.priceScale('right').applyOptions({ autoScale: true });
      }
      requestAnimationFrame(() => {
        aiPrimitiveRef.current?.requestRedraw();
        requestAnimationFrame(() => {
          aiPrimitiveRef.current?.requestRedraw();
        });
      });
    } else if (rightLabelsRailRef.current) {
      rightLabelsRailRef.current.replaceChildren();
    }
  }, [
    aiAnalysis,
    aiDrawingsActive,
    showAiLevels,
    showAiTp1,
    showAiTp2,
    showAiSl,
    showAiBoxes,
    symbol,
    timeframe,
    focusTimestamp,
    isChartReady,
    datasetVersion,
    candles?.currency,
    candles?.tickSize,
    instrument?.tickSize,
  ]);

  const effectiveAlertTickSize = candles?.tickSize ?? instrument?.tickSize;
  const displayedAlertPrice =
    alertDraggingPrice ??
    pendingAlertPrice ??
    (activeSymbolAlert && activeSymbolAlert.symbol === symbol ? activeSymbolAlert.threshold : null);

  // Sync Yellow Interactive Price Alert Line with Lightweight Charts price scale
  useEffect(() => {
    if (!alertPrimitiveRef.current || !isChartReady) return;
    alertPrimitiveRef.current.setState({
      price: displayedAlertPrice,
      isPending: pendingAlertPrice !== null,
      hovered: alertHoveredRef.current,
      dragging: alertDraggingPrice !== null,
      dark: isDark,
      tickSize: effectiveAlertTickSize,
      currency: candles?.currency,
    });
  }, [
    displayedAlertPrice,
    pendingAlertPrice,
    alertDraggingPrice,
    isDark,
    effectiveAlertTickSize,
    candles?.currency,
    isChartReady,
    datasetVersion,
    timeframe,
  ]);

  useEffect(() => {
    if (!focusTimestamp || !chartRef.current || barsRef.current.length === 0) return;
    const bars = barsRef.current;
    const matchIdx = bars.findIndex((b) => b.time >= focusTimestamp);
    if (matchIdx >= 0) {
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: Math.max(0, matchIdx - 28),
        to: Math.min(bars.length + 6, matchIdx + 36),
      });
    }
  }, [focusTimestamp, datasetVersion, isChartReady]);

  // Interactive Mouse Events for Drawing Tools
  function getLocalMouseCoords(e: React.MouseEvent<HTMLDivElement>) {
    const rect = mainRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  function getLiveReferencePrice(): number | undefined {
    if (liveTickBar && liveTickBar.close > 0) return liveTickBar.close;
    const bars = barsRef.current;
    if (bars.length > 0 && bars[bars.length - 1].close > 0) {
      return bars[bars.length - 1].close;
    }
    return undefined;
  }

  async function handleConfirmPendingAlert() {
    if (pendingAlertPrice === null || !onSaveSymbolAlert || alertSaving) return;
    setAlertSaving(true);
    try {
      await onSaveSymbolAlert(pendingAlertPrice, getLiveReferencePrice());
      setPendingAlertPrice(null);
      setAlertDraggingPrice(null);
    } finally {
      setAlertSaving(false);
    }
  }

  function handleMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const coords = getLocalMouseCoords(e);
    if (!chart || !series || !coords) return;
    if (e.button !== 0) return;

    // 1. Highest priority: Dragging the circular handle on the active or pending yellow alert line
    if (displayedAlertPrice !== null) {
      const alertY = series.priceToCoordinate(displayedAlertPrice);
      if (
        alertY !== null &&
        isPointOnAlertHandle({ x: coords.x, y: coords.y }, coords.width, alertY, 15)
      ) {
        alertDragRef.current = {
          isPending: pendingAlertPrice !== null,
          lastPrice: displayedAlertPrice,
        };
        setAlertDraggingPrice(displayedAlertPrice);
        interactingUntilRef.current = performance.now() + 250;
        chart.applyOptions({ handleScroll: false, handleScale: false });
        return;
      }
    }

    // 2. Price Selection Mode (after clicking toolbar Alert button): click chart to pick alert price
    if (alertSelectMode) {
      const rawPrice = series.coordinateToPrice(coords.y);
      if (rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0) {
        const snapped = snapAlertPriceToTick(rawPrice, effectiveAlertTickSize);
        if (snapped > 0) {
          setAlertSelectMode(false);
          setPendingAlertPrice(snapped);
          setAlertDraggingPrice(null);
        }
      }
      return;
    }

    const tfSec = timeframeSeconds(timeframe);
    const pt = pixelToPoint(coords.x, coords.y, chart, series, barsRef.current, tfSec);
    if (!pt) return;

    if (activeTool === 'select') {
      if (hideAllDrawings) {
        setSelectedId(null);
        return;
      }
      const hit = hitTestDrawings(
        { x: coords.x, y: coords.y },
        drawings,
        (p) => pointToPixel(p, chart, series, barsRef.current, tfSec),
        coords.width,
        coords.height
      );
      if (!hit) {
        setSelectedId(null);
        return;
      }
      setSelectedId(hit.drawingId);
      const target = drawings.find((d) => d.id === hit.drawingId);
      if (target && !target.locked) {
        dragStateRef.current = {
          drawingId: target.id,
          handleIndex: hit.handleIndex,
          startPoint: pt,
          originalPoints: target.points.map((p) => ({ ...p })),
          snapshotBeforeDrag: drawings,
        };
        chart.applyOptions({ handleScroll: false, handleScale: false });
      }
      return;
    }

    const tool = activeTool as PersistedDrawingToolType;
    if (tool === 'text') {
      setTextModal({ mode: 'create', point: pt, value: '' });
      return;
    }

    if (tool === 'brush') {
      brushActiveRef.current = true;
      chart.applyOptions({ handleScroll: false, handleScale: false });
      const newDraft: ChartDrawing = {
        id: crypto.randomUUID(),
        symbol,
        source: 'manual',
        toolType: 'brush',
        points: [pt],
        style: { ...defaultStyle },
        locked: false,
        hidden: false,
      };
      draftRef.current = newDraft;
      setDraftDrawing(newDraft);
      return;
    }

    const reqCount = requiredPointsForTool(tool);
    if (reqCount === 1) {
      const created: ChartDrawing = {
        id: crypto.randomUUID(),
        symbol,
        source: 'manual',
        toolType: tool,
        points: [pt],
        style: { ...defaultStyle },
        locked: false,
        hidden: false,
      };
      commitDrawings([...drawings, created]);
      setSelectedId(created.id);
      setActiveTool('select');
      return;
    }

    const currentDraft = draftRef.current;
    if (!currentDraft) {
      const createdDraft: ChartDrawing = {
        id: crypto.randomUUID(),
        symbol,
        source: 'manual',
        toolType: tool,
        points: [pt, pt],
        style: { ...defaultStyle },
        locked: false,
        hidden: false,
      };
      draftRef.current = createdDraft;
      setDraftDrawing(createdDraft);
    } else {
      const committedCount = currentDraft.points.length - 1;
      const updatedPoints = [...currentDraft.points.slice(0, committedCount), pt];
      if (updatedPoints.length >= reqCount) {
        const finalized: ChartDrawing = { ...currentDraft, points: updatedPoints };
        draftRef.current = null;
        setDraftDrawing(null);
        commitDrawings([...drawings, finalized]);
        setSelectedId(finalized.id);
        setActiveTool('select');
      } else {
        const nextDraft: ChartDrawing = {
          ...currentDraft,
          points: [...updatedPoints, pt],
        };
        draftRef.current = nextDraft;
        setDraftDrawing(nextDraft);
      }
    }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const coords = getLocalMouseCoords(e);
    if (!chart || !series || !coords) return;

    // 1. Vertical dragging of yellow alert circular handle
    if (alertDragRef.current) {
      const rawPrice = series.coordinateToPrice(coords.y);
      if (rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0) {
        const snapped = snapAlertPriceToTick(rawPrice, effectiveAlertTickSize);
        if (snapped > 0) {
          alertDragRef.current.lastPrice = snapped;
          interactingUntilRef.current = performance.now() + 140;
          if (alertDragRafRef.current === null) {
            alertDragRafRef.current = requestAnimationFrame(() => {
              alertDragRafRef.current = null;
              const dragged = alertDragRef.current;
              if (!dragged) return;
              setAlertDraggingPrice(dragged.lastPrice);
              alertPrimitiveRef.current?.setState({
                price: dragged.lastPrice,
                isPending: dragged.isPending,
                hovered: true,
                dragging: true,
                dark: isDark,
                tickSize: effectiveAlertTickSize,
                currency: candles?.currency,
              });
            });
          }
        }
      }
      return;
    }

    const tfSec = timeframeSeconds(timeframe);
    const pt = pixelToPoint(coords.x, coords.y, chart, series, barsRef.current, tfSec);
    if (!pt) return;

    if (dragStateRef.current) {
      const ds = dragStateRef.current;
      const dTime = pt.time - ds.startPoint.time;
      const dPrice = pt.price - ds.startPoint.price;
      interactingUntilRef.current = performance.now() + 100;

      const updated = drawings.map((d) => {
        if (d.id !== ds.drawingId) return d;
        if (ds.handleIndex !== null) {
          const nextPts = ds.originalPoints.map((p, idx) =>
            idx === ds.handleIndex ? { ...pt } : { ...p }
          );
          return { ...d, points: nextPts };
        }
        const nextPts = ds.originalPoints.map((p) => ({
          time: p.time + dTime,
          price: Number((p.price + dPrice).toFixed(6)),
        }));
        return { ...d, points: nextPts };
      });
      transientDrawingsRef.current = updated;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (!transientDrawingsRef.current || !primitiveRef.current) return;
          primitiveRef.current.setState({
            drawings: transientDrawingsRef.current,
            draft: draftRef.current,
            selectedId,
            hideAll: hideAllDrawings,
            bars: barsRef.current,
            timeframe,
          });
        });
      }
      return;
    }

    if (brushActiveRef.current && draftRef.current) {
      const nextDraft: ChartDrawing = {
        ...draftRef.current,
        points: [...draftRef.current.points, pt],
      };
      draftRef.current = nextDraft;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (!draftRef.current || !primitiveRef.current) return;
          primitiveRef.current.setState({
            drawings,
            draft: draftRef.current,
            selectedId,
            hideAll: hideAllDrawings,
            bars: barsRef.current,
            timeframe,
          });
        });
      }
      return;
    }

    if (draftRef.current && draftRef.current.points.length >= 2) {
      const pts = [...draftRef.current.points];
      pts[pts.length - 1] = pt;
      const nextDraft = { ...draftRef.current, points: pts };
      draftRef.current = nextDraft;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (!draftRef.current || !primitiveRef.current) return;
          primitiveRef.current.setState({
            drawings,
            draft: draftRef.current,
            selectedId,
            hideAll: hideAllDrawings,
            bars: barsRef.current,
            timeframe,
          });
        });
      }
      return;
    }

    // Coalesce hover hit-testing in rAF and skip cleanly when no drawings exist
    const wrap = chartCanvasWrapRef.current;
    if (wrap && !alertSelectMode && activeTool === 'select') {
      const hasAnyHoverTarget =
        displayedAlertPrice !== null || (!hideAllDrawings && drawings.length > 0);
      if (hasAnyHoverTarget) {
        if (hoverRafRef.current === null) {
          const { x, y, width, height } = coords;
          hoverRafRef.current = requestAnimationFrame(() => {
            hoverRafRef.current = null;
            const c = chartRef.current;
            const s = candleSeriesRef.current;
            const w = chartCanvasWrapRef.current;
            if (!c || !s || !w) return;

            if (displayedAlertPrice !== null) {
              const alertY = s.priceToCoordinate(displayedAlertPrice);
              const onHandle =
                alertY !== null && isPointOnAlertHandle({ x, y }, width, alertY, 15);
              if (alertHoveredRef.current !== onHandle) {
                alertHoveredRef.current = onHandle;
                alertPrimitiveRef.current?.setState({
                  price: displayedAlertPrice,
                  isPending: pendingAlertPrice !== null,
                  hovered: onHandle,
                  dragging: false,
                  dark: isDark,
                  tickSize: effectiveAlertTickSize,
                  currency: candles?.currency,
                });
              }
              if (onHandle) {
                w.style.cursor = 'ns-resize';
                w.classList.remove('tp-drawing-hover');
                return;
              }
            }

            if (!hideAllDrawings && drawings.length > 0) {
              const hit = hitTestDrawings(
                { x, y },
                drawings,
                (p) => pointToPixel(p, c, s, barsRef.current, tfSec),
                width,
                height
              );
              w.style.cursor = hit ? 'pointer' : '';
              w.classList.toggle('tp-drawing-hover', Boolean(hit));
            } else {
              w.style.cursor = '';
              w.classList.remove('tp-drawing-hover');
            }
          });
        }
      } else if (wrap.style.cursor) {
        wrap.style.cursor = '';
        wrap.classList.remove('tp-drawing-hover');
      }
    }
  }

  function handleMouseUp() {
    const chart = chartRef.current;
    if (alertDragRafRef.current !== null) {
      cancelAnimationFrame(alertDragRafRef.current);
      alertDragRafRef.current = null;
    }
    if (alertDragRef.current) {
      const { isPending, lastPrice } = alertDragRef.current;
      alertDragRef.current = null;
      setAlertDraggingPrice(null);
      chart?.applyOptions({
        handleScroll: { ...CHART_SCROLL_OPTIONS },
        handleScale: { ...CHART_SCALE_OPTIONS },
      });
      if (isPending) {
        setPendingAlertPrice(lastPrice);
      } else if (onSaveSymbolAlert) {
        void onSaveSymbolAlert(lastPrice, getLiveReferencePrice());
      }
      return;
    }
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (dragStateRef.current) {
      const snap = dragStateRef.current.snapshotBeforeDrag;
      const finalDrawings = transientDrawingsRef.current || drawings;
      dragStateRef.current = null;
      transientDrawingsRef.current = null;
      chart?.applyOptions({
        handleScroll: { ...CHART_SCROLL_OPTIONS },
        handleScale: { ...CHART_SCALE_OPTIONS },
      });
      setUndoStack((prev) => [...prev.slice(-39), snap]);
      setRedoStack([]);
      onDrawingsChange(finalDrawings);
    }
    if (brushActiveRef.current) {
      brushActiveRef.current = false;
      chart?.applyOptions({
        handleScroll: { ...CHART_SCROLL_OPTIONS },
        handleScale: { ...CHART_SCALE_OPTIONS },
      });
      if (draftRef.current && draftRef.current.points.length >= 2) {
        const finalized = draftRef.current;
        draftRef.current = null;
        setDraftDrawing(null);
        commitDrawings([...drawings, finalized]);
        setSelectedId(finalized.id);
        setActiveTool('select');
      }
    }
  }

  const selectedDrawing = drawings.find((d) => d.id === selectedId) || null;

  function handleUpdateStyle(patch: Partial<DrawingStyle>) {
    if (!selectedDrawing) {
      setDefaultStyle((prev) => ({ ...prev, ...patch }));
      return;
    }
    commitDrawings(
      drawings.map((d) =>
        d.id === selectedDrawing.id ? { ...d, style: { ...d.style, ...patch } } : d
      )
    );
  }

  function handleDuplicateSelected() {
    if (!selectedDrawing) return;
    const tfSec = timeframeSeconds(timeframe);
    const cloned: ChartDrawing = {
      ...selectedDrawing,
      id: crypto.randomUUID(),
      points: selectedDrawing.points.map((p) => ({
        time: p.time + tfSec * 2,
        price: Number((p.price * 1.003).toFixed(p.price < 10 ? 4 : 2)),
      })),
      style: { ...selectedDrawing.style },
      locked: false,
      hidden: false,
    };
    commitDrawings([...drawings, cloned]);
    setSelectedId(cloned.id);
  }

  function handleTextSave(e: React.FormEvent) {
    e.preventDefault();
    if (!textModal || !textModal.value.trim()) return;
    if (textModal.mode === 'create' && textModal.point) {
      const created: ChartDrawing = {
        id: crypto.randomUUID(),
        symbol,
        source: 'manual',
        toolType: 'text',
        points: [textModal.point],
        style: { ...defaultStyle },
        text: textModal.value.trim(),
        locked: false,
        hidden: false,
      };
      commitDrawings([...drawings, created]);
      setSelectedId(created.id);
      setActiveTool('select');
    } else if (textModal.mode === 'edit' && textModal.drawingId) {
      const target = drawings.find((d) => d.id === textModal.drawingId);
      if (target?.toolType === 'price_alert_line') {
        const numeric = Number(textModal.value.trim());
        if (Number.isFinite(numeric) && numeric > 0) {
          commitDrawings(
            drawings.map((d) =>
              d.id === textModal.drawingId
                ? { ...d, points: [{ ...d.points[0], price: numeric }] }
                : d
            )
          );
        }
      } else {
        commitDrawings(
          drawings.map((d) =>
            d.id === textModal.drawingId ? { ...d, text: textModal.value.trim() } : d
          )
        );
      }
    }
    setTextModal(null);
  }

  const isUnavailable = !loading && !fetchError && candles && candles.status !== 'LIVE';
  const activePanes = useMemo(
    () => indicatorConfigs.filter((c) => c.visible && c.placement === 'PANE'),
    [indicatorConfigs]
  );
  const currentBars = barsRef.current.length > 0 ? barsRef.current : candles?.bars || [];
  const hasRealVolume = useMemo(() => currentBars.some((b) => b.volume > 0), [currentBars]);

  return (
    <div
      ref={wrapperRef}
      className={`tp-surface overflow-hidden flex flex-col ${
        activeFullscreen
          ? 'fixed inset-0 z-50 w-screen h-screen border-0 rounded-none tp-bg'
          : 'border rounded-xl'
      }`}
    >
      {/* Top Modular Chart Toolbar */}
      <ChartToolbar
        symbol={symbol}
        instrument={instrument}
        timeframe={timeframe}
        supportedTimeframes={supportedTimeframes}
        onTimeframeChange={onTimeframeChange}
        historicalRange={historicalRange}
        onHistoricalRangeChange={onHistoricalRangeChange}
        hasMoreHistory={Boolean(candles?.historicalCoverage?.hasMoreHistory)}
        earliestBarTime={currentBars[0]?.time}
        loadingOlderHistory={loadingOlderHistory}
        onLoadOlderHistory={onLoadOlderHistory}
        indicatorConfigs={indicatorConfigs}
        onOpenIndicators={() => {
          setEditingIndicatorId(null);
          setIndicatorsModalOpen(true);
        }}
        alertSelectMode={alertSelectMode}
        hasActiveAlert={Boolean(activeSymbolAlert && activeSymbolAlert.symbol === symbol)}
        onToggleAlertSelectMode={() => {
          draftRef.current = null;
          setDraftDrawing(null);
          setActiveTool('select');
          setAlertSelectMode((prev) => !prev);
        }}
        aiAnalysis={aiDrawingsActive ? aiAnalysis : null}
        aiDrawingsActive={aiDrawingsActive}
        showAiLevels={showAiLevels}
        onHideAiDrawings={onHideAiDrawings}
        onShowAiDrawings={onShowAiDrawings}
        onToggleAiLevels={onToggleAiLevels}
        showAiTp1={showAiTp1}
        showAiTp2={showAiTp2}
        showAiSl={showAiSl}
        showAiBoxes={showAiBoxes}
        onToggleAiBoxes={onToggleAiBoxes}
        onRemoveAiAnalysis={onRemoveAiAnalysis}
        layouts={layouts}
        onSaveLayout={onSaveLayout}
        onLoadLayout={onLoadLayout}
        onDeleteLayout={onDeleteLayout}
        onResetLayout={onResetLayout}
        onDefaultLayout={onDefaultLayout}
        activeFullscreen={activeFullscreen}
        onEnterFullscreen={() => {
          void enterFullscreen();
        }}
        onExitFullscreen={() => {
          void exitFullscreen();
        }}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={onToggleSidebar}
      />

      {/* Active Indicators Legend & Three-Dot Context Menu */}
      <ActiveIndicators
        configs={indicatorConfigs}
        onConfigsChange={onIndicatorConfigsChange}
        hasRealVolume={hasRealVolume}
        isChartReady={isChartReady}
      />

      {/* Selected / Default Drawing Settings Bar */}
      {(!activeFullscreen || Boolean(selectedDrawing) || activeTool !== 'select') && (
        <DrawingSettings
          selectedDrawing={selectedDrawing}
          defaultStyle={defaultStyle}
          onUpdateStyle={handleUpdateStyle}
          onToggleLock={() => {
            if (!selectedDrawing) return;
            commitDrawings(
              drawings.map((d) =>
                d.id === selectedDrawing.id ? { ...d, locked: !d.locked } : d
              )
            );
          }}
          onToggleHidden={() => {
            if (!selectedDrawing) return;
            commitDrawings(
              drawings.map((d) =>
                d.id === selectedDrawing.id ? { ...d, hidden: !d.hidden } : d
              )
            );
          }}
          onDuplicate={handleDuplicateSelected}
          onEditText={() => {
            if (!selectedDrawing) return;
            setTextModal({
              mode: 'edit',
              drawingId: selectedDrawing.id,
              value:
                selectedDrawing.toolType === 'price_alert_line'
                  ? String(selectedDrawing.points[0]?.price ?? '')
                  : selectedDrawing.text || '',
            });
          }}
          onDeleteSelected={() => {
            if (!selectedDrawing || selectedDrawing.locked) return;
            commitDrawings(drawings.filter((d) => d.id !== selectedDrawing.id));
            setSelectedId(null);
          }}
          onCloseSelection={() => setSelectedId(null)}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />
      )}

      {/* Loading Skeleton State (smooth shimmer while fetching OHLCV candles) */}
      {loading && !isChartReady && (
        <div className="h-[520px] xl:h-[570px] p-6 flex flex-col justify-between tp-bg">
          <div className="flex items-center justify-between">
            <div className="h-4 w-56 rounded tp-skeleton-shimmer" />
            <div className="h-4 w-28 rounded tp-skeleton-shimmer" />
          </div>
          <div className="flex items-end gap-2 h-72 px-4">
            {[42, 58, 52, 68, 60, 74, 65, 82, 76, 88, 70, 62, 79, 85, 90, 75, 68, 80].map((h, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-1">
                <div
                  className="w-full rounded-sm tp-skeleton-shimmer"
                  style={{ height: `${h}%` }}
                />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between text-xs font-mono tp-muted">
            <span>Synchronizing real Delta Exchange historical & live OHLCV feed...</span>
            <span>{timeframe.toUpperCase()} · {historicalRange}</span>
          </div>
        </div>
      )}

      {!loading && fetchError && (
        <div className="h-[460px] flex flex-col items-center justify-center px-6 text-center max-w-md mx-auto">
          <ShieldAlert className="w-8 h-8 text-rose-500 mb-3" />
          <h3 className="text-sm font-semibold tp-text mb-1">Market Feed Request Failed</h3>
          <p className="text-xs tp-muted mb-4">{fetchError}</p>
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500 text-slate-950 font-semibold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Feed
          </button>
        </div>
      )}

      {isUnavailable && (
        <div className="h-[460px] flex flex-col items-center justify-center px-6 text-center max-w-xl mx-auto">
          <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-4">
            <ShieldAlert className="w-6 h-6 text-amber-500" />
          </div>
          <h3 className="text-base font-semibold tp-text mb-2">
            {candles.status === 'UNCONFIGURED_LICENSED_FEED'
              ? 'Authorized NSE / BSE Market Data Feed Required'
              : 'Upstream Real Market Feed Temporarily Unavailable'}
          </h3>
          <p className="text-sm tp-muted leading-relaxed mb-5">{candles.message}</p>
          <button
            onClick={onOpenLicensing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-500 text-sm font-medium cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            Configure Authorized Data Feed
          </button>
        </div>
      )}

      {/* Main Chart + Drawing Toolbar + Stacked Indicator Panels */}
      {isChartReady && candles && (
        <div className="flex flex-col lg:flex-row flex-1 min-h-0">
          <DrawingToolbar
            activeTool={activeTool}
            onSelectTool={(t) => {
              draftRef.current = null;
              setDraftDrawing(null);
              setActiveTool(t);
            }}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            hideAll={hideAllDrawings}
            onToggleHideAll={() => setHideAllDrawings((v) => !v)}
            onClearAll={() => {
              commitDrawings(drawings.filter((d) => d.locked));
              setSelectedId(null);
            }}
            drawingsCount={drawings.length}
          />

          <div className="flex-1 min-w-0 flex flex-col relative">
            {loading && (
              <div className="absolute top-2 right-16 z-20 px-2.5 py-1 rounded-md border border-sky-500/40 tp-surface text-[11px] font-mono text-sky-400 shadow">
                Loading {historicalRange} ({timeframe})...
              </div>
            )}
            {activeTool !== 'select' && (
              <div className="absolute top-10 left-3 z-20 px-2.5 py-1 rounded-md border tp-border tp-surface text-[11px] font-mono tp-text shadow">
                Tool:{' '}
                <span className="text-sky-500 font-semibold">{activeTool.replace('_', ' ')}</span>{' '}
                · Click chart to place points (Esc to cancel)
              </div>
            )}
            {alertSelectMode && (
              <div
                data-testid="alert-select-mode-banner"
                className="tp-animate-scale-in absolute top-2 right-16 z-30 flex items-center gap-2 px-3 py-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 backdrop-blur-xs text-[11px] font-medium text-amber-300 shadow-lg"
              >
                <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Click chart to select alert price · Esc to cancel</span>
                <button
                  type="button"
                  onClick={() => setAlertSelectMode(false)}
                  className="ml-1 px-1.5 py-0.5 rounded tp-surface tp-muted hover:tp-text text-[10px] border tp-border cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
            {pendingAlertPrice !== null && (
              <div
                data-testid="alert-confirm-bar"
                className="tp-animate-scale-in absolute top-2 right-16 z-30 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg border border-amber-400/60 tp-surface/95 backdrop-blur-md text-xs shadow-xl"
              >
                <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="font-mono font-semibold tp-text">
                  Alert @ {candles?.currency === 'INR' ? '₹' : '$'}
                  {formatAlertPriceText(
                    alertDraggingPrice ?? pendingAlertPrice,
                    effectiveAlertTickSize
                  )}
                </span>
                {activeSymbolAlert && activeSymbolAlert.symbol === symbol && (
                  <span className="text-[10px] text-amber-400 font-medium">
                    (Replaces active alert)
                  </span>
                )}
                <button
                  type="button"
                  data-testid="confirm-set-alert-btn"
                  disabled={alertSaving}
                  onClick={() => void handleConfirmPendingAlert()}
                  className="tp-press px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {alertSaving ? 'Saving...' : 'Set Alert'}
                </button>
                <button
                  type="button"
                  data-testid="cancel-set-alert-btn"
                  onClick={() => {
                    setPendingAlertPrice(null);
                    setAlertDraggingPrice(null);
                  }}
                  className="tp-press px-2 py-1 rounded-md border tp-border tp-inset tp-muted hover:tp-text text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
            {activeSymbolAlert &&
              activeSymbolAlert.symbol === symbol &&
              pendingAlertPrice === null &&
              !alertSelectMode && (
                <div
                  data-testid="active-chart-alert-pill"
                  className="absolute top-2 right-16 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-500/40 tp-surface/90 backdrop-blur-xs text-[11px] font-mono shadow"
                  title="Active price alert (drag yellow handle to adjust price)"
                >
                  <Bell className="w-3 h-3 text-amber-400" />
                  <span className="text-amber-400 font-semibold">
                    {candles?.currency === 'INR' ? '₹' : '$'}
                    {formatAlertPriceText(
                      alertDraggingPrice ?? activeSymbolAlert.threshold,
                      effectiveAlertTickSize
                    )}
                  </span>
                  {onClearSymbolAlert && (
                    <button
                      type="button"
                      data-testid="remove-active-alert-btn"
                      onClick={() => void onClearSymbolAlert()}
                      aria-label="Remove active price alert"
                      title="Remove active alert"
                      className="ml-0.5 rounded p-0.5 tp-muted hover:text-rose-400 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

            {textModal && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-4">
                <form
                  onSubmit={handleTextSave}
                  className="w-72 rounded-xl border tp-border tp-surface p-4 shadow-2xl space-y-3"
                >
                  <div className="text-xs font-semibold tp-text">
                    {textModal.mode === 'create' ? 'Add Chart Text Annotation' : 'Edit Annotation'}
                  </div>
                  <input
                    type="text"
                    autoFocus
                    required
                    maxLength={120}
                    value={textModal.value}
                    onChange={(e) => setTextModal({ ...textModal, value: e.target.value })}
                    placeholder="Enter note (e.g. Breakout retest)..."
                    className="w-full px-3 py-2 rounded-lg border tp-border tp-inset text-xs tp-text focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setTextModal(null)}
                      className="px-3 py-1 rounded text-xs tp-muted cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1 rounded bg-sky-500 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      Save Note
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div
              className={`flex w-full ${activeFullscreen ? 'flex-1 min-h-0' : 'h-[520px] xl:h-[570px]'}`}
            >
              <div
                ref={chartCanvasWrapRef}
                className={`relative flex-1 min-w-0 h-full ${
                  alertSelectMode || activeTool !== 'select' ? 'cursor-crosshair' : 'cursor-default'
                }`}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={() => {
                  if (alertHoveredRef.current) {
                    alertHoveredRef.current = false;
                    alertPrimitiveRef.current?.setState({
                      price: displayedAlertPrice,
                      isPending: pendingAlertPrice !== null,
                      hovered: false,
                      dragging: Boolean(alertDragRef.current),
                      dark: isDark,
                      tickSize: effectiveAlertTickSize,
                      currency: candles?.currency,
                    });
                  }
                  if (alertDragRef.current) {
                    handleMouseUp();
                  }
                  if (chartCanvasWrapRef.current) {
                    chartCanvasWrapRef.current.style.cursor = '';
                    chartCanvasWrapRef.current.classList.remove('tp-drawing-hover');
                  }
                }}
              >
                <div
                  ref={crosshairHudRef}
                  aria-label="OHLCV Crosshair Readout"
                  className="pointer-events-none select-none absolute top-2 left-2.5 z-10 px-2 py-0.5 rounded border tp-border tp-surface/85 backdrop-blur-xs text-[10px] font-mono tabular-nums shadow-xs empty:hidden"
                />
                <div ref={mainRef} className="w-full h-full" />
              </div>
              {aiDrawingsActive &&
                aiAnalysis &&
                aiAnalysis.symbol === symbol &&
                showAiLevels &&
                (showAiTp1 || showAiTp2 || showAiSl) &&
                aiAnalysis.signal !== 'WAIT' && (
                  <div
                    ref={rightLabelsRailRef}
                    aria-label="AI Target Price Labels"
                    className="w-[126px] sm:w-[162px] shrink-0 h-full border-l tp-border tp-inset relative overflow-hidden pointer-events-none select-none"
                  />
                )}
            </div>

            {/* Separate Stacked Indicator Panels */}
            {activePanes.map((paneCfg) => (
              <IndicatorPane
                key={paneCfg.id}
                config={paneCfg}
                bars={currentBars}
                datasetSeq={datasetVersion}
                liveTickBar={liveTickBar}
                onConfigure={(id) => {
                  setEditingIndicatorId(id);
                  setIndicatorsModalOpen(true);
                }}
                onHide={(id) =>
                  onIndicatorConfigsChange(
                    indicatorConfigs.map((c) => (c.id === id ? { ...c, visible: false } : c))
                  )
                }
                onRemove={(id) =>
                  onIndicatorConfigsChange(indicatorConfigs.filter((c) => c.id !== id))
                }
              />
            ))}
          </div>
        </div>
      )}

      {/* Footer Status */}
      {!activeFullscreen && candles && candles.status === 'LIVE' && (
        <div className="px-3 py-1.5 border-t tp-border tp-inset flex flex-wrap items-center justify-between gap-2 text-[11px] tp-dim font-mono">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center gap-1 ${
                freshnessStatus === 'LIVE' && wsConnected
                  ? 'text-emerald-500'
                  : freshnessStatus === 'DELAYED'
                    ? 'text-amber-500'
                    : 'text-rose-500'
              }`}
            >
              ●{' '}
              {freshnessStatus === 'LIVE' && wsConnected
                ? 'LIVE'
                : freshnessStatus === 'DELAYED'
                  ? `DELAYED (${freshnessSeconds ?? '?'}s)`
                  : 'DISCONNECTED'}
            </span>
            <span
              className={
                candles.marketSession.isOpen ? 'text-emerald-500' : 'text-amber-500'
              }
            >
              {candles.marketSession.label}
            </span>
            <span>
              Updated:{' '}
              <span ref={lastUpdatedSpanRef}>
                {new Date(candles.lastUpdated).toLocaleTimeString()}
              </span>
            </span>
            {candles.historicalCoverage && (
              <span
                className={
                  candles.historicalCoverage.partialCoverage
                    ? 'text-amber-400'
                    : 'text-sky-400'
                }
                title={candles.historicalCoverage.advisory || candles.historicalCoverage.coverageNote}
              >
                {candles.historicalCoverage.coverageNote}
              </span>
            )}
          </div>
          <div className="truncate max-w-full">
            {candles.historicalCoverage?.advisory
              ? `${candles.historicalCoverage.advisory} · `
              : ''}
            {candles.source} · {candles.attribution}
          </div>
        </div>
      )}

      <IndicatorsManagerModal
        open={indicatorsModalOpen}
        onClose={() => setIndicatorsModalOpen(false)}
        configs={indicatorConfigs}
        onConfigsChange={onIndicatorConfigsChange}
        presets={indicatorPresets}
        onSavePreset={onSaveIndicatorPreset}
        onLoadPreset={onLoadIndicatorPreset}
        onDeletePreset={onDeleteIndicatorPreset}
        initialEditingId={editingIndicatorId}
      />
    </div>
  );
});
