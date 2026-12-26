import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Lock,
  Newspaper,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import { validateAiTradeGeometry } from '../drawings/aiLevelsValidation';
import type {
  AiAnalysisResult,
  DirectionalSetupEvaluation,
  HistoricalMatchOutcome,
  MarketInstrument,
  Timeframe,
  UserProfile,
} from '../types';
import { WinRateGauge } from './WinRateGauge';

interface AiAnalysisPanelProps {
  instrument: MarketInstrument;
  timeframe: Timeframe;
  compact?: boolean;
  user: UserProfile | null;
  analysis: AiAnalysisResult | null;
  loading: boolean;
  error: string;
  needsUpgrade: boolean;
  onRunAnalysis: () => void;
  aiDrawingsActive?: boolean;
  onHideAiDrawings?: () => void;
  onShowAiDrawings?: () => void;
  onRemoveAiAnalysis: () => void;
  autoHideMs?: number;
  onChangeAutoHideMs?: (ms: number) => void;
  aiDrawingNotice?: string | null;
  showAiLevels: boolean;
  onToggleAiLevels: () => void;
  showAiTp1?: boolean;
  onToggleAiTp1?: () => void;
  showAiTp2?: boolean;
  onToggleAiTp2?: () => void;
  showAiSl?: boolean;
  onToggleAiSl?: () => void;
  showAiBoxes?: boolean;
  onToggleAiBoxes?: () => void;
  onOpenLicensing: () => void;
  onRequireAuth: () => void;
  onOpenSubscription: () => void;
  onLocateTimestamp?: (timestampSec: number) => void;
}

function formatIst(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
}

