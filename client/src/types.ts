export type MarketCategory = 'CRYPTO' | 'NSE_STOCK' | 'BSE_STOCK' | 'INDIA_INDEX';
export type Timeframe = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '2h' | '4h';
export type HistoricalRangePreset =
  | '1D'
  | '1W'
  | '1M'
  | '3M'
  | '6M'
  | '1Y'
  | '2Y'
  | '3Y'
  | '5Y'
  | 'ALL';
export type FeedStatus = 'LIVE' | 'UNCONFIGURED_LICENSED_FEED' | 'UPSTREAM_UNAVAILABLE';

export interface MarketInstrument {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  exchange: 'DELTA' | 'BINANCE' | 'NSE' | 'BSE';
  baseAsset: string;
  quoteCurrency: 'USD' | 'INR';
  deltaSymbol?: string;
  tickSize?: number;
  sector?: string;
}

export interface QuoteSnapshot {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  exchange: string;
  currency: 'USD' | 'INR';
  status: FeedStatus;
  price: number | null;
  inrPrice: number | null;
  open: number | null;
  high24h: number | null;
  low24h: number | null;
  prevClose: number | null;
  change: number | null;
  changePercent: number | null;
  volume24h: number | null;
  source: string;
  licenseScope: string;
  attribution: string;
  supportedTimeframes?: Timeframe[];
  marketSession?: { isOpen: boolean; label: string };
  timestamp: string;
  message?: string;
}

export interface OhlcvBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlesResponse {
  symbol: string;
  timeframe: Timeframe;
  currency: 'USD' | 'INR';
  status: FeedStatus;
  bars: OhlcvBar[];
  tickSize?: number;
  source: string;
  licenseScope: string;
  attribution: string;
  supportedTimeframes: Timeframe[];
  marketSession: { isOpen: boolean; label: string };
  lastUpdated: string;
  message?: string;
  historicalCoverage?: {
    requestedRange?: HistoricalRangePreset;
    requestedStartSec?: number;
    earliestTimestamp: number | null;
    latestTimestamp: number | null;
    barsCount: number;
    hasMoreHistory: boolean;
    partialCoverage?: boolean;
    batchesFetched?: number;
    fromCacheCount?: number;
    gapCount?: number;
    advisory?: string;
    coverageNote: string;
  };
}

export interface IndicatorSummary {
  latestClose: number;
  ema9: number | null;
  ema20?: number | null;
  ema21: number | null;
  ema50?: number | null;
  ema100?: number | null;
  ema200?: number | null;
  dema20?: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  adx14?: number | null;
  plusDi14?: number | null;
  minusDi14?: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bollingerUpper: number | null;
  bollingerMiddle: number | null;
  bollingerLower: number | null;
  atr14: number | null;
  vwap: number | null;
  supportLevels: number[];
  resistanceLevels: number[];
}

export interface IndicatorBundle {
  series: {
    time: number[];
    ema9: Array<number | null>;
    ema21: Array<number | null>;
    sma50: Array<number | null>;
    sma200: Array<number | null>;
    rsi14: Array<number | null>;
    macd: Array<number | null>;
    macdSignal: Array<number | null>;
    macdHistogram: Array<number | null>;
    bbUpper: Array<number | null>;
    bbMiddle: Array<number | null>;
    bbLower: Array<number | null>;
    vwap: Array<number | null>;
  };
  summary: IndicatorSummary;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  status: FeedStatus;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  source: string;
  timestamp: string;
  message?: string;
}

export interface DetectedMarketPattern {
  id: string;
  name: string;
  category: 'CANDLESTICK' | 'CHART' | 'STRUCTURE';
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  timeframe: Timeframe;
  confidence: number;
  explanation: string;
  confirmationCondition: string;
  invalidationCondition: string;
  markers: Array<{
    time: number;
    price: number;
    label: string;
    endTime?: number;
    endPrice?: number;
    zoneLow?: number;
    zoneHigh?: number;
  }>;
}

