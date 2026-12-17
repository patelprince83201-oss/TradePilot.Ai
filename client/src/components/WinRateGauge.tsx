import { useEffect, useState } from 'react';
import type { HistoricalSimilarSetupAnalysis } from '../types';

interface WinRateGaugeProps {
  analysis: HistoricalSimilarSetupAnalysis;
}

export function WinRateGauge({ analysis }: WinRateGaugeProps) {
  const radius = 58;
  const strokeWidth = 14;
  const size = 160;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;

  const isInsufficient =
    analysis.insufficientData ||
    analysis.bullishPct === null ||
    analysis.bearishPct === null ||
    analysis.validClassifiedOutcomes === 0;

  const bullPct = isInsufficient ? 0 : Math.max(0, Math.min(100, analysis.bullishPct!));
  const bearPct = isInsufficient ? 0 : Math.max(0, Math.min(100, 100 - bullPct));

  // Animate circular progress smoothly on first mount and whenever new analysis results arrive
  const [animatedBullPct, setAnimatedBullPct] = useState(0);
  const [animatedBearPct, setAnimatedBearPct] = useState(0);

  useEffect(() => {
    if (isInsufficient) {
      setAnimatedBullPct(0);
      setAnimatedBearPct(0);
      return;
    }
    const rafId = requestAnimationFrame(() => {
      setAnimatedBullPct(bullPct);
      setAnimatedBearPct(bearPct);
    });
    return () => cancelAnimationFrame(rafId);
  }, [isInsufficient, bullPct, bearPct, analysis.dateRange.endIso, analysis.similarSetupsFound]);

  const bullArc = (animatedBullPct / 100) * circumference;
  const bearArc = (animatedBearPct / 100) * circumference;

  const primaryIsBullish = bullPct >= bearPct;
  const primaryRoundedPct = Math.round(primaryIsBullish ? bullPct : bearPct);
  const primaryDirection = primaryIsBullish ? 'Bullish' : 'Bearish';

  return (
    <div className="rounded-xl border tp-border tp-inset p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider tp-text">
          6M Historical Pattern Bias
        </span>
        <span className="text-[10px] font-mono tp-dim">
          {analysis.symbol} · {analysis.timeframe}
        </span>
      </div>

      {/* Single Combined Circular Donut Chart */}
      <div className="flex flex-col items-center justify-center py-1">
        <div className="relative w-36 h-36 sm:w-40 sm:h-40 flex items-center justify-center">
          <svg
            className="w-full h-full -rotate-90"
            viewBox={`0 0 ${size} ${size}`}
            role="img"
            aria-label={
              isInsufficient
                ? '6M Historical Pattern Donut Chart: Insufficient Data'
                : `6M Historical Pattern Donut Chart: ${primaryRoundedPct}% ${primaryDirection}`
            }
          >
            {/* Base Track Ring */}
            <circle
              cx={center}
              cy={center}
              r={radius}
              stroke="currentColor"
              strokeWidth={strokeWidth}
              fill="transparent"
              className="text-slate-700/30"
            />

            {!isInsufficient && (
              <>
                {/* Green Section: Bullish % */}
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  stroke="#10B981"
                  strokeWidth={strokeWidth}
                  strokeLinecap="butt"
                  fill="transparent"
                  strokeDasharray={`${bullArc} ${circumference}`}
                  strokeDashoffset={0}
                  style={{
                    transition:
                      'stroke-dasharray 0.7s cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 0.7s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />
                {/* Red Section: Bearish % */}
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  stroke="#EF4444"
                  strokeWidth={strokeWidth}
                  strokeLinecap="butt"
                  fill="transparent"
                  strokeDasharray={`${bearArc} ${circumference}`}
                  strokeDashoffset={-bullArc}
                  style={{
                    transition:
                      'stroke-dasharray 0.7s cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 0.7s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />
              </>
            )}
          </svg>

          {/* Center Primary Direction & Percentage */}
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4 pointer-events-none">
            {isInsufficient ? (
              <>
                <span className="text-[11px] font-mono font-semibold text-amber-400 leading-tight">
                  Insufficient Data
                </span>
                <span className="text-[9px] tp-dim mt-1">
                  {analysis.validClassifiedOutcomes} / {analysis.minimumSampleSize} min valid
                </span>
              </>
            ) : (
              <>
                <span
                  className={`text-2xl font-mono font-extrabold leading-none tracking-tight ${
                    primaryIsBullish ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {primaryRoundedPct}%
                </span>
                <span className="text-xs font-semibold tp-text mt-1 leading-none">
                  {primaryDirection}
                </span>
                <span className="text-[9px] font-mono tp-dim mt-1">
                  Last 6 Months
                </span>
              </>
            )}
          </div>
        </div>

        {/* Compact Legend Below the Donut Circle */}
        {!isInsufficient ? (
          <div
            className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 mt-2 px-2.5 py-1.5 rounded-lg border tp-border tp-surface text-[11px] font-mono"
            aria-label="Bullish vs Bearish Legend"
          >
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] shrink-0" />
              <span className="tp-muted">Bullish</span>
              <strong className="text-emerald-400">{bullPct.toFixed(1)}%</strong>
              <span className="text-[10px] tp-dim">({analysis.bullishCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] shrink-0" />
              <span className="tp-muted">Bearish</span>
              <strong className="text-rose-400">{bearPct.toFixed(1)}%</strong>
              <span className="text-[10px] tp-dim">({analysis.bearishCount})</span>
            </div>
          </div>
        ) : (
          <div className="w-full rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 mt-2 text-center text-[11px] text-amber-400">
            <div className="font-semibold">Insufficient Historical Matches</div>
            <div className="text-[10px] tp-muted mt-0.5">
              {analysis.insufficientReason ||
                `Found ${analysis.validClassifiedOutcomes} valid observation(s); minimum ${analysis.minimumSampleSize} required.`}
            </div>
          </div>
        )}
      </div>

      <p className="text-[10px] tp-dim text-center leading-snug">
        Calculated from matched historical patterns over the last 6 months. Does not guarantee future price movement.
      </p>
    </div>
  );
}
