export interface LogicalViewportRange {
  from: number;
  to: number;
}

export const MIN_CANDLE_SPACING_PX = 1.0;
export const MAX_CANDLE_SPACING_PX = 32;
export const DEFAULT_CANDLE_SPACING_PX = 7.5;
export const DEFAULT_RIGHT_PAD_BARS = 14;

export const CHART_SCROLL_OPTIONS = {
  mouseWheel: false,
  pressedMouseMove: true,
  horzTouchDrag: true,
  vertTouchDrag: true,
} as const;

export const CHART_SCALE_OPTIONS = {
  axisPressedMouseMove: { time: true, price: true },
  mouseWheel: false,
  pinch: true,
} as const;

/** Normalizes wheel deltas across pixel, line, and page scroll modes. */
export function normalizeWheelDelta(deltaY: number, deltaX: number, deltaMode: number): number {
  const scale = deltaMode === 1 ? 18 : deltaMode === 2 ? 420 : 1;
  const primary = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  return primary * scale;
}

/**
 * Computes a readable initial TradingView-style viewport for any timeframe dataset
 * while keeping full historical bars available for smooth left scrolling.
 */
export function computeInitialViewportRange(
  totalBars: number,
  containerWidthPx: number
): { range: LogicalViewportRange; minBarSpacing: number } {
  const safeWidth = Math.max(240, containerWidthPx);
  const safeBars = Math.max(1, totalBars);
  const targetVisibleBars = Math.max(
    45,
    Math.min(200, Math.round((safeWidth - 80) / DEFAULT_CANDLE_SPACING_PX))
  );

  const minBarSpacing = Math.max(
    0.5,
    Math.min(MIN_CANDLE_SPACING_PX, ((safeWidth - 60) / safeBars) * 0.85)
  );

  if (totalBars <= targetVisibleBars) {
    return {
      range: { from: -0.5, to: totalBars - 1 + DEFAULT_RIGHT_PAD_BARS },
      minBarSpacing,
    };
  }

  return {
    range: {
      from: totalBars - targetVisibleBars,
      to: totalBars - 1 + DEFAULT_RIGHT_PAD_BARS,
    },
    minBarSpacing,
  };
}

/**
 * Shifts the visible logical range horizontally without altering candle width (`to - from`).
 */
export function computeSmoothScrollRange(
  range: LogicalViewportRange,
  pixelDelta: number,
  totalBars: number,
  containerWidthPx: number
): LogicalViewportRange {
  const span = Math.max(5, range.to - range.from);
  const safeWidth = Math.max(200, containerWidthPx);
  const barPx = Math.max(2, safeWidth / span);
  const shiftBars = (pixelDelta / barPx) * 0.65;

  const minFrom = -Math.max(10, span * 0.25);
  const maxTo = Math.max(totalBars - 1 + Math.max(14, span * 0.6), span + minFrom);

  let nextFrom = range.from + shiftBars;
  let nextTo = nextFrom + span;

  if (nextFrom < minFrom) {
    nextFrom = minFrom;
    nextTo = nextFrom + span;
  }
  if (nextTo > maxTo) {
    nextTo = maxTo;
    nextFrom = nextTo - span;
  }

  return { from: nextFrom, to: nextTo };
}

/**
 * Applies gradual cursor-anchored zoom clamped between MIN_CANDLE_SPACING_PX and MAX_CANDLE_SPACING_PX
 * so candles never blow up overly large or collapse into sub-pixel noise.
 */
export function computeControlledZoomRange(
  range: LogicalViewportRange,
  pixelDelta: number,
  cursorRatio: number,
  totalBars: number,
  containerWidthPx: number
): LogicalViewportRange {
  const safeWidth = Math.max(200, containerWidthPx);
  const span = Math.max(5, range.to - range.from);
  const r = Math.max(0.05, Math.min(0.95, cursorRatio));

  // Clamp per-frame zoom ratio cleanly (max +/-12% change) for gradual zooming
  const factor = Math.max(0.88, Math.min(1.12, Math.exp(pixelDelta * 0.0014)));
  const minSpan = Math.max(14, safeWidth / MAX_CANDLE_SPACING_PX);
  const maxSpan = Math.min(
    Math.max(totalBars + 32, 80),
    Math.max(60, safeWidth / MIN_CANDLE_SPACING_PX)
  );
  const nextSpan = Math.max(minSpan, Math.min(maxSpan, span * factor));

  const anchor = range.from + span * r;
  let nextFrom = anchor - nextSpan * r;
  let nextTo = anchor + nextSpan * (1 - r);

  const minFrom = -Math.max(10, nextSpan * 0.25);
  const maxTo = Math.max(totalBars - 1 + Math.max(14, nextSpan * 0.6), nextSpan + minFrom);
  if (nextFrom < minFrom) {
    nextFrom = minFrom;
    nextTo = nextFrom + nextSpan;
  }
  if (nextTo > maxTo) {
    nextTo = maxTo;
    nextFrom = nextTo - nextSpan;
  }

  return { from: nextFrom, to: nextTo };
}
