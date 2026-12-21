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

  const spanDays =
    analysis.lookbackDaysScanned && analysis.lookbackDaysScanned > 0
      ? analysis.lookbackDaysScanned
      : analysis.dateRange.startIso && analysis.dateRange.endIso
        ? Math.max(
            1,
            Math.round(
              (new Date(analysis.dateRange.endIso).getTime() -
                new Date(analysis.dateRange.startIso).getTime()) /
                86400000
            )
          )
        : 180;
  const spanMonths = Math.max(1, Math.round(spanDays / 30));
  const inconclusiveTotal =
    analysis.inconclusiveCount ?? analysis.ambiguousCount + analysis.unresolvedCount;

  return (
    <div className="rounded-xl border tp-border tp-inset p-3 space-y-2" data-testid="ai-circular-gauge">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider tp-text">
          Historical Pattern Odds ({spanMonths}M Backtest)
        </span>
        <span className="text-[10px] font-mono tp-dim">
          {analysis.symbol} · {analysis.timeframe}
        </span>
      </div>

      {/* Single Combined Circular Donut Chart + Side-by-Side Upward / Downward Readout */}
      <div className="flex items-center gap-3">
        <div className="relative w-28 h-28 sm:w-32 sm:h-32 shrink-0 flex items-center justify-center">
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
                {/* Green Section: Upward / Bullish % */}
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
                {/* Red Section: Downward / Bearish % */}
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
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3 pointer-events-none">
            {isInsufficient ? (
              <>
                <span className="text-[10px] font-mono font-semibold text-amber-400 leading-tight">
                  Insufficient
                </span>
                <span className="text-[9px] tp-dim mt-0.5">
                  {analysis.validClassifiedOutcomes}/{analysis.minimumSampleSize}
                </span>
              </>
            ) : (
              <>
                <span
                  className={`text-xl font-mono font-extrabold leading-none tracking-tight ${
                    primaryIsBullish ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {primaryRoundedPct}%
                </span>
                <span className="text-[10px] font-semibold tp-text mt-1 leading-none">
                  {primaryDirection}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Upward & Downward Potential Breakdown */}
        {!isInsufficient ? (
          <div className="flex-1 min-w-0 space-y-1.5 font-mono" aria-label="Bullish vs Bearish Legend">
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
                <span className="text-[10px] text-emerald-300 font-semibold truncate">UPWARD</span>
              </div>
              <div className="text-right shrink-0">
                <strong className="text-xs text-emerald-400 tabular-nums">{bullPct.toFixed(1)}%</strong>
                <span className="text-[9px] tp-dim ml-1">({analysis.bullishCount})</span>
              </div>
            </div>

            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#EF4444] shrink-0" />
                <span className="text-[10px] text-rose-300 font-semibold truncate">DOWNWARD</span>
              </div>
              <div className="text-right shrink-0">
                <strong className="text-xs text-rose-400 tabular-nums">{bearPct.toFixed(1)}%</strong>
                <span className="text-[9px] tp-dim ml-1">({analysis.bearishCount})</span>
              </div>
            </div>

            <div className="text-[9px] tp-dim font-sans leading-tight px-0.5 space-y-0.5">
              <div>
                Sample: <strong className="tp-text">{analysis.validClassifiedOutcomes}</strong> valid /{' '}
                {analysis.similarSetupsFound} matches
                {inconclusiveTotal > 0 ? ` (${inconclusiveTotal} inconclusive excluded)` : ''}.
              </div>
              <div>
                Period: {analysis.dateRange.startIso.slice(0, 10)} → {analysis.dateRange.endIso.slice(0, 10)}.
                Historical rate ≠ guaranteed future outcome.
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-w-0 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[10px] text-amber-400">
            <div className="font-semibold">Insufficient Historical Matches</div>
            <div className="text-[9px] tp-muted mt-0.5 leading-snug">
              {analysis.insufficientReason ||
                `Found ${analysis.validClassifiedOutcomes} valid observation(s); minimum ${analysis.minimumSampleSize} required.`}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
