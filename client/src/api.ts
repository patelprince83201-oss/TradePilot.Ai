import type { ChartDrawing } from './drawings/types';
import type { IndicatorConfig, IndicatorPreset } from './indicators/types';
import type {
  AdminMonitoringSnapshot,
  AdminUserDetailResponse,
  AdminUserSummary,
  AiAnalysisResult,
  AuthSessionRecord,
  BacktestResult,
  CandlesResponse,
  CreditUsageLogRecord,
  HistoricalRangePreset,
  IndicatorBundle,
  MarketCategory,
  MarketInstrument,
  OrderBookSnapshot,
  PaperPortfolio,
  PaymentOrderRecord,
  PlanId,
  ProviderHealthSnapshot,
  ProviderLicenseRecord,
  QuoteSnapshot,
  SecurityAuditLog,
  SecurityIncident,
  SubscriptionInvoice,
  SubscriptionPlan,
  Timeframe,
  UserProfile,
  UserSubscriptionState,
  SavedChartLayout,
  ScannerRow,
  MarketNewsItem,
  NewsCategory,
  TradeJournalEntry,
  ChartOverlaysState,
  NotificationPreferences,
  NotificationChannelStatus,
  NotificationsListResponse,
  UserNotificationRecord,
} from './types';

interface FirebasePublicWebConfigPayload {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

const SESSION_TOKEN_KEY = 'tradepilot_session_token_v1';

function normalizeApiOrigin(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return '';
  return clean.endsWith('/api') ? clean.slice(0, -4) : clean;
}

const DEFAULT_VERCEL_BACKEND_ORIGIN = 'https://tradepilot-ai-1-poia.onrender.com';

const envVars = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
const CONFIGURED_API_ORIGIN = normalizeApiOrigin(
  envVars?.VITE_API_URL || envVars?.VITE_API_BASE_URL || ''
);

export function resolveApiOrigin(): string {
  if (CONFIGURED_API_ORIGIN) return CONFIGURED_API_ORIGIN;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.vercel.app')) {
      return DEFAULT_VERCEL_BACKEND_ORIGIN;
    }
  }
  return '';
}

export function getApiUrl(path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  const origin = resolveApiOrigin();
  return origin ? `${origin}/api${suffix}` : `/api${suffix}`;
}

