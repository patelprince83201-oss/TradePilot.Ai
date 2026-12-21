import type {
  AutoscaleInfo,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  SeriesAttachedParameter,
  SeriesPrimitivePaneViewZOrder,
  Time,
} from 'lightweight-charts';
import type { AiAnalysisResult, OhlcvBar, Timeframe } from '../types';
import {
  resolveNonOverlappingLabelPositions,
  type PositionedRightLabel,
  type RightLabelInput,
} from './aiLabelsLayout';
import { validateAiTradeGeometry, type ValidatedAiTradeGeometry } from './aiLevelsValidation';
import { pointToPixel, timeframeSeconds, timeToPixelX } from './coords';

type CanvasRenderingTarget2D = Parameters<ISeriesPrimitivePaneRenderer['draw']>[0];

export interface AiLevelsOverlayState {
  visible: boolean;
  showLevels?: boolean;
  showTp1?: boolean;
  showTp2?: boolean;
  showSl?: boolean;
  showBoxes?: boolean;
  currency?: string;
  tickSize?: number;
  analysis: AiAnalysisResult | null;
  bars?: OhlcvBar[];
  timeframe?: Timeframe;
  focusTimestamp?: number | null;
}

function currencySymbol(currency?: string): string {
  return currency === 'INR' ? '₹' : '$';
}

export function formatLevelPrice(price: number, currency?: string, tickSize?: number): string {
  const absP = Math.abs(price);
  let decimals =
    absP < 0.0001
      ? 8
      : absP < 0.001
        ? 7
        : absP < 0.01
          ? 6
          : absP < 0.1
            ? 5
            : absP < 10
              ? 4
              : 2;
  if (tickSize && Number.isFinite(tickSize) && tickSize > 0 && tickSize < 1) {
    const tickDec = Math.max(1, Math.min(8, Math.ceil(-Math.log10(tickSize))));
    decimals = Math.max(decimals, tickDec);
  }
  return `${currencySymbol(currency)}${price.toFixed(Math.min(8, decimals))}`;
}

export function resolveAiBoxSpanX(
  chart: IChartApi,
  bars: OhlcvBar[],
  timeframe: Timeframe | undefined,
  entryTimeOverride: number | undefined,
  mediaWidth: number
): { left: number; right: number } | null {
  if (mediaWidth <= 20) return null;
  const tfSec = timeframe ? timeframeSeconds(timeframe) : 3600;

  let rawLeft = Math.round(mediaWidth * 0.65);
  if (bars.length > 0) {
    const firstBarTime = bars[0].time;
    const lastBarTime = bars[bars.length - 1].time;
    // Clamp cross-timeframe entryTime cleanly within available series bounds
    const requestedTime = entryTimeOverride ?? lastBarTime;
    const anchorTime = Math.max(firstBarTime, Math.min(requestedTime, lastBarTime));

    const anchorX = timeToPixelX(anchorTime, chart, bars, tfSec);
    const lastBarX = timeToPixelX(lastBarTime, chart, bars, tfSec);

    // Hide boxes only when the user actually scrolled past the trade setup far into older history
    if (lastBarX !== null && lastBarX > mediaWidth + 120) {
      return null;
    }
    if (anchorX !== null) {
      rawLeft = anchorX;
    } else if (lastBarX !== null) {
      rawLeft = lastBarX;
    }
  }

  // Ensure Risk/Reward boxes remain clearly visible across all timeframes even when active bar sits at right edge
  const minVisualBoxWidth = Math.min(180, Math.round(mediaWidth * 0.24));
  const left = Math.max(0, Math.min(rawLeft, mediaWidth - minVisualBoxWidth));
  const right = mediaWidth;
  if (right - left < 6) return null;
  return { left, right };
}

