import type {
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

type CanvasRenderingTarget2D = Parameters<ISeriesPrimitivePaneRenderer['draw']>[0];

export interface AlertLineOverlayState {
  price: number | null;
  isPending: boolean;
  hovered: boolean;
  dragging: boolean;
  dark: boolean;
  tickSize?: number;
  currency?: string;
}

export function formatAlertPriceText(price: number, tickSize?: number): string {
  if (!Number.isFinite(price)) return '—';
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
  return price.toFixed(Math.min(8, decimals));
}

export function snapAlertPriceToTick(price: number, tickSize?: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  if (tickSize && Number.isFinite(tickSize) && tickSize > 0) {
    const decimals = tickSize < 1 ? Math.max(1, Math.min(8, Math.ceil(-Math.log10(tickSize)))) : 2;
    const snapped = Math.round(price / tickSize) * tickSize;
    return Number(snapped.toFixed(decimals));
  }
  const absP = Math.abs(price);
  const decimals = absP < 0.01 ? 6 : absP < 1 ? 5 : absP < 10 ? 4 : 2;
  return Number(price.toFixed(decimals));
}

export function getAlertHandleCenter(mediaWidth: number, lineY: number): { x: number; y: number } {
  const x = Math.max(24, Math.round(mediaWidth - 44));
  return { x, y: lineY };
}

export function isPointOnAlertHandle(
  px: { x: number; y: number },
  mediaWidth: number,
  lineY: number,
  tolerance = 14
): boolean {
  const handle = getAlertHandleCenter(mediaWidth, lineY);
  const dx = px.x - handle.x;
  const dy = px.y - handle.y;
  return Math.hypot(dx, dy) <= tolerance;
}

class AlertPriceAxisView implements ISeriesPrimitiveAxisView {
  private primitive: AlertLinePrimitive;

  constructor(primitive: AlertLinePrimitive) {
    this.primitive = primitive;
  }

  coordinate(): number {
    const state = this.primitive.getState();
    const series = this.primitive.getSeries();
    if (state.price === null || !series) return -1000;
    const y = series.priceToCoordinate(state.price);
    return y === null ? -1000 : y;
  }

  fixedCoordinate(): number | undefined {
    return undefined;
  }

  visible(): boolean {
    const state = this.primitive.getState();
    const series = this.primitive.getSeries();
    if (state.price === null || !series) return false;
    return series.priceToCoordinate(state.price) !== null;
  }

  tickVisible(): boolean {
    return true;
  }

  text(): string {
    const state = this.primitive.getState();
    if (state.price === null) return '';
    return formatAlertPriceText(state.price, state.tickSize);
  }

  textColor(): string {
    return '#0F172A';
  }

  backColor(): string {
    const state = this.primitive.getState();
    return state.isPending ? '#FDE047' : '#FACC15';
  }
}

class AlertLinePaneRenderer implements ISeriesPrimitivePaneRenderer {
  private primitive: AlertLinePrimitive;

  constructor(primitive: AlertLinePrimitive) {
    this.primitive = primitive;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const state = this.primitive.getState();
    const series = this.primitive.getSeries();
    if (state.price === null || !series) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const y = series.priceToCoordinate(state.price!);
      if (y === null || y < -16 || y > mediaSize.height + 16) return;

      const yCrisp = Math.round(y) + 0.5;
      const lineColor = state.dark ? '#FACC15' : '#CA8A04';
      const handleStroke = state.dark ? '#FACC15' : '#EAB308';
      const handleCenterFill = state.dark ? '#0B111C' : '#FFFFFF';

      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(0, yCrisp);
      ctx.lineTo(mediaSize.width, yCrisp);
      ctx.stroke();

      // Circular draggable handle centered on the horizontal alert line
      const handle = getAlertHandleCenter(mediaSize.width, yCrisp);
      if (state.hovered || state.dragging) {
        ctx.fillStyle = state.dark ? 'rgba(250, 204, 21, 0.24)' : 'rgba(234, 179, 8, 0.22)';
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 10, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = state.dragging ? handleStroke : handleCenterFill;
      ctx.strokeStyle = handleStroke;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(handle.x, handle.y, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (!state.dragging) {
        ctx.fillStyle = handleStroke;
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    });
  }
}

class AlertLinePaneView implements ISeriesPrimitivePaneView {
  private primitive: AlertLinePrimitive;

  constructor(primitive: AlertLinePrimitive) {
    this.primitive = primitive;
  }

  zOrder(): SeriesPrimitivePaneViewZOrder {
    return 'top';
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return new AlertLinePaneRenderer(this.primitive);
  }
}

export class AlertLinePrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdateFn: (() => void) | null = null;
  private readonly paneViewList: readonly ISeriesPrimitivePaneView[];
  private readonly axisViewList: readonly ISeriesPrimitiveAxisView[];
  private state: AlertLineOverlayState = {
    price: null,
    isPending: false,
    hovered: false,
    dragging: false,
    dark: true,
  };

  constructor() {
    this.paneViewList = [new AlertLinePaneView(this)];
    this.axisViewList = [new AlertPriceAxisView(this)];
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
    return this.paneViewList;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.axisViewList;
  }

  setState(next: AlertLineOverlayState): void {
    this.state = next;
    this.requestUpdateFn?.();
  }

  getState(): AlertLineOverlayState {
    return this.state;
  }

  getChart(): IChartApi | null {
    return this.chart;
  }

  getSeries(): ISeriesApi<'Candlestick'> | null {
    return this.series;
  }
}
