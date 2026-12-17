export type IndicatorCategory = 'TREND' | 'MOMENTUM' | 'VOLATILITY' | 'VOLUME';

export type IndicatorKind =
  | 'EMA'
  | 'DEMA'
  | 'SMA'
  | 'WMA'
  | 'VWAP'
  | 'SUPERTREND'
  | 'ICHIMOKU'
  | 'PARABOLIC_SAR'
  | 'RSI'
  | 'MACD'
  | 'STOCHASTIC'
  | 'ADX'
  | 'CCI'
  | 'ROC'
  | 'BOLLINGER'
  | 'ATR'
  | 'KELTNER'
  | 'DONCHIAN'
  | 'VOLUME'
  | 'OBV'
  | 'VOLUME_PROFILE';

export type IndicatorSource = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3';
export type IndicatorLineStyle = 'solid' | 'dashed' | 'dotted';

export interface IndicatorConfig {
  id: string;
  kind: IndicatorKind;
  label: string;
  category: IndicatorCategory;
  placement: 'OVERLAY' | 'PANE';
  visible: boolean;
  color: string;
  secondaryColor?: string;
  tertiaryColor?: string;
  lineWidth: number; // 1 - 5
  lineStyle?: IndicatorLineStyle;
  opacity?: number; // 0.1 - 1
  source?: IndicatorSource;
  precision?: number; // 0 - 6
  fillVisible?: boolean;
  params: Record<string, number>;
}

export interface IndicatorPreset {
  id: string;
  name: string;
  configs: IndicatorConfig[];
  createdAt: string;
}

export interface IndicatorCatalogEntry {
  kind: IndicatorKind;
  name: string;
  category: IndicatorCategory;
  placement: 'OVERLAY' | 'PANE';
  description: string;
  defaultColor: string;
  secondaryColor?: string;
  tertiaryColor?: string;
  defaultLineStyle?: IndicatorLineStyle;
  defaultFillVisible?: boolean;
  defaultParams: Record<string, number>;
  paramLabels: Record<string, { label: string; min: number; max: number; step?: number }>;
  supportsSource?: boolean;
  supportsPrecision?: boolean;
  supportsFill?: boolean;
  supportsLineStyle?: boolean;
  supportsThickness?: boolean;
  canMovePane?: boolean;
  secondaryColorLabel?: string;
  tertiaryColorLabel?: string;
  primaryColorLabel?: string;
  quickPeriods?: number[];
}

