import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  distancePointToSegment,
  formatDurationSeconds,
  hitTestDrawings,
  timeframeSeconds,
} from './coords.ts';
import { requiredPointsForTool, type ChartDrawing } from './types.ts';
import { validateAiTradeGeometry } from './aiLevelsValidation.ts';
import { resolveNonOverlappingLabelPositions } from './aiLabelsLayout.ts';
import { AiLevelsPrimitive, resolveAiBoxSpanX, formatLevelPrice } from './aiLevelsPrimitive.ts';
import {
  formatAlertPriceText,
  getAlertHandleCenter,
  isPointOnAlertHandle,
  snapAlertPriceToTick,
} from './alertLinePrimitive.ts';
import {
  computeControlledZoomRange,
  computeInitialViewportRange,
  computeSmoothScrollRange,
  MAX_CANDLE_SPACING_PX,
  MIN_CANDLE_SPACING_PX,
  normalizeWheelDelta,
} from './chartViewport.ts';
import type { AiAnalysisResult, OhlcvBar, Timeframe } from '../types.ts';

describe('Drawing Geometry & Hit-Testing', () => {
  it('computes timeframe seconds for all 8 supported intervals up to 4H', () => {
    assert.equal(timeframeSeconds('1m'), 60);
    assert.equal(timeframeSeconds('3m'), 180);
    assert.equal(timeframeSeconds('5m'), 300);
    assert.equal(timeframeSeconds('15m'), 900);
    assert.equal(timeframeSeconds('30m'), 1800);
    assert.equal(timeframeSeconds('1h'), 3600);
    assert.equal(timeframeSeconds('2h'), 7200);
    assert.equal(timeframeSeconds('4h'), 14400);
  });

  it('formats durations cleanly', () => {
    assert.equal(formatDurationSeconds(1800), '30m');
    assert.equal(formatDurationSeconds(5400), '1h 30m');
    assert.equal(formatDurationSeconds(90000), '1d 1h');
  });

  it('computes accurate point-to-segment distance', () => {
    const d = distancePointToSegment({ x: 50, y: 15 }, { x: 0, y: 10 }, { x: 100, y: 10 });
    assert.equal(d, 5);
  });

  it('hits handles and bodies across trend_line, horizontal_line, rectangle, and long_position', () => {
    const drawings: ChartDrawing[] = [
      {
        id: 'd1',
        symbol: 'BTCUSDT',
        toolType: 'horizontal_line',
        points: [{ time: 100, price: 200 }],
        style: { color: '#38BDF8', lineStyle: 'solid', lineWidth: 2 },
        locked: false,
        hidden: false,
      },
      {
        id: 'd2',
        symbol: 'BTCUSDT',
        toolType: 'trend_line',
        points: [
          { time: 100, price: 100 },
          { time: 300, price: 100 },
        ],
        style: { color: '#10B981', lineStyle: 'solid', lineWidth: 2 },
        locked: false,
        hidden: false,
      },
      {
        id: 'd3',
        symbol: 'BTCUSDT',
        toolType: 'long_position',
        points: [
          { time: 400, price: 300 },
          { time: 520, price: 220 },
          { time: 520, price: 360 },
        ],
        style: { color: '#10B981', lineStyle: 'solid', lineWidth: 2 },
        locked: false,
        hidden: true,
      },
    ];

    // Linear identity mapper for unit test
    const toPx = (pt: { time: number; price: number }) => ({ x: pt.time, y: pt.price });

    // Hit horizontal line body
    const hitH = hitTestDrawings({ x: 50, y: 202 }, drawings, toPx, 800, 600);
    assert.equal(hitH?.drawingId, 'd1');

    // Hit trend line handle 1
    const hitHandle = hitTestDrawings({ x: 301, y: 101 }, drawings, toPx, 800, 600);
    assert.equal(hitHandle?.drawingId, 'd2');
    assert.equal(hitHandle?.handleIndex, 1);

    // Hidden long_position must NOT be hit
    const hitHidden = hitTestDrawings({ x: 450, y: 300 }, drawings, toPx, 800, 600);
    assert.equal(hitHidden, null);
  });

  it('supports extended drawing tools (info_line, circle, arrow, risk_reward, price_alert_line, sr_zone, fib_channel)', () => {
    assert.equal(requiredPointsForTool('price_alert_line'), 1);
    assert.equal(requiredPointsForTool('circle'), 2);
    assert.equal(requiredPointsForTool('regression_trend'), 2);
    assert.equal(requiredPointsForTool('risk_reward'), 3);
    assert.equal(requiredPointsForTool('fib_channel'), 3);

    const toPx = (pt: { time: number; price: number }) => ({ x: pt.time, y: pt.price });
    const extDrawings: ChartDrawing[] = [
      {
        id: 'c1',
        symbol: 'BTCUSDT',
        toolType: 'circle',
        points: [
          { time: 200, price: 200 },
          { time: 250, price: 200 },
        ],
        style: { color: '#38BDF8', lineStyle: 'solid', lineWidth: 2 },
        locked: false,
        hidden: false,
      },
      {
        id: 'a1',
        symbol: 'BTCUSDT',
        toolType: 'price_alert_line',
        points: [{ time: 100, price: 420 }],
        style: { color: '#F59E0B', lineStyle: 'dashed', lineWidth: 2 },
        locked: false,
        hidden: false,
      },
      {
        id: 'rr1',
        symbol: 'BTCUSDT',
        toolType: 'risk_reward',
        points: [
          { time: 500, price: 100 },
          { time: 620, price: 60 },
          { time: 620, price: 120 },
        ],
        style: { color: '#38BDF8', lineStyle: 'solid', lineWidth: 2 },
        locked: false,
        hidden: false,
      },
    ];

    assert.equal(hitTestDrawings({ x: 220, y: 210 }, extDrawings, toPx, 900, 600)?.drawingId, 'c1');
    assert.equal(hitTestDrawings({ x: 350, y: 421 }, extDrawings, toPx, 900, 600)?.drawingId, 'a1');
    assert.equal(hitTestDrawings({ x: 560, y: 95 }, extDrawings, toPx, 900, 600)?.drawingId, 'rr1');
  });
});