export const AiAnalysisPanel = memo(function AiAnalysisPanel({
  instrument,
  timeframe,
  compact = false,
  user,
  analysis,
  loading,
  error,
  needsUpgrade,
  onRunAnalysis,
  aiDrawingsActive = true,
  onHideAiDrawings,
  onShowAiDrawings,
  onRemoveAiAnalysis,
  autoHideMs = 0,
  onChangeAutoHideMs,
  aiDrawingNotice = null,
  showAiLevels,
  onToggleAiLevels,
  showAiTp1 = true,
  onToggleAiTp1,
  showAiTp2 = true,
  onToggleAiTp2,
  showAiSl = true,
  onToggleAiSl,
  showAiBoxes = true,
  onToggleAiBoxes,
  onOpenLicensing,
  onRequireAuth,
  onOpenSubscription,
  onLocateTimestamp,
}: AiAnalysisPanelProps) {
  const [collapsedBody, setCollapsedBody] = useState(false);
  const [matchesModalOpen, setMatchesModalOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [openResearchIds, setOpenResearchIds] = useState<Set<string>>(
    () => new Set(['market-overview', 'technical-indicators', 'final-setup'])
  );

  function toggleResearchSection(id: string) {
    setOpenResearchIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const activeAnalysis =
    analysis &&
    analysis.symbol === instrument.symbol &&
    analysis.timeframe === timeframe
      ? analysis
      : null;
  const geometryCheck = activeAnalysis ? validateAiTradeGeometry(activeAnalysis) : null;
  const credits = user?.subscription.credits;
  const isPaidActive = Boolean(user?.subscription.isPaidActive);
  const isAdminUnlimited = Boolean(
    user?.role === 'admin' || credits?.mode === 'ADMIN_UNLIMITED'
  );

  const fmt = (v: number | null | undefined) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const absV = Math.abs(v);
    let maxDec = absV < 0.0001 ? 8 : absV < 0.001 ? 7 : absV < 0.01 ? 6 : absV < 0.1 ? 5 : absV < 10 ? 4 : 2;
    const tick = instrument.tickSize;
    if (tick && Number.isFinite(tick) && tick > 0 && tick < 1) {
      maxDec = Math.max(maxDec, Math.min(8, Math.ceil(-Math.log10(tick))));
    }
    return v.toLocaleString(undefined, { maximumFractionDigits: Math.min(8, maxDec) });
  };

  const signalBadge = (sig: AiAnalysisResult['signal']) => {
    if (sig === 'LONG') return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40';
    if (sig === 'SHORT') return 'bg-rose-500/15 text-rose-400 border-rose-500/40';
    return 'bg-amber-500/15 text-amber-400 border-amber-500/40';
  };

  const biasBadge = (bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL') => {
    if (bias === 'BULLISH') return 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10';
    if (bias === 'BEARISH') return 'text-rose-400 border-rose-500/40 bg-rose-500/10';
    return 'tp-muted tp-border tp-inset';
  };

  const outcomeBadge = (outcome: HistoricalMatchOutcome) => {
    switch (outcome) {
      case 'BULLISH':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40';
      case 'BEARISH':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/40';
      case 'AMBIGUOUS':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/40';
      default:
        return 'tp-inset tp-muted tp-border';
    }
  };

  const renderSetupCard = (
    setup: DirectionalSetupEvaluation,
    isStronger: boolean
  ) => {
    const isLong = setup.direction === 'LONG';
    return (
      <div
        className={`rounded-xl border p-2.5 space-y-1.5 text-[11px] ${
          isStronger
            ? isLong
              ? 'border-emerald-500/60 bg-emerald-500/10'
              : 'border-rose-500/60 bg-rose-500/10'
            : 'tp-border tp-inset'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 font-mono font-bold">
            {isLong ? (
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
            )}
            <span className={isLong ? 'text-emerald-400' : 'text-rose-400'}>
              {setup.direction}
            </span>
          </div>
          <span className="text-[9px] font-mono tp-muted">AI {setup.aiConfidence}%</span>
        </div>

        <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
          <div>
            <span className="tp-dim">R:R </span>
            <span className={setup.suitable ? 'text-sky-400 font-semibold' : 'text-amber-400'}>
              {setup.riskRewardRatio ? `1:${setup.riskRewardRatio.toFixed(2)}` : '—'}
            </span>
          </div>
          <div>
            <span className="tp-dim">Quality </span>
            <span className="tp-text font-semibold">{setup.setupQuality}</span>
          </div>
        </div>
        <div className="text-[10px] tp-muted truncate">{setup.indicatorConfirmation}</div>
        {setup.unsuitableReason && (
          <div className="text-[10px] text-amber-400 leading-snug">{setup.unsuitableReason}</div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`rounded-xl border tp-border tp-surface flex flex-col overflow-hidden ${
        compact ? 'lg:max-h-[calc(100vh-7.5rem)]' : ''
      }`}
    >
      {/* Top Pinned AI ANALYZE Header */}
      <div className="p-3.5 border-b tp-border tp-elevated space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-7 w-7 rounded-lg bg-sky-500/15 border border-sky-500/35 flex items-center justify-center shrink-0">
              <Brain className="w-4 h-4 text-sky-400" />
            </div>
            <div className="truncate">
              <h3 className="text-xs font-semibold uppercase tracking-wider tp-text truncate">
                AI Intelligence · {instrument.symbol}
              </h3>
              <div className="text-[10px] font-mono tp-dim">
                {timeframe.toUpperCase()} · Min 1:2 Risk/Reward
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {activeAnalysis && geometryCheck?.valid && aiDrawingsActive && (
              <>
                <button
                  type="button"
                  onClick={onToggleAiLevels}
                  title={showAiLevels ? 'Hide AI Entry/SL/TP lines' : 'Show AI Entry/SL/TP lines'}
                  className={`tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border text-[10px] font-medium cursor-pointer ${
                    showAiLevels
                      ? 'border-blue-500/50 bg-blue-500/15 text-blue-400'
                      : 'tp-border tp-inset tp-muted'
                  }`}
                >
                  {showAiLevels ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  Lines
                </button>
                {onToggleAiBoxes && (
                  <button
                    type="button"
                    onClick={onToggleAiBoxes}
                    title={showAiBoxes ? 'Hide R:R shaded boxes' : 'Show R:R shaded boxes'}
                    className={`tp-press h-7 inline-flex items-center gap-1 px-2 rounded-md border text-[10px] font-medium cursor-pointer ${
                      showAiBoxes
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                        : 'tp-border tp-inset tp-muted'
                    }`}
                  >
                    {showAiBoxes ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    Boxes
                  </button>
                )}
              </>
            )}
            {compact && (
              <button
                type="button"
                onClick={() => setCollapsedBody((v) => !v)}
                className="tp-press h-7 w-7 inline-flex items-center justify-center rounded-md border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
                title={collapsedBody ? 'Expand analysis panel' : 'Collapse analysis panel'}
                aria-label="Collapse or expand AI analysis panel"
              >
                {collapsedBody ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Fixed AI ANALYZE CTA */}
        <button
          type="button"
          onClick={onRunAnalysis}
          disabled={loading}
          className="tp-press w-full h-9 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 hover:from-sky-400 hover:to-emerald-400 text-slate-950 font-bold text-xs tracking-wide uppercase inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shadow-sm"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? `Scanning ${instrument.symbol} (${timeframe})...` : 'AI ANALYZE'}
        </button>

        {activeAnalysis && geometryCheck?.valid && (() => {
          const anyVisible =
            aiDrawingsActive &&
            (Boolean(showAiLevels && (showAiTp1 || showAiTp2 || showAiSl)) || Boolean(showAiBoxes));
          const allVisible =
            aiDrawingsActive &&
            Boolean(showAiLevels && showAiTp1 && showAiTp2 && showAiSl && showAiBoxes);

          return (
            <div className="space-y-2 pt-0.5 rounded-lg border tp-border tp-inset p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!anyVisible}
                  onClick={() => {
                    setConfirmRemoveOpen(false);
                    if (onHideAiDrawings) onHideAiDrawings();
                    else if (anyVisible) onToggleAiLevels();
                  }}
                  className="tp-press h-6 inline-flex items-center gap-1 px-2 rounded-md border tp-border tp-surface text-[10px] font-medium tp-text hover:border-amber-500/50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <EyeOff className="w-3 h-3 text-amber-400" />
                  Hide Drawings
                </button>

                <button
                  type="button"
                  disabled={!aiDrawingsActive || allVisible}
                  onClick={() => {
                    setConfirmRemoveOpen(false);
                    if (onShowAiDrawings) onShowAiDrawings();
                    else if (!allVisible) onToggleAiLevels();
                  }}
                  className="tp-press h-6 inline-flex items-center gap-1 px-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-[10px] font-medium text-emerald-400 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Eye className="w-3 h-3" />
                  Show Drawings
                </button>

                <button
                  type="button"
                  disabled={!aiDrawingsActive}
                  onClick={() => setConfirmRemoveOpen((v) => !v)}
                  className="tp-press h-6 inline-flex items-center gap-1 px-2 rounded-md border border-rose-500/35 text-[10px] font-medium text-rose-400 hover:bg-rose-500/10 cursor-pointer ml-auto disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3 h-3" />
                  Remove Drawings
                </button>
              </div>

              {confirmRemoveOpen && aiDrawingsActive && (
                <div className="tp-animate-scale-in rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[10px] space-y-1.5">
                  <div className="text-rose-200 leading-snug">
                    Permanently remove AI Entry, SL, TP1/TP2 lines and Risk/Reward boxes from chart? Your AI report and manual drawings will remain.
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveOpen(false)}
                      className="tp-press px-2 py-0.5 rounded border tp-border tp-surface tp-muted hover:tp-text cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRemoveOpen(false);
                        onRemoveAiAnalysis();
                      }}
                      className="tp-press px-2.5 py-0.5 rounded bg-rose-500 hover:bg-rose-400 text-white font-semibold cursor-pointer"
                    >
                      Confirm Remove
                    </button>
                  </div>
                </div>
              )}

              {aiDrawingsActive && (
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  {onToggleAiTp1 && (
                    <button
                      type="button"
                      onClick={onToggleAiTp1}
                      className={`tp-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                        showAiLevels && showAiTp1
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                          : 'tp-border tp-surface tp-muted'
                      }`}
                    >
                      {showAiLevels && showAiTp1 ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                      TP1
                    </button>
                  )}
                  {onToggleAiTp2 && (
                    <button
                      type="button"
                      onClick={onToggleAiTp2}
                      className={`tp-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                        showAiLevels && showAiTp2
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                          : 'tp-border tp-surface tp-muted'
                      }`}
                    >
                      {showAiLevels && showAiTp2 ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                      TP2
                    </button>
                  )}
                  {onToggleAiSl && (
                    <button
                      type="button"
                      onClick={onToggleAiSl}
                      className={`tp-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                        showAiLevels && showAiSl
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-400'
                          : 'tp-border tp-surface tp-muted'
                      }`}
                    >
                      {showAiLevels && showAiSl ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                      SL
                    </button>
                  )}
                </div>
              )}

              {onChangeAutoHideMs && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t tp-border/70 text-[10px]">
                  <label
                    htmlFor={`auto-hide-ai-${instrument.symbol}`}
                    className="inline-flex items-center gap-1 tp-muted"
                  >
                    <Clock className="w-3 h-3 text-sky-400" />
                    Automatically hide AI drawings after
                  </label>
                  <select
                    id={`auto-hide-ai-${instrument.symbol}`}
                    value={autoHideMs}
                    onChange={(e) => onChangeAutoHideMs(Number(e.target.value))}
                    className="px-1.5 py-0.5 rounded border tp-border tp-surface tp-text font-mono text-[10px] cursor-pointer"
                  >
                    <option value={0}>Never</option>
                    <option value={30000}>30 seconds</option>
                    <option value={60000}>1 minute</option>
                    <option value={180000}>3 minutes</option>
                    <option value={300000}>5 minutes</option>
                  </select>
                </div>
              )}

              {aiDrawingNotice && (
                <div className="flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>{aiDrawingNotice}</span>
                </div>
              )}
            </div>
          );
        })()}

        {/* Credits / Entitlement Indicator */}
        {user && credits ? (
          <div className="rounded-lg border tp-border tp-inset px-2.5 py-1.5 text-[10px] font-mono">
            {isAdminUnlimited ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                    <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-[9px]">
                      ADMIN
                    </span>
                    AI Analysis: UNLIMITED
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 tp-muted">
                  <span>Remaining Analyses: UNLIMITED</span>
                  <span>Subscription: NOT REQUIRED</span>
                </div>
              </div>
            ) : isPaidActive ? (
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                  <span className="px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-400 text-[9px]">
                    USER
                  </span>
                  {user.subscription.plan.name} · Active
                </span>
                <span className="text-emerald-300 font-semibold">AI Analysis: UNLIMITED</span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center flex-wrap gap-1.5">
                  <span className="px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-400 text-[9px] font-semibold">
                    USER
                  </span>
                  <span
                    className={`font-semibold ${
                      credits.freeRemaining > 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {credits.freeRemaining}/{credits.freeTotal} analyses remaining
                  </span>
                  {user.subscription.status === 'expired' && (
                    <span className="text-rose-400">(Expired)</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onOpenSubscription}
                  className="text-sky-400 hover:underline cursor-pointer shrink-0 font-semibold"
                >
                  Upgrade
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 text-[10px] rounded-lg border tp-border tp-inset px-2.5 py-1.5 tp-muted">
            <span>Sign in to unlock 10 lifetime free AI analyses</span>
            <button
              type="button"
              onClick={onRequireAuth}
              className="inline-flex items-center gap-1 text-emerald-400 font-semibold hover:underline cursor-pointer"
            >
              <Lock className="w-3 h-3" />
              Sign In
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Results Section Directly Beneath AI ANALYZE */}
      {!collapsedBody && (
        <div className="p-3.5 space-y-3.5 overflow-y-auto flex-1">
          {loading && (
            <div className="tp-animate-fade-up rounded-xl border border-sky-500/35 bg-sky-500/8 p-3.5 space-y-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-sky-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  Deep Research Multi-Factor Scan...
                </div>
                <span className="text-[10px] font-mono text-sky-300">10-Stage</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-800/80 overflow-hidden">
                <div className="h-full w-full tp-skeleton-shimmer rounded-full" />
              </div>
              <div className="tp-muted space-y-1 text-[10px] font-mono">
                <div>1. Scanning RSI, MACD, EMA 9–200, VWAP, ATR & ADX</div>
                <div>2. Detecting MTF market structure & key S/R zones</div>
                <div>3. Matching historical setups & min 1:2 R:R levels</div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2 text-xs">
              <p className="text-amber-400 leading-snug">{error}</p>
              {needsUpgrade && !isAdminUnlimited ? (
                <button
                  type="button"
                  onClick={onOpenSubscription}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-[11px] cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Subscribe via Razorpay
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenLicensing}
                  className="text-[11px] font-medium text-sky-400 hover:underline cursor-pointer"
                >
                  Configure Licensed Data Feed →
                </button>
              )}
            </div>
          )}

          {!activeAnalysis && !loading && !error && (
            <div className="py-8 text-center text-xs tp-muted border tp-border tp-inset rounded-xl px-4 space-y-2">
              <div className="font-semibold tp-text">Single Historical Probability & Trade Setup</div>
              <p className="leading-relaxed">
                Click <strong className="text-sky-400">AI ANALYZE</strong> above to match this exact chart setup against historical candles, compute Bullish vs Bearish historical probability, and derive min 1:2 R:R levels.
              </p>
            </div>
          )}

          {activeAnalysis && (
            <div className="space-y-3 tp-animate-fade-up">
              {geometryCheck &&
                !geometryCheck.valid &&
                (activeAnalysis.direction ?? activeAnalysis.signal) !== 'WAIT' && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-400">
                    Chart overlay skipped: {geometryCheck.reason}
                  </div>
                )}

              {/* 1. Circular Upward vs Downward Potential Gauge (Pinned First Directly Beneath AI ANALYZE) */}
              {activeAnalysis.similarSetupAnalysis && (
                <WinRateGauge analysis={activeAnalysis.similarSetupAnalysis} />
              )}

              {/* 1B. Dynamic Probability Boxes (Dominant probability box scales dynamically in size & prominence) */}
              {activeAnalysis.similarSetupAnalysis && (() => {
                const sim = activeAnalysis.similarSetupAnalysis;
                const isInsuff =
                  activeAnalysis.probabilityStatus === 'INSUFFICIENT_DATA' ||
                  sim.insufficientData ||
                  sim.bullishPct === null ||
                  sim.bearishPct === null;

                if (isInsuff) {
                  return (
                    <div
                      data-testid="dynamic-probability-boxes"
                      className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1 text-center"
                    >
                      <div className="text-xs font-mono font-bold text-amber-400 uppercase tracking-wider">
                        INSUFFICIENT DATA
                      </div>
                      <p className="text-[10px] tp-muted leading-snug">
                        {sim.insufficientReason ||
                          `Found ${sim.validClassifiedOutcomes} valid 6M setup(s); minimum ${sim.minimumSampleSize} required. No forced probability or trade generated.`}
                      </p>
                    </div>
                  );
                }

                const bullP = sim.bullishPct!;
                const bearP = sim.bearishPct!;
                const bullDom = bullP >= 51 && bullP > bearP;
                const bearDom = bearP >= 51 && bearP > bullP;
                const noClear = !bullDom && !bearDom;

                // Clamp flex weights cleanly while keeping higher-probability box visibly wider & taller
                const bullFlex = bullDom
                  ? Math.max(58, Math.min(76, bullP))
                  : bearDom
                    ? Math.max(24, Math.min(42, bullP))
                    : 50;
                const bearFlex = 100 - bullFlex;

                return (
                  <div data-testid="dynamic-probability-boxes" className="space-y-1.5">
                    {noClear && (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-center text-[11px] font-mono font-bold text-amber-400">
                        NO CLEAR SETUP — Neither Bullish nor Bearish Probability Exceeds 50%
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      {/* Green Bullish Box */}
                      <div
                        data-testid="prob-box-bullish"
                        style={{ flex: `${bullFlex} 1 0%` }}
                        className={`rounded-xl border transition-all duration-500 ease-out flex flex-col justify-between ${
                          bullDom
                            ? 'border-emerald-400/70 bg-gradient-to-br from-emerald-500/22 to-emerald-500/8 p-3 min-h-[86px] shadow-md shadow-emerald-950/30 ring-1 ring-emerald-500/35'
                            : 'border-emerald-500/30 bg-emerald-500/8 p-2 min-h-[68px] opacity-85'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">
                            Bullish
                          </span>
                          {bullDom && (
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 uppercase">
                              BUY PLAN
                            </span>
                          )}
                        </div>
                        <div
                          className={`font-mono font-extrabold text-emerald-400 tabular-nums ${
                            bullDom ? 'text-xl' : 'text-sm'
                          }`}
                        >
                          {bullP.toFixed(1)}%
                        </div>
                        <div className="text-[9px] font-mono tp-muted">
                          {sim.bullishCount} wins
                        </div>
                      </div>

                      {/* Red Bearish Box */}
                      <div
                        data-testid="prob-box-bearish"
                        style={{ flex: `${bearFlex} 1 0%` }}
                        className={`rounded-xl border transition-all duration-500 ease-out flex flex-col justify-between ${
                          bearDom
                            ? 'border-rose-400/70 bg-gradient-to-br from-rose-500/22 to-rose-500/8 p-3 min-h-[86px] shadow-md shadow-rose-950/30 ring-1 ring-rose-500/35'
                            : 'border-rose-500/30 bg-rose-500/8 p-2 min-h-[68px] opacity-85'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-mono font-bold text-rose-400 uppercase">
                            Bearish
                          </span>
                          {bearDom && (
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500 text-white uppercase">
                              SELL PLAN
                            </span>
                          )}
                        </div>
                        <div
                          className={`font-mono font-extrabold text-rose-400 tabular-nums ${
                            bearDom ? 'text-xl' : 'text-sm'
                          }`}
                        >
                          {bearP.toFixed(1)}%
                        </div>
                        <div className="text-[9px] font-mono tp-muted">
                          {sim.bearishCount} wins
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 2. Primary Trade Setup Intelligence Hero (Signal, Confidence, R:R, Entry, TP1, TP2, SL, S/R, Indicators) */}
              <div className="rounded-xl border tp-border tp-inset p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${signalBadge(
                        activeAnalysis.signal
                      )}`}
                    >
                      {activeAnalysis.signal === 'LONG' && <TrendingUp className="w-3.5 h-3.5" />}
                      {activeAnalysis.signal === 'SHORT' && <TrendingDown className="w-3.5 h-3.5" />}
                      {activeAnalysis.signal === 'WAIT'
                        ? activeAnalysis.probabilityStatus === 'INSUFFICIENT_DATA'
                          ? 'INSUFFICIENT DATA'
                          : 'NO CLEAR SETUP'
                        : `${activeAnalysis.signal === 'LONG' ? 'BUY' : 'SELL'} · ${activeAnalysis.signal}`}
                    </span>
                    {activeAnalysis.entryType && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/10 text-sky-400">
                        {activeAnalysis.entryType === 'IMMEDIATE' ? 'IMMEDIATE' : 'CONDITIONAL'}
                      </span>
                    )}
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div>
                      <span className="tp-dim">Confidence </span>
                      <strong className="tp-text text-xs">{activeAnalysis.aiConfidenceScore}%</strong>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold tp-text leading-snug">{activeAnalysis.setupType}</span>
                  {activeAnalysis.currentMarketPrice !== undefined && (
                    <span className="font-mono text-[10px] tp-muted shrink-0">
                      Spot <strong className="tp-text">{fmt(activeAnalysis.currentMarketPrice)}</strong>
                    </span>
                  )}
                </div>

                {/* Key Price Levels Grid (Entry, TP1, TP2, Stop Loss, Risk/Reward) */}
                {activeAnalysis.signal !== 'WAIT' && (
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                    <div className="rounded-lg border border-blue-500/35 bg-blue-500/8 p-2 border-l-2 border-l-blue-400">
                      <div className="text-[9px] text-blue-400 uppercase tracking-wider">Entry</div>
                      <div className="font-bold tp-text text-xs tabular-nums">{fmt(activeAnalysis.entryPrice)}</div>
                      {activeAnalysis.entryZone && (
                        <div className="text-[9px] tp-dim truncate">
                          {fmt(activeAnalysis.entryZone.low)}–{fmt(activeAnalysis.entryZone.high)}
                        </div>
                      )}
                    </div>
                    <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 border-l-2 border-l-rose-400">
                      <div className="text-[9px] text-rose-400 uppercase tracking-wider">Stop Loss</div>
                      <div className="font-bold text-rose-300 text-xs tabular-nums">{fmt(activeAnalysis.stopLoss)}</div>
                      <div className="text-[9px] tp-dim">
                        R:R {activeAnalysis.tp1RiskReward || `1:${activeAnalysis.riskRewardRatio?.toFixed(2) ?? '—'}`}
                      </div>
                    </div>
                    <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2 border-l-2 border-l-emerald-400">
                      <div className="text-[9px] text-emerald-400 uppercase tracking-wider">Target 1 (TP1)</div>
                      <div className="font-bold text-emerald-300 text-xs tabular-nums">{fmt(activeAnalysis.target1)}</div>
                      <div className="text-[9px] text-emerald-400/80">
                        {activeAnalysis.tp1RiskReward || `1:${activeAnalysis.riskRewardRatio?.toFixed(2) ?? '—'}`}
                      </div>
                    </div>
                    <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/8 p-2 border-l-2 border-l-emerald-500">
                      <div className="text-[9px] text-emerald-400 uppercase tracking-wider">Target 2 (TP2)</div>
                      <div className="font-bold text-emerald-300 text-xs tabular-nums">{fmt(activeAnalysis.target2)}</div>
                      {activeAnalysis.tp2RiskReward && (
                        <div className="text-[9px] text-emerald-400/80">{activeAnalysis.tp2RiskReward}</div>
                      )}
                    </div>
                  </div>
                )}

                {/* Trend, Support/Resistance & Indicator Summary Matrix */}
                <div className="rounded-lg border tp-border tp-surface p-2.5 space-y-2 text-[10px]">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono">
                    <span className={`px-1.5 py-0.5 rounded border ${biasBadge(activeAnalysis.trendDirection === 'BULLISH' ? 'BULLISH' : activeAnalysis.trendDirection === 'BEARISH' ? 'BEARISH' : 'NEUTRAL')}`}>
                      Trend: {activeAnalysis.trendDirection}
                    </span>
                    {activeAnalysis.adxTrendStrength && (
                      <span className="px-1.5 py-0.5 rounded border tp-border tp-inset tp-muted">
                        ADX{activeAnalysis.summary?.adx14 ? ` ${activeAnalysis.summary.adx14}` : ''} · {activeAnalysis.adxTrendStrength}
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded border tp-border tp-inset tp-muted">
                      {activeAnalysis.marketStructure}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 font-mono">
                    <div className="rounded border border-emerald-500/25 bg-emerald-500/5 px-2 py-1">
                      <span className="text-[9px] text-emerald-400 uppercase block">Support Levels</span>
                      <span className="tp-text truncate block">
                        {activeAnalysis.supportLevels.length > 0
                          ? activeAnalysis.supportLevels.slice(0, 2).map((v) => fmt(v)).join(' · ')
                          : '—'}
                      </span>
                    </div>
                    <div className="rounded border border-rose-500/25 bg-rose-500/5 px-2 py-1">
                      <span className="text-[9px] text-rose-400 uppercase block">Resistance Levels</span>
                      <span className="tp-text truncate block">
                        {activeAnalysis.resistanceLevels.length > 0
                          ? activeAnalysis.resistanceLevels.slice(0, 2).map((v) => fmt(v)).join(' · ')
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-1 border-t tp-border flex items-center justify-between gap-2 font-mono">
                    <span className="tp-dim">Indicators:</span>
                    <span className="tp-text truncate text-right">{activeAnalysis.indicatorConfirmationSummary}</span>
                  </div>
                </div>

                {activeAnalysis.entryCondition && (
                  <div className="text-[10px] font-mono text-sky-400/90 leading-snug">
                    {activeAnalysis.entryCondition}
                  </div>
                )}

                {activeAnalysis.dataQuality.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] text-amber-400 space-y-0.5">
                    <div className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      Setup Guardrails
                    </div>
                    {activeAnalysis.dataQuality.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}

                <p className="text-[11px] tp-muted leading-relaxed">{activeAnalysis.narrative}</p>
              </div>

              {/* 3. Supporting Historical Evidence + View Historical Matches */}
              {activeAnalysis.similarSetupAnalysis && (
                <div className="rounded-xl border tp-border tp-inset p-3 space-y-2.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono uppercase tp-dim">
                      Historical Sample Evidence
                    </span>
                    <button
                      type="button"
                      onClick={() => setMatchesModalOpen(true)}
                      disabled={activeAnalysis.similarSetupAnalysis.matches.length === 0}
                      className="tp-press inline-flex items-center gap-1 px-2 py-1 rounded-md border border-sky-500/40 bg-sky-500/15 text-sky-400 font-medium text-[10px] cursor-pointer disabled:opacity-40"
                    >
                      <History className="w-3 h-3" />
                      View Matches ({activeAnalysis.similarSetupAnalysis.similarSetupsFound})
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                    <div className="rounded border tp-border tp-surface p-2">
                      <span className="tp-dim block">Similar Setups</span>
                      <strong className="tp-text text-xs">
                        {activeAnalysis.similarSetupAnalysis.similarSetupsFound}
                      </strong>
                      {activeAnalysis.similarSetupAnalysis.averageSimilarityScore !== undefined &&
                        activeAnalysis.similarSetupAnalysis.averageSimilarityScore !== null && (
                          <span className="block text-[9px] text-sky-400">
                            Avg Sim {activeAnalysis.similarSetupAnalysis.averageSimilarityScore}%
                          </span>
                        )}
                    </div>
                    <div className="rounded border tp-border tp-surface p-2">
                      <span className="tp-dim block">Valid Historical Trades</span>
                      <strong className="tp-text text-xs">
                        {activeAnalysis.historicalLevelStats?.validTrades ??
                          activeAnalysis.similarSetupAnalysis.validClassifiedOutcomes}
                      </strong>
                    </div>
                    <div className="rounded border tp-border tp-surface p-2">
                      <span className="tp-dim block">Successful / Failed</span>
                      <span className="text-xs font-semibold">
                        <span className="text-emerald-400">
                          {activeAnalysis.historicalLevelStats?.tp1HitCount ??
                            activeAnalysis.similarSetupAnalysis.bullishCount}
                        </span>{' '}
                        /{' '}
                        <span className="text-rose-400">
                          {activeAnalysis.historicalLevelStats?.slHitCount ??
                            activeAnalysis.similarSetupAnalysis.bearishCount}
                        </span>
                      </span>
                    </div>
                    <div className="rounded border tp-border tp-surface p-2">
                      <span className="tp-dim block">Inconclusive (Excl.)</span>
                      <span className="tp-muted text-xs">
                        {activeAnalysis.similarSetupAnalysis.inconclusiveCount ??
                          activeAnalysis.similarSetupAnalysis.ambiguousCount +
                            activeAnalysis.similarSetupAnalysis.unresolvedCount}{' '}
                        <span className="text-[9px] tp-dim">
                          ({activeAnalysis.similarSetupAnalysis.ambiguousCount} amb /{' '}
                          {activeAnalysis.similarSetupAnalysis.unresolvedCount} unres)
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* Clear 3-Way Distinction: Historical Pattern Rate vs Current Direction vs AI Confidence */}
                  <div className="rounded-lg border tp-border tp-surface p-2 space-y-1 text-[10px]">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="tp-dim">A. Historical Pattern Rate:</span>
                      <span className="tp-text">
                        {activeAnalysis.similarSetupAnalysis.insufficientData
                          ? 'Insufficient sample'
                          : `${activeAnalysis.similarSetupAnalysis.bullishPct}% Up / ${activeAnalysis.similarSetupAnalysis.bearishPct}% Down`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="tp-dim">B. Est. Current Direction:</span>
                      <span className="tp-text">
                        {activeAnalysis.signal} ({activeAnalysis.trendDirection})
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="tp-dim">C. AI Conf. & Data Quality:</span>
                      <span className="tp-text">
                        {activeAnalysis.aiConfidenceScore}% · {activeAnalysis.dataQuality.freshnessLabel}
                      </span>
                    </div>
                  </div>

                  {activeAnalysis.similarSetupAnalysis.historicalCalculationNote && (
                    <div className="text-[10px] tp-muted leading-snug bg-sky-500/5 border border-sky-500/20 rounded-lg px-2.5 py-1.5 font-mono">
                      {activeAnalysis.similarSetupAnalysis.historicalCalculationNote}
                    </div>
                  )}

                  {/* Independent TP1, TP2 & Stop Loss Historical Hit Rates + LONG vs SHORT Performance */}
                  {activeAnalysis.similarSetupAnalysis.insufficientData ? (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[10px] text-amber-400 font-medium">
                      Insufficient Historical Data —{' '}
                      {activeAnalysis.similarSetupAnalysis.insufficientReason ||
                        'Minimum non-overlapping historical sample size not reached.'}
                    </div>
                  ) : (
                    <>
                      {activeAnalysis.historicalLevelStats && (
                        <div className="space-y-1.5">
                          <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
                            <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2">
                              <span className="text-emerald-400 block text-[9px]">TP1 Win Rate</span>
                              <strong className="tp-text text-xs">
                                {activeAnalysis.historicalLevelStats.tp1HitRatePct !== null
                                  ? `${activeAnalysis.historicalLevelStats.tp1HitRatePct}%`
                                  : 'N/A'}
                              </strong>
                              <span className="block text-[9px] tp-dim">
                                {activeAnalysis.historicalLevelStats.tp1HitCount}/
                                {activeAnalysis.historicalLevelStats.validTrades} hits
                              </span>
                            </div>
                            <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-2">
                              <span className="text-emerald-300 block text-[9px]">TP2 Win Rate</span>
                              <strong className="tp-text text-xs">
                                {activeAnalysis.historicalLevelStats.tp2HitRatePct !== null
                                  ? `${activeAnalysis.historicalLevelStats.tp2HitRatePct}%`
                                  : 'N/A'}
                              </strong>
                              <span className="block text-[9px] tp-dim">
                                {activeAnalysis.historicalLevelStats.tp2HitCount}/
                                {activeAnalysis.historicalLevelStats.validTrades} hits
                              </span>
                            </div>
                            <div className="rounded border border-rose-500/30 bg-rose-500/10 p-2">
                              <span className="text-rose-400 block text-[9px]">SL Hit Rate</span>
                              <strong className="tp-text text-xs">
                                {activeAnalysis.historicalLevelStats.slHitRatePct !== null
                                  ? `${activeAnalysis.historicalLevelStats.slHitRatePct}%`
                                  : 'N/A'}
                              </strong>
                              <span className="block text-[9px] tp-dim">
                                {activeAnalysis.historicalLevelStats.slHitCount}/
                                {activeAnalysis.historicalLevelStats.validTrades} hits
                              </span>
                            </div>
                          </div>

                          {(activeAnalysis.historicalLevelStats.avgProfitPct !== null ||
                            activeAnalysis.historicalLevelStats.avgLossPct !== null) && (
                            <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
                              <div className="rounded border tp-border tp-surface p-2">
                                <span className="tp-dim block text-[9px]">Avg Profit</span>
                                <strong className="text-emerald-400">
                                  {activeAnalysis.historicalLevelStats.avgProfitPct !== null &&
                                  activeAnalysis.historicalLevelStats.avgProfitPct !== undefined
                                    ? `+${activeAnalysis.historicalLevelStats.avgProfitPct}%`
                                    : 'N/A'}
                                </strong>
                              </div>
                              <div className="rounded border tp-border tp-surface p-2">
                                <span className="tp-dim block text-[9px]">Avg Loss</span>
                                <strong className="text-rose-400">
                                  {activeAnalysis.historicalLevelStats.avgLossPct !== null &&
                                  activeAnalysis.historicalLevelStats.avgLossPct !== undefined
                                    ? `${activeAnalysis.historicalLevelStats.avgLossPct}%`
                                    : 'N/A'}
                                </strong>
                              </div>
                              <div className="rounded border tp-border tp-surface p-2">
                                <span className="tp-dim block text-[9px]">Net Expectancy</span>
                                <strong
                                  className={
                                    (activeAnalysis.historicalLevelStats.expectancyPct ?? 0) >= 0
                                      ? 'text-emerald-400'
                                      : 'text-rose-400'
                                  }
                                >
                                  {activeAnalysis.historicalLevelStats.expectancyPct !== null &&
                                  activeAnalysis.historicalLevelStats.expectancyPct !== undefined
                                    ? `${activeAnalysis.historicalLevelStats.expectancyPct >= 0 ? '+' : ''}${activeAnalysis.historicalLevelStats.expectancyPct}%`
                                    : 'N/A'}
                                </strong>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {activeAnalysis.similarSetupAnalysis.longLevelStats &&
                        activeAnalysis.similarSetupAnalysis.shortLevelStats && (
                          <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                            <div className="rounded border tp-border tp-surface px-2 py-1.5">
                              <span className="text-[9px] text-emerald-400 uppercase block">
                                Historical LONG
                              </span>
                              <span className="tp-text">
                                TP1{' '}
                                {activeAnalysis.similarSetupAnalysis.longLevelStats.tp1HitRatePct !== null
                                  ? `${activeAnalysis.similarSetupAnalysis.longLevelStats.tp1HitRatePct}%`
                                  : 'N/A'}{' '}
                                ({activeAnalysis.similarSetupAnalysis.longLevelStats.tp1HitCount}/
                                {activeAnalysis.similarSetupAnalysis.longLevelStats.validTrades})
                              </span>
                            </div>
                            <div className="rounded border tp-border tp-surface px-2 py-1.5">
                              <span className="text-[9px] text-rose-400 uppercase block">
                                Historical SHORT
                              </span>
                              <span className="tp-text">
                                TP1{' '}
                                {activeAnalysis.similarSetupAnalysis.shortLevelStats.tp1HitRatePct !== null
                                  ? `${activeAnalysis.similarSetupAnalysis.shortLevelStats.tp1HitRatePct}%`
                                  : 'N/A'}{' '}
                                ({activeAnalysis.similarSetupAnalysis.shortLevelStats.tp1HitCount}/
                                {activeAnalysis.similarSetupAnalysis.shortLevelStats.validTrades})
                              </span>
                            </div>
                          </div>
                        )}
                    </>
                  )}

                  <div className="space-y-0.5 text-[10px] tp-muted font-mono border-t tp-border pt-2">
                    <div>
                      Instrument:{' '}
                      <span className="tp-text">
                        {activeAnalysis.symbol} ({activeAnalysis.timeframe})
                      </span>
                      {activeAnalysis.historicalLevelStats && (
                        <>
                          {' '}
                          · Med MFE +{activeAnalysis.historicalLevelStats.medianMfePct}% / MAE -
                          {activeAnalysis.historicalLevelStats.medianMaePct}%
                        </>
                      )}
                    </div>
                    <div>
                      Test Period:{' '}
                      <span className="tp-text">
                        {activeAnalysis.similarSetupAnalysis.dateRange.startIso.slice(0, 10)} →{' '}
                        {activeAnalysis.similarSetupAnalysis.dateRange.endIso.slice(0, 10)}
                      </span>{' '}
                      ({activeAnalysis.similarSetupAnalysis.dateRange.barsScanned} bars · 8 bps slip)
                    </div>
                    <div>
                      Rule: ≥{activeAnalysis.similarSetupAnalysis.similarityThreshold}% match · Horizon{' '}
                      {activeAnalysis.similarSetupAnalysis.evaluationHorizonBars} bars
                      {activeAnalysis.historicalLevelStats?.oosTp1HitRatePct !== null &&
                        activeAnalysis.historicalLevelStats?.oosTp1HitRatePct !== undefined && (
                          <> · OOS TP1 {activeAnalysis.historicalLevelStats.oosTp1HitRatePct}% ({activeAnalysis.historicalLevelStats.oosValidTrades})</>
                        )}
                    </div>
                    <div className="text-[10px] font-sans tp-dim leading-snug pt-0.5">
                      {activeAnalysis.similarSetupAnalysis.methodologySummary}
                    </div>
                  </div>
                </div>
              )}

              {/* 4. Long vs Short Candidate Comparison */}
              <div className="grid grid-cols-2 gap-2">
                {renderSetupCard(
                  activeAnalysis.longSetup,
                  activeAnalysis.strongerSetupSide === 'LONG'
                )}
                {renderSetupCard(
                  activeAnalysis.shortSetup,
                  activeAnalysis.strongerSetupSide === 'SHORT'
                )}
              </div>

              {/* 5. Detected Patterns & Structure */}
              {activeAnalysis.detectedPatterns.length > 0 && (
                <div className="rounded-xl border tp-border tp-inset p-3 space-y-2">
                  <div className="text-[10px] font-mono uppercase tp-dim">
                    Detected Patterns & Structure ({activeAnalysis.detectedPatterns.length})
                  </div>
                  <div className="space-y-1.5">
                    {activeAnalysis.detectedPatterns.map((pat) => (
                      <div
                        key={pat.id}
                        className="rounded-lg border tp-border tp-surface p-2 space-y-1 text-[10px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold tp-text">{pat.name}</span>
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${biasBadge(
                              pat.bias
                            )}`}
                          >
                            {pat.bias}
                          </span>
                        </div>
                        <p className="tp-muted">{pat.explanation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 6. Reasons, Invalidation & News Context */}
              <div className="rounded-xl border tp-border tp-inset p-3 space-y-2 text-[11px]">
                <div>
                  <div className="text-[10px] font-mono uppercase text-emerald-400 mb-0.5">
                    Bullish Reasons
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 tp-muted">
                    {activeAnalysis.bullishReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="text-[10px] font-mono uppercase text-rose-400 mb-0.5">
                    Bearish Reasons
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 tp-muted">
                    {activeAnalysis.bearishReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="text-[10px] font-mono uppercase text-amber-400 mb-0.5">
                    Trade Invalidation
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 tp-muted">
                    {activeAnalysis.invalidationConditions.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-1.5 border-t tp-border space-y-1">
                  <div className="flex items-center gap-1 text-[10px] font-mono uppercase tp-dim">
                    <Newspaper className="w-3 h-3 text-sky-400" />
                    News ({activeAnalysis.newsContext?.sentiment || 'NEUTRAL'})
                  </div>
                  {(activeAnalysis.newsContext?.headlines || []).slice(0, 2).map((h, i) => (
                    <a
                      key={i}
                      href={h.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 text-[10px] text-sky-400 hover:underline"
                    >
                      <span className="line-clamp-1">{h.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ))}
                </div>

                {activeAnalysis.workflowStepsCompleted.length > 0 && (
                  <div className="pt-1.5 border-t tp-border space-y-0.5 text-[10px] tp-dim">
                    <div className="font-mono uppercase flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                      Verified Workflow
                    </div>
                    {activeAnalysis.workflowStepsCompleted.map((s, i) => (
                      <div key={i}>✓ {s}</div>
                    ))}
                  </div>
                )}

                {/* Expandable 10-Section Deep Research Intelligence */}
                {activeAnalysis.researchReport && activeAnalysis.researchReport.length > 0 && (
                  <div className="pt-2 border-t tp-border space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase text-sky-400 font-semibold">
                        Deep Research Report ({activeAnalysis.researchReport.length} Sections)
                      </span>
                      <div className="flex items-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenResearchIds(new Set(activeAnalysis.researchReport!.map((s) => s.id)))
                          }
                          className="text-sky-400 hover:underline cursor-pointer"
                        >
                          Expand All
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpenResearchIds(new Set())}
                          className="tp-muted hover:tp-text cursor-pointer"
                        >
                          Collapse
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {activeAnalysis.researchReport.map((sec) => {
                        const isOpen = openResearchIds.has(sec.id);
                        return (
                          <div
                            key={sec.id}
                            className="rounded-lg border tp-border tp-surface overflow-hidden transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => toggleResearchSection(sec.id)}
                              className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-500/10 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 font-semibold shrink-0">
                                  {sec.order}
                                </span>
                                <span className="text-[11px] font-semibold tp-text truncate">
                                  {sec.title}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                                    sec.tone === 'BULLISH'
                                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                                      : sec.tone === 'BEARISH'
                                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                                        : 'tp-border tp-inset tp-muted'
                                  }`}
                                >
                                  {sec.statusLabel}
                                </span>
                                {isOpen ? (
                                  <ChevronUp className="w-3.5 h-3.5 tp-muted" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 tp-muted" />
                                )}
                              </div>
                            </button>
                            {isOpen && (
                              <div className="px-2.5 pb-2.5 pt-1 border-t tp-border/70 space-y-1.5 text-[10px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                                      sec.dataAvailability === 'LIVE_VERIFIED'
                                        ? 'bg-emerald-500/10 text-emerald-400'
                                        : sec.dataAvailability === 'DELAYED_OR_CACHED'
                                          ? 'bg-amber-500/10 text-amber-400'
                                          : 'bg-slate-500/15 tp-dim'
                                    }`}
                                  >
                                    {sec.dataAvailability === 'LIVE_VERIFIED'
                                      ? 'LIVE DATA'
                                      : sec.dataAvailability === 'DELAYED_OR_CACHED'
                                        ? 'DELAYED / CACHED'
                                        : 'UNAVAILABLE'}
                                  </span>
                                </div>
                                <p className="tp-muted leading-relaxed">{sec.summary}</p>
                                {sec.highlights.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {sec.highlights.map((hl, i) => (
                                      <span
                                        key={i}
                                        className="font-mono text-[9px] px-1.5 py-0.5 rounded border tp-border tp-inset tp-text"
                                      >
                                        {hl}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {sec.evidence.length > 0 && (
                                  <ul className="list-disc pl-3.5 space-y-0.5 tp-dim">
                                    {sec.evidence.map((ev, i) => (
                                      <li key={i}>{ev}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-1.5 border-t tp-border text-[10px] font-mono tp-dim flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                    <span className="truncate">
                      Updated: {formatIst(activeAnalysis.generatedAt || activeAnalysis.marketDataTimestamp)} ({activeAnalysis.dataQuality.freshnessLabel})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onRunAnalysis}
                    disabled={loading}
                    className="tp-press inline-flex items-center gap-1 text-sky-400 hover:underline cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Historical Matches Modal */}
      {matchesModalOpen && activeAnalysis?.similarSetupAnalysis && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="tp-animate-scale-in w-full max-w-3xl max-h-[85vh] rounded-2xl border tp-border tp-surface flex flex-col shadow-2xl">
            <div className="p-4 border-b tp-border flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold tp-text">
                  Historical Similar Setup Matches — {activeAnalysis.symbol} ({activeAnalysis.timeframe})
                </h3>
                <p className="text-[11px] tp-muted mt-0.5">
                  Fingerprint: {activeAnalysis.similarSetupAnalysis.currentFingerprintSummary} · Rule:{' '}
                  {activeAnalysis.similarSetupAnalysis.thresholdRuleLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMatchesModalOpen(false)}
                className="p-1.5 rounded-lg border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b tp-border text-left tp-muted text-[11px]">
                    <th className="py-2 pr-2">Date / Time (IST)</th>
                    <th className="py-2 pr-2">Pattern</th>
                    <th className="py-2 pr-2">Sim</th>
                    <th className="py-2 pr-2">Entry</th>
                    <th className="py-2 pr-2">MFE</th>
                    <th className="py-2 pr-2">MAE</th>
                    <th className="py-2 pr-2">Sim TP/SL</th>
                    <th className="py-2 pr-2">Outcome</th>
                    {onLocateTimestamp && <th className="py-2">Chart</th>}
                  </tr>
                </thead>
                <tbody>
                  {activeAnalysis.similarSetupAnalysis.matches.map((m) => (
                    <tr key={m.id} className="border-b tp-border/60 font-mono text-[11px]">
                      <td className="py-2 pr-2 font-sans tp-text">{formatIst(m.entryTimeIso)}</td>
                      <td className="py-2 pr-2 font-sans text-[10px] tp-muted">{m.patternTag || '—'}</td>
                      <td className="py-2 pr-2 text-sky-400">{m.similarityScore}%</td>
                      <td className="py-2 pr-2 tp-text">{fmt(m.entryPrice)}</td>
                      <td className="py-2 pr-2 text-emerald-400">+{m.maxFavorableMovePct.toFixed(2)}%</td>
                      <td className="py-2 pr-2 text-rose-400">{m.maxAdverseMovePct.toFixed(2)}%</td>
                      <td className="py-2 pr-2 text-[10px]">
                        {m.tp2Hit ? (
                          <span className="text-emerald-400 font-semibold">TP2 ({m.barsToTp2}b)</span>
                        ) : m.tp1Hit ? (
                          <span className="text-emerald-400">TP1 ({m.barsToTp1}b)</span>
                        ) : m.slHit ? (
                          <span className="text-rose-400">SL ({m.barsToSl}b)</span>
                        ) : (
                          <span className="tp-dim">{m.simulatedFirstHit || '—'}</span>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border uppercase ${outcomeBadge(
                            m.outcome
                          )}`}
                        >
                          {m.outcome}
                        </span>
                      </td>
                      {onLocateTimestamp && (
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => {
                              onLocateTimestamp(m.entryTime);
                              setMatchesModalOpen(false);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border tp-border tp-inset text-[10px] text-sky-400 hover:border-sky-400 cursor-pointer"
                          >
                            <Compass className="w-3 h-3" />
                            Locate
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