export interface DirectionalHistoricalStats {
  direction: 'LONG' | 'SHORT';
  symbol: string;
  timeframe: Timeframe;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  profitFactor: number | null;
  insufficientData: boolean;
  insufficientReason: string | null;
  testPeriod: {
    startIso: string;
    endIso: string;
    outOfSampleStartIso: string;
    barsTested: number;
  };
  costsAppliedBps: number;
  methodologyLabel: string;
}

export interface DirectionalSetupEvaluation {
  direction: 'LONG' | 'SHORT';
  suitable: boolean;
  unsuitableReason: string | null;
  aiConfidence: number;
  trendCondition: string;
  indicatorConfirmation: string;
  setupQuality: 'STRONG' | 'MODERATE' | 'WEAK' | 'UNSUITABLE';
  entryPrice: number | null;
  entryZone: { low: number; high: number } | null;
  stopLoss: number | null;
  target1: number | null;
  target2: number | null;
  target3: number | null;
  riskAmount: number | null;
  rewardAmount: number | null;
  riskRewardRatio: number | null;
  historicalStats: DirectionalHistoricalStats;
}

export type HistoricalMatchOutcome = 'BULLISH' | 'BEARISH' | 'AMBIGUOUS' | 'UNRESOLVED';

export interface HistoricalMatchRecord {
  id: string;
  barIndex: number;
  entryTime: number;
  entryTimeIso: string;
  resolutionTimeIso: string | null;
  entryPrice: number;
  upThresholdPrice: number;
  downThresholdPrice: number;
  similarityScore: number;
  maxFavorableMovePct: number;
  maxAdverseMovePct: number;
  outcome: HistoricalMatchOutcome;
  barsToResolution: number;
  patternTag?: string;
  setupRegime?: string;
  simulatedFirstHit?: 'TP1' | 'SL' | 'AMBIGUOUS' | 'UNRESOLVED';
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  slHit?: boolean;
  barsToTp1?: number | null;
  barsToTp2?: number | null;
  barsToSl?: number | null;
}

export interface DirectionalHistoricalLevelStats {
  direction: 'LONG' | 'SHORT';
  validTrades: number;
  tp1HitCount: number;
  tp2HitCount: number;
  slHitCount: number;
  ambiguousCount: number;
  unresolvedCount: number;
  tp1HitRatePct: number | null;
  tp2HitRatePct: number | null;
  slHitRatePct: number | null;
  avgProfitPct?: number | null;
  avgLossPct?: number | null;
  expectancyPct?: number | null;
  medianMfeAtr: number;
  medianMaeAtr: number;
  medianMfePct: number;
  medianMaePct: number;
  recommendedSlAtr: number;
  recommendedTp1Atr: number;
  recommendedTp2Atr: number;
  oosValidTrades: number;
  oosTp1HitRatePct: number | null;
  costAppliedBps: number;
}

export interface HistoricalSimilarSetupAnalysis {
  symbol: string;
  timeframe: Timeframe;
  similarityThreshold: number;
  evaluationHorizonBars: number;
  minimumSampleSize: number;
  similarSetupsFound: number;
  validClassifiedOutcomes: number;
  bullishCount: number;
  bearishCount: number;
  ambiguousCount: number;
  unresolvedCount: number;
  bullishPct: number | null;
  bearishPct: number | null;
  insufficientData: boolean;
  insufficientReason: string | null;
  averageSimilarityScore?: number | null;
  detectedCurrentRegime?: string;
  detectedCurrentBos?: string;
  detectedCurrentSweep?: string;
  currentPatternTag?: string;
  lookbackDaysScanned?: number;
  strategyVersion?: string;
  cacheHit?: boolean;
  inconclusiveCount?: number;
  historicalCalculationNote?: string;
  longLevelStats?: DirectionalHistoricalLevelStats;
  shortLevelStats?: DirectionalHistoricalLevelStats;
  dateRange: {
    startIso: string;
    endIso: string;
    barsScanned: number;
  };
  methodologySummary: string;
  thresholdRuleLabel: string;
  currentFingerprintSummary: string;
  matches: HistoricalMatchRecord[];
}

export interface DeepResearchSection {
  id: string;
  order: number;
  title: string;
  summary: string;
  statusLabel: string;
  tone: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'INFO';
  dataAvailability: 'LIVE_VERIFIED' | 'DELAYED_OR_CACHED' | 'UNAVAILABLE';
  highlights: string[];
  evidence: string[];
}

