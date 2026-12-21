import type {
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  SeriesAttachedParameter,
  Time,
  IChartApi,
  ISeriesApi,
} from 'lightweight-charts';

type CanvasRenderingTarget2D = Parameters<ISeriesPrimitivePaneRenderer['draw']>[0];
import type { OhlcvBar, Timeframe } from '../types';
import { formatDurationSeconds, pointToPixel, timeframeSeconds, type PixelPoint } from './coords';
import type { ChartDrawing } from './types';

function applyDash(ctx: CanvasRenderingContext2D, style: 'solid' | 'dashed' | 'dotted') {
  if (style === 'dashed') ctx.setLineDash([7, 5]);
  else if (style === 'dotted') ctx.setLineDash([2, 4]);
  else ctx.setLineDash([]);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(56, 189, 248, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

class DrawingsPaneRenderer implements ISeriesPrimitivePaneRenderer {
  private primitive: DrawingsSeriesPrimitive;

  constructor(primitive: DrawingsSeriesPrimitive) {
    this.primitive = primitive;
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const state = this.primitive.getState();
      if (state.hideAll) return;

      const chart = this.primitive.getChart();
      const series = this.primitive.getSeries();
      if (!chart || !series || state.bars.length === 0) return;

      const tfSec = timeframeSeconds(state.timeframe);
      const toPx = (pt: { time: number; price: number }) =>
        pointToPixel(pt, chart, series, state.bars, tfSec);

      const renderList = state.draft
        ? [...state.drawings, state.draft]
        : state.drawings;

      ctx.save();

      for (const d of renderList) {
        if (d.hidden) continue;
        const pxPts = d.points.map(toPx);
        if (pxPts.some((p) => p === null)) continue;
        const pts = pxPts as PixelPoint[];
        const isSelected = d.id === state.selectedId;

        ctx.globalAlpha = Math.max(0.15, Math.min(1, d.style.opacity ?? 1));
        ctx.strokeStyle = d.style.color;
        ctx.fillStyle = d.style.color;
        ctx.lineWidth = Math.min(5, Math.max(1, d.style.lineWidth));
        applyDash(ctx, d.style.lineStyle);

        switch (d.toolType) {
          case 'horizontal_line':
          case 'price_alert_line': {
            const isAlert = d.toolType === 'price_alert_line';
            const lineColor = isAlert ? '#F59E0B' : d.style.color;
            ctx.strokeStyle = lineColor;
            if (isAlert) ctx.setLineDash([5, 4]);
            const y = pts[0].y;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(mediaSize.width, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = '600 10px JetBrains Mono, monospace';
            const label = isAlert
              ? `ALERT @ ${d.points[0].price.toFixed(d.points[0].price < 10 ? 4 : 2)}`
              : d.points[0].price.toFixed(d.points[0].price < 10 ? 4 : 2);
            const lw = ctx.measureText(label).width + 12;
            ctx.fillStyle = lineColor;
            ctx.fillRect(6, y - 16, lw, 14);
            ctx.fillStyle = '#090D16';
            ctx.fillText(label, 12, y - 6);
            break;
          }

          case 'vertical_line': {
            const x = pts[0].x;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, mediaSize.height);
            ctx.stroke();
            break;
          }

          case 'trend_line': {
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            ctx.lineTo(pts[1].x, pts[1].y);
            ctx.stroke();
            break;
          }

          case 'info_line': {
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            ctx.lineTo(pts[1].x, pts[1].y);
            ctx.stroke();

            const diffP = d.points[1].price - d.points[0].price;
            const pctP = d.points[0].price !== 0 ? (diffP / d.points[0].price) * 100 : 0;
            const barsCnt = Math.max(1, Math.round(Math.abs(d.points[1].time - d.points[0].time) / tfSec));
            const angleDeg = (Math.atan2(-(pts[1].y - pts[0].y), pts[1].x - pts[0].x) * 180) / Math.PI;
            const infoTxt = `${diffP >= 0 ? '+' : ''}${diffP.toFixed(2)} (${pctP >= 0 ? '+' : ''}${pctP.toFixed(2)}%) · ${barsCnt}b · ${angleDeg.toFixed(0)}°`;
            ctx.setLineDash([]);
            ctx.font = '600 10px JetBrains Mono, monospace';
            const tw = ctx.measureText(infoTxt).width + 10;
            const midX = (pts[0].x + pts[1].x) / 2 - tw / 2;
            const midY = (pts[0].y + pts[1].y) / 2 - 22;
            ctx.fillStyle = '#0F172A';
            ctx.fillRect(midX, midY, tw, 17);
            ctx.strokeStyle = d.style.color;
            ctx.strokeRect(midX, midY, tw, 17);
            ctx.fillStyle = '#F8FAFC';
            ctx.fillText(infoTxt, midX + 5, midY + 12);
            break;
          }

          case 'arrow': {
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            ctx.lineTo(pts[1].x, pts[1].y);
            ctx.stroke();
            const ang = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
            const headLen = 11;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(pts[1].x, pts[1].y);
            ctx.lineTo(pts[1].x - headLen * Math.cos(ang - Math.PI / 6), pts[1].y - headLen * Math.sin(ang - Math.PI / 6));
            ctx.lineTo(pts[1].x - headLen * Math.cos(ang + Math.PI / 6), pts[1].y - headLen * Math.sin(ang + Math.PI / 6));
            ctx.closePath();
            ctx.fillStyle = d.style.color;
            ctx.fill();
            break;
          }

          case 'ray': {
            const dx = pts[1].x - pts[0].x;
            const dy = pts[1].y - pts[0].y;
            const len = Math.hypot(dx, dy);
            if (len > 0.5) {
              const scale = (mediaSize.width + mediaSize.height) / len;
              ctx.beginPath();
              ctx.moveTo(pts[0].x, pts[0].y);
              ctx.lineTo(pts[0].x + dx * scale, pts[0].y + dy * scale);
              ctx.stroke();
            }
            break;
          }

          case 'extended_line': {
            const dx = pts[1].x - pts[0].x;
            const dy = pts[1].y - pts[0].y;
            const len = Math.hypot(dx, dy);
            if (len > 0.5) {
              const scale = (mediaSize.width + mediaSize.height) / len;
              ctx.beginPath();
              ctx.moveTo(pts[0].x - dx * scale, pts[0].y - dy * scale);
              ctx.lineTo(pts[1].x + dx * scale, pts[1].y + dy * scale);
              ctx.stroke();
            }
            break;
          }

          case 'parallel_channel': {
            if (pts.length >= 2) {
              ctx.beginPath();
              ctx.moveTo(pts[0].x, pts[0].y);
              ctx.lineTo(pts[1].x, pts[1].y);
              ctx.stroke();
              if (pts.length >= 3) {
                const ox = pts[2].x - pts[0].x;
                const oy = pts[2].y - pts[0].y;
                const p3 = { x: pts[1].x + ox, y: pts[1].y + oy };
                ctx.beginPath();
                ctx.moveTo(pts[2].x, pts[2].y);
                ctx.lineTo(p3.x, p3.y);
                ctx.stroke();

                // Midline dashed + fill
                ctx.fillStyle = hexToRgba(d.style.color, 0.12);
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                ctx.lineTo(pts[1].x, pts[1].y);
                ctx.lineTo(p3.x, p3.y);
                ctx.lineTo(pts[2].x, pts[2].y);
                ctx.closePath();
                ctx.fill();

                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(pts[0].x + ox / 2, pts[0].y + oy / 2);
                ctx.lineTo(pts[1].x + ox / 2, pts[1].y + oy / 2);
                ctx.stroke();
              }
            }
            break;
          }

          case 'rectangle':
          case 'sr_zone': {
            const isSr = d.toolType === 'sr_zone';
            const x = Math.min(pts[0].x, pts[1].x);
            const y = Math.min(pts[0].y, pts[1].y);
            const w = Math.abs(pts[1].x - pts[0].x);
            const h = Math.abs(pts[1].y - pts[0].y);
            const zoneColor = isSr ? '#10B981' : d.style.color;
            ctx.fillStyle = hexToRgba(zoneColor, isSr ? 0.18 : 0.14);
            ctx.strokeStyle = zoneColor;
            ctx.fillRect(x, y, w, h);
            ctx.strokeRect(x, y, w, h);
            if (isSr) {
              const pHi = Math.max(d.points[0].price, d.points[1].price);
              const pLo = Math.min(d.points[0].price, d.points[1].price);
              ctx.setLineDash([]);
              ctx.font = '600 10px JetBrains Mono, monospace';
              ctx.fillStyle = zoneColor;
              ctx.fillText(`S/R ZONE ${pLo.toFixed(2)} - ${pHi.toFixed(2)}`, x + 6, y + 13);
            }
            break;
          }

          case 'circle': {
            const radius = Math.max(4, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
            ctx.fillStyle = hexToRgba(d.style.color, 0.12);
            ctx.beginPath();
            ctx.arc(pts[0].x, pts[0].y, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            break;
          }

          case 'fib_channel': {
            if (pts.length >= 2) {
              ctx.beginPath();
              ctx.moveTo(pts[0].x, pts[0].y);
              ctx.lineTo(pts[1].x, pts[1].y);
              ctx.stroke();
              if (pts.length >= 3) {
                const ox = pts[2].x - pts[0].x;
                const oy = pts[2].y - pts[0].y;
                const fibRatios = [0, 0.236, 0.382, 0.5, 0.618, 1.0];
                ctx.font = '500 9px JetBrains Mono, monospace';
                for (const r of fibRatios) {
                  ctx.strokeStyle = r === 0 || r === 1 ? d.style.color : hexToRgba(d.style.color, 0.65);
                  ctx.beginPath();
                  ctx.moveTo(pts[0].x + ox * r, pts[0].y + oy * r);
                  ctx.lineTo(pts[1].x + ox * r, pts[1].y + oy * r);
                  ctx.stroke();
                  ctx.fillStyle = d.style.color;
                  ctx.fillText(`${(r * 100).toFixed(1)}%`, pts[1].x + ox * r + 4, pts[1].y + oy * r);
                }
              }
            }
            break;
          }

          case 'regression_trend': {
            const tMin = Math.min(d.points[0].time, d.points[1].time);
            const tMax = Math.max(d.points[0].time, d.points[1].time);
            // Binary search visible bounds in O(log N) instead of scanning entire dataset
            let lo = 0;
            let hi = state.bars.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (state.bars[mid].time < tMin) lo = mid + 1;
              else hi = mid;
            }
            const startIdx = lo;
            lo = startIdx;
            hi = state.bars.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (state.bars[mid].time <= tMax) lo = mid + 1;
              else hi = mid;
            }
            const endIdx = lo;
            const n = endIdx - startIdx;
            if (n >= 3) {
              let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0;
              for (let idx = 0; idx < n; idx++) {
                const barClose = state.bars[startIdx + idx].close;
                sumX += idx;
                sumY += barClose;
                sumXX += idx * idx;
                sumXY += idx * barClose;
              }
              const denom = Math.max(1e-9, n * sumXX - sumX * sumX);
              const slope = (n * sumXY - sumX * sumY) / denom;
              const intercept = (sumY - slope * sumX) / n;
              let sqErr = 0;
              for (let idx = 0; idx < n; idx++) {
                const pred = slope * idx + intercept;
                sqErr += (state.bars[startIdx + idx].close - pred) ** 2;
              }
              const stdDev = Math.sqrt(sqErr / n) * 1.5;
              const pStart = intercept;
              const pEnd = slope * (n - 1) + intercept;
              const firstT = state.bars[startIdx].time;
              const lastT = state.bars[endIdx - 1].time;
              const sMid = toPx({ time: firstT, price: pStart });
              const eMid = toPx({ time: lastT, price: pEnd });
              const sUp = toPx({ time: firstT, price: pStart + stdDev });
              const eUp = toPx({ time: lastT, price: pEnd + stdDev });
              const sLo = toPx({ time: firstT, price: pStart - stdDev });
              const eLo = toPx({ time: lastT, price: pEnd - stdDev });
              if (sMid && eMid && sUp && eUp && sLo && eLo) {
                ctx.fillStyle = hexToRgba(d.style.color, 0.10);
                ctx.beginPath();
                ctx.moveTo(sUp.x, sUp.y);
                ctx.lineTo(eUp.x, eUp.y);
                ctx.lineTo(eLo.x, eLo.y);
                ctx.lineTo(sLo.x, sLo.y);
                ctx.closePath();
                ctx.fill();

                ctx.strokeStyle = d.style.color;
                ctx.beginPath();
                ctx.moveTo(sMid.x, sMid.y);
                ctx.lineTo(eMid.x, eMid.y);
                ctx.stroke();

                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                ctx.moveTo(sUp.x, sUp.y);
                ctx.lineTo(eUp.x, eUp.y);
                ctx.moveTo(sLo.x, sLo.y);
                ctx.lineTo(eLo.x, eLo.y);
                ctx.stroke();
                ctx.setLineDash([]);
              }
            } else {
              ctx.beginPath();
              ctx.moveTo(pts[0].x, pts[0].y);
              ctx.lineTo(pts[1].x, pts[1].y);
              ctx.stroke();
            }
            break;
          }

          case 'fib_retracement': {
            const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
            const minX = Math.min(pts[0].x, pts[1].x);
            const maxX = Math.max(pts[0].x, pts[1].x);
            const width = Math.max(80, maxX - minX);
            const pStart = d.points[0].price;
            const pEnd = d.points[1].price;
            const yStart = pts[0].y;
            const yEnd = pts[1].y;

            ctx.font = '500 10px JetBrains Mono, monospace';
            for (const lvl of levels) {
              const y = yStart + (yEnd - yStart) * lvl;
              const priceVal = pStart + (pEnd - pStart) * lvl;
              ctx.strokeStyle = lvl === 0 || lvl === 1 ? d.style.color : hexToRgba(d.style.color, 0.7);
              ctx.beginPath();
              ctx.moveTo(minX, y);
              ctx.lineTo(minX + width, y);
              ctx.stroke();

              ctx.fillStyle = d.style.color;
              ctx.fillText(`${(lvl * 100).toFixed(1)}% (${priceVal.toFixed(2)})`, minX + 4, y - 3);
            }
            break;
          }

          case 'fib_extension': {
            // 3 points A->B->C (if only 2 points so far during draft, draw segment)
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            ctx.lineTo(pts[1].x, pts[1].y);
            if (pts.length >= 3) {
              ctx.lineTo(pts[2].x, pts[2].y);
            }
            ctx.stroke();

            if (pts.length >= 3) {
              const levels = [0, 0.618, 1.0, 1.272, 1.618, 2.0, 2.618];
              const priceDiff = d.points[1].price - d.points[0].price;
              const yDiff = pts[1].y - pts[0].y;
              const startX = pts[2].x;
              const endX = Math.max(startX + 140, pts[2].x + 140);
              ctx.font = '500 10px JetBrains Mono, monospace';
              for (const lvl of levels) {
                const y = pts[2].y + yDiff * lvl;
                const priceVal = d.points[2].price + priceDiff * lvl;
                ctx.strokeStyle = hexToRgba(d.style.color, 0.78);
                ctx.beginPath();
                ctx.moveTo(startX, y);
                ctx.lineTo(endX, y);
                ctx.stroke();
                ctx.fillStyle = d.style.color;
                ctx.fillText(`${lvl.toFixed(3)} (${priceVal.toFixed(2)})`, startX + 4, y - 3);
              }
            }
            break;
          }

          case 'brush': {
            if (pts.length >= 2) {
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.beginPath();
              ctx.moveTo(pts[0].x, pts[0].y);
              for (let k = 1; k < pts.length; k++) {
                ctx.lineTo(pts[k].x, pts[k].y);
              }
              ctx.stroke();
            }
            break;
          }

          case 'text': {
            ctx.setLineDash([]);
            const label = d.text || 'Note';
            ctx.font = '600 12px Inter, sans-serif';
            const padX = 8;
            const w = ctx.measureText(label).width + padX * 2;
            const h = 22;
            ctx.fillStyle = hexToRgba(d.style.color, 0.18);
            ctx.strokeStyle = d.style.color;
            ctx.fillRect(pts[0].x, pts[0].y - h, w, h);
            ctx.strokeRect(pts[0].x, pts[0].y - h, w, h);
            ctx.fillStyle = d.style.color;
            ctx.fillText(label, pts[0].x + padX, pts[0].y - 7);
            break;
          }

          case 'price_range': {
            const x = Math.min(pts[0].x, pts[1].x);
            const y = Math.min(pts[0].y, pts[1].y);
            const w = Math.max(4, Math.abs(pts[1].x - pts[0].x));
            const h = Math.max(4, Math.abs(pts[1].y - pts[0].y));
            const diff = d.points[1].price - d.points[0].price;
            const pct = d.points[0].price !== 0 ? (diff / d.points[0].price) * 100 : 0;
            const color = diff >= 0 ? '#10B981' : '#EF4444';

            ctx.fillStyle = hexToRgba(color, 0.15);
            ctx.strokeStyle = color;
            ctx.fillRect(x, y, w, h);
            ctx.strokeRect(x, y, w, h);

            ctx.setLineDash([]);
            ctx.font = '600 11px JetBrains Mono, monospace';
            const label = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
            const lw = ctx.measureText(label).width + 12;
            ctx.fillStyle = color;
            ctx.fillRect(x + w / 2 - lw / 2, y - 20, lw, 18);
            ctx.fillStyle = '#090D16';
            ctx.fillText(label, x + w / 2 - lw / 2 + 6, y - 7);
            break;
          }

          case 'date_range': {
            const x = Math.min(pts[0].x, pts[1].x);
            const y = Math.min(pts[0].y, pts[1].y);
            const w = Math.max(4, Math.abs(pts[1].x - pts[0].x));
            const h = Math.max(4, Math.abs(pts[1].y - pts[0].y));
            const secDiff = Math.abs(d.points[1].time - d.points[0].time);
            const barsCount = Math.max(1, Math.round(secDiff / tfSec));

            ctx.fillStyle = hexToRgba('#38BDF8', 0.14);
            ctx.strokeStyle = '#38BDF8';
            ctx.fillRect(x, y, w, h);
            ctx.strokeRect(x, y, w, h);

            ctx.setLineDash([]);
            ctx.font = '600 11px JetBrains Mono, monospace';
            const label = `${barsCount} bars · ${formatDurationSeconds(secDiff)}`;
            const lw = ctx.measureText(label).width + 12;
            ctx.fillStyle = '#38BDF8';
            ctx.fillRect(x + w / 2 - lw / 2, y + h + 4, lw, 18);
            ctx.fillStyle = '#090D16';
            ctx.fillText(label, x + w / 2 - lw / 2 + 6, y + h + 17);
            break;
          }

          case 'long_position':
          case 'short_position':
          case 'risk_reward': {
            // pts[0] = Entry anchor, pts[1] = Target (TP), pts[2] = Stop Loss (SL)
            const entryPt = pts[0];
            const tpPt = pts[1] ?? pts[0];
            const slPt = pts[2] ?? pts[0];
            const boxRight = Math.max(entryPt.x + 120, tpPt.x, slPt.x);
            const width = Math.max(90, boxRight - entryPt.x);

            const entryPrice = d.points[0].price;
            const tpPrice = d.points[1]?.price ?? entryPrice;
            const slPrice = d.points[2]?.price ?? entryPrice;

            const reward = Math.abs(tpPrice - entryPrice);
            const risk = Math.abs(entryPrice - slPrice);
            const rr = risk > 0 ? reward / risk : 0;
            const inferredSide =
              d.toolType === 'long_position'
                ? 'LONG'
                : d.toolType === 'short_position'
                  ? 'SHORT'
                  : tpPrice >= entryPrice
                    ? 'LONG R:R'
                    : 'SHORT R:R';

            // Target zone (green)
            const tpTop = Math.min(entryPt.y, tpPt.y);
            const tpH = Math.abs(tpPt.y - entryPt.y);
            ctx.fillStyle = 'rgba(16, 185, 129, 0.20)';
            ctx.strokeStyle = '#10B981';
            ctx.fillRect(entryPt.x, tpTop, width, tpH);
            ctx.strokeRect(entryPt.x, tpTop, width, tpH);

            // Stop zone (red)
            if (pts.length >= 3) {
              const slTop = Math.min(entryPt.y, slPt.y);
              const slH = Math.abs(slPt.y - entryPt.y);
              ctx.fillStyle = 'rgba(239, 68, 68, 0.20)';
              ctx.strokeStyle = '#EF4444';
              ctx.fillRect(entryPt.x, slTop, width, slH);
              ctx.strokeRect(entryPt.x, slTop, width, slH);
            }

            // Entry divider + R:R badge
            ctx.setLineDash([]);
            ctx.strokeStyle = '#94A3B8';
            ctx.beginPath();
            ctx.moveTo(entryPt.x, entryPt.y);
            ctx.lineTo(entryPt.x + width, entryPt.y);
            ctx.stroke();

            ctx.font = '600 10px JetBrains Mono, monospace';
            const badge = `${inferredSide} 1:${rr.toFixed(2)} (R:${risk.toFixed(2)} / W:${reward.toFixed(2)})`;
            const bw = ctx.measureText(badge).width + 10;
            ctx.fillStyle = '#0F172A';
            ctx.fillRect(entryPt.x + 6, entryPt.y - 9, bw, 18);
            ctx.strokeStyle = '#38BDF8';
            ctx.strokeRect(entryPt.x + 6, entryPt.y - 9, bw, 18);
            ctx.fillStyle = '#F8FAFC';
            ctx.fillText(badge, entryPt.x + 11, entryPt.y + 3);
            break;
          }
        }

        // Selection anchor handles
        if (isSelected && d.toolType !== 'brush') {
          ctx.setLineDash([]);
          for (const hp of pts) {
            ctx.beginPath();
            ctx.arc(hp.x, hp.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = d.locked ? '#F59E0B' : '#FFFFFF';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = d.style.color;
            ctx.stroke();
          }
        }
      }

      ctx.restore();
    });
  }
}

class DrawingsPaneView implements ISeriesPrimitivePaneView {
  private primitive: DrawingsSeriesPrimitive;

  constructor(primitive: DrawingsSeriesPrimitive) {
    this.primitive = primitive;
  }

  zOrder(): 'top' {
    return 'top';
  }

  renderer(): ISeriesPrimitivePaneRenderer {
    return new DrawingsPaneRenderer(this.primitive);
  }
}

export interface PrimitiveRenderState {
  drawings: ChartDrawing[];
  draft: ChartDrawing | null;
  selectedId: string | null;
  hideAll: boolean;
  bars: OhlcvBar[];
  timeframe: Timeframe;
}

export class DrawingsSeriesPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdateFn: (() => void) | null = null;
  private paneView: DrawingsPaneView;
  private state: PrimitiveRenderState = {
    drawings: [],
    draft: null,
    selectedId: null,
    hideAll: false,
    bars: [],
    timeframe: '1h',
  };

  constructor() {
    this.paneView = new DrawingsPaneView(this);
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
    return [this.paneView];
  }

  setState(next: PrimitiveRenderState): void {
    this.state = next;
    this.requestUpdateFn?.();
  }

  getState(): PrimitiveRenderState {
    return this.state;
  }

  getChart(): IChartApi | null {
    return this.chart;
  }

  getSeries(): ISeriesApi<'Candlestick'> | null {
    return this.series;
  }
}