export const INDICATOR_CATALOG: IndicatorCatalogEntry[] = [
  // TREND
  {
    kind: 'EMA',
    name: 'EMA (Exponential Moving Average)',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Presets: 9, 20, 50, 100, 200 or any custom period.',
    defaultColor: '#38BDF8',
    defaultParams: { period: 20 },
    paramLabels: { period: { label: 'Period', min: 2, max: 500 } },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    canMovePane: true,
    primaryColorLabel: 'Line Color',
    quickPeriods: [9, 20, 50, 100, 200],
  },
  {
    kind: 'DEMA',
    name: 'DEMA (Double Exponential MA)',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Double EMA reducing lag on rapid trend shifts: 2·EMA - EMA(EMA).',
    defaultColor: '#22D3EE',
    defaultParams: { period: 20 },
    paramLabels: { period: { label: 'Period', min: 2, max: 500 } },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    canMovePane: true,
    primaryColorLabel: 'Line Color',
    quickPeriods: [9, 20, 50, 100, 200],
  },
  {
    kind: 'SMA',
    name: 'SMA (Simple Moving Average)',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Equal-weighted moving average over N bars.',
    defaultColor: '#A855F7',
    defaultParams: { period: 50 },
    paramLabels: { period: { label: 'Period', min: 2, max: 500 } },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    canMovePane: true,
    primaryColorLabel: 'Line Color',
    quickPeriods: [9, 20, 50, 100, 200],
  },
  {
    kind: 'WMA',
    name: 'WMA (Weighted Moving Average)',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Linearly weighted moving average giving recent bars higher weight.',
    defaultColor: '#14B8A6',
    defaultParams: { period: 20 },
    paramLabels: { period: { label: 'Period', min: 2, max: 500 } },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    canMovePane: true,
    primaryColorLabel: 'Line Color',
    quickPeriods: [9, 20, 50, 100, 200],
  },
  {
    kind: 'VWAP',
    name: 'VWAP (Volume Weighted Avg Price)',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Cumulative typical-price weighted by real volume.',
    defaultColor: '#EC4899',
    defaultParams: {},
    paramLabels: {},
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    canMovePane: true,
    primaryColorLabel: 'Line Color',
  },
  {
    kind: 'SUPERTREND',
    name: 'Supertrend',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'ATR-adaptive trailing trend band.',
    defaultColor: '#10B981',
    secondaryColor: '#EF4444',
    defaultParams: { period: 10, multiplier: 3 },
    paramLabels: {
      period: { label: 'ATR Period', min: 2, max: 100 },
      multiplier: { label: 'Multiplier', min: 0.5, max: 10, step: 0.5 },
    },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Bullish Color',
    secondaryColorLabel: 'Bearish Color',
  },
  {
    kind: 'ICHIMOKU',
    name: 'Ichimoku Cloud',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Tenkan-sen, Kijun-sen, and Senkou Span A/B equilibrium cloud.',
    defaultColor: '#38BDF8',
    secondaryColor: '#F59E0B',
    defaultFillVisible: true,
    defaultParams: { tenkan: 9, kijun: 26, senkouB: 52 },
    paramLabels: {
      tenkan: { label: 'Tenkan Period', min: 2, max: 100 },
      kijun: { label: 'Kijun Period', min: 5, max: 200 },
      senkouB: { label: 'Senkou B Period', min: 10, max: 300 },
    },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    supportsFill: true,
    primaryColorLabel: 'Tenkan Color',
    secondaryColorLabel: 'Kijun Color',
  },
  {
    kind: 'PARABOLIC_SAR',
    name: 'Parabolic SAR',
    category: 'TREND',
    placement: 'OVERLAY',
    description: 'Wilder stop-and-reverse trailing dots across trend swings.',
    defaultColor: '#F59E0B',
    secondaryColor: '#38BDF8',
    defaultParams: { step: 0.02, maxStep: 0.2 },
    paramLabels: {
      step: { label: 'AF Step', min: 0.005, max: 0.2, step: 0.005 },
      maxStep: { label: 'AF Max', min: 0.05, max: 0.6, step: 0.05 },
    },
    supportsPrecision: true,
    supportsLineStyle: false,
    supportsThickness: true,
    primaryColorLabel: 'Bull SAR Color',
    secondaryColorLabel: 'Bear SAR Color',
  },

  // MOMENTUM
  {
    kind: 'RSI',
    name: 'RSI (Relative Strength Index)',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: 'Wilder momentum oscillator (0–100) with OB/OS zones.',
    defaultColor: '#38BDF8',
    defaultFillVisible: true,
    defaultParams: { period: 14, overbought: 70, oversold: 30 },
    paramLabels: {
      period: { label: 'Period', min: 2, max: 100 },
      overbought: { label: 'Overbought', min: 55, max: 95 },
      oversold: { label: 'Oversold', min: 5, max: 45 },
    },
    supportsSource: true,
    supportsPrecision: true,
    supportsFill: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Line Color',
  },
  {
    kind: 'MACD',
    name: 'MACD (12, 26, 9)',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: 'Moving Average Convergence Divergence + Signal + Histogram.',
    defaultColor: '#38BDF8',
    secondaryColor: '#F59E0B',
    tertiaryColor: '#10B981',
    defaultParams: { fast: 12, slow: 26, signal: 9 },
    paramLabels: {
      fast: { label: 'Fast Length', min: 2, max: 100 },
      slow: { label: 'Slow Length', min: 5, max: 200 },
      signal: { label: 'Signal Length', min: 2, max: 50 },
    },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'MACD Line',
    secondaryColorLabel: 'Signal Line',
    tertiaryColorLabel: 'Histogram (+)',
  },
  {
    kind: 'STOCHASTIC',
    name: 'Stochastic Oscillator',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: '%K and %D momentum lines (0–100).',
    defaultColor: '#10B981',
    secondaryColor: '#F59E0B',
    defaultFillVisible: true,
    defaultParams: { kPeriod: 14, dPeriod: 3, smooth: 3 },
    paramLabels: {
      kPeriod: { label: '%K Length', min: 2, max: 100 },
      dPeriod: { label: '%D Smoothing', min: 1, max: 30 },
      smooth: { label: '%K Smoothing', min: 1, max: 30 },
    },
    supportsPrecision: true,
    supportsFill: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: '%K Color',
    secondaryColorLabel: '%D Color',
  },
  {
    kind: 'ADX',
    name: 'ADX (Average Directional Index)',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: 'Trend strength (ADX) with +DI and -DI directional lines.',
    defaultColor: '#F59E0B',
    secondaryColor: '#10B981',
    tertiaryColor: '#EF4444',
    defaultParams: { period: 14 },
    paramLabels: { period: { label: 'Period', min: 2, max: 100 } },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'ADX Color',
    secondaryColorLabel: '+DI Color',
    tertiaryColorLabel: '-DI Color',
  },
  {
    kind: 'CCI',
    name: 'CCI (Commodity Channel Index)',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: 'Mean deviation oscillator around typical price.',
    defaultColor: '#A855F7',
    defaultFillVisible: true,
    defaultParams: { period: 20 },
    paramLabels: { period: { label: 'Period', min: 2, max: 100 } },
    supportsPrecision: true,
    supportsFill: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Line Color',
  },
  {
    kind: 'ROC',
    name: 'ROC (Rate of Change)',
    category: 'MOMENTUM',
    placement: 'PANE',
    description: 'Percentage momentum rate of change over N periods.',
    defaultColor: '#EC4899',
    defaultParams: { period: 12 },
    paramLabels: { period: { label: 'Period', min: 1, max: 200 } },
    supportsSource: true,
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Line Color',
  },

  // VOLATILITY
  {
    kind: 'BOLLINGER',
    name: 'Bollinger Bands',
    category: 'VOLATILITY',
    placement: 'OVERLAY',
    description: 'SMA basis with upper and lower standard-deviation envelopes.',
    defaultColor: '#38BDF8',
    secondaryColor: '#94A3B8',
    tertiaryColor: '#38BDF8',
    defaultFillVisible: true,
    defaultParams: { period: 20, stdDev: 2 },
    paramLabels: {
      period: { label: 'Length', min: 5, max: 200 },
      stdDev: { label: 'Std Dev', min: 0.5, max: 5, step: 0.5 },
    },
    supportsSource: true,
    supportsPrecision: true,
    supportsFill: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Upper Band',
    secondaryColorLabel: 'Middle Band',
    tertiaryColorLabel: 'Lower Band',
  },
  {
    kind: 'ATR',
    name: 'ATR (Average True Range)',
    category: 'VOLATILITY',
    placement: 'PANE',
    description: 'Wilder true-range volatility measure.',
    defaultColor: '#F59E0B',
    defaultParams: { period: 14 },
    paramLabels: { period: { label: 'Period', min: 2, max: 100 } },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Line Color',
  },
  {
    kind: 'KELTNER',
    name: 'Keltner Channels',
    category: 'VOLATILITY',
    placement: 'OVERLAY',
    description: 'EMA basis with ATR-derived upper/lower volatility channels.',
    defaultColor: '#14B8A6',
    secondaryColor: '#94A3B8',
    tertiaryColor: '#14B8A6',
    defaultParams: { emaPeriod: 20, atrPeriod: 10, multiplier: 2 },
    paramLabels: {
      emaPeriod: { label: 'EMA Period', min: 5, max: 200 },
      atrPeriod: { label: 'ATR Period', min: 2, max: 100 },
      multiplier: { label: 'ATR Multiplier', min: 0.5, max: 6, step: 0.5 },
    },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Upper Band',
    secondaryColorLabel: 'Middle EMA',
    tertiaryColorLabel: 'Lower Band',
  },
  {
    kind: 'DONCHIAN',
    name: 'Donchian Channels',
    category: 'VOLATILITY',
    placement: 'OVERLAY',
    description: 'Highest high and lowest low N-period breakout channels.',
    defaultColor: '#A855F7',
    secondaryColor: '#94A3B8',
    tertiaryColor: '#A855F7',
    defaultParams: { period: 20 },
    paramLabels: {
      period: { label: 'Length', min: 2, max: 250 },
    },
    supportsPrecision: true,
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Upper Channel',
    secondaryColorLabel: 'Middle Line',
    tertiaryColorLabel: 'Lower Channel',
  },

  // VOLUME
  {
    kind: 'VOLUME',
    name: 'Volume Bars',
    category: 'VOLUME',
    placement: 'OVERLAY',
    description: 'Optional real bar trading volume histogram.',
    defaultColor: '#10B981',
    secondaryColor: '#EF4444',
    defaultParams: {},
    paramLabels: {},
    canMovePane: true,
    primaryColorLabel: 'Up Volume',
    secondaryColorLabel: 'Down Volume',
  },
  {
    kind: 'OBV',
    name: 'OBV (On-Balance Volume)',
    category: 'VOLUME',
    placement: 'PANE',
    description: 'Cumulative volume flow (requires real volume data).',
    defaultColor: '#38BDF8',
    defaultParams: {},
    paramLabels: {},
    supportsLineStyle: true,
    supportsThickness: true,
    primaryColorLabel: 'Line Color',
  },
  {
    kind: 'VOLUME_PROFILE',
    name: 'Volume Profile (Histogram)',
    category: 'VOLUME',
    placement: 'OVERLAY',
    description: 'Price-bucketed volume distribution + POC (only when real volume exists).',
    defaultColor: '#38BDF8',
    secondaryColor: '#F59E0B',
    defaultParams: { bins: 24 },
    paramLabels: { bins: { label: 'Price Bins', min: 8, max: 60 } },
    primaryColorLabel: 'Histogram Color',
    secondaryColorLabel: 'POC Color',
  },
];