export interface AiAnalysisResult {
  symbol: string;
  timeframe: Timeframe;
  mode: 'QUANTITATIVE_ENGINE' | 'GEMINI_LLM_ENHANCED';
  signal: 'LONG' | 'SHORT' | 'WAIT';
  direction?: 'LONG' | 'SHORT' | 'WAIT';
  probabilityStatus?: 'BULLISH_DOMINANT' | 'BEARISH_DOMINANT' | 'NO_CLEAR_SETUP' | 'INSUFFICIENT_DATA';
  entryTime?: number;
  currentMarketPrice?: number;
  entryType?: 'IMMEDIATE' | 'CONDITIONAL_CONFIRMATION' | null;
  entryCondition?: string | null;
  setupType: string;
  trendDirection: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  entry?: number | null;
  entryPrice: number | null;
  entryZone: { low: number; high: number } | null;
  stopLoss: number | null;
  target1: number | null;
  target2: number | null;
  target3: number | null;
  riskAmount: number | null;
  rewardAmount: number | null;
  riskReward?: string | null;
  riskRewardRatio: number | null;
  tp1RiskReward?: string | null;
  tp1RiskRewardRatio?: number | null;
  tp2RiskReward?: string | null;
  tp2RiskRewardRatio?: number | null;
  historicalLevelStats?: DirectionalHistoricalLevelStats | null;
  aiConfidenceScore: number;
  volatilityRegime: 'LOW' | 'NORMAL' | 'ELEVATED';
  marketSentiment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  adxTrendStrength?: 'STRONG' | 'MODERATE' | 'WEAK' | 'UNAVAILABLE';
  marketStructure: 'HH/HL UPTREND' | 'LH/LL DOWNTREND' | 'CONSOLIDATION';
  indicatorConfirmationSummary: string;
  summary: IndicatorSummary;
  bullishReasons: string[];
  bearishReasons: string[];
  invalidationConditions: string[];
  supportingTimeframes: Array<{
    timeframe: Timeframe;
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    rsi14: number | null;
    structure: string;
  }>;
  detectedPattern: {
    name: string;
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    confidence: number;
    description: string;
  } | null;
  detectedPatterns: DetectedMarketPattern[];
  supportLevels: number[];
  resistanceLevels: number[];
  longSetup: DirectionalSetupEvaluation;
  shortSetup: DirectionalSetupEvaluation;
  similarSetupAnalysis: HistoricalSimilarSetupAnalysis;
  strongerSetupSide: 'LONG' | 'SHORT' | 'NEUTRAL';
  workflowStepsCompleted: string[];
  volumeAnalysis: string;
  newsContext: {
    sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'UNAVAILABLE';
    summary: string;
    macroThemesDetected?: string[];
    fundamentalAvailabilityNote?: string;
    headlines: Array<{ title: string; source: string; url: string; publishedAtIst?: string; category?: string }>;
  };
  researchReport?: DeepResearchSection[];
  dataQuality: {
    valid: boolean;
    barCount: number;
    freshnessLabel: string;
    isStale: boolean;
    warnings: string[];
  };
  narrative: string;
  marketDataTimestamp: string;
  performanceDisclaimer: string;
  generatedAt: string;
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  costsPaid: number;
  pnl: number;
  returnPct: number;
  exitReason: string;
}

export interface BacktestResult {
  symbol: string;
  timeframe: Timeframe;
  strategy: string;
  barsAnalyzed: number;
  initialCapital: number;
  finalCapital: number;
  grossReturnPct: number;
  totalReturnPct: number;
  totalCostsPaid: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  avgRiskReward: number;
  totalTrades: number;
  testPeriod: {
    startIso: string;
    endIso: string;
  };
  assumptions: {
    executionModel: string;
    brokerageBps: number;
    taxBps: number;
    slippageBps: number;
    stopLossRule: string;
  };
  sampleSizeWarning: string | null;
  disclaimer: string;
  candles: OhlcvBar[];
  trades: BacktestTrade[];
  equityCurve: Array<{ time: number; equity: number; drawdownPct: number }>;
}