class AiZonesRenderer implements ISeriesPrimitivePaneRenderer {
  private primitive: AiLevelsPrimitive;
  constructor(primitive: AiLevelsPrimitive) {
    this.primitive = primitive;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const state = this.primitive.getState();
      const showBoxes = state.visible && (state.showBoxes ?? true);
      if (!showBoxes) return;

      const chart = this.primitive.getChart();
      const series = this.primitive.getSeries();
      const geom = this.primitive.getValidatedGeometry();
      if (!chart || !series || !geom) return;

      const span = resolveAiBoxSpanX(
        chart,
        state.bars || [],
        state.timeframe,
        state.analysis?.entryTime,
        mediaSize.width
      );
      if (!span) return;

      const yRiskTop = series.priceToCoordinate(geom.riskBox.topPrice);
      const yRiskBottom = series.priceToCoordinate(geom.riskBox.bottomPrice);
      const yRewardTop = series.priceToCoordinate(geom.rewardBox.topPrice);
      const yRewardBottom = series.priceToCoordinate(geom.rewardBox.bottomPrice);
      const yTp2ExtTop = series.priceToCoordinate(geom.tp2ExtensionBox.topPrice);
      const yTp2ExtBottom = series.priceToCoordinate(geom.tp2ExtensionBox.bottomPrice);

      const width = span.right - span.left;
      ctx.save();

      // Clip vertically inside visible chart canvas bounds cleanly
      const drawZoneRect = (
        y1: number | null,
        y2: number | null,
        fillStyle: string,
        borderColor?: string
      ) => {
        if (y1 === null || y2 === null) return;
        const rawTop = Math.min(y1, y2);
        const rawBottom = Math.max(y1, y2);
        const top = Math.max(0, rawTop);
        const bottom = Math.min(mediaSize.height, rawBottom);
        const height = bottom - top;
        if (height <= 0) return;
        ctx.fillStyle = fillStyle;
        ctx.fillRect(span.left, top, width, height);
        if (borderColor) {
          ctx.strokeStyle = borderColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(
            Math.round(span.left) + 0.5,
            Math.round(top) + 0.5,
            Math.max(1, Math.round(width) - 1),
            Math.max(1, Math.round(height) - 1)
          );
        }
      };

      // Lighter green reward extension (TP1 -> TP2) clearly distinguished from TP1 zone
      drawZoneRect(yTp2ExtTop, yTp2ExtBottom, 'rgba(52, 211, 153, 0.11)', 'rgba(52, 211, 153, 0.50)');
      // Main transparent GREEN Reward Box (Entry -> TP1) behind candlesticks
      drawZoneRect(yRewardTop, yRewardBottom, 'rgba(16, 185, 129, 0.24)', 'rgba(16, 185, 129, 0.72)');
      // Transparent RED Risk Box (Entry -> SL) behind candlesticks
      drawZoneRect(yRiskTop, yRiskBottom, 'rgba(239, 68, 68, 0.24)', 'rgba(239, 68, 68, 0.72)');

      ctx.restore();
    });
  }
}

class AiLevelsRenderer implements ISeriesPrimitivePaneRenderer {
  private primitive: AiLevelsPrimitive;
  constructor(primitive: AiLevelsPrimitive) {
    this.primitive = primitive;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const state = this.primitive.getState();
      const series = this.primitive.getSeries();
      const chart = this.primitive.getChart();
      if (!series || !chart) return;

      ctx.save();
      ctx.font = '600 10px JetBrains Mono, monospace';

      // Clean vertical hairline when inspecting a historical match location
      const bars = state.bars || [];
      const tfSec = state.timeframe ? timeframeSeconds(state.timeframe) : 3600;
      if (state.visible && bars.length > 0 && state.focusTimestamp) {
        const matchPx = pointToPixel(
          { time: state.focusTimestamp, price: bars[0].close },
          chart,
          series,
          bars,
          tfSec
        );
        if (matchPx) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.round(matchPx.x) + 0.5, 0);
          ctx.lineTo(Math.round(matchPx.x) + 0.5, mediaSize.height);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      const showLevels = state.visible && (state.showLevels ?? true);
      const geom = this.primitive.getValidatedGeometry();
      if (!showLevels || !geom) {
        this.primitive.emitRightLabels([], mediaSize.height);
        ctx.restore();
        return;
      }

      // Never draw ENTRY text or floating labels inside the candlestick chart area.
      // Instead, compute exact price-axis Y coordinates for TP1, TP2, and STOP LOSS
      // and push deconflicted positions to the dedicated extreme-right label strip.
      const ccy = state.currency;
      const tick = state.tickSize;
      const rawLabels: RightLabelInput[] = [];
      if (state.showTp2 ?? true) {
        const y = series.priceToCoordinate(geom.target2);
        if (y !== null && y >= -24 && y <= mediaSize.height + 24) {
          rawLabels.push({
            id: 'tp2',
            label: 'TP2',
            price: geom.target2,
            priceText: formatLevelPrice(geom.target2, ccy, tick),
            color: '#16A34A',
            exactY: y,
          });
        }
      }
      if (state.showTp1 ?? true) {
        const y = series.priceToCoordinate(geom.target1);
        if (y !== null && y >= -24 && y <= mediaSize.height + 24) {
          rawLabels.push({
            id: 'tp1',
            label: 'TP1',
            price: geom.target1,
            priceText: formatLevelPrice(geom.target1, ccy, tick),
            color: '#10B981',
            exactY: y,
          });
        }
      }
      if (state.showSl ?? true) {
        const y = series.priceToCoordinate(geom.stopLoss);
        if (y !== null && y >= -24 && y <= mediaSize.height + 24) {
          rawLabels.push({
            id: 'sl',
            label: 'STOP LOSS',
            price: geom.stopLoss,
            priceText: formatLevelPrice(geom.stopLoss, ccy, tick),
            color: '#EF4444',
            exactY: y,
          });
        }
      }

      const positioned = resolveNonOverlappingLabelPositions(rawLabels, mediaSize.height, 22, 4);
      this.primitive.emitRightLabels(positioned, mediaSize.height);

      ctx.restore();
    });
  }
}