export function getWebSocketUrl(): string {
  const explicitWs = (envVars?.VITE_WS_URL || '').trim();
  if (explicitWs) return explicitWs;
  const origin = resolveApiOrigin();
  if (origin) {
    try {
      const parsed = new URL(origin);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}/ws`;
    } catch {
      // Fallback below
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function getStoredSessionToken(): string | null {
  try {
    return (
      window.sessionStorage.getItem(SESSION_TOKEN_KEY) ||
      window.localStorage.getItem(SESSION_TOKEN_KEY)
    );
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null | undefined, persist = true): void {
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
    clearClientApiCache();
    if (!token) return;
    if (persist) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    }
  } catch {
    // Storage unavailable (private mode or non-browser)
  }
}

export function clearStoredSessionToken(): void {
  setStoredSessionToken(null);
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  email?: string;
  retryAfterSeconds?: number;
  constructor(
    message: string,
    status: number,
    extra?: { code?: string; email?: string; retryAfterSeconds?: number }
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.email = extra?.email;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
  }
}

const GET_MICRO_CACHE_TTL_MS = 1500;
const inFlightGetRequests = new Map<string, Promise<unknown>>();
const recentGetCache = new Map<string, { data: unknown; expiresAt: number }>();

export function clearClientApiCache(): void {
  recentGetCache.clear();
  inFlightGetRequests.clear();
}

function parseRetryAfterHeader(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.ceil(asNum);
  }
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    const diffSec = Math.ceil((asDate - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : undefined;
  }
  return undefined;
}

function withCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      new ApiRequestError('Request cancelled.', 499, { code: 'REQUEST_ABORTED' })
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new ApiRequestError('Request cancelled.', 499, { code: 'REQUEST_ABORTED' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function executeHttpRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const storedToken = getStoredSessionToken();
  const isHeavyMarketEndpoint =
    path.startsWith('/markets/candles') || path.startsWith('/markets/analyze');
  const timeoutMs = isHeavyMarketEndpoint
    ? 45000
    : path.startsWith('/markets/')
      ? 30000
      : 20000;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(getApiUrl(path), {
      ...options,
      signal: controller.signal,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(storedToken ? { Authorization: `Bearer ${storedToken}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiRequestError(
        'API request timed out. Please verify backend server connectivity.',
        408,
        { code: 'REQUEST_TIMEOUT' }
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path === '/auth/me') {
      clearStoredSessionToken();
    }
    const errObj = data as {
      error?: string;
      code?: string;
      email?: string;
      retryAfterSeconds?: number;
    };
    const retryAfterSeconds =
      errObj.retryAfterSeconds ?? parseRetryAfterHeader(res.headers.get('retry-after'));
    const fallbackMessage =
      res.status === 429
        ? `Rate limit reached. Please wait ${retryAfterSeconds ? `${retryAfterSeconds}s` : 'a moment'} before retrying.`
        : `Request failed (${res.status})`;
    throw new ApiRequestError(errObj.error || fallbackMessage, res.status, {
      code: errObj.code || (res.status === 429 ? 'RATE_LIMITED' : undefined),
      email: errObj.email,
      retryAfterSeconds,
    });
  }
  return data as T;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const callerSignal = options.signal ?? undefined;

  if (method !== 'GET') {
    // Any mutating call invalidates the short GET micro-cache so reads reflect updates immediately.
    recentGetCache.clear();
    return executeHttpRequest<T>(path, options);
  }

  const storedToken = getStoredSessionToken();
  const authScope = storedToken ? storedToken.slice(-16) : 'anon';
  const cacheKey = `${authScope}::${getApiUrl(path)}`;
  const now = Date.now();

  const cached = recentGetCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return withCallerSignal(Promise.resolve(cached.data as T), callerSignal);
  }

  const inFlight = inFlightGetRequests.get(cacheKey);
  if (inFlight) {
    return withCallerSignal(inFlight as Promise<T>, callerSignal);
  }

  // Strip caller signal before running shared fetch so one aborted consumer does not starve another.
  const { signal: _ignoredSignal, ...sharedOptions } = options;
  const networkPromise = executeHttpRequest<T>(path, sharedOptions)
    .then((result) => {
      recentGetCache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + GET_MICRO_CACHE_TTL_MS,
      });
      return result;
    })
    .finally(() => {
      if (inFlightGetRequests.get(cacheKey) === networkPromise) {
        inFlightGetRequests.delete(cacheKey);
      }
    });

  inFlightGetRequests.set(cacheKey, networkPromise);
  return withCallerSignal(networkPromise, callerSignal);
}