export type PlanId = 'free' | 'monthly' | 'annual';

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  priceInr: number;
  pricePaise: number;
  durationMonths: number;
  validityLabel: string;
  monthlyEquivalentTotalInr?: number;
  annualSavingsInr?: number;
  annualSavingsPct?: number;
  lifetimeFreeCredits: number;
  fairUseDailyLimit: number | null;
  fairUseCycleLimit: number | null;
  fairUseDisclosure: string;
  maxActiveAlerts: number;
  maxWatchlistSymbols: number;
  maxSavedBacktests: number;
  aiAnalysisEnabled: boolean;
  byokProvidersAllowed: number;
  highlights: string[];
}

export interface CreditUsageSnapshot {
  mode: 'LIFETIME_FREE' | 'PAID_UNLIMITED' | 'EXHAUSTED_FREE' | 'ADMIN_UNLIMITED';
  isUnlimited?: boolean;
  subscriptionRequired?: boolean;
  freeTotal: number;
  freeUsed: number;
  freeRemaining: number;
  paidDailyUsed: number;
  paidDailyLimit: number | null;
  paidCycleUsed: number;
  paidCycleLimit: number | null;
  canRunAnalysis: boolean;
  blockedReason: string | null;
}

export interface UserSubscriptionState {
  planId: PlanId;
  plan: SubscriptionPlan;
  status: string;
  billingCycle: string;
  isSimulatedBilling: boolean;
  isPaidActive: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  daysRemaining: number | null;
  autoRenew: boolean;
  lastPaymentId: string | null;
  credits: CreditUsageSnapshot;
}

export interface PaymentOrderRecord {
  id: string;
  plan_id: PlanId;
  billing_cycle: string;
  amount_paise: number;
  currency: string;
  status: 'created' | 'pending' | 'paid' | 'failed' | 'refunded';
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  payment_method: string | null;
  failure_reason: string | null;
  is_sandbox: number;
  created_at: string;
  paid_at: string | null;
  refunded_at: string | null;
  updated_at: string;
}

export interface SubscriptionInvoice {
  id: string;
  invoice_number: string;
  order_id: string;
  razorpay_payment_id: string;
  plan_id: PlanId;
  plan_name: string;
  amount_paise: number;
  currency: string;
  period_start: string;
  period_end: string;
  status: 'paid' | 'refunded';
  is_sandbox: number;
  issued_at: string;
  refunded_at: string | null;
  customerName?: string;
  customerContact?: string;
  issuer?: string;
  cardInfoStored?: boolean;
}

export interface CreditUsageLogRecord {
  id: string;
  symbol: string;
  timeframe: string;
  charge_type: 'FREE_LIFETIME_CREDIT' | 'PAID_UNLIMITED' | 'PAID_FAIR_USE' | 'ADMIN_UNLIMITED';
  status: 'RESERVED' | 'COMPLETED' | 'RELEASED_ON_FAILURE';
  created_at: string;
}

export interface UserProfile {
  id: string;
  email: string;
  mobile?: string | null;
  phone?: string | null;
  name: string;
  role: string;
  isActive?: boolean;
  emailVerified?: boolean;
  mobileVerified?: boolean;
  phoneVerified?: boolean;
  authenticationMethods?: string[];
  recoveryEmail?: string | null;
  freeAnalysisLimit?: number | null;
  analysisUsed?: number;
  subscriptionPlan?: string;
  subscriptionStatus?: string;
  subscriptionStartDate?: string | null;
  subscriptionExpiryDate?: string | null;
  createdAt?: string;
  updatedAt?: string;
  subscription: UserSubscriptionState;
}

