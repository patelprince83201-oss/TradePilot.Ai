import type {
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import type { VolumeProfileBucket } from '../indicators/engine';

type CanvasRenderingTarget2D = Parameters<ISeriesPrimitivePaneRenderer['draw']>[0];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(56, 189, 248, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface VolumeProfileState {
  visible: boolean;
  available: boolean;
  buckets: VolumeProfileBucket[];
  pocPrice: number | null;
  color: string;
  pocColor: string;
}

class VolumeProfileRenderer implements ISeriesPrimitivePaneRenderer {
  private primitive: VolumeProfilePrimitive;
  constructor(primitive: VolumeProfilePrimitive) {
    this.primitive = primitive;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const state = this.primitive.getState();
      const series = this.primitive.getSeries();
      if (!state.visible || !state.available || !series || state.buckets.length === 0) return;

      const maxVol = Math.max(...state.buckets.map((b) => b.volume), 1);
      const maxWidthPx = Math.min(140, mediaSize.width * 0.22);

      ctx.save();
      for (const bucket of state.buckets) {
        const yHigh = series.priceToCoordinate(bucket.priceHigh);
        const yLow = series.priceToCoordinate(bucket.priceLow);
        if (yHigh === null || yLow === null) continue;

        const barH = Math.max(2, Math.abs(yLow - yHigh) - 1);
        const barW = Math.max(2, (bucket.volume / maxVol) * maxWidthPx);
        const x = mediaSize.width - barW - 4;
        const y = Math.min(yHigh, yLow);

        ctx.fillStyle = bucket.isPoc
          ? hexToRgba(state.pocColor, 0.45)
          : hexToRgba(state.color, 0.24);
        ctx.fillRect(x, y, barW, barH);
      }

      if (state.pocPrice !== null) {
        const pocY = series.priceToCoordinate(state.pocPrice);
        if (pocY !== null) {
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = state.pocColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, pocY);
          ctx.lineTo(mediaSize.width, pocY);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.font = '600 10px JetBrains Mono, monospace';
          ctx.fillStyle = state.pocColor;
          ctx.fillText(`POC ${state.pocPrice.toFixed(2)}`, 8, pocY - 4);
        }
      }
      ctx.restore();
    });
  }
}

class VolumeProfilePaneView implements ISeriesPrimitivePaneView {
  private primitive: VolumeProfilePrimitive;
  constructor(primitive: VolumeProfilePrimitive) {
    this.primitive = primitive;
  }
  zOrder(): 'bottom' {
    return 'bottom';
  }
  renderer(): ISeriesPrimitivePaneRenderer {
    return new VolumeProfileRenderer(this.primitive);
  }
}

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdateFn: (() => void) | null = null;
  private view: VolumeProfilePaneView;
  private state: VolumeProfileState = {
    visible: false,
    available: false,
    buckets: [],
    pocPrice: null,
    color: '#38BDF8',
    pocColor: '#F59E0B',
  };

  constructor() {
    this.view = new VolumeProfilePaneView(this);
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.series = param.series as ISeriesApi<'Candlestick'>;
    this.requestUpdateFn = param.requestUpdate;
  }

  detached(): void {
    this.series = null;
    this.requestUpdateFn = null;
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return [this.view];
  }

  setState(next: VolumeProfileState): void {
    this.state = next;
    this.requestUpdateFn?.();
  }

  getState(): VolumeProfileState {
    return this.state;
  }

  getSeries(): ISeriesApi<'Candlestick'> | null {
    return this.series;
  }
}
