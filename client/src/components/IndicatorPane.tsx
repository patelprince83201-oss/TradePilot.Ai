import { memo, useEffect, useRef, useState } from 'react';
import {
  ColorType,
  createChart,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type UTCTimestamp,
} from 'lightweight-charts';
import { EyeOff, SlidersHorizontal, X } from 'lucide-react';
import {
  calcAdx,
  calcAtr,
  calcCci,
  calcEma,
  calcMacd,
  calcObv,
  calcRoc,
  calcRsi,
  calcSma,
  calcStochastic,
  calcVwap,
  calcWma,
  extractSource,
} from '../indicators/engine';
import { applyColorOpacity, type IndicatorConfig } from '../indicators/types';
import { useTheme } from '../theme';
import type { OhlcvBar } from '../types';

interface IndicatorPaneProps {
  config: IndicatorConfig;
  bars: OhlcvBar[];
  datasetSeq: number;
  liveTickBar: OhlcvBar | null;
  onConfigure: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}

function toChartLineStyle(style?: IndicatorConfig['lineStyle']): LineStyle {
  if (style === 'dashed') return LineStyle.Dashed;
  if (style === 'dotted') return LineStyle.Dotted;
  return LineStyle.Solid;
}

type ComputedPaneOutput =
  | { kind: 'RSI' | 'CCI' | 'ROC' | 'ATR' | 'LINE' | 'OBV'; available: boolean; vals: Array<number | null>; lastText: string }
  | { kind: 'MACD'; available: boolean; res: ReturnType<typeof calcMacd>; lastText: string }
  | { kind: 'STOCHASTIC'; available: boolean; res: ReturnType<typeof calcStochastic>; lastText: string }
  | { kind: 'ADX'; available: boolean; res: ReturnType<typeof calcAdx>; lastText: string }
  | { kind: 'VOLUME'; available: boolean; lastText: string };

function findLastNonNull(arr: Array<number | null>): number | null {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null) return arr[i];
  }
  return null;
}