export interface AuthSessionRecord {
  id: string;
  ipAddress: string;
  userAgent: string;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface SecurityAuditLog {
  id: string;
  event_type: string;
  identifier_masked: string;
  ip_address: string | null;
  user_agent: string | null;
  success: number;
  detail: string;
  created_at: string;
}

export interface PaperPortfolio {
  mode: 'PAPER_TRADING_ONLY';
  cashInr: number;
  cashUsd: number;
  positions: Array<{
    id: string;
    symbol: string;
    market: string;
    quantity: number;
    avg_entry_price: number;
    currency: 'USD' | 'INR';
    currentPrice: number | null;
    marketValue: number | null;
    unrealizedPnl: number | null;
    unrealizedPnlPct: number | null;
    priceStatus: FeedStatus;
  }>;
  orders: Array<{
    id: string;
    symbol: string;
    market: string;
    side: 'BUY' | 'SELL';
    order_type: 'MARKET' | 'LIMIT';
    quantity: number;
    limit_price: number | null;
    executed_price: number | null;
    currency: 'USD' | 'INR';
    status: string;
    data_source: string;
    created_at: string;
  }>;
}

export interface ProviderLicenseRecord {
  id: string;
  name: string;
  markets: string[];
  commercialDisplayRights: string;
  attributionRequired: boolean;
  attributionText?: string;
  scrapingPermitted: false;
  redistributionPermitted: boolean;
  summary: string;
  complianceSteps: string[];
  docsUrl: string;
}

export interface ChartOverlaysState {
  ema9: boolean;
  ema21: boolean;
  sma50: boolean;
  bollinger: boolean;
  vwap: boolean;
}

export interface SavedChartLayout {
  id: string;
  name: string;
  symbol: string;
  timeframe: Timeframe;
  overlays: ChartOverlaysState;
  oscillator: 'RSI' | 'MACD' | 'NONE';
  panels: {
    showWatchlist: boolean;
    showAiPanel: boolean;
    showNewsPanel: boolean;
  };
  drawings?: import('./drawings/types').ChartDrawing[];
  indicators?: import('./indicators/types').IndicatorConfig[];
  createdAt: string;
  updatedAt: string;
}

export interface ScannerRow {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  exchange: string;
  currency: 'USD' | 'INR';
  price: number | null;
  changePercent: number | null;
  volume24h: number | null;
  rsi14: number | null;
  ema9: number | null;
  ema21: number | null;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  source: string;
}

export type NewsCategory =
  | 'INDIAN_STOCK_MARKET'
  | 'GLOBAL_FINANCIAL'
  | 'CRYPTO'
  | 'COMPANY_SPECIFIC'
  | 'SECTOR'
  | 'ECONOMIC_CALENDAR';

export interface MarketNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  category: NewsCategory;
  publishedAt: string;
  publishedAtIst: string;
  relatedAsset: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  impact: 'LOW' | 'MEDIUM' | 'HIGH';
  confirmedFactSummary: string;
  aiImpactExplanation: string;
}

export interface TradeJournalEntry {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  setup_tag: string;
  entry_price: number | null;
  exit_price: number | null;
  pnl: number | null;
  thesis: string;
  lessons: string | null;
  created_at: string;
}

export interface ProviderHealthRecord {
  id: string;
  name: string;
  markets: MarketCategory[];
  configured: boolean;
  commercialDisplayAllowed: boolean;
  status: 'HEALTHY' | 'DEGRADED' | 'RATE_LIMITED' | 'UNCONFIGURED' | 'UNAVAILABLE';
  latencyMs: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  requestCount: number;
  cacheHits: number;
  backoffUntil: string | null;
  licenseNotice: string;
}

export interface ProviderHealthSnapshot {
  providers: ProviderHealthRecord[];
  licensingFlags: {
    commercialCryptoLicensed: boolean;
    commercialIndiaLicensed: boolean;
    enforceCommercialLicensing: boolean;
    selfHostedPersonalMode: boolean;
    cryptoPrimaryProvider: string;
  };
  timestamp: string;
}