class AiZonesPaneView implements ISeriesPrimitivePaneView {
  private primitive: AiLevelsPrimitive;
  constructor(primitive: AiLevelsPrimitive) {
    this.primitive = primitive;
  }
  zOrder(): SeriesPrimitivePaneViewZOrder {
    return 'bottom';
  }
  renderer(): ISeriesPrimitivePaneRenderer {
    return new AiZonesRenderer(this.primitive);
  }
}

class AiLevelsPaneView implements ISeriesPrimitivePaneView {
  private primitive: AiLevelsPrimitive;
  constructor(primitive: AiLevelsPrimitive) {
    this.primitive = primitive;
  }
  zOrder(): SeriesPrimitivePaneViewZOrder {
    return 'top';
  }
  renderer(): ISeriesPrimitivePaneRenderer {
    return new AiLevelsRenderer(this.primitive);
  }
}

export class AiLevelsPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdateFn: (() => void) | null = null;
  private readonly views: readonly ISeriesPrimitivePaneView[];
  private state: AiLevelsOverlayState = {
    visible: true,
    showLevels: true,
    showBoxes: true,
    analysis: null,
  };
  private validatedGeometry: ValidatedAiTradeGeometry | null = null;
  private lastLoggedInvalidKey = '';
  private onRightLabelsUpdate: ((labels: PositionedRightLabel[], height: number) => void) | null = null;

  constructor() {
    this.views = [new AiZonesPaneView(this), new AiLevelsPaneView(this)];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart as IChartApi;
    this.series = param.series as ISeriesApi<'Candlestick'>;
    this.requestUpdateFn = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdateFn = null;
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return this.views;
  }

  autoscaleInfo(): AutoscaleInfo | null {
    const showTp1 = this.state.visible && (this.state.showLevels ?? true) && (this.state.showTp1 ?? true);
    const showTp2 = this.state.visible && (this.state.showLevels ?? true) && (this.state.showTp2 ?? true);
    const showSl = this.state.visible && (this.state.showLevels ?? true) && (this.state.showSl ?? true);
    const showBoxes = this.state.visible && (this.state.showBoxes ?? true);
    if (!showTp1 && !showTp2 && !showSl && !showBoxes) return null;
    if (!this.validatedGeometry) return null;

    const g = this.validatedGeometry;
    const activePrices: number[] = [];
    if (showTp1 || showBoxes) activePrices.push(g.target1);
    if (showTp2) activePrices.push(g.target2);
    if (showSl || showBoxes) activePrices.push(g.stopLoss);
    if (showBoxes || activePrices.length > 0) activePrices.push(g.entry);

    const minVal = Math.min(...activePrices);
    const maxVal = Math.max(...activePrices);
    const pad = Math.max((maxVal - minVal) * 0.08, minVal * 0.002);

    return {
      priceRange: {
        minValue: minVal - pad,
        maxValue: maxVal + pad,
      },
    };
  }

  setOnRightLabelsUpdate(cb: ((labels: PositionedRightLabel[], height: number) => void) | null): void {
    this.onRightLabelsUpdate = cb;
  }

  emitRightLabels(labels: PositionedRightLabel[], height: number): void {
    this.onRightLabelsUpdate?.(labels, height);
  }

  requestRedraw(): void {
    this.requestUpdateFn?.();
  }

  setState(next: AiLevelsOverlayState): void {
    this.state = next;
    const validation = validateAiTradeGeometry(next.analysis);
    if (validation.valid) {
      this.validatedGeometry = validation;
      this.lastLoggedInvalidKey = '';
    } else {
      this.validatedGeometry = null;
      this.emitRightLabels([], 0);
      const dir = next.analysis?.direction ?? next.analysis?.signal;
      if (next.analysis && (dir === 'LONG' || dir === 'SHORT')) {
        const key = `${next.analysis.symbol}:${next.analysis.generatedAt}:${validation.reason}`;
        if (key !== this.lastLoggedInvalidKey) {
          this.lastLoggedInvalidKey = key;
          console.warn('[AiLevelsPrimitive] Incomplete or inconsistent AI setup:', validation.reason);
        }
      }
    }
    this.requestUpdateFn?.();
  }

  getState(): AiLevelsOverlayState {
    return this.state;
  }

  getValidatedGeometry(): ValidatedAiTradeGeometry | null {
    return this.validatedGeometry;
  }

  getChart(): IChartApi | null {
    return this.chart;
  }

  getSeries(): ISeriesApi<'Candlestick'> | null {
    return this.series;
  }
}
