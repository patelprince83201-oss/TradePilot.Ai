import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { OhlcvBar, Timeframe } from '../types';
import type { ChartDrawing, ChartPoint } from './types';

export interface PixelPoint {
  x: number;
  y: number;
}

export function timeframeSeconds(tf: Timeframe | string): number {
  switch (tf) {
    case '1m':
      return 60;
    case '3m':
      return 180;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '2h':
      return 7200;
    case '4h':
      return 14400;
    case '6h':
      return 21600;
    case '8h':
      return 28800;
    case '12h':
      return 43200;
    case '1d':
    case '1D':
      return 86400;
    case '1w':
    case '1W':
      return 604800;
    case '1M':
      return 2592000;
    default:
      return 3600;
  }
}

export function timeToPixelX(
  timeSec: number,
  chart: IChartApi,
  bars: OhlcvBar[],
  tfSec: number
): number | null {
  const ts = chart.timeScale();
  const directX = ts.timeToCoordinate(timeSec as UTCTimestamp);
  if (directX !== null) {
    return directX;
  }

  if (bars.length === 0) return null;
  const first = bars[0].time;
  const lastIdx = bars.length - 1;
  const last = bars[lastIdx].time;

  let logicalIdx: number;
  if (timeSec >= last) {
    logicalIdx = lastIdx + (timeSec - last) / Math.max(1, tfSec);
  } else if (timeSec <= first) {
    logicalIdx = (timeSec - first) / Math.max(1, tfSec);
  } else {
    // Binary search nearest bar for interpolated logical index
    let lo = 0;
    let hi = lastIdx;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time <= timeSec) lo = mid;
      else hi = mid;
    }
    const span = Math.max(1, bars[hi].time - bars[lo].time);
    logicalIdx = lo + (timeSec - bars[lo].time) / span;
  }

  const lx = ts.logicalToCoordinate(logicalIdx as unknown as import('lightweight-charts').Logical);
  return lx === null ? null : lx;
}

export function pointToPixel(
  pt: ChartPoint,
  chart: IChartApi,
  series: ISeriesApi<'Candlestick'>,
  bars: OhlcvBar[],
  tfSec: number
): PixelPoint | null {
  const y = series.priceToCoordinate(pt.price);
  if (y === null) return null;
  const x = timeToPixelX(pt.time, chart, bars, tfSec);
  if (x === null) return null;
  return { x, y };
}

export function pixelToPoint(
  x: number,
  y: number,
  chart: IChartApi,
  series: ISeriesApi<'Candlestick'>,
  bars: OhlcvBar[],
  tfSec: number
): ChartPoint | null {
  const price = series.coordinateToPrice(y);
  if (price === null || !Number.isFinite(price)) return null;

  const ts = chart.timeScale();
  const directTime = ts.coordinateToTime(x);
  if (directTime !== null && typeof directTime === 'number') {
    return { time: directTime, price: Number(price.toFixed(6)) };
  }

  const logical = ts.coordinateToLogical(x);
  if (logical === null || bars.length === 0) return null;

  const lastIdx = bars.length - 1;
  const lastTime = bars[lastIdx].time;
  let time: number;
  if (logical >= lastIdx) {
    time = Math.round(lastTime + (logical - lastIdx) * tfSec);
  } else if (logical <= 0) {
    time = Math.round(bars[0].time + logical * tfSec);
  } else {
    const idx = Math.floor(logical);
    const frac = logical - idx;
    const t0 = bars[idx].time;
    const t1 = bars[Math.min(lastIdx, idx + 1)].time;
    time = Math.round(t0 + frac * (t1 - t0));
  }

  return { time, price: Number(price.toFixed(6)) };
}

