import { useEffect, useMemo, useRef } from 'react';
import {
  ColorType,
  createChart,
  LineStyle,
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
  onConfigure: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}

function toChartLineStyle(style?: IndicatorConfig['lineStyle']): LineStyle {
  if (style === 'dashed') return LineStyle.Dashed;
  if (style === 'dotted') return LineStyle.Dotted;
  return LineStyle.Solid;
}

export function IndicatorPane({
  config,
  bars,
  onConfigure,
  onHide,
  onRemove,
}: IndicatorPaneProps) {
  const { resolved } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isDark = resolved === 'dark';

  const computed = useMemo(() => {
    const srcValues = extractSource(bars, config.source || 'close');
    const precision = config.precision;

    if (config.kind === 'RSI') {
      const vals = calcRsi(srcValues, config.params.period ?? 14);
      const last = [...vals].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'RSI' as const,
        available: true,
        vals,
        lastText: last !== null ? last.toFixed(precision ?? 2) : '—',
      };
    }
    if (config.kind === 'MACD') {
      const res = calcMacd(
        srcValues,
        config.params.fast ?? 12,
        config.params.slow ?? 26,
        config.params.signal ?? 9
      );
      const last = [...res.histogram].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'MACD' as const,
        available: true,
        res,
        lastText: last !== null ? last.toFixed(precision ?? 4) : '—',
      };
    }
    if (config.kind === 'STOCHASTIC') {
      const res = calcStochastic(
        bars,
        config.params.kPeriod ?? 14,
        config.params.dPeriod ?? 3,
        config.params.smooth ?? 3
      );
      const lastK = [...res.k].reverse().find((v) => v !== null) ?? null;
      const lastD = [...res.d].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'STOCHASTIC' as const,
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
      const last = [...res.adx].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'ADX' as const,
        available: true,
        res,
        lastText: last !== null ? `ADX ${last.toFixed(precision ?? 1)}` : '—',
      };
    }
    if (config.kind === 'CCI') {
      const vals = calcCci(bars, config.params.period ?? 20);
      const last = [...vals].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'CCI' as const,
        available: true,
        vals,
        lastText: last !== null ? last.toFixed(precision ?? 1) : '—',
      };
    }
    if (config.kind === 'ROC') {
      const vals = calcRoc(srcValues, config.params.period ?? 12);
      const last = [...vals].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'ROC' as const,
        available: true,
        vals,
        lastText: last !== null ? `${last.toFixed(precision ?? 2)}%` : '—',
      };
    }
    if (config.kind === 'ATR') {
      const vals = calcAtr(bars, config.params.period ?? 14);
      const last = [...vals].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'ATR' as const,
        available: true,
        vals,
        lastText: last !== null ? last.toFixed(precision ?? 4) : '—',
      };
    }
    if (config.kind === 'VOLUME') {
      const hasVol = bars.some((b) => b.volume > 0);
      const last = hasVol && bars.length > 0 ? bars[bars.length - 1].volume : null;
      return {
        kind: 'VOLUME' as const,
        available: hasVol,
        lastText: hasVol && last !== null ? last.toLocaleString() : 'No Volume Data',
      };
    }
    if (config.kind === 'EMA' || config.kind === 'SMA' || config.kind === 'WMA' || config.kind === 'VWAP') {
      if (config.kind === 'VWAP') {
        const vw = calcVwap(bars);
        const last = [...vw.values].reverse().find((v) => v !== null) ?? null;
        return {
          kind: 'LINE' as const,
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
      const last = [...vals].reverse().find((v) => v !== null) ?? null;
      return {
        kind: 'LINE' as const,
        available: true,
        vals,
        lastText: last !== null ? last.toFixed(precision ?? 2) : '—',
      };
    }
    const obv = calcObv(bars);
    const last = [...obv.values].reverse().find((v) => v !== null) ?? null;
    return {
      kind: 'OBV' as const,
      available: obv.available,
      vals: obv.values,
      lastText: obv.available && last !== null ? last.toLocaleString() : 'No Volume Data',
    };
  }, [bars, config]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || bars.length === 0 || !computed.available) return;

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

    const mapSeries = (arr: Array<number | null>) =>
      bars
        .map((b, i) => (arr[i] !== null ? { time: b.time as UTCTimestamp, value: arr[i]! } : null))
        .filter((x): x is { time: UTCTimestamp; value: number } => x !== null);

    if (computed.kind === 'RSI') {
      const s = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: config.label,
        priceFormat,
      });
      s.setData(mapSeries(computed.vals));
      if (config.fillVisible !== false) {
        s.createPriceLine({
          price: config.params.overbought ?? 70,
          color: 'rgba(239, 68, 68, 0.75)',
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: true,
          title: 'OB',
        });
        s.createPriceLine({
          price: config.params.oversold ?? 30,
          color: 'rgba(16, 185, 129, 0.75)',
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: true,
          title: 'OS',
        });
      }
    } else if (computed.kind === 'MACD') {
      const hist = chart.addHistogramSeries({ title: 'Hist', priceFormat });
      const posColor = applyColorOpacity(config.tertiaryColor || '#10B981', Math.min(0.85, op * 0.7));
      const negColor = applyColorOpacity('#EF4444', Math.min(0.85, op * 0.7));
      hist.setData(
        bars
          .map((b, i) => {
            const v = computed.res.histogram[i];
            if (v === null) return null;
            return {
              time: b.time as UTCTimestamp,
              value: v,
              color: v >= 0 ? posColor : negColor,
            };
          })
          .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null)
      );
      const macdLine = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: 'MACD',
        priceFormat,
      });
      const sigLine = chart.addLineSeries({
        color: secCol,
        lineWidth: 1,
        title: 'Signal',
        priceFormat,
      });
      macdLine.setData(mapSeries(computed.res.macd));
      sigLine.setData(mapSeries(computed.res.signal));
    } else if (computed.kind === 'STOCHASTIC') {
      const kLine = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: '%K',
        priceFormat,
      });
      const dLine = chart.addLineSeries({
        color: secCol,
        lineWidth: 1,
        title: '%D',
        priceFormat,
      });
      kLine.setData(mapSeries(computed.res.k));
      dLine.setData(mapSeries(computed.res.d));
    } else if (computed.kind === 'ADX') {
      const adxLine = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: 'ADX',
        priceFormat,
      });
      const pdiLine = chart.addLineSeries({
        color: applyColorOpacity(config.secondaryColor || '#10B981', op),
        lineWidth: 1,
        title: '+DI',
      });
      const mdiLine = chart.addLineSeries({ color: tertCol, lineWidth: 1, title: '-DI' });
      adxLine.setData(mapSeries(computed.res.adx));
      pdiLine.setData(mapSeries(computed.res.plusDi));
      mdiLine.setData(mapSeries(computed.res.minusDi));
    } else if (computed.kind === 'VOLUME') {
      const volHist = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        title: 'Volume',
      });
      const upCol = applyColorOpacity(config.color, Math.min(0.85, op * 0.7));
      const dnCol = applyColorOpacity(config.secondaryColor || '#EF4444', Math.min(0.85, op * 0.7));
      volHist.setData(
        bars.map((b) => ({
          time: b.time as UTCTimestamp,
          value: b.volume,
          color: b.close >= b.open ? upCol : dnCol,
        }))
      );
    } else if (computed.kind === 'CCI') {
      const s = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: config.label,
        priceFormat,
      });
      s.setData(mapSeries(computed.vals));
      if (config.fillVisible !== false) {
        s.createPriceLine({ price: 100, color: '#EF4444', lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
        s.createPriceLine({ price: -100, color: '#10B981', lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      }
    } else {
      const s = chart.addLineSeries({
        color: mainCol,
        lineWidth: lw,
        lineStyle: ls,
        title: config.label,
        priceFormat,
      });
      s.setData(mapSeries(computed.vals));
      if (computed.kind === 'ROC') {
        s.createPriceLine({
          price: 0,
          color: 'rgba(148,163,184,0.6)',
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
          axisLabelVisible: false,
        });
      }
    }

    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: 120 });
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [bars, config, computed, isDark]);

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
          <span className="text-sky-500">{computed.lastText}</span>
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

      {!computed.available ? (
        <div className="h-[80px] flex items-center justify-center text-xs tp-muted font-mono">
          {config.label} unavailable: this feed provides no volume data.
        </div>
      ) : (
        <div ref={containerRef} className="w-full h-[120px]" />
      )}
    </div>
  );
}
