import type { AiAnalysisResult } from '../types';

export interface ValidatedAiTradeGeometry {
  valid: true;
  direction: 'LONG' | 'SHORT';
  entry: number;
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number | null;
  risk: number;
  reward: number;
  riskRewardRatio: number;
  riskRewardLabel: string;
  riskBox: { topPrice: number; bottomPrice: number };
  rewardBox: { topPrice: number; bottomPrice: number };
  tp2ExtensionBox: { topPrice: number; bottomPrice: number };
}

export interface InvalidAiTradeGeometry {
  valid: false;
  reason: string;
}

export type AiTradeGeometryResult = ValidatedAiTradeGeometry | InvalidAiTradeGeometry;

function isFinitePositive(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

/**
 * Validates AI trade response fields and strictly enforces LONG / SHORT level ordering
 * plus minimum 1:2 Risk-to-Reward prior to drawing boxes or horizontal lines.
 */
export function validateAiTradeGeometry(
  analysis: AiAnalysisResult | null | undefined
): AiTradeGeometryResult {
  if (!analysis) {
    return { valid: false, reason: 'No AI analysis payload provided.' };
  }

  const direction = analysis.direction ?? analysis.signal;
  if (direction !== 'LONG' && direction !== 'SHORT') {
    return { valid: false, reason: 'AI setup direction is WAIT / NO TRADE.' };
  }

  const entry = analysis.entry ?? analysis.entryPrice;
  const stopLoss = analysis.stopLoss;
  const target1 = analysis.target1;
  const target2 = analysis.target2;
  const target3 = isFinitePositive(analysis.target3) ? analysis.target3 : null;

  if (
    !isFinitePositive(entry) ||
    !isFinitePositive(stopLoss) ||
    !isFinitePositive(target1) ||
    !isFinitePositive(target2)
  ) {
    return {
      valid: false,
      reason: 'Missing or non-positive Entry, Stop Loss, TP1, or TP2 price.',
    };
  }

  if (direction === 'LONG') {
    if (!(stopLoss < entry && target1 > entry && target2 > target1)) {
      return {
        valid: false,
        reason: `Invalid LONG ordering (got SL=${stopLoss}, Entry=${entry}, TP1=${target1}, TP2=${target2}; requires SL < Entry < TP1 < TP2).`,
      };
    }

    const risk = entry - stopLoss;
    const reward = target1 - entry;
    const ratio = risk > 0 ? reward / risk : 0;
    if (ratio < 2 - 1e-4) {
      return {
        valid: false,
        reason: `LONG Risk:Reward (${ratio.toFixed(2)}) is below minimum 1:2 requirement.`,
      };
    }

    const roundedRatio = Number(ratio.toFixed(2));
    return {
      valid: true,
      direction: 'LONG',
      entry,
      stopLoss,
      target1,
      target2,
      target3,
      risk,
      reward,
      riskRewardRatio: roundedRatio,
      riskRewardLabel: analysis.riskReward || `1:${Number.isInteger(roundedRatio) ? roundedRatio : roundedRatio}`,
      riskBox: { topPrice: entry, bottomPrice: stopLoss },
      rewardBox: { topPrice: target1, bottomPrice: entry },
      tp2ExtensionBox: { topPrice: target2, bottomPrice: target1 },
    };
  }

  // SHORT validation
  if (!(stopLoss > entry && target1 < entry && target2 < target1)) {
    return {
      valid: false,
      reason: `Invalid SHORT ordering (got SL=${stopLoss}, Entry=${entry}, TP1=${target1}, TP2=${target2}; requires SL > Entry > TP1 > TP2).`,
    };
  }

  const risk = stopLoss - entry;
  const reward = entry - target1;
  const ratio = risk > 0 ? reward / risk : 0;
  if (ratio < 2 - 1e-4) {
    return {
      valid: false,
      reason: `SHORT Risk:Reward (${ratio.toFixed(2)}) is below minimum 1:2 requirement.`,
    };
  }

  const roundedRatio = Number(ratio.toFixed(2));
  return {
    valid: true,
    direction: 'SHORT',
    entry,
    stopLoss,
    target1,
    target2,
    target3,
    risk,
    reward,
    riskRewardRatio: roundedRatio,
    riskRewardLabel: analysis.riskReward || `1:${Number.isInteger(roundedRatio) ? roundedRatio : roundedRatio}`,
    riskBox: { topPrice: stopLoss, bottomPrice: entry },
    rewardBox: { topPrice: entry, bottomPrice: target1 },
    tp2ExtensionBox: { topPrice: target1, bottomPrice: target2 },
  };
}