function computePaneOutput(config: IndicatorConfig, bars: OhlcvBar[]): ComputedPaneOutput {
  const srcValues = extractSource(bars, config.source || 'close');
  const precision = config.precision;

  if (config.kind === 'RSI') {
    const vals = calcRsi(srcValues, config.params.period ?? 14);
    const last = findLastNonNull(vals);
    return { kind: 'RSI', available: true, vals, lastText: last !== null ? last.toFixed(precision ?? 2) : '—' };
  }
  if (config.kind === 'MACD') {
    const res = calcMacd(
      srcValues,
      config.params.fast ?? 12,
      config.params.slow ?? 26,
      config.params.signal ?? 9
    );
    const last = findLastNonNull(res.histogram);
    return { kind: 'MACD', available: true, res, lastText: last !== null ? last.toFixed(precision ?? 4) : '—' };
  }
  if (config.kind === 'STOCHASTIC') {
    const res = calcStochastic(
      bars,
      config.params.kPeriod ?? 14,
      config.params.dPeriod ?? 3,
      config.params.smooth ?? 3
    );
    const lastK = findLastNonNull(res.k);
    const lastD = findLastNonNull(res.d);
    return {
      kind: 'STOCHASTIC',
      available: true,
      res,
      lastText:
        lastK !== null && lastD !== null
          ? `%K ${lastK.toFixed(precision ?? 1)} · %D ${lastD.toFixed(precision ?? 1)}`
          : '—',
    };
  }
  if (config.kind === 'ADX') {
    const res = calcAdx(bars, config.params.period ?? 14);
    const last = findLastNonNull(res.adx);
    return { kind: 'ADX', available: true, res, lastText: last !== null ? `ADX ${last.toFixed(precision ?? 1)}` : '—' };
  }
  if (config.kind === 'CCI') {
    const vals = calcCci(bars, config.params.period ?? 20);
    const last = findLastNonNull(vals);
    return { kind: 'CCI', available: true, vals, lastText: last !== null ? last.toFixed(precision ?? 1) : '—' };
  }
  if (config.kind === 'ROC') {
    const vals = calcRoc(srcValues, config.params.period ?? 12);
    const last = findLastNonNull(vals);
    return { kind: 'ROC', available: true, vals, lastText: last !== null ? `${last.toFixed(precision ?? 2)}%` : '—' };
  }
  if (config.kind === 'ATR') {
    const vals = calcAtr(bars, config.params.period ?? 14);
    const last = findLastNonNull(vals);
    return { kind: 'ATR', available: true, vals, lastText: last !== null ? last.toFixed(precision ?? 4) : '—' };
  }
  if (config.kind === 'VOLUME') {
    const hasVol = bars.some((b) => b.volume > 0);
    const last = hasVol && bars.length > 0 ? bars[bars.length - 1].volume : null;
    return {
      kind: 'VOLUME',
      available: hasVol,
      lastText: hasVol && last !== null ? last.toLocaleString() : 'No Volume Data',
    };
  }
  if (config.kind === 'EMA' || config.kind === 'SMA' || config.kind === 'WMA' || config.kind === 'VWAP') {
    if (config.kind === 'VWAP') {
      const vw = calcVwap(bars);
      const last = findLastNonNull(vw.values);
      return {
        kind: 'LINE',
        available: vw.available,
        vals: vw.values,
        lastText: vw.available && last !== null ? last.toFixed(precision ?? 2) : 'No Volume Data',
      };
    }
    const period = config.params.period ?? 20;
    const vals =
      config.kind === 'EMA'
        ? calcEma(srcValues, period)
        : config.kind === 'WMA'
          ? calcWma(srcValues, period)
          : calcSma(srcValues, period);
    const last = findLastNonNull(vals);
    return { kind: 'LINE', available: true, vals, lastText: last !== null ? last.toFixed(precision ?? 2) : '—' };
  }
  const obv = calcObv(bars);
  const last = findLastNonNull(obv.values);
  return {
    kind: 'OBV',
    available: obv.available,
    vals: obv.values,
    lastText: obv.available && last !== null ? last.toLocaleString() : 'No Volume Data',
  };
}