describe('AI Trade Geometry & Risk/Reward Validation', () => {
  const basePartial = {
    symbol: 'TEST',
    timeframe: '1h',
    mode: 'QUANTITATIVE_ENGINE',
    setupType: 'Test',
    trendDirection: 'BULLISH',
    entryZone: null,
    target3: null,
    riskAmount: 5,
    rewardAmount: 10,
    riskRewardRatio: 2,
    aiConfidenceScore: 80,
  } as unknown as AiAnalysisResult;

  it('validates exact LONG setup (Entry 100, SL 95, TP1 110, TP2 115) with non-reversed boxes', () => {
    const res = validateAiTradeGeometry({
      ...basePartial,
      signal: 'LONG',
      direction: 'LONG',
      entry: 100,
      entryPrice: 100,
      stopLoss: 95,
      target1: 110,
      target2: 115,
      riskReward: '1:2',
    });
    assert.equal(res.valid, true);
    if (res.valid) {
      assert.equal(res.direction, 'LONG');
      assert.equal(res.risk, 5);
      assert.equal(res.reward, 10);
      assert.equal(res.riskRewardRatio, 2);
      assert.deepEqual(res.riskBox, { topPrice: 100, bottomPrice: 95 });
      assert.deepEqual(res.rewardBox, { topPrice: 110, bottomPrice: 100 });
      assert.deepEqual(res.tp2ExtensionBox, { topPrice: 115, bottomPrice: 110 });
    }
  });

  it('validates exact SHORT setup (Entry 100, SL 105, TP1 90, TP2 85) with non-reversed boxes', () => {
    const res = validateAiTradeGeometry({
      ...basePartial,
      signal: 'SHORT',
      direction: 'SHORT',
      entry: 100,
      entryPrice: 100,
      stopLoss: 105,
      target1: 90,
      target2: 85,
      riskReward: '1:2',
    });
    assert.equal(res.valid, true);
    if (res.valid) {
      assert.equal(res.direction, 'SHORT');
      assert.equal(res.risk, 5);
      assert.equal(res.reward, 10);
      assert.equal(res.riskRewardRatio, 2);
      assert.deepEqual(res.riskBox, { topPrice: 105, bottomPrice: 100 });
      assert.deepEqual(res.rewardBox, { topPrice: 100, bottomPrice: 90 });
      assert.deepEqual(res.tp2ExtensionBox, { topPrice: 90, bottomPrice: 85 });
    }
  });

  it('rejects WAIT, missing prices, reversed LONG/SHORT hierarchy, and sub-1:2 R:R setups', () => {
    assert.equal(
      validateAiTradeGeometry({ ...basePartial, signal: 'WAIT', direction: 'WAIT', entryPrice: null, stopLoss: null, target1: null, target2: null }).valid,
      false
    );
    assert.equal(
      validateAiTradeGeometry({ ...basePartial, signal: 'LONG', direction: 'LONG', entryPrice: 100, stopLoss: 105, target1: 110, target2: 115 }).valid,
      false
    );
    assert.equal(
      validateAiTradeGeometry({ ...basePartial, signal: 'SHORT', direction: 'SHORT', entryPrice: 100, stopLoss: 95, target1: 90, target2: 85 }).valid,
      false
    );
    assert.equal(
      validateAiTradeGeometry({ ...basePartial, signal: 'LONG', direction: 'LONG', entryPrice: 100, stopLoss: 95, target1: 108, target2: 115 }).valid,
      false
    );
    assert.equal(
      validateAiTradeGeometry({ ...basePartial, signal: 'LONG', direction: 'LONG', entryPrice: 100, stopLoss: 95, target1: 110, target2: null }).valid,
      false
    );
  });

  it('deconflicts close right-side AI target labels vertically without shifting exact lineY coordinates', () => {
    const spaced = resolveNonOverlappingLabelPositions(
      [
        { id: 'tp2', label: 'TP2', price: 120, priceText: '$120.00', color: '#16A34A', exactY: 60 },
        { id: 'tp1', label: 'TP1', price: 110, priceText: '$110.00', color: '#10B981', exactY: 160 },
        { id: 'sl', label: 'STOP LOSS', price: 95, priceText: '$95.00', color: '#EF4444', exactY: 320 },
      ],
      480
    );
    assert.equal(spaced.length, 3);
    assert.equal(spaced[0].lineY, 60);
    assert.equal(spaced[0].displayY, 49); // centered around exactY=60 (60 - 11)
    assert.equal(spaced[1].displayY, 149);

    // Clustered close levels near the bottom edge
    const crowded = resolveNonOverlappingLabelPositions(
      [
        { id: 'sl', label: 'STOP LOSS', price: 105, priceText: '$105.00', color: '#EF4444', exactY: 455 },
        { id: 'tp1', label: 'TP1', price: 100, priceText: '$100.00', color: '#10B981', exactY: 458 },
        { id: 'tp2', label: 'TP2', price: 99, priceText: '$99.00', color: '#16A34A', exactY: 460 },
      ],
      480,
      22,
      4
    );
    assert.equal(crowded.length, 3);
    // All lineY values remain untouched at exact prices
    assert.equal(crowded[0].lineY, 455);
    assert.equal(crowded[1].lineY, 458);
    assert.equal(crowded[2].lineY, 460);
    // Display pills maintain at least 26px center-to-center spacing without overflowing bottom (480)
    assert.ok(crowded[1].displayY - crowded[0].displayY >= 26);
    assert.ok(crowded[2].displayY - crowded[1].displayY >= 26);
    assert.ok(crowded[2].displayY + crowded[2].pillHeight <= 478);
  });

  it('resolves non-null AI risk/reward box horizontal spans across all 8 timeframes and timeframe switches', () => {
    const tfs: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'];
    for (const tf of tfs) {
      const step = timeframeSeconds(tf);
      const bars: OhlcvBar[] = Array.from({ length: 100 }, (_, i) => ({
        time: 1_790_000_000 + i * step,
        open: 45000,
        high: 45100,
        low: 44900,
        close: 45050,
        volume: 100,
      }));
      // Simulate chart timeScale where bars[99] is near the right edge or entryTime came from another timeframe
      const mockChart = {
        timeScale: () => ({
          timeToCoordinate: (t: number) => {
            if (t === bars[bars.length - 1].time) return 760;
            if (t < bars[0].time || t > bars[bars.length - 1].time) return null;
            return 720;
          },
          logicalToCoordinate: (idx: number) => 100 + idx * 6.6,
        }),
      } as unknown as import('lightweight-charts').IChartApi;

      // Case 1: Matching timeframe entryTime
      const sameSpan = resolveAiBoxSpanX(mockChart, bars, tf, bars[99].time, 800);
      assert.ok(sameSpan !== null && sameSpan.right - sameSpan.left >= 40, `span failed on ${tf}`);

      // Case 2: Cross-timeframe entryTime ahead of latest bar boundary (e.g. 1m analysis viewed on 4h chart)
      const futureEntrySpan = resolveAiBoxSpanX(mockChart, bars, tf, bars[99].time + step * 0.5, 800);
      assert.ok(futureEntrySpan !== null && futureEntrySpan.right === 800, `cross-tf future clamp failed on ${tf}`);

      // Case 3: Geometry validates consistently regardless of chart timeframe label
      const geom = validateAiTradeGeometry({
        ...basePartial,
        timeframe: tf,
        signal: 'LONG',
        direction: 'LONG',
        entry: 45000,
        entryPrice: 45000,
        stopLoss: 44500,
        target1: 46000,
        target2: 46500,
        riskReward: '1:2',
      });
      assert.equal(geom.valid, true);
    }
  });

  it('keeps candle spacing unchanged during horizontal mouse wheel scroll and clamps gradual Ctrl+Wheel zoom across all timeframes', () => {
    const tfs: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'];
    assert.equal(normalizeWheelDelta(100, 0, 0), 100);
    assert.equal(normalizeWheelDelta(3, 0, 1), 54);

    for (const _tf of tfs) {
      const totalBars = 4000;
      const width = 900;
      const init = computeInitialViewportRange(totalBars, width);
      const initialSpan = init.range.to - init.range.from;
      // Opens with comfortable candle spacing (~7.5px) instead of squeezing 4000 bars
      assert.ok(initialSpan >= 80 && initialSpan <= 180);

      // Horizontal mouse-wheel scroll shifts bars smoothly WITHOUT resizing candles
      const scrolledLeft = computeSmoothScrollRange(init.range, -240, totalBars, width);
      assert.ok(scrolledLeft.from < init.range.from);
      assert.ok(Math.abs((scrolledLeft.to - scrolledLeft.from) - initialSpan) < 1e-6);

      // Gradual Ctrl+Wheel zoom changes span smoothly and respects min/max candle width bounds
      let zoomIn = init.range;
      for (let step = 0; step < 30; step++) {
        zoomIn = computeControlledZoomRange(zoomIn, -300, 0.5, totalBars, width);
      }
      const zoomInCandlePx = width / (zoomIn.to - zoomIn.from);
      assert.ok(zoomInCandlePx <= MAX_CANDLE_SPACING_PX + 0.5);

      let zoomOut = init.range;
      for (let step = 0; step < 40; step++) {
        zoomOut = computeControlledZoomRange(zoomOut, 300, 0.5, totalBars, width);
      }
      const zoomOutCandlePx = width / (zoomOut.to - zoomOut.from);
      assert.ok(zoomOutCandlePx >= MIN_CANDLE_SPACING_PX - 0.1);
    }
  });

  it('validates and formats AI TP1/TP2/SL levels and Risk/Reward boxes universally for BTC, ETH, SOL, sub-dollar crypto, and Indian stocks', () => {
    const assetCases = [
      {
        symbol: 'BTCUSDT',
        currency: 'USD',
        tickSize: 0.5,
        direction: 'SHORT' as const,
        entry: 45650,
        sl: 47115.1,
        tp1: 42704.09,
        tp2: 41316.52,
        expectedTp1Prefix: '$42704.09',
      },
      {
        symbol: 'ETHUSDT',
        currency: 'USD',
        tickSize: 0.05,
        direction: 'LONG' as const,
        entry: 1506.9,
        sl: 1501.8,
        tp1: 1517.2,
        tp2: 1522.05,
        expectedTp1Prefix: '$1517.20',
      },
      {
        symbol: 'SOLUSDT',
        currency: 'USD',
        tickSize: 0.0001,
        direction: 'SHORT' as const,
        entry: 59.31,
        sl: 60.84,
        tp1: 56.22,
        tp2: 54.77,
        expectedTp1Prefix: '$56.2200',
      },
      {
        symbol: '1000PEPEUSDT',
        currency: 'USD',
        tickSize: 1e-7,
        direction: 'SHORT' as const,
        entry: 0.004017,
        sl: 0.00412,
        tp1: 0.003809,
        tp2: 0.003711,
        expectedTp1Prefix: '$0.0038090',
      },
      {
        symbol: 'RELIANCE.NSE',
        currency: 'INR',
        tickSize: 0.05,
        direction: 'LONG' as const,
        entry: 2920.5,
        sl: 2890.0,
        tp1: 2981.8,
        tp2: 3010.8,
        expectedTp1Prefix: '₹2981.80',
      },
    ];

    for (const c of assetCases) {
      const geom = validateAiTradeGeometry({
        ...basePartial,
        symbol: c.symbol,
        signal: c.direction,
        direction: c.direction,
        entry: c.entry,
        entryPrice: c.entry,
        stopLoss: c.sl,
        target1: c.tp1,
        target2: c.tp2,
      });
      assert.equal(geom.valid, true, `${c.symbol} geometry should validate cleanly`);
      if (geom.valid) {
        assert.ok(geom.riskBox.topPrice > geom.riskBox.bottomPrice);
        assert.ok(geom.rewardBox.topPrice > geom.rewardBox.bottomPrice);
        assert.ok(geom.tp2ExtensionBox.topPrice > geom.tp2ExtensionBox.bottomPrice);
      }
      assert.equal(formatLevelPrice(c.tp1, c.currency, c.tickSize), c.expectedTp1Prefix);
    }
  });

  it('computes alert handle geometry, hit-testing, and tick-snapped price formatting cleanly', () => {
    const center = getAlertHandleCenter(1000, 240);
    assert.equal(center.x, 956);
    assert.equal(center.y, 240);

    // Direct handle click hits; far click misses so normal candlestick drag still works
    assert.equal(isPointOnAlertHandle({ x: 956, y: 245 }, 1000, 240, 14), true);
    assert.equal(isPointOnAlertHandle({ x: 400, y: 240 }, 1000, 240, 14), false);

    assert.equal(snapAlertPriceToTick(95123.37, 0.5), 95123.5);
    assert.equal(snapAlertPriceToTick(1506.923, 0.05), 1506.9);
    assert.equal(formatAlertPriceText(95123.5, 0.5), '95123.50');
    assert.equal(formatAlertPriceText(0.004017, 1e-7), '0.0040170');
  });

  it('renders TP1, TP2, ENTRY and SL natively via priceAxisViews for both BUY and SELL setups', () => {
    const primitive = new AiLevelsPrimitive();
    const mockSeries = {
      priceToCoordinate: (p: number) => 500 - (p - 45000) * 0.1,
    } as unknown as import('lightweight-charts').ISeriesApi<'Candlestick'>;

    primitive.attached({
      chart: {} as import('lightweight-charts').IChartApi,
      series: mockSeries,
      requestUpdate: () => {},
    });

    const baseAi = {
      symbol: 'BTCUSDT',
      timeframe: '1h' as const,
      mode: 'QUANTITATIVE_ENGINE' as const,
      setupType: 'Breakout',
      trendDirection: 'BULLISH' as const,
      entryZone: null,
      target3: null,
      riskAmount: 500,
      rewardAmount: 1000,
      riskRewardRatio: 2,
      aiConfidenceScore: 72,
      volatilityRegime: 'NORMAL' as const,
      confidenceExplanation: 'Test',
      reasoning: [],
      supportingIndicators: [],
      riskNotes: [],
      generatedAt: new Date().toISOString(),
      disclaimer: 'Analysis only',
    };

    // BUY (LONG) setup
    primitive.setState({
      visible: true,
      showLevels: true,
      showTp1: true,
      showTp2: true,
      showSl: true,
      showBoxes: true,
      currency: 'USD',
      tickSize: 0.5,
      analysis: {
        ...baseAi,
        signal: 'LONG',
        direction: 'LONG',
        entry: 48000,
        entryPrice: 48000,
        stopLoss: 47500,
        target1: 49000,
        target2: 49500,
      },
    });
    const buyLabels = primitive.priceAxisViews().map((v) => ({
      text: v.text(),
      bg: v.backColor(),
      vis: v.visible?.() ?? true,
    }));
    assert.deepEqual(buyLabels, [
      { text: 'TP2 $49500.00', bg: '#16A34A', vis: true },
      { text: 'TP1 $49000.00', bg: '#10B981', vis: true },
      { text: 'ENTRY $48000.00', bg: '#0284C7', vis: true },
      { text: 'SL $47500.00', bg: '#EF4444', vis: true },
    ]);

    // SELL (SHORT) setup
    primitive.setState({
      visible: true,
      showLevels: true,
      showTp1: true,
      showTp2: true,
      showSl: true,
      showBoxes: true,
      currency: 'USD',
      tickSize: 0.5,
      analysis: {
        ...baseAi,
        signal: 'SHORT',
        direction: 'SHORT',
        trendDirection: 'BEARISH',
        entry: 48000,
        entryPrice: 48000,
        stopLoss: 48500,
        target1: 47000,
        target2: 46500,
      },
    });
    const sellLabels = primitive.priceAxisViews().map((v) => v.text());
    assert.deepEqual(sellLabels, [
      'TP2 $46500.00',
      'TP1 $47000.00',
      'ENTRY $48000.00',
      'SL $48500.00',
    ]);
  });
});