export interface AdminMonitoringSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  nodeEnv: string;
  httpsEnforced: boolean;
  envSecurityCheck: {
    valid: boolean;
    errors: string[];
    warnings: string[];
  };
  overview: {
    totalRegisteredUsers: number;
    totalActiveUsers: number;
    totalPremiumUsers: number;
    totalFreeUsers: number;
    totalAiAnalysesGenerated: number;
    totalSubscriptionRevenueInr: number;
    monthlySubscriptionRevenueInr: number;
    yearlySubscriptionRevenueInr: number;
    capturedOrdersCount: number;
  };
  aiMonitoring: {
    totalAiAnalysisRequests: number;
    successfulAnalyses: number;
    failedAnalyses: number;
    subscriptionStats: {
      monthlyActive: number;
      yearlyActive: number;
      freeUsers: number;
      expiredUsers: number;
    };
    recentRegistrations: Array<{
      id: string;
      name: string;
      contactMasked: string;
      role: string;
      isActive: boolean;
      planId: string;
      subscriptionStatus: string;
      createdAt: string;
    }>;
    recentAiActivity: Array<{
      id: string;
      symbol: string;
      timeframe: string;
      outcome: string;
      errorCode: string | null;
      userName: string;
      userRole: string;
      createdAt: string;
    }>;
  };
  traffic: {
    totalRequests: number;
    status2xx3xx: number;
    status4xx: number;
    status5xx: number;
    rateLimited429: number;
    authBlocked401_403_423: number;
    recentErrorResponses: Array<{
      ts: string;
      method: string;
      path: string;
      status: number;
      durationMs: number;
    }>;
  };
  databaseSecurity: {
    totalUsers: number;
    verifiedUsers: number;
    flaggedAccounts: number;
    suspendedAccounts: number;
    adminUsers: number;
    activeSessions: number;
    openAbuseIncidents: number;
    auditEvents24h: number;
  };
  memoryRssMb: number;
}

export interface SecurityIncident {
  id: string;
  userId: string | null;
  incidentType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  identifierMasked: string;
  signals: string[];
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_POSITIVE';
  resolutionNote: string | null;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserSummary {
  id: string;
  name: string;
  role: string;
  email?: string | null;
  mobile?: string | null;
  emailMasked: string | null;
  mobileMasked: string | null;
  emailVerified: boolean;
  mobileVerified: boolean;
  isActive: boolean;
  abuseStatus: 'CLEAR' | 'FLAGGED' | 'SUSPENDED';
  riskScore: number;
  riskReasons: string[];
  freeAnalysisLimit: number | null;
  analysisUsed: number;
  planId: string;
  subscriptionPlan: string;
  subscriptionStatus: string;
  subscriptionStartDate: string | null;
  subscriptionExpiryDate: string | null;
  freeCreditsTotal: number;
  freeCreditsUsed: number;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminUserDetailResponse {
  user: AdminUserSummary & {
    recoveryEmail?: string | null;
    activeSessionsCount: number;
  };
  analysisLogs: Array<{
    id: string;
    symbol: string;
    timeframe: string;
    charge_type: string;
    status: string;
    created_at: string;
  }>;
  payments: Array<{
    id: string;
    plan_id: string;
    billing_cycle: string;
    amount_paise: number;
    currency: string;
    status: string;
    razorpay_order_id: string;
    razorpay_payment_id: string | null;
    is_sandbox: number;
    created_at: string;
    paid_at: string | null;
  }>;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  pushEnabled: boolean;
  inAppEnabled: boolean;
  soundEnabled: boolean;
  smsEnabled: boolean;
  telegramEnabled?: boolean;
  telegramChatId?: string | null;
  updatedAt: string;
}

export interface UserNotificationRecord {
  id: string;
  alertEventId: string | null;
  symbol: string;
  title: string;
  message: string;
  conditionLabel: string | null;
  targetPrice: number | null;
  triggeredPrice: number | null;
  currency: string | null;
  isRead: boolean;
  readAt: string | null;
  channels: {
    inApp?: string;
    email?: string;
    push?: string;
    telegram?: string;
  };
  createdAt: string;
}

export interface NotificationChannelStatus {
  identifiedEmail: string | null;
  emailVerified: boolean;
  emailProviderConfigured: boolean;
  emailProviderName: 'smtp' | 'resend';
  freeEmailDailyUsed: number;
  freeEmailDailyLimit: number;
  pushConfigured: boolean;
  pushSubscriptionCount: number;
  telegramBotConfigured?: boolean;
  telegramUserLinked?: boolean;
  telegramConfigured?: boolean;
  smsAvailable: boolean;
  smsNotice: string;
}

export interface NotificationsListResponse {
  notifications: UserNotificationRecord[];
  unreadCount: number;
  preferences: NotificationPreferences;
  channelStatus: NotificationChannelStatus;
}
