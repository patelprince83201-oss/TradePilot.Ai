import type { MarketCategory, MarketInstrument } from '../catalog.js';
import type { CandlesResponse, QuoteSnapshot, Timeframe } from '../types.js';

export type ProviderHealthState =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'RATE_LIMITED'
  | 'UNCONFIGURED'
  | 'UNAVAILABLE';

export interface ProviderHealthRecord {
  id: string;
  name: string;
  markets: MarketCategory[];
  configured: boolean;
  commercialDisplayAllowed: boolean;
  status: ProviderHealthState;
  latencyMs: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  requestCount: number;
  cacheHits: number;
  backoffUntil: string | null;
  licenseNotice: string;
}

export interface IMarketDataProvider {
  readonly id: string;
  readonly name: string;
  readonly markets: MarketCategory[];
  readonly supportedTimeframes: Timeframe[];
  isConfigured(): boolean;
  canServePaidUsers(): boolean;
  getLicenseNotice(): string;
  getQuotes?(instruments: MarketInstrument[]): Promise<QuoteSnapshot[]>;
  getCandles?(
    instrument: MarketInstrument,
    timeframe: Timeframe,
    limit: number
  ): Promise<CandlesResponse>;
}

class ProviderHealthRegistry {
  private records = new Map<string, ProviderHealthRecord>();
  private failureCounts = new Map<string, number>();

  register(meta: {
    id: string;
    name: string;
    markets: MarketCategory[];
    configured: boolean;
    commercialDisplayAllowed: boolean;
    licenseNotice: string;
  }) {
    if (!this.records.has(meta.id)) {
      this.records.set(meta.id, {
        ...meta,
        status: meta.configured ? 'HEALTHY' : 'UNCONFIGURED',
        latencyMs: null,
        lastSuccessAt: null,
        lastError: null,
        requestCount: 0,
        cacheHits: 0,
        backoffUntil: null,
      });
    } else {
      const existing = this.records.get(meta.id)!;
      existing.configured = meta.configured;
      existing.commercialDisplayAllowed = meta.commercialDisplayAllowed;
      existing.licenseNotice = meta.licenseNotice;
      if (!meta.configured) existing.status = 'UNCONFIGURED';
    }
  }

  isInBackoff(id: string): boolean {
    const rec = this.records.get(id);
    if (!rec?.backoffUntil) return false;
    return new Date(rec.backoffUntil).getTime() > Date.now();
  }

  recordCacheHit(id: string) {
    const rec = this.records.get(id);
    if (rec) rec.cacheHits += 1;
  }

  recordSuccess(id: string, latencyMs: number) {
    const rec = this.records.get(id);
    if (!rec) return;
    this.failureCounts.set(id, 0);
    rec.requestCount += 1;
    rec.latencyMs = Math.round(latencyMs);
    rec.lastSuccessAt = new Date().toISOString();
    rec.lastError = null;
    rec.backoffUntil = null;
    rec.status = 'HEALTHY';
  }

  recordError(id: string, errMessage: string, httpStatus?: number, retryAfterMs?: number) {
    const rec = this.records.get(id);
    if (!rec) return;
    rec.requestCount += 1;
    rec.lastError = errMessage;

    const fails = (this.failureCounts.get(id) ?? 0) + 1;
    this.failureCounts.set(id, fails);

    // Exponential backoff: 2s, 4s, 8s, 16s, capped at 30s (or upstream Retry-After when higher)
    const expDelayMs = Math.min(30000, Math.pow(2, Math.min(fails, 4)) * 1000);
    const boundedRetryAfterMs =
      retryAfterMs && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.min(120_000, retryAfterMs)
        : 0;
    const delayMs = Math.max(expDelayMs, boundedRetryAfterMs);
    rec.backoffUntil = new Date(Date.now() + delayMs).toISOString();
    rec.status = httpStatus === 429 ? 'RATE_LIMITED' : fails >= 3 ? 'UNAVAILABLE' : 'DEGRADED';
  }

  getAll(): ProviderHealthRecord[] {
    return Array.from(this.records.values());
  }
}

export function parseRetryAfterMs(headerVal: string | string[] | null | undefined): number | undefined {
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.ceil(secs * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? diff : undefined;
  }
  return undefined;
}

export const providerHealth = new ProviderHealthRegistry();

export async function trackedFetchJson<T>(
  providerId: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<T> {
  if (providerHealth.isInBackoff(providerId)) {
    throw new Error(`Provider ${providerId} is in rate-limit/error backoff cooldown.`);
  }
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TradePilot/1.0',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      const msg = `HTTP ${res.status} from ${new URL(url).hostname}`;
      const retryAfterMs =
        res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined;
      providerHealth.recordError(providerId, msg, res.status, retryAfterMs);
      throw new Error(msg);
    }
    const json = (await res.json()) as T;
    providerHealth.recordSuccess(providerId, performance.now() - start);
    return json;
  } catch (err) {
    if (!providerHealth.isInBackoff(providerId)) {
      const msg = err instanceof Error ? err.message : 'Upstream fetch error';
      providerHealth.recordError(providerId, msg);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