export function distancePointToSegment(p: PixelPoint, a: PixelPoint, b: PixelPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function distancePointToLine(p: PixelPoint, a: PixelPoint, b: PixelPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

export function formatDurationSeconds(sec: number): string {
  const abs = Math.abs(Math.round(sec));
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export interface HitTestResult {
  drawingId: string;
  handleIndex: number | null; // null means body hit (drag whole drawing), 0..N means handle resize
}

export function hitTestDrawings(
  mouse: PixelPoint,
  drawings: ChartDrawing[],
  toPixel: (pt: ChartPoint) => PixelPoint | null,
  canvasWidth: number,
  canvasHeight: number
): HitTestResult | null {
  const HANDLE_TOL = 9;
  const BODY_TOL = 8;

  // Test top-most (last) drawings first
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    if (d.hidden) continue;

    const pxPoints = d.points.map(toPixel);
    if (pxPoints.some((p) => p === null)) continue;
    const pts = pxPoints as PixelPoint[];

    // 1. Check anchor handles (except brush which uses body drag)
    if (d.toolType !== 'brush') {
      for (let h = 0; h < pts.length; h++) {
        if (Math.hypot(mouse.x - pts[h].x, mouse.y - pts[h].y) <= HANDLE_TOL) {
          return { drawingId: d.id, handleIndex: h };
        }
      }
    }

    // 2. Check geometry body
    switch (d.toolType) {
      case 'horizontal_line':
      case 'price_alert_line': {
        if (Math.abs(mouse.y - pts[0].y) <= BODY_TOL) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'vertical_line': {
        if (Math.abs(mouse.x - pts[0].x) <= BODY_TOL) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'trend_line':
      case 'info_line':
      case 'arrow':
      case 'fib_retracement': {
        if (d.toolType === 'trend_line' || d.toolType === 'info_line' || d.toolType === 'arrow') {
          if (distancePointToSegment(mouse, pts[0], pts[1]) <= BODY_TOL) {
            return { drawingId: d.id, handleIndex: null };
          }
        } else {
          const minX = Math.min(pts[0].x, pts[1].x);
          const maxX = Math.max(pts[0].x, pts[1].x);
          const minY = Math.min(pts[0].y, pts[1].y);
          const maxY = Math.max(pts[0].y, pts[1].y);
          if (
            mouse.x >= minX - BODY_TOL &&
            mouse.x <= maxX + BODY_TOL &&
            mouse.y >= minY - BODY_TOL &&
            mouse.y <= maxY + BODY_TOL
          ) {
            return { drawingId: d.id, handleIndex: null };
          }
        }
        break;
      }
      case 'ray': {
        const dx = pts[1].x - pts[0].x;
        const dy = pts[1].y - pts[0].y;
        const dot = (mouse.x - pts[0].x) * dx + (mouse.y - pts[0].y) * dy;
        if (dot >= -BODY_TOL && distancePointToLine(mouse, pts[0], pts[1]) <= BODY_TOL) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'extended_line': {
        if (distancePointToLine(mouse, pts[0], pts[1]) <= BODY_TOL) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'parallel_channel':
      case 'fib_channel': {
        if (pts.length >= 3) {
          const offsetX = pts[2].x - pts[0].x;
          const offsetY = pts[2].y - pts[0].y;
          const p3 = { x: pts[1].x + offsetX, y: pts[1].y + offsetY };
          if (
            distancePointToSegment(mouse, pts[0], pts[1]) <= BODY_TOL ||
            distancePointToSegment(mouse, pts[2], p3) <= BODY_TOL
          ) {
            return { drawingId: d.id, handleIndex: null };
          }
        }
        break;
      }
      case 'rectangle':
      case 'sr_zone':
      case 'regression_trend':
      case 'price_range':
      case 'date_range': {
        const minX = Math.min(pts[0].x, pts[1].x);
        const maxX = Math.max(pts[0].x, pts[1].x);
        const minY = Math.min(pts[0].y, pts[1].y);
        const maxY = Math.max(pts[0].y, pts[1].y);
        if (
          mouse.x >= minX - 4 &&
          mouse.x <= maxX + 4 &&
          mouse.y >= minY - 4 &&
          mouse.y <= maxY + 4
        ) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'circle': {
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const dist = Math.hypot(mouse.x - pts[0].x, mouse.y - pts[0].y);
        if (Math.abs(dist - r) <= BODY_TOL || dist <= r) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
      case 'fib_extension': {
        if (pts.length >= 3) {
          if (
            distancePointToSegment(mouse, pts[0], pts[1]) <= BODY_TOL ||
            distancePointToSegment(mouse, pts[1], pts[2]) <= BODY_TOL
          ) {
            return { drawingId: d.id, handleIndex: null };
          }
        }
        break;
      }
      case 'long_position':
      case 'short_position':
      case 'risk_reward': {
        if (pts.length >= 3) {
          const minX = Math.min(pts[0].x, pts[1].x, pts[2].x);
          const maxX = Math.max(pts[0].x, pts[1].x, pts[2].x, pts[0].x + 120);
          const minY = Math.min(pts[0].y, pts[1].y, pts[2].y);
          const maxY = Math.max(pts[0].y, pts[1].y, pts[2].y);
          if (mouse.x >= minX && mouse.x <= maxX && mouse.y >= minY && mouse.y <= maxY) {
            return { drawingId: d.id, handleIndex: null };
          }
        }
        break;
      }
      case 'brush': {
        for (let k = 1; k < pts.length; k++) {
          if (distancePointToSegment(mouse, pts[k - 1], pts[k]) <= BODY_TOL) {
            return { drawingId: d.id, handleIndex: null };
          }
        }
        break;
      }
      case 'text': {
        const textW = Math.max(80, (d.text?.length || 6) * 7 + 16);
        if (
          mouse.x >= pts[0].x - 6 &&
          mouse.x <= pts[0].x + textW &&
          mouse.y >= pts[0].y - 24 &&
          mouse.y <= pts[0].y + 8
        ) {
          return { drawingId: d.id, handleIndex: null };
        }
        break;
      }
    }
    void canvasWidth;
    void canvasHeight;
  }
  return null;
}