function IndicatorPaneComponent({
  config,
  bars,
  datasetSeq,
  liveTickBar,
  onConfigure,
  onHide,
  onRemove,
}: IndicatorPaneProps) {
  const { resolved } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRefs = useRef<{
    lines: Array<ISeriesApi<'Line'>>;
    hist: ISeriesApi<'Histogram'> | null;
    priceLines: IPriceLine[];
  }>({ lines: [], hist: null, priceLines: [] });
  const lastValueTextRef = useRef<HTMLSpanElement | null>(null);
  const hasFittedRef = useRef(false);
  const [available, setAvailable] = useState(true);
  const isDark = resolved === 'dark';

  // 1. Create Chart & Series ONCE per theme or indicator kind (never destroyed on live ticks)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0B111C' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
        horzLines: { color: isDark ? 'rgba(30,41,59,0.4)' : 'rgba(203,213,225,0.5)' },
      },
      rightPriceScale: { borderColor: isDark ? '#1E293B' : '#CBD5E1' },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { axisPressedMouseMove: { time: true, price: true }, mouseWheel: false, pinch: true },
      timeScale: {
        borderColor: isDark ? '#1E293B' : '#CBD5E1',
        timeVisible: true,
        barSpacing: 7.5,
        minBarSpacing: 0.8,
      },
      width: container.clientWidth,
      height: 120,
    });

    const lines: Array<ISeriesApi<'Line'>> = [];
    let hist: ISeriesApi<'Histogram'> | null = null;

    if (config.kind === 'MACD') {
      hist = chart.addHistogramSeries({ title: 'Hist' });
      lines.push(chart.addLineSeries({ title: 'MACD' }), chart.addLineSeries({ title: 'Signal' }));
    } else if (config.kind === 'STOCHASTIC') {
      lines.push(chart.addLineSeries({ title: '%K' }), chart.addLineSeries({ title: '%D' }));
    } else if (config.kind === 'ADX') {
      lines.push(
        chart.addLineSeries({ title: 'ADX' }),
        chart.addLineSeries({ title: '+DI' }),
        chart.addLineSeries({ title: '-DI' })
      );
    } else if (config.kind === 'VOLUME') {
      hist = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, title: 'Volume' });
    } else {
      lines.push(chart.addLineSeries({ title: config.label }));
    }

    chartRef.current = chart;
    seriesRefs.current = { lines, hist, priceLines: [] };
    hasFittedRef.current = false;

    let rafResize: number | null = null;
    const ro = new ResizeObserver(() => {
      if (rafResize !== null) cancelAnimationFrame(rafResize);
      rafResize = requestAnimationFrame(() => {
        rafResize = null;
        if (container && chartRef.current) {
          chartRef.current.applyOptions({ width: container.clientWidth, height: 120 });
        }
      });
    });
    ro.observe(container);

    return () => {
      if (rafResize !== null) cancelAnimationFrame(rafResize);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRefs.current = { lines: [], hist: null, priceLines: [] };
      hasFittedRef.current = false;
    };
  }, [isDark, config.kind]);

  // 2. Apply full indicator data & style options ONLY when dataset or config changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || bars.length === 0) return;

    const computed = computePaneOutput(config, bars);
    setAvailable(computed.available);
    if (lastValueTextRef.current) {
      lastValueTextRef.current.textContent = computed.lastText;
    }
    if (!computed.available) return;

    const lw = Math.min(5, Math.max(1, config.lineWidth)) as unknown as LineWidth;
    const ls = toChartLineStyle(config.lineStyle);
    const op = config.opacity ?? 1;
    const mainCol = applyColorOpacity(config.color, op);
    const secCol = applyColorOpacity(config.secondaryColor || '#F59E0B', op);
    const tertCol = applyColorOpacity(config.tertiaryColor || '#EF4444', op);
    const priceFormat =
      config.precision !== undefined
        ? { type: 'price' as const, precision: config.precision, minMove: 1 / 10 ** config.precision }
        : undefined;

    const { lines, hist, priceLines } = seriesRefs.current;
    for (const pl of priceLines) {
      try {
        lines[0]?.removePriceLine(pl);
      } catch {
        // Ignore
      }
    }
    seriesRefs.current.priceLines = [];

    const mapSeries = (arr: Array<number | null>) => {
      const out: Array<{ time: UTCTimestamp; value: number }> = [];
      for (let i = 0; i < bars.length; i++) {
        const v = arr[i];
        if (v !== null) out.push({ time: bars[i].time as UTCTimestamp, value: v });
      }
      return out;
    };

    if (computed.kind === 'MACD' && hist && lines.length >= 2) {
      const posColor = applyColorOpacity(config.tertiaryColor || '#10B981', Math.min(0.85, op * 0.7));
      const negColor = applyColorOpacity('#EF4444', Math.min(0.85, op * 0.7));
      hist.applyOptions({ priceFormat });
      const histData: Array<{ time: UTCTimestamp; value: number; color: string }> = [];
      for (let i = 0; i < bars.length; i++) {
        const v = computed.res.histogram[i];
        if (v !== null) {
          histData.push({ time: bars[i].time as UTCTimestamp, value: v, color: v >= 0 ? posColor : negColor });
        }
      }
      hist.setData(histData);
      lines[0].applyOptions({ color: mainCol, lineWidth: lw, lineStyle: ls, priceFormat });
      lines[1].applyOptions({ color: secCol, lineWidth: 1, priceFormat });
      lines[0].setData(mapSeries(computed.res.macd));
      lines[1].setData(mapSeries(computed.res.signal));
    } else if (computed.kind === 'STOCHASTIC' && lines.length >= 2) {
      lines[0].applyOptions({ color: mainCol, lineWidth: lw, lineStyle: ls, priceFormat });
      lines[1].applyOptions({ color: secCol, lineWidth: 1, priceFormat });
      lines[0].setData(mapSeries(computed.res.k));
      lines[1].setData(mapSeries(computed.res.d));
    } else if (computed.kind === 'ADX' && lines.length >= 3) {
      lines[0].applyOptions({ color: mainCol, lineWidth: lw, lineStyle: ls, priceFormat });
      lines[1].applyOptions({ color: applyColorOpacity(config.secondaryColor || '#10B981', op), lineWidth: 1 });
      lines[2].applyOptions({ color: tertCol, lineWidth: 1 });
      lines[0].setData(mapSeries(computed.res.adx));
      lines[1].setData(mapSeries(computed.res.plusDi));
      lines[2].setData(mapSeries(computed.res.minusDi));
    } else if (computed.kind === 'VOLUME' && hist) {
      const upCol = applyColorOpacity(config.color, Math.min(0.85, op * 0.7));
      const dnCol = applyColorOpacity(config.secondaryColor || '#EF4444', Math.min(0.85, op * 0.7));
      hist.setData(
        bars.map((b) => ({
          time: b.time as UTCTimestamp,
          value: b.volume,
          color: b.close >= b.open ? upCol : dnCol,
        }))
      );
    } else if (lines[0] && 'vals' in computed) {
      lines[0].applyOptions({ color: mainCol, lineWidth: lw, lineStyle: ls, title: config.label, priceFormat });
      lines[0].setData(mapSeries(computed.vals));

      if (computed.kind === 'RSI' && config.fillVisible !== false) {
        seriesRefs.current.priceLines.push(
          lines[0].createPriceLine({
            price: config.params.overbought ?? 70,
            color: 'rgba(239, 68, 68, 0.75)',
            lineStyle: LineStyle.Dashed,
            lineWidth: 1,
            axisLabelVisible: true,
            title: 'OB',
          }),
          lines[0].createPriceLine({
            price: config.params.oversold ?? 30,
            color: 'rgba(16, 185, 129, 0.75)',
            lineStyle: LineStyle.Dashed,
            lineWidth: 1,
            axisLabelVisible: true,
            title: 'OS',
          })
        );
      } else if (computed.kind === 'CCI' && config.fillVisible !== false) {
        seriesRefs.current.priceLines.push(
          lines[0].createPriceLine({ price: 100, color: '#EF4444', lineStyle: 2, lineWidth: 1, axisLabelVisible: false }),
          lines[0].createPriceLine({ price: -100, color: '#10B981', lineStyle: 2, lineWidth: 1, axisLabelVisible: false })
        );
      } else if (computed.kind === 'ROC') {
        seriesRefs.current.priceLines.push(
          lines[0].createPriceLine({
            price: 0,
            color: 'rgba(148,163,184,0.6)',
            lineStyle: LineStyle.Dotted,
            lineWidth: 1,
            axisLabelVisible: false,
          })
        );
      }
    }

    if (!hasFittedRef.current) {
      hasFittedRef.current = true;
      chart.timeScale().fitContent();
    }
  }, [bars, datasetSeq, config]);

  // 3. Incremental Live Tick Update (O(1) trailing window update without recreating chart or calling setData on 20k bars)
  useEffect(() => {
    if (!liveTickBar || !chartRef.current || bars.length === 0) return;
    const rafId = requestAnimationFrame(() => {
      if (!chartRef.current || bars.length === 0) return;
      const tailLen = Math.min(bars.length, 320);
      const tailBars = bars.slice(-tailLen);
      const lastIdx = tailBars.length - 1;
      const lastTime = tailBars[lastIdx].time as UTCTimestamp;
      const { lines, hist } = seriesRefs.current;
      const op = config.opacity ?? 1;

      if (config.kind === 'VOLUME' && hist) {
        const upCol = applyColorOpacity(config.color, Math.min(0.85, op * 0.7));
        const dnCol = applyColorOpacity(config.secondaryColor || '#EF4444', Math.min(0.85, op * 0.7));
        const b = tailBars[lastIdx];
        hist.update({
          time: lastTime,
          value: b.volume,
          color: b.close >= b.open ? upCol : dnCol,
        });
        if (lastValueTextRef.current) {
          lastValueTextRef.current.textContent = b.volume.toLocaleString();
        }
        return;
      }

      // Compute on trailing slice for moving oscillators; for cumulative VWAP/OBV compute full fast loop only if active
      const calcBars = config.kind === 'VWAP' || config.kind === 'OBV' ? bars : tailBars;
      const cIdx = calcBars.length - 1;
      const computed = computePaneOutput(config, calcBars);
      if (!computed.available) return;

      if (lastValueTextRef.current) {
        lastValueTextRef.current.textContent = computed.lastText;
      }

      if (computed.kind === 'MACD' && hist && lines.length >= 2) {
        const hVal = computed.res.histogram[cIdx];
        const mVal = computed.res.macd[cIdx];
        const sVal = computed.res.signal[cIdx];
        if (hVal !== null) {
          const posColor = applyColorOpacity(config.tertiaryColor || '#10B981', Math.min(0.85, op * 0.7));
          const negColor = applyColorOpacity('#EF4444', Math.min(0.85, op * 0.7));
          hist.update({ time: lastTime, value: hVal, color: hVal >= 0 ? posColor : negColor });
        }
        if (mVal !== null) lines[0].update({ time: lastTime, value: mVal });
        if (sVal !== null) lines[1].update({ time: lastTime, value: sVal });
      } else if (computed.kind === 'STOCHASTIC' && lines.length >= 2) {
        const kVal = computed.res.k[cIdx];
        const dVal = computed.res.d[cIdx];
        if (kVal !== null) lines[0].update({ time: lastTime, value: kVal });
        if (dVal !== null) lines[1].update({ time: lastTime, value: dVal });
      } else if (computed.kind === 'ADX' && lines.length >= 3) {
        const aVal = computed.res.adx[cIdx];
        const pVal = computed.res.plusDi[cIdx];
        const mVal = computed.res.minusDi[cIdx];
        if (aVal !== null) lines[0].update({ time: lastTime, value: aVal });
        if (pVal !== null) lines[1].update({ time: lastTime, value: pVal });
        if (mVal !== null) lines[2].update({ time: lastTime, value: mVal });
      } else if (lines[0] && 'vals' in computed) {
        const v = computed.vals[cIdx];
        if (v !== null) lines[0].update({ time: lastTime, value: v });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [liveTickBar, bars, config]);

  return (
    <div className="border-t tp-border">
      <div className="px-3 py-1 flex items-center justify-between gap-2 text-[11px] font-mono tp-inset">
        <button
          type="button"
          onClick={() => onConfigure(config.id)}
          className="tp-indicator-clickable flex items-center gap-2 hover:text-sky-400 cursor-pointer"
        >
          <span
            className="w-2 h-2 rounded-full"
            style={{ backgroundColor: config.color }}
          />
          <span className="font-semibold tp-text">{config.label}</span>
          <span ref={lastValueTextRef} className="text-sky-500">—</span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onConfigure(config.id)}
            title="Indicator settings"
            className="tp-indicator-clickable p-1 tp-muted hover:text-sky-500 cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onHide(config.id)}
            title="Hide indicator"
            className="tp-indicator-clickable p-1 tp-muted hover:tp-text cursor-pointer"
          >
            <EyeOff className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onRemove(config.id)}
            title="Remove indicator"
            className="tp-indicator-clickable p-1 tp-dim hover:text-rose-500 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {!available ? (
        <div className="h-[80px] flex items-center justify-center text-xs tp-muted font-mono">
          {config.label} unavailable: this feed provides no volume data.
        </div>
      ) : (
        <div ref={containerRef} className="w-full h-[120px]" />
      )}
    </div>
  );
}

export const IndicatorPane = memo(IndicatorPaneComponent);
