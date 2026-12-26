import type {
  AutoscaleInfo,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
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
    if (lastBarX !== null && lastBarX > mediaWidth + 240) {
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

class AiLevelPriceAxisView implements ISeriesPrimitiveAxisView {
  private primitive: AiLevelsPrimitive;
  private kind: 'tp2' | 'tp1' | 'entry' | 'sl';

  constructor(primitive: AiLevelsPrimitive, kind: 'tp2' | 'tp1' | 'entry' | 'sl') {
    this.primitive = primitive;
    this.kind = kind;
  }

  private resolveTarget(): { price: number; label: string; color: string } | null {
    const state = this.primitive.getState();
    const geom = this.primitive.getValidatedGeometry();
    if (!state.visible || !(state.showLevels ?? true) || !geom) return null;

    if (this.kind === 'tp2') {
      if (!(state.showTp2 ?? true)) return null;
      return { price: geom.target2, label: 'TP2', color: '#16A34A' };
    }
    if (this.kind === 'tp1') {
      if (!(state.showTp1 ?? true)) return null;
      return { price: geom.target1, label: 'TP1', color: '#10B981' };
    }
    if (this.kind === 'entry') {
      return { price: geom.entry, label: 'ENTRY', color: '#0284C7' };
    }
    if (!(state.showSl ?? true)) return null;
    return { price: geom.stopLoss, label: 'SL', color: '#EF4444' };
  }

  coordinate(): number {
    const series = this.primitive.getSeries();
    const target = this.resolveTarget();
    if (!series || !target) return -1000;
    const y = series.priceToCoordinate(target.price);
    return y === null ? -1000 : y;
  }

  fixedCoordinate(): number | undefined {
    return undefined;
  }

  visible(): boolean {
    const series = this.primitive.getSeries();
    const target = this.resolveTarget();
    if (!series || !target) return false;
    return series.priceToCoordinate(target.price) !== null;
  }

  tickVisible(): boolean {
    return true;
  }

  text(): string {
    const state = this.primitive.getState();
    const target = this.resolveTarget();
    if (!target) return '';
    return `${target.label} ${formatLevelPrice(target.price, state.currency, state.tickSize)}`;
  }

  textColor(): string {
    return '#FFFFFF';
  }

  backColor(): string {
    return this.resolveTarget()?.color || '#334155';
  }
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

      // TP2 Green Shaded Zone (between TP1 and TP2)
      if (state.showTp2 ?? true) {
        drawZoneRect(
          yTp2ExtTop,
          yTp2ExtBottom,
          'rgba(34, 197, 94, 0.14)',
          'rgba(22, 163, 74, 0.60)'
        );
      }
      // TP1 Green Shaded Zone (between Entry and TP1)
      if (state.showTp1 ?? true) {
        drawZoneRect(
          yRewardTop,
          yRewardBottom,
          'rgba(16, 185, 129, 0.24)',
          'rgba(16, 185, 129, 0.72)'
        );
      }
      // SL Red Shaded Zone (between Entry and SL)
      if (state.showSl ?? true) {
        drawZoneRect(
          yRiskTop,
          yRiskBottom,
          'rgba(239, 68, 68, 0.24)',
          'rgba(239, 68, 68, 0.72)'
        );
      }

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
  private readonly axisViews: readonly ISeriesPrimitiveAxisView[];
  private state: AiLevelsOverlayState = {
    visible: true,
    showLevels: true,
    showBoxes: true,
    analysis: null,
  };
  private validatedGeometry: ValidatedAiTradeGeometry | null = null;
  private lastLoggedInvalidKey = '';

  constructor() {
    this.views = [new AiZonesPaneView(this), new AiLevelsPaneView(this)];
    this.axisViews = [
      new AiLevelPriceAxisView(this, 'tp2'),
      new AiLevelPriceAxisView(this, 'tp1'),
      new AiLevelPriceAxisView(this, 'entry'),
      new AiLevelPriceAxisView(this, 'sl'),
    ];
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

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.axisViews;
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

  // Kept as a no-op helper only for backward compatibility with callers
  setOnRightLabelsUpdate(
    _cb: ((labels: PositionedRightLabel[], height: number) => void) | null
  ): void {
    // Labels are now rendered natively via priceAxisViews() on Lightweight Charts' right price axis
  }

  emitRightLabels(_labels: PositionedRightLabel[], _height: number): void {
    // Handled natively via priceAxisViews()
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

export { resolveNonOverlappingLabelPositions };