export const api = {
  // Auth & Security
  getAuthCapabilities: () =>
    request<{
      ok: boolean;
      emailProvider?: 'smtp' | 'resend';
      emailOtpPrimary: 'GMAIL_SMTP' | 'RESEND_HTTPS';
      emailConfigured: boolean;
      emailDomainVerified?: boolean | null;
      smsOtpEnabled: boolean;
      smsProviderActive: 'firebase' | 'twilio' | 'msg91' | 'none';
      firebaseProjectId?: string | null;
      firebaseWebConfig?: FirebasePublicWebConfigPayload | null;
      demoLoginEnabled: boolean;
      otpExpirySeconds: number;
      resendCooldownSeconds: number;
    }>('/auth/capabilities'),
  me: () => request<{ user: UserProfile }>('/auth/me'),
  login: async (email: string, password: string, rememberMe = true) => {
    const res = await request<{ user: UserProfile; token?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, rememberMe }),
    });
    if (res.token) setStoredSessionToken(res.token, rememberMe);
    return res;
  },
  registerEmail: (payload: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    confirmPassword: string;
  }) =>
    request<{
      ok: boolean;
      requiresVerification: boolean;
      email: string;
      phone?: string;
      expiresAt: string;
      expiresInSeconds: number;
      cooldownSeconds: number;
      deliveryMode: string;
      message: string;
    }>('/auth/email/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  activateEmail: async (email: string, otp: string) => {
    const res = await request<{ ok: boolean; user: UserProfile; token?: string }>(
      '/auth/email/activate',
      {
        method: 'POST',
        body: JSON.stringify({ email, otp }),
      }
    );
    if (res.token) setStoredSessionToken(res.token, true);
    return res;
  },
  resendEmailOtp: (email: string) =>
    request<{
      ok: boolean;
      expiresAt: string;
      expiresInSeconds: number;
      cooldownSeconds: number;
      deliveryMode: string;
      message: string;
    }>('/auth/email/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  sendEmailOtp: (email: string) =>
    request<{
      ok: boolean;
      expiresAt: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      deliveryMode: string;
      message: string;
    }>('/auth/email/send-otp', { method: 'POST', body: JSON.stringify({ email }) }),
  verifyEmailOtp: (email: string, otp: string) =>
    request<{ ok: boolean; verificationToken: string }>('/auth/email/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    }),
  completeEmailRegister: async (verificationToken: string, name: string, password: string) => {
    const res = await request<{ user: UserProfile; token?: string }>('/auth/email/complete-register', {
      method: 'POST',
      body: JSON.stringify({ verificationToken, name, password }),
    });
    if (res.token) setStoredSessionToken(res.token, true);
    return res;
  },
  sendMobileOtp: (mobile: string, purpose: 'REGISTER_MOBILE' | 'LOGIN_MOBILE', countryCode?: string) =>
    request<{
      ok: boolean;
      provider: 'firebase' | 'twilio' | 'msg91';
      mobile: string;
      expiresAt: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      deliveryMode: string;
      firebaseWebConfig?: FirebasePublicWebConfigPayload | null;
      message: string;
    }>('/auth/mobile/send-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile, purpose, ...(countryCode ? { countryCode } : {}) }),
    }),
  resendMobileOtp: (
    mobile: string,
    purpose: 'REGISTER_MOBILE' | 'LOGIN_MOBILE',
    countryCode?: string
  ) =>
    request<{
      ok: boolean;
      provider: 'firebase' | 'twilio' | 'msg91';
      mobile: string;
      expiresAt: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      deliveryMode: string;
      firebaseWebConfig?: FirebasePublicWebConfigPayload | null;
      message: string;
    }>('/auth/mobile/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile, purpose, ...(countryCode ? { countryCode } : {}) }),
    }),
  verifyMobileOtp: async (
    mobile: string,
    proof: { idToken?: string; otp?: string } | string,
    purpose: 'REGISTER_MOBILE' | 'LOGIN_MOBILE',
    countryCode?: string
  ) => {
    const proofPayload =
      typeof proof === 'string'
        ? { idToken: proof }
        : { ...(proof.idToken ? { idToken: proof.idToken } : {}), ...(proof.otp ? { otp: proof.otp } : {}) };
    const res = await request<{
      ok: boolean;
      verificationToken?: string;
      user?: UserProfile;
      token?: string;
      isNewAccount?: boolean;
    }>('/auth/mobile/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile, ...proofPayload, purpose, ...(countryCode ? { countryCode } : {}) }),
    });
    if (res.token) setStoredSessionToken(res.token, true);
    return res;
  },
  completeMobileRegister: async (verificationToken: string, name: string, password?: string) => {
    const res = await request<{ user: UserProfile; token?: string }>(
      '/auth/mobile/complete-register',
      {
        method: 'POST',
        body: JSON.stringify({
          verificationToken,
          name,
          ...(password ? { password } : {}),
        }),
      }
    );
    if (res.token) setStoredSessionToken(res.token, true);
    return res;
  },
  forgotSendOtp: (channel: 'email' | 'mobile', identifier: string, countryCode?: string) =>
    request<{
      ok: boolean;
      provider?: 'firebase' | 'twilio' | 'msg91';
      expiresAt?: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      deliveryMode: string;
      firebaseWebConfig?: FirebasePublicWebConfigPayload | null;
      message?: string;
    }>('/auth/forgot-password/send-otp', {
      method: 'POST',
      body: JSON.stringify({ channel, identifier, ...(countryCode ? { countryCode } : {}) }),
    }),
  forgotResetPassword: async (
    channel: 'email' | 'mobile',
    identifier: string,
    otpOrIdToken: string,
    newPassword: string,
    countryCode?: string,
    isMobileFirebase = true
  ) => {
    const res = await request<{ ok: boolean; message: string }>('/auth/forgot-password/reset', {
      method: 'POST',
      body: JSON.stringify({
        channel,
        identifier,
        ...(channel === 'mobile' && isMobileFirebase
          ? { idToken: otpOrIdToken }
          : { otp: otpOrIdToken }),
        newPassword,
        ...(countryCode ? { countryCode } : {}),
      }),
    });
    clearStoredSessionToken();
    return res;
  },
  sendLinkEmailOtp: (email: string) =>
    request<{
      ok: boolean;
      email: string;
      expiresAt: string;
      deliveryMode: string;
    }>('/auth/link/email/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  verifyLinkEmailOtp: (email: string, otp: string) =>
    request<{ ok: boolean; user: UserProfile }>('/auth/link/email/verify', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    }),
  sendLinkMobileOtp: (mobile: string, countryCode?: string) =>
    request<{
      ok: boolean;
      provider: 'firebase' | 'twilio' | 'msg91';
      mobile: string;
      expiresAt: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      deliveryMode: string;
      firebaseWebConfig?: FirebasePublicWebConfigPayload | null;
    }>('/auth/link/mobile/send-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile, ...(countryCode ? { countryCode } : {}) }),
    }),
  verifyLinkMobileOtp: (
    mobile: string,
    proof: { idToken?: string; otp?: string } | string,
    countryCode?: string
  ) => {
    const proofPayload =
      typeof proof === 'string'
        ? { idToken: proof }
        : { ...(proof.idToken ? { idToken: proof.idToken } : {}), ...(proof.otp ? { otp: proof.otp } : {}) };
    return request<{ ok: boolean; user: UserProfile }>('/auth/link/mobile/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile, ...proofPayload, ...(countryCode ? { countryCode } : {}) }),
    });
  },
  sendRecoveryOtp: (email: string) =>
    request<{ ok: boolean; deliveryMode: string }>(
      '/auth/recovery/send-otp',
      { method: 'POST', body: JSON.stringify({ email }) }
    ),
  verifyRecoveryOtp: (email: string, otp: string) =>
    request<{ ok: boolean; recoveryEmail: string }>('/auth/recovery/verify', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    }),
  getSessions: () => request<{ sessions: AuthSessionRecord[] }>('/auth/sessions'),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  logoutAll: async () => {
    const res = await request<{ ok: boolean }>('/auth/logout-all', { method: 'POST' });
    clearStoredSessionToken();
    return res;
  },
  getAuditLogs: () => request<{ logs: SecurityAuditLog[] }>('/auth/audit-logs'),
  demoLogin: async () => {
    const res = await request<{ user: UserProfile; token?: string }>('/auth/demo', {
      method: 'POST',
    });
    if (res.token) setStoredSessionToken(res.token, true);
    return res;
  },
  logout: async () => {
    const res = await request<{ ok: boolean }>('/auth/logout', { method: 'POST' });
    clearStoredSessionToken();
    return res;
  },

  // Markets
  getCatalog: () => request<{ instruments: MarketInstrument[] }>('/markets/catalog'),
  searchMarkets: (q: string, market?: MarketCategory) =>
    request<{ query: string; count: number; instruments: MarketInstrument[] }>(
      `/markets/search?q=${encodeURIComponent(q)}${market ? `&market=${encodeURIComponent(market)}` : ''
      }`
    ),
  getMarketHealth: () => request<ProviderHealthSnapshot>('/markets/health'),
  getLicensing: () =>
    request<{
      policies: ProviderLicenseRecord[];
      platformRules: {
        scrapingDisabled: boolean;
        syntheticPricesDisabled: boolean;
        automaticLiveExecutionDisabled: boolean;
        mode: string;
      };
    }>('/markets/licensing'),
  getQuotes: (market?: MarketCategory) =>
    request<{ quotes: QuoteSnapshot[] }>(
      `/markets/quotes${market ? `?market=${encodeURIComponent(market)}` : ''}`
    ),
  getCandles: (
    symbol: string,
    timeframe: Timeframe,
    options:
      | { limit?: number; range?: HistoricalRangePreset; beforeTime?: number; signal?: AbortSignal }
      | number = {}
  ) => {
    const opts = typeof options === 'number' ? { limit: options } : options;
    const qs = new URLSearchParams({ timeframe });
    if (opts.limit) qs.set('limit', String(opts.limit));
    if (opts.range) qs.set('range', opts.range);
    if (opts.beforeTime) qs.set('beforeTime', String(opts.beforeTime));
    return request<CandlesResponse>(`/markets/candles/${encodeURIComponent(symbol)}?${qs.toString()}`, {
      signal: opts.signal,
    });
  },
  getIndicators: (symbol: string, timeframe: Timeframe, signal?: AbortSignal) =>
    request<{
      symbol: string;
      timeframe: Timeframe;
      status: string;
      source?: string;
      message?: string;
      bundle: IndicatorBundle | null;
    }>(`/markets/indicators/${encodeURIComponent(symbol)}?timeframe=${timeframe}`, { signal }),
  getOrderBook: (symbol: string, signal?: AbortSignal) =>
    request<OrderBookSnapshot>(`/markets/orderbook/${encodeURIComponent(symbol)}`, { signal }),
  analyzeMarket: (symbol: string, timeframe: Timeframe, requestId?: string) =>
    request<{
      analysis: AiAnalysisResult;
      dataSource: string;
      attribution: string;
      creditDeducted: boolean;
      duplicatePrevented: boolean;
      subscription: UserSubscriptionState;
    }>(`/markets/analyze/${encodeURIComponent(symbol)}`, {
      method: 'POST',
      body: JSON.stringify({ timeframe, requestId }),
    }),

  // Watchlist
  getWatchlist: () =>
    request<{ items: Array<{ id: string; symbol: string; market: string; added_at: string }> }>(
      '/watchlist'
    ),
  addWatchlist: (symbol: string) =>
    request<{ ok: boolean }>('/watchlist', { method: 'POST', body: JSON.stringify({ symbol }) }),
  removeWatchlist: (symbol: string) =>
    request<{ ok: boolean }>(`/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' }),

  // Alerts
  getAlerts: () =>
    request<{
      alerts: Array<{
        id: string;
        symbol: string;
        market: string;
        condition_type: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PRICE_CROSS';
        threshold: number;
        reference_price?: number | null;
        status: string;
        note: string | null;
        last_triggered_at: string | null;
        created_at: string;
      }>;
      events: Array<{
        id: string;
        alert_id: string;
        symbol: string;
        message: string;
        triggered_price: number;
        created_at: string;
      }>;
    }>('/alerts'),
  createAlert: (payload: {
    symbol: string;
    conditionType: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PRICE_CROSS';
    threshold: number;
    referencePrice?: number;
    note?: string;
  }) =>
    request<{
      replaced?: boolean;
      alert: {
        id: string;
        symbol: string;
        market: string;
        condition_type: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PRICE_CROSS';
        threshold: number;
        reference_price?: number | null;
        status: string;
        note: string | null;
        created_at: string;
      };
    }>('/alerts', { method: 'POST', body: JSON.stringify(payload) }),
  deleteActiveAlertForSymbol: (symbol: string) =>
    request<{ ok: boolean; deleted: number }>(`/alerts/symbol/${encodeURIComponent(symbol)}`, {
      method: 'DELETE',
    }),
  deleteAlert: (id: string) =>
    request<{ ok: boolean }>(`/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Backtesting
  runBacktest: (payload: Record<string, unknown>) =>
    request<{ runId: string; result: BacktestResult; dataSource: string }>('/backtest/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBacktestHistory: () =>
    request<{
      runs: Array<{
        id: string;
        symbol: string;
        timeframe: string;
        strategy: string;
        metrics: {
          totalReturnPct: number;
          maxDrawdownPct: number;
          sharpeRatio: number;
          winRatePct: number;
          totalTrades: number;
        };
        dataSource: string;
        createdAt: string;
      }>;
    }>('/backtest/history'),

  // Paper Trading
  getPortfolio: () => request<PaperPortfolio>('/paper/portfolio'),
  placePaperOrder: (payload: {
    symbol: string;
    side: 'BUY' | 'SELL';
    orderType: 'MARKET' | 'LIMIT';
    quantity: number;
    limitPrice?: number;
  }) => request<{ status: string; executedPrice: number | null; executionNotice: string }>('/paper/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  cancelPaperOrder: (id: string) =>
    request<{ ok: boolean }>(`/paper/orders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resetPaperAccount: () => request<{ ok: boolean; message: string }>('/paper/reset', { method: 'POST' }),

  // BYOK Connections
  getConnections: () =>
    request<{
      connections: Array<{
        provider: string;
        maskedKey: string;
        usageScope: string;
        lastVerifiedAt: string | null;
      }>;
      serverConfigured: Record<string, boolean>;
    }>('/connections'),
  saveConnection: (provider: string, apiKey: string, usageScope: 'personal' | 'commercial') =>
    request<{ ok: boolean; message: string }>('/connections', {
      method: 'POST',
      body: JSON.stringify({ provider, apiKey, usageScope }),
    }),
  testConnection: (provider: string) =>
    request<{ ok: boolean; detail: string }>(`/connections/test/${encodeURIComponent(provider)}`, {
      method: 'POST',
    }),
  deleteConnection: (provider: string) =>
    request<{ ok: boolean }>(`/connections/${encodeURIComponent(provider)}`, { method: 'DELETE' }),

  // Subscriptions & Razorpay Billing
  getPlans: () =>
    request<{
      plans: SubscriptionPlan[];
      pricing: {
        freeLifetimeCredits: number;
        monthlyInr: number;
        annualInr: number;
        annualMonthlyEquivalentInr: number;
        annualSavingsInr: number;
      };
      billingMode: 'RAZORPAY_CONFIGURED' | 'SANDBOX_SIMULATOR' | 'UNCONFIGURED';
      keyId: string | null;
      webhookConfigured: boolean;
      billingNotice: string;
    }>('/subscriptions/plans'),
  getCurrentSubscription: () => request<UserSubscriptionState>('/subscriptions/current'),
  getBillingHistory: () =>
    request<{
      subscription: UserSubscriptionState;
      orders: PaymentOrderRecord[];
      invoices: SubscriptionInvoice[];
      creditLogs: CreditUsageLogRecord[];
    }>('/subscriptions/history'),
  getInvoice: (id: string) =>
    request<{ invoice: SubscriptionInvoice }>(`/subscriptions/invoices/${encodeURIComponent(id)}`),
  createRazorpayOrder: (planId: 'monthly' | 'annual') =>
    request<{
      order: {
        orderId: string;
        razorpayOrderId: string;
        amountPaise: number;
        amountInr: number;
        currency: 'INR';
        planId: PlanId;
        planName: string;
        validityLabel: string;
        isSandbox: boolean;
        keyId: string | null;
        prefill: { name: string; email?: string; contact?: string };
      };
    }>('/subscriptions/create-order', {
      method: 'POST',
      body: JSON.stringify({ planId }),
    }),
  verifyRazorpayPayment: (payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    paymentMethod?: string;
  }) =>
    request<{
      ok: boolean;
      status: 'paid' | 'pending';
      alreadyProcessed: boolean;
      invoiceNumber?: string | null;
      message?: string;
      subscription: UserSubscriptionState;
    }>('/subscriptions/verify-payment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  simulateSandboxCheckout: (payload: {
    razorpayOrderId: string;
    outcome: 'captured' | 'pending' | 'failed' | 'refunded';
    paymentMethod: 'upi' | 'card' | 'netbanking' | 'wallet' | 'sandbox';
  }) =>
    request<{
      ok: boolean;
      sandbox: boolean;
      notice: string;
      subscription: UserSubscriptionState;
    }>('/subscriptions/sandbox/simulate-checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Chart Layouts
  getLayouts: () => request<{ layouts: SavedChartLayout[] }>('/layouts'),
  saveLayout: (payload: {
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
    drawings?: ChartDrawing[];
    indicators?: IndicatorConfig[];
  }) =>
    request<{ layout: SavedChartLayout }>('/layouts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteLayout: (id: string) =>
    request<{ ok: boolean }>(`/layouts/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Indicator Configurations & Presets
  getIndicatorConfigs: () =>
    request<{ active: IndicatorConfig[] | null; presets: IndicatorPreset[] }>(
      '/indicator-configs'
    ),
  saveActiveIndicatorConfigs: (configs: IndicatorConfig[]) =>
    request<{ ok: boolean; count: number }>('/indicator-configs/active', {
      method: 'PUT',
      body: JSON.stringify({ configs }),
    }),
  saveIndicatorPreset: (name: string, configs: IndicatorConfig[]) =>
    request<{ preset: IndicatorPreset }>('/indicator-configs/presets', {
      method: 'POST',
      body: JSON.stringify({ name, configs }),
    }),
  deleteIndicatorPreset: (id: string) =>
    request<{ ok: boolean }>(`/indicator-configs/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Drawings Persistence
  getDrawings: (symbol: string) =>
    request<{ drawings: ChartDrawing[] }>(`/drawings?symbol=${encodeURIComponent(symbol)}`),
  saveDrawings: (symbol: string, drawings: ChartDrawing[]) =>
    request<{ ok: boolean; count: number }>(`/drawings/${encodeURIComponent(symbol)}`, {
      method: 'PUT',
      body: JSON.stringify({ drawings }),
    }),

  // Scanner
  getScanner: (timeframe: Timeframe = '1h') =>
    request<{
      timeframe: Timeframe;
      scannedCount: number;
      unconfiguredCount: number;
      rows: ScannerRow[];
    }>(`/markets/scanner?timeframe=${timeframe}`),

  // News
  getNews: (category?: NewsCategory) =>
    request<{
      items: MarketNewsItem[];
      totalCount: number;
      categoryCounts: Record<NewsCategory, number>;
      sourceStatus: Record<string, boolean>;
    }>(`/markets/news${category ? `?category=${encodeURIComponent(category)}` : ''}`),

  // Trade Journal
  getJournal: () => request<{ entries: TradeJournalEntry[] }>('/journal'),
  createJournalEntry: (payload: {
    symbol: string;
    direction: 'LONG' | 'SHORT';
    setupTag: string;
    entryPrice?: number;
    exitPrice?: number;
    pnl?: number;
    thesis: string;
    lessons?: string;
  }) =>
    request<{ entry: TradeJournalEntry }>('/journal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteJournalEntry: (id: string) =>
    request<{ ok: boolean }>(`/journal/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Role-Based Admin Security & Monitoring
  getAdminMonitoring: () => request<AdminMonitoringSnapshot>('/admin/monitoring'),
  getAdminIncidents: (status?: string) =>
    request<{ incidents: SecurityIncident[] }>(
      `/admin/incidents${status ? `?status=${encodeURIComponent(status)}` : ''}`
    ),
  updateAdminIncident: (
    id: string,
    payload: { status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_POSITIVE'; resolutionNote?: string }
  ) =>
    request<{ ok: boolean }>(`/admin/incidents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getAdminUsers: (params?: { search?: string; role?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.role) qs.set('role', params.role);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ users: AdminUserSummary[] }>(`/admin/users${suffix}`);
  },
  getAdminUserDetail: (userId: string) =>
    request<AdminUserDetailResponse>(`/admin/users/${encodeURIComponent(userId)}`),
  updateAdminUserStatus: (
    userId: string,
    payload: {
      abuseStatus?: 'CLEAR' | 'FLAGGED' | 'SUSPENDED';
      isActive?: boolean;
      role?: 'user' | 'admin';
      subscriptionPlan?: 'free' | 'monthly' | 'annual';
      subscriptionStatus?: 'active' | 'expired' | 'cancelled';
      restoreFreeCreditsIfVerified?: boolean;
      reason?: string;
    }
  ) =>
    request<{ ok: boolean }>(`/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getAdminAuditLogs: () => request<{ logs: SecurityAuditLog[] }>('/admin/audit-logs'),

  // Free Notification System (In-App, Browser Push, Email, Sound)
  getNotifications: (limit = 40) =>
    request<NotificationsListResponse>(`/notifications?limit=${limit}`),
  getNotificationPreferences: () =>
    request<{
      preferences: NotificationPreferences;
      channelStatus: NotificationChannelStatus;
    }>('/notifications/preferences'),
  updateNotificationPreferences: (
    payload: Partial<
      Pick<
        NotificationPreferences,
        'emailEnabled' | 'pushEnabled' | 'inAppEnabled' | 'soundEnabled' | 'telegramEnabled' | 'telegramChatId'
      >
    >
  ) =>
    request<{
      preferences: NotificationPreferences;
      channelStatus: NotificationChannelStatus;
    }>('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  markNotificationRead: (id: string) =>
    request<{ ok: boolean; unreadCount: number }>(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    request<{ ok: boolean; markedCount: number; unreadCount: number }>('/notifications/read-all', {
      method: 'POST',
    }),
  deleteNotification: (id: string) =>
    request<{ ok: boolean; unreadCount: number }>(`/notifications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getVapidPublicKey: () =>
    request<{ publicKey: string; subject: string }>('/notifications/push/vapid-public-key'),
  subscribePush: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request<{ ok: boolean; subscriptionId: string; subscriptionCount: number }>(
      '/notifications/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify(subscription),
      }
    ),
  unsubscribePush: (endpoint?: string) =>
    request<{ ok: boolean; removed: number }>('/notifications/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    }),
  sendTestNotification: (symbol?: string) =>
    request<{
      ok: boolean;
      notification: UserNotificationRecord | null;
      channels: { inApp: string; email: string; push: string; telegram?: string };
    }>('/notifications/test', {
      method: 'POST',
      body: JSON.stringify(symbol ? { symbol } : {}),
    }),
  sendTelegramTest: () =>
    request<{
      ok: boolean;
      telegramConfigured: boolean;
      messageId: number | null;
      deliveredAt: string;
      message: string;
    }>('/notifications/telegram/test', {
      method: 'POST',
    }),
};