// Step 1: Chart opens completely clean without auto-applied indicators
export const DEFAULT_INDICATOR_CONFIGS: IndicatorConfig[] = [];

export function formatIndicatorLabel(kind: IndicatorKind, params: Record<string, number>): string {
  switch (kind) {
    case 'EMA':
      return `EMA ${params.period ?? 20}`;
    case 'DEMA':
      return `DEMA ${params.period ?? 20}`;
    case 'SMA':
      return `SMA ${params.period ?? 50}`;
    case 'WMA':
      return `WMA ${params.period ?? 20}`;
    case 'VWAP':
      return 'VWAP';
    case 'SUPERTREND':
      return `Supertrend (${params.period ?? 10}, ${params.multiplier ?? 3})`;
    case 'ICHIMOKU':
      return `Ichimoku (${params.tenkan ?? 9},${params.kijun ?? 26},${params.senkouB ?? 52})`;
    case 'PARABOLIC_SAR':
      return `PSAR (${params.step ?? 0.02}, ${params.maxStep ?? 0.2})`;
    case 'RSI':
      return `RSI (${params.period ?? 14})`;
    case 'MACD':
      return `MACD (${params.fast ?? 12},${params.slow ?? 26},${params.signal ?? 9})`;
    case 'STOCHASTIC':
      return `Stoch (${params.kPeriod ?? 14},${params.dPeriod ?? 3},${params.smooth ?? 3})`;
    case 'ADX':
      return `ADX (${params.period ?? 14})`;
    case 'CCI':
      return `CCI (${params.period ?? 20})`;
    case 'ROC':
      return `ROC (${params.period ?? 12})`;
    case 'BOLLINGER':
      return `BB (${params.period ?? 20}, ${params.stdDev ?? 2})`;
    case 'ATR':
      return `ATR (${params.period ?? 14})`;
    case 'KELTNER':
      return `Keltner (${params.emaPeriod ?? 20},${params.atrPeriod ?? 10},${params.multiplier ?? 2})`;
    case 'DONCHIAN':
      return `Donchian (${params.period ?? 20})`;
    case 'VOLUME':
      return 'Volume';
    case 'OBV':
      return 'OBV';
    case 'VOLUME_PROFILE':
      return `Vol Profile (${params.bins ?? 24})`;
  }
}

export function createIndicatorFromCatalog(
  entry: IndicatorCatalogEntry,
  customParams?: Record<string, number>,
  colorOverride?: string,
  lineWidth = 2
): IndicatorConfig {
  const params = { ...entry.defaultParams, ...(customParams || {}) };
  return {
    id: `${entry.kind.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: entry.kind,
    label: formatIndicatorLabel(entry.kind, params),
    category: entry.category,
    placement: entry.placement,
    visible: true,
    color: colorOverride || entry.defaultColor,
    secondaryColor: entry.secondaryColor,
    tertiaryColor: entry.tertiaryColor,
    lineWidth,
    lineStyle: entry.defaultLineStyle || 'solid',
    opacity: 1,
    source: entry.supportsSource ? 'close' : undefined,
    fillVisible: entry.supportsFill ? (entry.defaultFillVisible ?? true) : undefined,
    params,
  };
}

export function applyColorOpacity(color: string, opacity = 1): string {
  const alpha = Math.max(0.05, Math.min(1, opacity));
  if (alpha >= 0.99) return color;
  const clean = color.replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  }
  return color;
}
