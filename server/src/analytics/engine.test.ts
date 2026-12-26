import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBollingerBands,
  computeEma,
  computeIndicatorBundle,
  computeMacd,
  computeRsi,
  computeSma,
  computeVwap,
} from './indicators.js';
import { runBacktest } from './backtester.js';
import {
  decryptSecret,
  encryptSecret,
  hashOtp,
  hashPassword,
  requireAdmin,
  signSessionToken,
  validateStrongPassword,
  verifyOtpHash,
  verifyPassword,
  verifySessionToken,
  type AuthenticatedRequest,
} from '../security.js';
import {
  analyzeMarketData,
  detectMarketStructure,
  evaluateDirectionalHistoricalWinRate,
  validateBarsQuality,
} from './aiAnalyzer.js';
import {
  analyzeMarketStructureDetailed,
  detectCandlestickPatterns,
} from './patternDetector.js';
import {
  clearHistoricalMatcherCache,
  computeSetupSimilarity,
  evaluateSubsequentOutcome,
  findSimilarHistoricalSetups,
} from './similarSetupMatcher.js';
import {
  rangePresetToSeconds,
  timeframeToSeconds,
  type OhlcvBar,
  type Timeframe,
} from '../providers/types.js';
import {
  deduplicateNewsItems,
  formatToIst,
  normalizeUrlForDedup,
  type MarketNewsItem,
} from '../services/newsIntelligence.js';
import { findInstrument, MARKET_CATALOG } from '../providers/catalog.js';
import { fetchIndiaCandles, fetchIndiaQuote } from '../providers/indiaProvider.js';
import {
  getProviderHealthSnapshot,
  searchCatalogInstruments,
} from '../providers/marketService.js';
import http from 'node:http';
import express from 'express';
import { createApiRateLimiters } from '../middleware/rateLimiters.js';
import { parseRetryAfterMs, providerHealth } from '../providers/adapters/baseAdapter.js';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db, initDatabase } from '../db.js';
import {
  ANNUAL_MONTHLY_EQUIVALENT_INR,
  ANNUAL_PRICE_INR,
  ANNUAL_SAVINGS_INR,
  AnalysisQuotaError,
  FREE_LIFETIME_AI_CREDITS,
  MONTHLY_PRICE_INR,
  SUBSCRIPTION_PLANS,
  finalizeAnalysisCredit,
  getSubscriptionSnapshot,
  releaseAnalysisCreditOnFailure,
  reserveAnalysisCredit,
} from '../services/subscriptions.js';
import {
  computeRazorpayPaymentSignature,
  computeRazorpayWebhookSignature,
  createSubscriptionOrder,
  processSignedRazorpayWebhook,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import {
  assessSignupRisk,
  canonicalizeEmail,
  isDisposableEmail,
} from '../services/abuseService.js';
import {
  isRequestHttps,
  redactSensitiveFields,
} from '../services/monitoring.js';

function makeDeterministicTrendBars(count: number): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Deterministic wave + gentle trend for math verification only (unit test fixture)
    const delta = Math.sin(i * 0.35) * 2.5 + 0.2;
    const open = price;
    const close = Math.max(10, price + delta);
    const high = Math.max(open, close) + 1.2;
    const low = Math.min(open, close) - 1.1;
    bars.push({
      time: 1700000000 + i * 3600,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1000 + i * 10,
    });
    price = close;
  }
  return bars;
}

describe('Technical Indicators Engine', () => {
  it('computes SMA accurately', () => {
    const sma = computeSma([10, 20, 30, 40, 50], 3);
    assert.deepEqual(sma, [null, null, 20, 30, 40]);
  });

  it('computes EMA with exact SMA seed', () => {
    const ema = computeEma([10, 20, 30, 40], 3);
    assert.equal(ema[0], null);
    assert.equal(ema[1], null);
    assert.equal(ema[2], 20);
    // k = 2/(3+1) = 0.5 -> 40*0.5 + 20*0.5 = 30
    assert.equal(ema[3], 30);
  });

  it('computes RSI within [0, 100]', () => {
    const bars = makeDeterministicTrendBars(80);
    const rsi = computeRsi(
      bars.map((b) => b.close),
      14
    );
    const nonNull = rsi.filter((v): v is number => v !== null);
    assert.ok(nonNull.length > 50);
    for (const v of nonNull) {
      assert.ok(v >= 0 && v <= 100, `RSI out of bounds: ${v}`);
    }
  });

  it('computes MACD, Bollinger Bands, VWAP, and full bundle', () => {
    const bars = makeDeterministicTrendBars(120);
    const closes = bars.map((b) => b.close);
    const macd = computeMacd(closes);
    const bb = computeBollingerBands(closes, 20, 2);
    const vwap = computeVwap(bars);
    const bundle = computeIndicatorBundle(bars);

    assert.ok(macd.histogram[119] !== null);
    assert.ok(bb.upper[119]! > bb.middle[119]!);
    assert.ok(bb.middle[119]! > bb.lower[119]!);
    assert.ok(vwap[119]! > 0);
    assert.equal(bundle.series.time.length, 120);
    assert.ok(bundle.summary.latestClose > 0);
  });
});

describe('Backtesting Engine', () => {
  it('runs EMA crossover backtest and tracks equity & metrics', () => {
    const bars = makeDeterministicTrendBars(150);
    const result = runBacktest(bars, {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      strategy: 'EMA_CROSSOVER',
      initialCapital: 10000,
      positionSizePct: 100,
      stopLossPct: 3,
      takeProfitPct: 6,
      feeBps: 10,
      fastPeriod: 9,
      slowPeriod: 21,
    });

    assert.equal(result.barsAnalyzed, 150);
    assert.equal(result.equityCurve.length, 148);
    assert.ok(result.finalCapital > 0);
    assert.ok(result.maxDrawdownPct >= 0);
    assert.ok(result.totalTrades >= 1);
    assert.ok(result.totalCostsPaid >= 0);
    assert.ok(result.disclaimer.includes('NOT indicative or guaranteed'));
  });

  it('prevents look-ahead bias: modifying future bars after bar K does not alter trades entered before K', () => {
    const baseBars = makeDeterministicTrendBars(120);
    const alteredFuture = baseBars.map((b, idx) =>
      idx > 80
        ? { ...b, open: b.open * 3, high: b.high * 3, low: b.low * 3, close: b.close * 3 }
        : { ...b }
    );

    const cfg = {
      symbol: 'BTCUSDT',
      timeframe: '1h' as const,
      strategy: 'EMA_CROSSOVER' as const,
      initialCapital: 10000,
      positionSizePct: 100,
      stopLossPct: 3,
      takeProfitPct: 6,
      brokerageBps: 10,
      taxBps: 5,
      slippageBps: 5,
      fastPeriod: 9,
      slowPeriod: 21,
    };

    const r1 = runBacktest(baseBars, cfg);
    const r2 = runBacktest(alteredFuture, cfg);

    const cutoffTime = baseBars[79].time;
    const early1 = r1.trades.filter((t) => t.exitTime <= cutoffTime);
    const early2 = r2.trades.filter((t) => t.exitTime <= cutoffTime);
    assert.deepEqual(early1, early2);
  });

  it('deducts brokerage, taxes, and slippage so net return is lower than gross return', () => {
    const bars = makeDeterministicTrendBars(140);
    const r = runBacktest(bars, {
      symbol: 'BTCUSDT',
      timeframe: '1h',
      strategy: 'MACD_MOMENTUM',
      initialCapital: 10000,
      positionSizePct: 100,
      stopLossPct: 2,
      takeProfitPct: 5,
      brokerageBps: 15,
      taxBps: 10,
      slippageBps: 10,
    });
    assert.ok(r.totalCostsPaid > 0);
    assert.ok(r.totalReturnPct < r.grossReturnPct);
  });

  it('rejects insufficient bars cleanly', () => {
    const shortBars = makeDeterministicTrendBars(15);
    assert.throws(() =>
      runBacktest(shortBars, {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        strategy: 'RSI_MEAN_REVERSION',
        initialCapital: 10000,
        positionSizePct: 100,
        stopLossPct: 2,
        takeProfitPct: 4,
        feeBps: 10,
      })
    );
  });
});

describe('Security & Encryption', () => {
  it('hashes and verifies passwords with bcrypt and enforces strong password rules', () => {
    const hash = hashPassword('StrongTraderPass!2026');
    assert.ok(hash.startsWith('$2a$') || hash.startsWith('$2b$'));
    assert.ok(verifyPassword('StrongTraderPass!2026', hash));
    assert.equal(verifyPassword('WrongPass', hash), false);
    assert.ok(validateStrongPassword('weak') !== null);
    assert.equal(validateStrongPassword('StrongPass!2026'), null);
  });

  it('hashes OTPs with HMAC-SHA256 without storing plain-text OTPs', () => {
    const otp = '482910';
    const hashed = hashOtp(otp, 'user@example.com', 'REGISTER_EMAIL');
    assert.notEqual(hashed, otp);
    assert.equal(hashed.length, 64);
    assert.equal(verifyOtpHash(otp, 'user@example.com', 'REGISTER_EMAIL', hashed), true);
    assert.equal(verifyOtpHash('000000', 'user@example.com', 'REGISTER_EMAIL', hashed), false);
  });

  it('encrypts and decrypts BYOK API keys with AES-256-GCM', () => {
    const secret = 'td_live_example_key_987654321';
    const wrapped = encryptSecret(secret);
    assert.notEqual(wrapped, secret);
    assert.equal(decryptSecret(wrapped), secret);
  });

  it('signs and verifies HMAC session tokens', () => {
    const token = signSessionToken({ userId: 'u-1', email: 'a@b.com', role: 'user' });
    const parsed = verifySessionToken(token);
    assert.equal(parsed?.userId, 'u-1');
    assert.equal(verifySessionToken(`${token}tampered`), null);
  });
});

describe('Licensed Feed Honesty Guard (No Fake NSE/BSE Data)', () => {
  it('returns UNCONFIGURED_LICENSED_FEED with zero synthetic prices when no key is configured', async () => {
    const nifty = findInstrument('NIFTY50');
    assert.ok(nifty);
    const quote = await fetchIndiaQuote(nifty, {});
    const candles = await fetchIndiaCandles(nifty, '1h', 100, {});

    if (
      !process.env.TWELVEDATA_API_KEY &&
      !process.env.UPSTOX_ACCESS_TOKEN &&
      !process.env.ALPHAVANTAGE_API_KEY
    ) {
      assert.equal(quote.status, 'UNCONFIGURED_LICENSED_FEED');
      assert.equal(quote.price, null);
      assert.equal(candles.status, 'UNCONFIGURED_LICENSED_FEED');
      assert.equal(candles.bars.length, 0);
    }
  });

  it('searches instruments accurately across NSE, BSE, Indices, and Crypto', () => {
    const nifty = searchCatalogInstruments('NIFTY', 'INDIA_INDEX');
    assert.ok(nifty.some((i) => i.symbol === 'NIFTY50'));
    assert.ok(searchCatalogInstruments('RELIANCE').length >= 2);
    assert.equal(searchCatalogInstruments('').length, MARKET_CATALOG.length);
  });

  it('registers all Indian retail broker adapters as non-commercial and tracks rate-limit backoff', () => {
    const health = getProviderHealthSnapshot();
    const byId = new Map(health.providers.map((p) => [p.id, p]));
    for (const brokerId of ['upstox', 'dhanhq', 'angelone', 'kite']) {
      const rec = byId.get(brokerId);
      assert.ok(rec, `Missing provider health record for ${brokerId}`);
      assert.equal(rec.commercialDisplayAllowed, false);
    }

    providerHealth.register({
      id: 'test_rate_limit',
      name: 'Test Adapter',
      markets: ['CRYPTO'],
      configured: true,
      commercialDisplayAllowed: false,
      licenseNotice: 'Test',
    });
    providerHealth.recordError('test_rate_limit', 'HTTP 429', 429);
    assert.equal(providerHealth.isInBackoff('test_rate_limit'), true);

    assert.equal(parseRetryAfterMs('12'), 12000);
    providerHealth.recordError('test_rate_limit', 'HTTP 429', 429, 25000);
    const updated = providerHealth.getAll().find((p) => p.id === 'test_rate_limit');
    assert.ok(updated?.backoffUntil);
    assert.ok(new Date(updated!.backoffUntil!).getTime() - Date.now() >= 20000);
  });

  it('enforces tiered API rate limits with JSON 429 + Retry-After while exempting /api/health', async () => {
    const testApp = express();
    const { marketReadRateLimiter, generalApiRateLimiter } = createApiRateLimiters({
      windowMs: 60_000,
      marketReadLimit: 3,
      generalApiLimit: 2,
    });
    testApp.use('/api', marketReadRateLimiter);
    testApp.use('/api', generalApiRateLimiter);
    testApp.get('/api/health', (_req, res) => res.json({ ok: true }));
    testApp.get('/api/markets/ping', (_req, res) => res.json({ ok: true }));
    testApp.get('/api/account/ping', (_req, res) => res.json({ ok: true }));

    const srv = http.createServer(testApp);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Health checks must never be rate-limited even past bucket thresholds
      for (let i = 0; i < 6; i++) {
        const h = await fetch(`${base}/api/health`);
        assert.equal(h.status, 200);
      }

      // Market reads get independent higher bucket (3 allowed, 4th returns structured JSON 429)
      for (let i = 0; i < 3; i++) {
        const m = await fetch(`${base}/api/markets/ping`);
        assert.equal(m.status, 200);
      }
      const mBlocked = await fetch(`${base}/api/markets/ping`);
      assert.equal(mBlocked.status, 429);
      assert.ok(Number(mBlocked.headers.get('retry-after')) >= 1);
      const mBody = (await mBlocked.json()) as {
        error?: string;
        code?: string;
        retryAfterSeconds?: number;
      };
      assert.equal(mBody.code, 'RATE_LIMITED');
      assert.ok(mBody.error && mBody.error.includes('market-data'));
      assert.ok((mBody.retryAfterSeconds ?? 0) >= 1);

      // General API bucket stays independent of market reads (2 allowed, 3rd returns 429)
      assert.equal((await fetch(`${base}/api/account/ping`)).status, 200);
      assert.equal((await fetch(`${base}/api/account/ping`)).status, 200);
      const gBlocked = await fetch(`${base}/api/account/ping`);
      assert.equal(gBlocked.status, 429);
      const gBody = (await gBlocked.json()) as { code?: string };
      assert.equal(gBody.code, 'RATE_LIMITED');
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});

describe('AI Analysis Engine & WAIT Guards', () => {
  it('flags stale or insufficient bars and forces WAIT / NO TRADE', async () => {
    const btc = findInstrument('BTCUSDT')!;
    const shortBars = makeDeterministicTrendBars(30);
    const qShort = validateBarsQuality(shortBars, '1h', 'CRYPTO');
    assert.equal(qShort.valid, false);

    // Bars from year 2023 -> stale relative to current time
    const staleBars = makeDeterministicTrendBars(80);
    const qStale = validateBarsQuality(staleBars, '1h', 'CRYPTO');
    assert.equal(qStale.isStale, true);

    const res = await analyzeMarketData({
      instrument: btc,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: staleBars,
        source: 'Test',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(res.signal, 'WAIT');
    assert.equal(res.entryPrice, null);
    assert.ok(res.performanceDisclaimer.includes('NOT a backtested win rate'));
  });

  it('produces full structured LONG/SHORT/WAIT analysis with R:R on fresh uptrending bars', async () => {
    const btc = findInstrument('BTCUSDT')!;
    const nowSec = Math.floor(Date.now() / 1000);
    // Construct fresh steady uptrend with pullbacks so RSI stays in healthy 55-68 momentum zone
    const freshBars: OhlcvBar[] = [];
    let p = 40000;
    for (let i = 0; i < 90; i++) {
      const open = p;
      const wave = i % 5 === 0 ? -90 : 75;
      const close = p + wave;
      freshBars.push({
        time: nowSec - (89 - i) * 3600,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + 60).toFixed(2)),
        low: Number((Math.min(open, close) - 50).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 1200 + i * 20,
      });
      p = close;
    }

    const structure = detectMarketStructure(freshBars);
    assert.ok(['HH/HL UPTREND', 'CONSOLIDATION'].includes(structure));

    const res = await analyzeMarketData({
      instrument: btc,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: freshBars,
        source: 'Test',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(res.dataQuality.valid, true);
    assert.equal(res.signal, 'LONG');
    assert.ok(res.entryPrice !== null && res.stopLoss !== null);
    assert.ok(res.target1! > res.entryPrice! && res.target2! > res.target1! && res.target3! > res.target2!);
    assert.ok((res.riskRewardRatio ?? 0) >= 1.2);
    assert.ok(res.bullishReasons.length >= 1);
    assert.ok(res.invalidationConditions.length >= 1);
    assert.ok(res.summary.dema20 !== null && typeof res.summary.adx14 === 'number');
    assert.ok(res.summary.ema20 !== null && res.summary.ema50 !== null && res.summary.ema100 === null);
    assert.equal(res.researchReport.length, 10);
    assert.equal(res.researchReport[0].title, 'Market Overview');
    assert.equal(res.researchReport[9].title, 'Final Trading Setup');
  });
});

describe('News & Market Intelligence Engine', () => {
  it('formats real UTC dates cleanly to IST and rejects invalid dates', () => {
    const ist = formatToIst('2026-12-05T13:30:00Z');
    assert.ok(ist && ist.includes('IST'));
    assert.ok(ist.includes('07:00'));
    assert.equal(formatToIst('not-a-valid-date'), null);
  });

  it('prevents duplicate news by normalized URL and near-identical headlines', () => {
    assert.equal(
      normalizeUrlForDedup('https://Example.com/news/nifty/?utm_source=x&id=1'),
      'example.com/news/nifty?id=1'
    );

    const baseItem: MarketNewsItem = {
      id: '1',
      title: 'RBI keeps repo rate unchanged at 6.5 percent amid inflation watch',
      url: 'https://example.com/a?utm_source=rss',
      source: 'Economic Times Markets',
      category: 'ECONOMIC_CALENDAR',
      publishedAt: '2026-12-05T10:00:00Z',
      publishedAtIst: '05 Dec 2026, 03:30 pm IST',
      relatedAsset: 'NIFTY50',
      sentiment: 'NEUTRAL',
      impact: 'HIGH',
      confirmedFactSummary: 'RBI MPC voted to hold repo rate.',
      aiImpactExplanation: 'Rate stability supports banking multiples.',
    };

    const dupUrl: MarketNewsItem = { ...baseItem, id: '2', url: 'https://example.com/a' };
    const dupHeadline: MarketNewsItem = {
      ...baseItem,
      id: '3',
      url: 'https://another-site.com/rbi-repo-rate',
      title: 'RBI keeps repo rate unchanged at 6.5 percent amid inflation monitoring',
    };
    const distinct: MarketNewsItem = {
      ...baseItem,
      id: '4',
      url: 'https://example.com/btc-etf',
      title: 'Bitcoin spot ETF records strong institutional inflows in US session',
      category: 'CRYPTO',
      relatedAsset: 'BTCUSDT',
    };

    const result = deduplicateNewsItems([baseItem, dupUrl, dupHeadline, distinct]);
    assert.equal(result.length, 2);
    assert.equal(result[0].id, '1');
    assert.equal(result[1].id, '4');
  });
});

describe('Subscription Plans, AI Credit Ledger & Razorpay Security', () => {
  it('enforces exact ₹1,999 Monthly Premium and ₹23,599 Yearly Premium pricing with unlimited active paid AI access', () => {
    assert.equal(FREE_LIFETIME_AI_CREDITS, 10);
    assert.equal(MONTHLY_PRICE_INR, 1999);
    assert.equal(ANNUAL_PRICE_INR, 23599);
    assert.equal(ANNUAL_MONTHLY_EQUIVALENT_INR, 23988);
    assert.equal(ANNUAL_SAVINGS_INR, 389);

    const monthly = SUBSCRIPTION_PLANS.find((p) => p.id === 'monthly')!;
    const annual = SUBSCRIPTION_PLANS.find((p) => p.id === 'annual')!;
    assert.equal(monthly.priceInr, 1999);
    assert.equal(monthly.durationMonths, 1);
    assert.equal(monthly.fairUseDailyLimit, null);
    assert.equal(annual.priceInr, 23599);
    assert.equal(annual.durationMonths, 12);
    assert.equal(annual.fairUseDailyLimit, null);
  });

  it('tracks 10 lifetime free AI credits, refunds failed runs, prevents duplicate deductions, and handles signed Razorpay lifecycle', async () => {
    initDatabase();
    const userId = `test-user-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, name, role, email_verified, is_active, created_at)
       VALUES (?, ?, 'Credit Tester', 'user', 1, 1, ?)`
    ).run(userId, `${userId}@example.com`, now);

    try {
      // 1. Fresh verified account starts with 10/10 lifetime credits
      let snap = getSubscriptionSnapshot(userId);
      assert.equal(snap.credits.freeTotal, 10);
      assert.equal(snap.credits.freeRemaining, 10);

      // 2. Failed analysis releases credit back cleanly (0 deduction)
      const failedRes = reserveAnalysisCredit({
        userId,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        idempotencyKey: 'req-fail-1',
      });
      releaseAnalysisCreditOnFailure(userId, failedRes.ledgerId);
      snap = getSubscriptionSnapshot(userId);
      assert.equal(snap.credits.freeRemaining, 10);

      // 3. Duplicate idempotencyKey never deducts twice
      const okRes1 = reserveAnalysisCredit({
        userId,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        idempotencyKey: 'req-dup-1',
      });
      finalizeAnalysisCredit(userId, okRes1.ledgerId);
      const okResDup = reserveAnalysisCredit({
        userId,
        symbol: 'BTCUSDT',
        timeframe: '1h',
        idempotencyKey: 'req-dup-1',
      });
      assert.equal(okResDup.alreadyCompleted, true);
      snap = getSubscriptionSnapshot(userId);
      assert.equal(snap.credits.freeRemaining, 9);

      // 4. Exhaust remaining 9 lifetime credits -> 11th request throws 402
      for (let i = 2; i <= 10; i += 1) {
        const res = reserveAnalysisCredit({
          userId,
          symbol: 'BTCUSDT',
          timeframe: '1h',
          idempotencyKey: `req-ok-${i}`,
        });
        finalizeAnalysisCredit(userId, res.ledgerId);
      }
      snap = getSubscriptionSnapshot(userId);
      assert.equal(snap.credits.freeRemaining, 0);
      assert.equal(snap.credits.canRunAnalysis, false);

      assert.throws(
        () =>
          reserveAnalysisCredit({
            userId,
            symbol: 'BTCUSDT',
            timeframe: '1h',
            idempotencyKey: 'req-11-blocked',
          }),
        (err: unknown) => err instanceof AnalysisQuotaError && err.statusCode === 402
      );

      // 5. Razorpay signature verification & signed webhook lifecycle
      const order = await createSubscriptionOrder({ userId, planId: 'annual' });
      assert.equal(order.amountInr, 23599);
      assert.equal(order.amountPaise, 2359900);

      const payId = `pay_test_${crypto.randomBytes(6).toString('hex')}`;
      const validSig = computeRazorpayPaymentSignature(
        order.razorpayOrderId,
        payId,
        config.sessionSecret
      );
      assert.equal(
        verifyRazorpayPaymentSignature({
          orderId: order.razorpayOrderId,
          paymentId: payId,
          signature: validSig,
          isSandbox: true,
        }),
        true
      );
      assert.equal(
        verifyRazorpayPaymentSignature({
          orderId: order.razorpayOrderId,
          paymentId: payId,
          signature: `${validSig.slice(0, -4)}0000`,
          isSandbox: true,
        }),
        false
      );

      // Simulate pending -> captured -> duplicate webhook -> refunded
      const pendingBody = Buffer.from(
        JSON.stringify({
          event: 'payment.authorized',
          payload: {
            payment: {
              entity: {
                id: payId,
                order_id: order.razorpayOrderId,
                amount: 2359900,
                method: 'upi',
              },
            },
          },
        }),
        'utf8'
      );
      assert.equal(verifyRazorpayWebhookSignature(pendingBody, 'bad-sig', true), false);
      const pendingSig = computeRazorpayWebhookSignature(pendingBody, config.sessionSecret);
      const pendRes = processSignedRazorpayWebhook({
        rawBody: pendingBody,
        signature: pendingSig,
        eventIdHeader: `evt_pend_${userId}`,
        allowSandboxSecret: true,
      });
      assert.equal(pendRes.duplicate, false);
      assert.equal(getSubscriptionSnapshot(userId).isPaidActive, false);

      const capturedBody = Buffer.from(
        JSON.stringify({
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: payId,
                order_id: order.razorpayOrderId,
                amount: 2359900,
                method: 'upi',
              },
            },
          },
        }),
        'utf8'
      );
      const capSig = computeRazorpayWebhookSignature(capturedBody, config.sessionSecret);
      const capRes1 = processSignedRazorpayWebhook({
        rawBody: capturedBody,
        signature: capSig,
        eventIdHeader: `evt_cap_${userId}`,
        allowSandboxSecret: true,
      });
      assert.equal(capRes1.duplicate, false);
      const capResDup = processSignedRazorpayWebhook({
        rawBody: capturedBody,
        signature: capSig,
        eventIdHeader: `evt_cap_${userId}`,
        allowSandboxSecret: true,
      });
      assert.equal(capResDup.duplicate, true);

      const activeSnap = getSubscriptionSnapshot(userId);
      assert.equal(activeSnap.planId, 'annual');
      assert.equal(activeSnap.isPaidActive, true);
      assert.ok((activeSnap.daysRemaining ?? 0) >= 360);

      // Refund revokes paid subscription entitlement
      const refundBody = Buffer.from(
        JSON.stringify({
          event: 'payment.refunded',
          payload: {
            refund: {
              entity: {
                id: `rfnd_${crypto.randomBytes(4).toString('hex')}`,
                payment_id: payId,
                notes: { reason: 'Unit test refund' },
              },
            },
          },
        }),
        'utf8'
      );
      const refundSig = computeRazorpayWebhookSignature(refundBody, config.sessionSecret);
      processSignedRazorpayWebhook({
        rawBody: refundBody,
        signature: refundSig,
        eventIdHeader: `evt_ref_${userId}`,
        allowSandboxSecret: true,
      });
      const refundedSnap = getSubscriptionSnapshot(userId);
      assert.equal(refundedSnap.planId, 'free');
      assert.equal(refundedSnap.isPaidActive, false);
      assert.equal(refundedSnap.status, 'refunded');
    } finally {
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      db.prepare('DELETE FROM razorpay_webhook_events WHERE event_id LIKE ?').run(`%${userId}%`);
    }
  });
});

describe('Account Security, Canonical Identity, Abuse Detection & RBAC', () => {
  it('canonicalizes emails against +alias and Gmail dot tricks and blocks disposable domains', () => {
    assert.equal(canonicalizeEmail('Alice.Smith+promo@gmail.com'), 'alicesmith@gmail.com');
    assert.equal(canonicalizeEmail('Alice.Smith+vip@googlemail.com'), 'alicesmith@gmail.com');
    assert.equal(canonicalizeEmail('Bob+trading@outlook.com'), 'bob@outlook.com');
    assert.equal(isDisposableEmail('throwaway@mailinator.com'), true);
    assert.equal(isDisposableEmail('trader@gmail.com'), false);
  });

  it('enforces unique canonical mailbox, OTP prerequisite, DB validation triggers, RBAC, and secret redaction', () => {
    initDatabase();
    const uid = `sec-user-${crypto.randomUUID()}`;
    const baseEmail = `sec.${uid.slice(0, 8)}@gmail.com`;
    const canonical = canonicalizeEmail(baseEmail);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (
         id, email, canonical_email, name, role, email_verified, mobile_verified, is_active, created_at
       ) VALUES (?, ?, ?, 'Unverified User', 'user', 0, 0, 1, ?)`
    ).run(uid, baseEmail, canonical, now);

    try {
      // 1. Unverified account cannot consume free AI credits before OTP verification
      assert.throws(
        () =>
          reserveAnalysisCredit({
            userId: uid,
            symbol: 'BTCUSDT',
            timeframe: '1h',
            idempotencyKey: `unverified-${uid}`,
          }),
        (err: unknown) => err instanceof AnalysisQuotaError && err.code === 'ACCOUNT_UNVERIFIED'
      );

      // 2. Sub-addressing alias on same canonical Gmail mailbox is blocked
      const aliasRisk = assessSignupRisk({
        channel: 'email',
        rawIdentifier: `sec${uid.slice(0, 8)}+farm1@googlemail.com`,
        ipAddress: '10.0.0.5',
      });
      assert.equal(aliasRisk.allowed, false);
      assert.equal(aliasRisk.abuseStatus, 'FLAGGED');

      // 3. Disposable domain blocked cleanly
      const dispRisk = assessSignupRisk({
        channel: 'email',
        rawIdentifier: `fake-${uid.slice(0, 6)}@yopmail.com`,
      });
      assert.equal(dispRisk.allowed, false);

      // 4. DB validation trigger prevents negative or out-of-bounds free credits
      db.prepare(
        `INSERT INTO subscriptions (user_id, plan_id, status, billing_cycle, free_credits_total, free_credits_used, updated_at)
         VALUES (?, 'free', 'active', 'free', 10, 0, ?)`
      ).run(uid, now);
      assert.throws(() => {
        db.prepare('UPDATE subscriptions SET free_credits_used = 15 WHERE user_id = ?').run(uid);
      }, /DB_VALIDATION_FAILED/);

      // 5. Role-based admin middleware rejects unauthenticated (401) & non-admin user (403)
      let statusCaptured = 0;
      let nextCalled = false;
      const mockRes = () =>
        ({
          status(code: number) {
            statusCaptured = code;
            return this;
          },
          json() {
            return this;
          },
        }) as unknown as import('express').Response;

      requireAdmin({} as AuthenticatedRequest, mockRes(), () => {
        nextCalled = true;
      });
      assert.equal(statusCaptured, 401);
      assert.equal(nextCalled, false);

      statusCaptured = 0;
      requireAdmin(
        { user: { userId: uid, email: baseEmail, role: 'user', exp: 9999999999 } } as AuthenticatedRequest,
        mockRes(),
        () => {
          nextCalled = true;
        }
      );
      assert.equal(statusCaptured, 403);
      assert.equal(nextCalled, false);

      statusCaptured = 0;
      requireAdmin(
        { user: { userId: uid, email: baseEmail, role: 'admin', exp: 9999999999 } } as AuthenticatedRequest,
        mockRes(),
        () => {
          nextCalled = true;
        }
      );
      assert.equal(nextCalled, true);

      // 6. Structured log redaction & HTTPS check
      const redacted = redactSensitiveFields({
        email: 'trader@example.com',
        password: 'MySecretPassword!1',
        otp: '123456',
        razorpay_signature: 'sig_abc',
        nested: { apiKey: 'live_key_999' },
      }) as Record<string, unknown>;
      assert.equal(redacted.password, '[REDACTED]');
      assert.equal(redacted.otp, '[REDACTED]');
      assert.equal(redacted.razorpay_signature, '[REDACTED]');
      assert.equal((redacted.nested as Record<string, unknown>).apiKey, '[REDACTED]');
      assert.equal(redacted.email, 'trader@example.com');

      assert.equal(
        isRequestHttps({ secure: false, headers: { 'x-forwarded-proto': 'https' } } as unknown as import('express').Request),
        true
      );
      assert.equal(
        isRequestHttps({ secure: false, headers: { 'x-forwarded-proto': 'http' } } as unknown as import('express').Request),
        false
      );
    } finally {
      db.prepare('DELETE FROM security_incidents WHERE identifier_masked LIKE ?').run(`%${uid.slice(0, 6)}%`);
      db.prepare('DELETE FROM security_incidents WHERE incident_type IN (?, ?) AND created_at >= ?').run(
        'ALIAS_ABUSE',
        'DISPOSABLE_EMAIL',
        now
      );
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
  });
});

function makeDowntrendBars(count: number): OhlcvBar[] {
  const nowSec = Math.floor(Date.now() / 1000);
  const start = nowSec - count * 3600;
  const bars: OhlcvBar[] = [];
  let price = 42000;
  for (let i = 0; i < count; i++) {
    // Steady LH/LL downtrend with brief 1-bar pullbacks matching upBars symmetry
    const step = (i % 8 === 0 ? 75 : -105) + Math.sin(i * 0.35) * 35;
    const open = price;
    const close = Math.max(100, price + step);
    const high = Math.max(open, close) + 60;
    const low = Math.min(open, close) - 70;
    bars.push({
      time: start + i * 3600,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1400 + (i % 5) * 200,
    });
    price = close;
  }
  return bars;
}

describe('Upgraded AI 1:2 R:R, Short/Long OOS Backtests, Patterns & Range Presets', () => {
  it('enforces minimum 1:2 Risk-to-Reward for both LONG and SHORT and evaluates both candidates', async () => {
    const inst = findInstrument('BTCUSDT')!;
    const nowSec = Math.floor(Date.now() / 1000);
    const upBars: OhlcvBar[] = [];
    let p = 30000;
    for (let i = 0; i < 240; i++) {
      const step = (i % 8 === 0 ? -90 : 120) + Math.sin(i * 0.35) * 40;
      const open = p;
      const close = Math.max(100, p + step);
      upBars.push({
        time: nowSec - (240 - i) * 3600,
        open,
        high: Math.max(open, close) + 70,
        low: Math.min(open, close) - 60,
        close,
        volume: 2000,
      });
      p = close;
    }

    const longRes = await analyzeMarketData({
      instrument: inst,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: upBars,
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(longRes.signal, 'LONG');
    assert.ok((longRes.riskRewardRatio ?? 0) >= 2.0);
    assert.ok(longRes.longSetup.suitable);
    assert.ok(longRes.shortSetup.aiConfidence < longRes.longSetup.aiConfidence);
    assert.equal(
      Number((longRes.entryPrice! - longRes.stopLoss!).toFixed(2)),
      Number(longRes.riskAmount!.toFixed(2))
    );

    const downBars = makeDowntrendBars(240);
    const shortRes = await analyzeMarketData({
      instrument: inst,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: downBars,
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(shortRes.signal, 'SHORT');
    assert.ok((shortRes.riskRewardRatio ?? 0) >= 2.0);
    assert.ok(shortRes.target1! < shortRes.entryPrice! && shortRes.stopLoss! > shortRes.entryPrice!);
    assert.equal(
      Number((shortRes.stopLoss! - shortRes.entryPrice!).toFixed(2)),
      Number(shortRes.riskAmount!.toFixed(2))
    );
  });

  it('computes independent OOS historical win-rates or flags insufficient history honestly', () => {
    const shortSample = makeDowntrendBars(60);
    const insuff = evaluateDirectionalHistoricalWinRate({
      bars: shortSample,
      symbol: 'BTCUSDT',
      timeframe: '1h',
      direction: 'LONG',
    });
    assert.equal(insuff.insufficientData, true);
    assert.equal(insuff.winRatePct, null);

    // Rich oscillating history triggers multiple setups across both LONG & SHORT independently
    const bars: OhlcvBar[] = [];
    const nowSec = Math.floor(Date.now() / 1000);
    let price = 1000;
    for (let i = 0; i < 600; i++) {
      const wave = Math.sin(i * 0.11) * 18;
      const open = price;
      const close = Math.max(50, price + wave);
      bars.push({
        time: nowSec - (600 - i) * 3600,
        open,
        high: Math.max(open, close) + 8,
        low: Math.min(open, close) - 8,
        close,
        volume: 1500,
      });
      price = close;
    }
    const longStats = evaluateDirectionalHistoricalWinRate({
      bars,
      symbol: 'BTCUSDT',
      timeframe: '1h',
      direction: 'LONG',
    });
    const shortStats = evaluateDirectionalHistoricalWinRate({
      bars,
      symbol: 'BTCUSDT',
      timeframe: '1h',
      direction: 'SHORT',
    });
    assert.ok(longStats.testPeriod.barsTested > 200);
    assert.ok(shortStats.testPeriod.barsTested > 200);
    assert.notEqual(longStats.direction, shortStats.direction);
  });

  it('detects authentic candlestick patterns (Bullish Engulfing), FVG structures, and historical range presets', () => {
    const bars = makeDeterministicTrendBars(60);
    const lastT = bars[bars.length - 1].time;
    // Construct explicit Bullish Engulfing + FVG at tail
    bars.push(
      { time: lastT + 3600, open: 150, high: 152, low: 140, close: 141, volume: 1000 },
      { time: lastT + 7200, open: 140, high: 158, low: 139, close: 156, volume: 2200 }
    );
    const cs = detectCandlestickPatterns(bars, '1h');
    assert.ok(cs.some((p) => p.name === 'Bullish Engulfing' && p.bias === 'BULLISH'));

    const ms = analyzeMarketStructureDetailed(bars, '1h');
    assert.ok(ms.pivots.length > 0);

    assert.equal(rangePresetToSeconds('1D'), 86400);
    assert.equal(rangePresetToSeconds('1Y'), 365 * 86400);
    assert.equal(rangePresetToSeconds('2Y'), 2 * 365 * 86400);
    assert.equal(rangePresetToSeconds('3Y'), 3 * 365 * 86400);
    assert.equal(rangePresetToSeconds('5Y'), 5 * 365 * 86400);
    assert.equal(rangePresetToSeconds('ALL'), 10 * 365 * 86400);
  });
});

describe('Historical Similar Setup Matching Engine', () => {
  it('matches similar historical setups causally with non-overlapping spacing and exact 100% split', () => {
    const bars: OhlcvBar[] = [];
    const baseTime = 1_700_000_000;
    let price = 100;
    for (let i = 0; i < 650; i++) {
      // Repeating 40-bar cycle so current bar setup recurs cleanly in history
      const phase = i % 40;
      const drift = phase < 20 ? 0.6 : -0.55;
      const open = price;
      const close = Math.max(10, open + drift + Math.sin(i * 0.4) * 0.35);
      const high = Math.max(open, close) + 0.5;
      const low = Math.min(open, close) - 0.5;
      bars.push({
        time: baseTime + i * 3600,
        open,
        high,
        low,
        close,
        volume: 1500 + (i % 7) * 120,
      });
      price = close;
    }

    const result = findSimilarHistoricalSetups({
      bars,
      symbol: 'BTCUSDT',
      timeframe: '1h',
      similarityThreshold: 68,
      evaluationHorizonBars: 24,
      minimumSampleSize: 8,
    });

    assert.equal(result.insufficientData, false);
    assert.ok(result.validClassifiedOutcomes >= 8);
    assert.equal(
      result.validClassifiedOutcomes,
      result.bullishCount + result.bearishCount
    );
    assert.equal(
      result.similarSetupsFound,
      result.bullishCount + result.bearishCount + result.ambiguousCount + result.unresolvedCount
    );
    assert.ok(result.bullishPct !== null && result.bearishPct !== null);
    assert.ok(Math.abs(result.bullishPct! + result.bearishPct! - 100) <= 0.2);

    for (const m of result.matches) {
      assert.ok(m.similarityScore >= 68);
      assert.ok(m.entryPrice > 0);
      assert.ok(m.upThresholdPrice > m.entryPrice);
      assert.ok(m.downThresholdPrice < m.entryPrice);
    }

    const sortedByIdx = [...result.matches].sort((a, b) => a.barIndex - b.barIndex);
    for (let i = 1; i < sortedByIdx.length; i++) {
      const requiredGap = Math.max(8, sortedByIdx[i - 1].barsToResolution);
      assert.ok(
        sortedByIdx[i].barIndex - sortedByIdx[i - 1].barIndex >= requiredGap,
        'matches must respect non-overlapping cooldown'
      );
    }
  });

  it('excludes ambiguous intra-bar dual-hits and unresolved outcomes from probability denominator', () => {
    const baseTime = 1_700_000_000;
    // Direct outcome evaluator edge cases:
    // 1. Single candle piercing both +1.5 ATR and -1.5 ATR without gap -> AMBIGUOUS
    const dualHitBars: OhlcvBar[] = [
      { time: baseTime, open: 99, high: 101, low: 98, close: 100, volume: 1000 },
      { time: baseTime + 3600, open: 100, high: 105, low: 95, close: 102, volume: 2000 },
    ];
    const amb = evaluateSubsequentOutcome(dualHitBars, 0, 2, 24);
    assert.equal(amb.outcome, 'AMBIGUOUS');

    // 2. Gap-up open above upThresholdPrice (100 + 3 = 103) -> BULLISH even if low drops
    const gapUpBars: OhlcvBar[] = [
      { time: baseTime, open: 99, high: 101, low: 98, close: 100, volume: 1000 },
      { time: baseTime + 3600, open: 104, high: 105, low: 96, close: 104.5, volume: 2000 },
    ];
    assert.equal(evaluateSubsequentOutcome(gapUpBars, 0, 2, 24).outcome, 'BULLISH');

    // 3. Gap-down open below downThresholdPrice (100 - 3 = 97) -> BEARISH
    const gapDownBars: OhlcvBar[] = [
      { time: baseTime, open: 99, high: 101, low: 98, close: 100, volume: 1000 },
      { time: baseTime + 3600, open: 96, high: 104, low: 95, close: 96, volume: 2000 },
    ];
    assert.equal(evaluateSubsequentOutcome(gapDownBars, 0, 2, 24).outcome, 'BEARISH');

    // 4. Tight flat range over horizon -> UNRESOLVED
    const flatBars: OhlcvBar[] = Array.from({ length: 12 }, (_, idx) => ({
      time: baseTime + idx * 3600,
      open: 100,
      high: 100.5,
      low: 99.5,
      close: 100,
      volume: 1000,
    }));
    assert.equal(evaluateSubsequentOutcome(flatBars, 0, 2, 10).outcome, 'UNRESOLVED');

    // 5. End-to-end integration: verify validClassifiedOutcomes excludes AMBIGUOUS + UNRESOLVED
    const bars: OhlcvBar[] = [];
    let price = 100;
    for (let i = 0; i < 650; i++) {
      const phase = i % 40;
      const drift = phase < 20 ? 0.6 : -0.55;
      const open = price;
      const close = Math.max(10, open + drift + Math.sin(i * 0.4) * 0.35);
      // Isolated whipsaw spikes immediately following matches without distorting overall series ATR
      const isSpike = i === 130 || i === 250 || i === 370 || i === 490;
      const high = isSpike ? Math.max(open, close) + 8 : Math.max(open, close) + 0.5;
      const low = isSpike ? Math.min(open, close) - 8 : Math.min(open, close) - 0.5;
      bars.push({
        time: baseTime + i * 3600,
        open,
        high,
        low,
        close,
        volume: 1500 + (i % 7) * 120,
      });
      price = close;
    }

    const result = findSimilarHistoricalSetups({
      bars,
      symbol: 'ETHUSDT',
      timeframe: '1h',
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });

    assert.equal(
      result.validClassifiedOutcomes,
      result.bullishCount + result.bearishCount
    );
    assert.equal(
      result.similarSetupsFound,
      result.validClassifiedOutcomes + result.ambiguousCount + result.unresolvedCount
    );
    if (!result.insufficientData) {
      assert.ok(Math.abs(result.bullishPct! + result.bearishPct! - 100) <= 0.2);
    }
  });

  it('returns insufficientData=true with null percentages when bars or sample size are below minimum', () => {
    const shortBars = makeDeterministicTrendBars(80);
    const shortRes = findSimilarHistoricalSetups({
      bars: shortBars,
      symbol: 'RELIANCE',
      timeframe: '15m',
    });
    assert.equal(shortRes.insufficientData, true);
    assert.equal(shortRes.bullishPct, null);
    assert.equal(shortRes.bearishPct, null);
    assert.ok(shortRes.insufficientReason && shortRes.insufficientReason.length > 0);

    const mediumBars = makeDeterministicTrendBars(220);
    const highThresholdRes = findSimilarHistoricalSetups({
      bars: mediumBars,
      symbol: 'RELIANCE',
      timeframe: '15m',
      minimumSampleSize: 50,
    });
    assert.equal(highThresholdRes.insufficientData, true);
    assert.equal(highThresholdRes.bullishPct, null);
    assert.equal(highThresholdRes.bearishPct, null);

    // Self-similarity score sanity check
    const score = computeSetupSimilarity(
      {
        barIndex: 100,
        time: 1_700_000_000,
        close: 100,
        atr14: 2,
        volatilityPct: 2,
        rsi14: 58,
        macdHistNormalized: 0.2,
        emaStack: 'BULL_ALIGNED',
        aboveEma50: true,
        aboveEma200: true,
        vwapBiasAtr: 0.5,
        volumeRatio: 1.2,
        supportDistAtr: 1.1,
        resistanceDistAtr: 2.0,
        trendStructure: 'HH/HL',
        candleBias: 'BULLISH',
      },
      {
        barIndex: 200,
        time: 1_700_360_000,
        close: 120,
        atr14: 2.4,
        volatilityPct: 2,
        rsi14: 58,
        macdHistNormalized: 0.2,
        emaStack: 'BULL_ALIGNED',
        aboveEma50: true,
        aboveEma200: true,
        vwapBiasAtr: 0.5,
        volumeRatio: 1.2,
        supportDistAtr: 1.1,
        resistanceDistAtr: 2.0,
        trendStructure: 'HH/HL',
        candleBias: 'BULLISH',
      }
    );
    assert.equal(score, 100);
  });

  it('constrains matched historical patterns strictly to the last 6 months (180 days)', () => {
    // Construct 10 months (~300 days) of 4h bars (1800 bars): repeating 40-bar pattern
    const bars: OhlcvBar[] = [];
    const endTime = 1_760_000_000;
    const totalBars = 1800;
    let price = 1000;
    for (let i = 0; i < totalBars; i++) {
      const phase = i % 40;
      const drift = phase < 20 ? 3.0 : -2.6;
      const open = price;
      const close = Math.max(100, open + drift + Math.sin(i * 0.35) * 1.4);
      const high = Math.max(open, close) + 2.2;
      const low = Math.min(open, close) - 2.2;
      bars.push({
        time: endTime - (totalBars - 1 - i) * 4 * 3600,
        open,
        high,
        low,
        close,
        volume: 1400 + (i % 9) * 110,
      });
      price = close;
    }

    const res = findSimilarHistoricalSetups({
      bars,
      symbol: 'BTCUSDT',
      timeframe: '4h',
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });

    const sixMonthsCutoff = endTime - 180 * 86400;
    assert.ok(new Date(res.dateRange.startIso).getTime() / 1000 >= sixMonthsCutoff);
    assert.ok(res.dateRange.barsScanned <= 1085 && res.dateRange.barsScanned >= 1075);
    assert.ok(res.matches.length > 0);
    for (const m of res.matches) {
      assert.ok(m.entryTime >= sixMonthsCutoff, 'matched setups must fall within last 6 months');
    }
    if (!res.insufficientData) {
      assert.ok(Math.abs(res.bullishPct! + res.bearishPct! - 100) <= 0.2);
    }
  });

  it('classifies breakout/reversal regimes and calibrates TP1/TP2/SL hit rates with OOS & cost guards', async () => {
    const inst = findInstrument('BTCUSDT')!;
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Construct fresh 520-bar bullish breakout dataset (steady base pullbacks followed by breakouts)
    const bullBreakoutBars: OhlcvBar[] = [];
    let p = 25000;
    for (let i = 0; i < 520; i++) {
      const phase = i % 30;
      const delta = phase < 22 ? 65 : -35;
      const open = p;
      const close = Math.max(500, open + delta + Math.sin(i * 0.2) * 20);
      bullBreakoutBars.push({
        time: nowSec - (519 - i) * 3600,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + 45).toFixed(2)),
        low: Number((Math.min(open, close) - 35).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 1800 + (phase >= 18 ? 900 : 0),
      });
      p = close;
    }

    const bullRes = await analyzeMarketData({
      instrument: inst,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: bullBreakoutBars,
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(bullRes.signal, 'LONG');
    assert.ok(bullRes.currentMarketPrice > 0);
    assert.ok(bullRes.entryType === 'IMMEDIATE' || bullRes.entryType === 'CONDITIONAL_CONFIRMATION');
    assert.ok((bullRes.tp1RiskRewardRatio ?? 0) >= 2.0);
    assert.ok((bullRes.tp2RiskRewardRatio ?? 0) > (bullRes.tp1RiskRewardRatio ?? 0));
    assert.ok(bullRes.tp1RiskReward && bullRes.tp2RiskReward);
    assert.equal(bullRes.similarSetupAnalysis.detectedCurrentRegime, 'BULLISH_BREAKOUT');
    assert.equal(bullRes.historicalLevelStats?.costAppliedBps, 8);
    assert.ok(
      bullRes.similarSetupAnalysis.insufficientData ||
        (bullRes.historicalLevelStats?.tp1HitRatePct !== null &&
          bullRes.historicalLevelStats?.tp2HitRatePct !== null &&
          bullRes.historicalLevelStats?.slHitRatePct !== null)
    );

    // 2. Construct fresh 520-bar bearish breakdown dataset
    const bearBreakoutBars: OhlcvBar[] = [];
    let bp = 45000;
    for (let i = 0; i < 520; i++) {
      const phase = i % 30;
      const delta = phase < 22 ? -65 : 35;
      const open = bp;
      const close = Math.max(500, open + delta + Math.sin(i * 0.2) * 20);
      bearBreakoutBars.push({
        time: nowSec - (519 - i) * 3600,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + 35).toFixed(2)),
        low: Number((Math.min(open, close) - 45).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 1800 + (phase >= 18 ? 900 : 0),
      });
      bp = close;
    }

    const bearRes = await analyzeMarketData({
      instrument: inst,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: bearBreakoutBars,
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(bearRes.signal, 'SHORT');
    assert.ok((bearRes.tp1RiskRewardRatio ?? 0) >= 2.0);
    assert.ok((bearRes.tp2RiskRewardRatio ?? 0) > (bearRes.tp1RiskRewardRatio ?? 0));
    assert.equal(bearRes.similarSetupAnalysis.detectedCurrentRegime, 'BEARISH_BREAKOUT');

    // 3. Reversal pattern series checks (Bullish reversal rejection + Bearish reversal rejection)
    const bullRevBars = [...bearBreakoutBars];
    const lastB = bullRevBars[bullRevBars.length - 1];
    bullRevBars[bullRevBars.length - 2] = {
      ...bullRevBars[bullRevBars.length - 2],
      open: lastB.open + 300,
      high: lastB.open + 320,
      low: lastB.open - 50,
      close: lastB.open - 20,
    };
    bullRevBars[bullRevBars.length - 1] = {
      ...lastB,
      open: lastB.open - 25,
      high: lastB.open + 380,
      low: lastB.open - 390,
      close: lastB.open + 350,
    };
    const revCheck = findSimilarHistoricalSetups({
      bars: bullRevBars,
      symbol: 'BTCUSDT',
      timeframe: '1h',
    });
    assert.ok(
      revCheck.detectedCurrentRegime === 'BULLISH_REVERSAL' ||
        revCheck.detectedCurrentRegime === 'BULLISH_BREAKOUT' ||
        revCheck.detectedCurrentRegime === 'RANGE'
    );

    const bearRevBars = [...bullBreakoutBars];
    const lastU = bearRevBars[bearRevBars.length - 1];
    bearRevBars[bearRevBars.length - 2] = {
      ...bearRevBars[bearRevBars.length - 2],
      open: lastU.open - 300,
      high: lastU.open + 50,
      low: lastU.open - 320,
      close: lastU.open + 20,
    };
    bearRevBars[bearRevBars.length - 1] = {
      ...lastU,
      open: lastU.open + 25,
      high: lastU.open + 390,
      low: lastU.open - 380,
      close: lastU.open - 350,
    };
    const bearRevCheck = findSimilarHistoricalSetups({
      bars: bearRevBars,
      symbol: 'BTCUSDT',
      timeframe: '1h',
    });
    assert.ok(
      bearRevCheck.detectedCurrentRegime === 'BEARISH_REVERSAL' ||
        bearRevCheck.detectedCurrentRegime === 'BEARISH_BREAKOUT' ||
        bearRevCheck.detectedCurrentRegime === 'RANGE'
    );

    // 4. Insufficient historical data guarantees null hit rates & clear message
    const tiny = findSimilarHistoricalSetups({
      bars: bullBreakoutBars.slice(0, 75),
      symbol: 'BTCUSDT',
      timeframe: '1h',
    });
    assert.equal(tiny.insufficientData, true);
    assert.ok(tiny.insufficientReason?.includes('Insufficient Historical Data'));
    assert.equal(tiny.longLevelStats.tp1HitRatePct, null);
    assert.equal(tiny.longLevelStats.tp2HitRatePct, null);
    assert.equal(tiny.longLevelStats.slHitRatePct, null);
  });

  it('generates valid LONG and SHORT Entry/SL/TP1/TP2 (>=1:2 R:R) across all 8 supported timeframes (1m through 4h)', async () => {
    const inst = findInstrument('BTCUSDT')!;
    const tfs: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'];

    for (const tf of tfs) {
      const step = timeframeToSeconds(tf);
      const count = 120;
      const nowAligned = Math.floor(Date.now() / 1000 / step) * step;
      const startTs = nowAligned - (count - 1) * step;

      const makeTrend = (dir: 'LONG' | 'SHORT'): OhlcvBar[] => {
        const list: OhlcvBar[] = [];
        let p = dir === 'LONG' ? 40000 : 50000;
        for (let i = 0; i < count; i++) {
          const open = p;
          const wave = dir === 'LONG' ? (i % 5 === 0 ? -90 : 75) : i % 5 === 0 ? 90 : -75;
          const close = Number((open + wave).toFixed(2));
          list.push({
            time: startTs + i * step,
            open: Number(open.toFixed(2)),
            high: Number((Math.max(open, close) + 55).toFixed(2)),
            low: Number((Math.min(open, close) - 55).toFixed(2)),
            close,
            volume: 1200 + i * 20,
          });
          p = close;
        }
        return list;
      };

      const bullBars = makeTrend('LONG');
      const longRes = await analyzeMarketData({
        instrument: inst,
        timeframe: tf,
        primaryCandles: {
          symbol: 'BTCUSDT',
          timeframe: tf,
          currency: 'USD',
          bars: bullBars,
          status: 'LIVE',
          source: 'Delta Exchange',
          licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
          attribution: 'Delta',
          supportedTimeframes: tfs,
          marketSession: { isOpen: true, label: '24/7' },
          lastUpdated: new Date().toISOString(),
        },
      });
      assert.equal(longRes.signal, 'LONG', `Expected LONG on ${tf}, got ${longRes.signal} (${longRes.dataQuality.warnings.join('; ')})`);
      assert.ok(longRes.entry !== null && longRes.stopLoss !== null && longRes.target1 !== null && longRes.target2 !== null);
      assert.ok(longRes.stopLoss < longRes.entry && longRes.target1 > longRes.entry && longRes.target2 > longRes.target1);
      assert.ok((longRes.riskRewardRatio ?? 0) >= 2.0, `R:R < 2 on ${tf} LONG`);

      const bearBars = makeTrend('SHORT');
      const shortRes = await analyzeMarketData({
        instrument: inst,
        timeframe: tf,
        primaryCandles: {
          symbol: 'BTCUSDT',
          timeframe: tf,
          currency: 'USD',
          bars: bearBars,
          status: 'LIVE',
          source: 'Delta Exchange',
          licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
          attribution: 'Delta',
          supportedTimeframes: tfs,
          marketSession: { isOpen: true, label: '24/7' },
          lastUpdated: new Date().toISOString(),
        },
      });
      assert.equal(shortRes.signal, 'SHORT', `Expected SHORT on ${tf}, got ${shortRes.signal} (${shortRes.dataQuality.warnings.join('; ')})`);
      assert.ok(shortRes.entry !== null && shortRes.stopLoss !== null && shortRes.target1 !== null && shortRes.target2 !== null);
      assert.ok(shortRes.stopLoss > shortRes.entry && shortRes.target1 < shortRes.entry && shortRes.target2 < shortRes.target1);
      assert.ok((shortRes.riskRewardRatio ?? 0) >= 2.0, `R:R < 2 on ${tf} SHORT`);
    }
  });

  it('produces valid LONG and SHORT Entry/SL/TP1/TP2 (>=1:2 R:R) universally across BTC, ETH, SOL, sub-dollar crypto, and Indian stocks', async () => {
    const tfs: Timeframe[] = ['1m', '5m', '15m', '1h', '4h'];
    const cases: Array<{
      instrument: ReturnType<typeof findInstrument>;
      basePrice: number;
      stepMove: number;
      currency: 'USD' | 'INR';
    }> = [
      { instrument: findInstrument('BTCUSDT'), basePrice: 45000, stepMove: 85, currency: 'USD' },
      { instrument: findInstrument('ETHUSDT'), basePrice: 1550, stepMove: 3.4, currency: 'USD' },
      { instrument: findInstrument('SOLUSDT'), basePrice: 60, stepMove: 0.16, currency: 'USD' },
      {
        instrument: {
          symbol: '1000PEPEUSDT',
          displayName: 'Pepe / USD (Delta)',
          market: 'CRYPTO',
          exchange: 'DELTA',
          baseAsset: '1000PEPE',
          quoteCurrency: 'USD',
          deltaSymbol: '1000PEPEUSD',
          tickSize: 1e-7,
        },
        basePrice: 0.004017,
        stepMove: 0.000012,
        currency: 'USD',
      },
      { instrument: findInstrument('RELIANCE.NSE'), basePrice: 2920, stepMove: 5.5, currency: 'INR' },
    ];

    for (const c of cases) {
      assert.ok(c.instrument, 'Expected test instrument to exist');
      for (const tf of tfs) {
        const step = timeframeToSeconds(tf);
        const nowAligned = Math.floor(Date.now() / 1000 / step) * step;
        const count = 120;
        const startTs = nowAligned - (count - 1) * step;

        for (const dir of ['LONG', 'SHORT'] as const) {
          const bars: OhlcvBar[] = [];
          let p = c.basePrice;
          for (let i = 0; i < count; i++) {
            const open = p;
            const wave = dir === 'LONG' ? (i % 5 === 0 ? -c.stepMove * 1.15 : c.stepMove) : i % 5 === 0 ? c.stepMove * 1.15 : -c.stepMove;
            const close = Number((open + wave).toFixed(8));
            bars.push({
              time: startTs + i * step,
              open: Number(open.toFixed(8)),
              high: Number((Math.max(open, close) + c.stepMove * 0.7).toFixed(8)),
              low: Number((Math.min(open, close) - c.stepMove * 0.7).toFixed(8)),
              close,
              volume: 1000 + i * 25,
            });
            p = close;
          }

          const res = await analyzeMarketData({
            instrument: c.instrument!,
            timeframe: tf,
            primaryCandles: {
              symbol: c.instrument!.symbol,
              timeframe: tf,
              currency: c.currency,
              tickSize: c.instrument!.tickSize,
              bars,
              status: 'LIVE',
              source: 'Test Feed',
              licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
              attribution: 'Test',
              supportedTimeframes: tfs,
              marketSession: { isOpen: true, label: 'Open' },
              lastUpdated: new Date().toISOString(),
            },
          });

          assert.equal(
            res.signal,
            dir,
            `Expected ${dir} for ${c.instrument!.symbol} on ${tf}, got ${res.signal} (${res.dataQuality.warnings.join('; ')})`
          );
          assert.ok(res.entry !== null && res.stopLoss !== null && res.target1 !== null && res.target2 !== null);
          if (dir === 'LONG') {
            assert.ok(res.stopLoss! < res.entry! && res.target1! > res.entry! && res.target2! > res.target1!);
          } else {
            assert.ok(res.stopLoss! > res.entry! && res.target1! < res.entry! && res.target2! < res.target1!);
          }
          assert.ok((res.riskRewardRatio ?? 0) >= 2.0, `Expected >= 2.0 R:R for ${c.instrument!.symbol} ${tf} ${dir}`);
        }
      }
    }
  });

  it('scans up to 10 months (300d), caches by (symbol, timeframe, version, snapshot), invalidates on change, and leaks zero future candles', () => {
    clearHistoricalMatcherCache();
    const bars: OhlcvBar[] = [];
    const endTime = 1_760_000_000;
    const totalBars = 1900; // ~316 days of 4h candles (>10 months)
    let price = 1500;
    for (let i = 0; i < totalBars; i++) {
      const phase = i % 36;
      const drift = phase < 18 ? 4.2 : -3.4;
      const open = price;
      const close = Math.max(100, open + drift + Math.cos(i * 0.4) * 1.8);
      const high = Math.max(open, close) + 2.5;
      const low = Math.min(open, close) - 2.5;
      bars.push({
        time: endTime - (totalBars - 1 - i) * 4 * 3600,
        open,
        high,
        low,
        close,
        volume: 1500 + (i % 7) * 120,
      });
      price = close;
    }

    // 1. 10-month (300d) window scan & denominator honesty check
    const firstRun = findSimilarHistoricalSetups({
      bars,
      symbol: 'ETHUSDT',
      timeframe: '4h',
      lookbackDays: 300,
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });
    assert.equal(firstRun.cacheHit, false);
    assert.ok((firstRun.lookbackDaysScanned ?? 0) >= 295 && (firstRun.lookbackDaysScanned ?? 0) <= 305);
    assert.equal(
      firstRun.validClassifiedOutcomes,
      firstRun.bullishCount + firstRun.bearishCount
    );
    assert.equal(
      firstRun.inconclusiveCount,
      firstRun.ambiguousCount + firstRun.unresolvedCount
    );
    assert.ok(firstRun.historicalCalculationNote?.includes('excluded from denominator'));

    // 2. Identical snapshot + symbol + timeframe hits cache cleanly
    const secondRun = findSimilarHistoricalSetups({
      bars,
      symbol: 'ETHUSDT',
      timeframe: '4h',
      lookbackDays: 300,
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });
    assert.equal(secondRun.cacheHit, true);

    // 3. Different asset or strategy version or appended candle invalidates cache cleanly
    const otherAssetRun = findSimilarHistoricalSetups({
      bars,
      symbol: 'SOLUSDT',
      timeframe: '4h',
      lookbackDays: 300,
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });
    assert.equal(otherAssetRun.cacheHit, false);

    const strategyUpdatedRun = findSimilarHistoricalSetups({
      bars,
      symbol: 'ETHUSDT',
      timeframe: '4h',
      lookbackDays: 300,
      strategyVersion: 'HIST_BACKTEST_V3',
      similarityThreshold: 65,
      evaluationHorizonBars: 24,
      minimumSampleSize: 4,
    });
    assert.equal(strategyUpdatedRun.cacheHit, false);

    // 4. Zero future-data leakage: changing bars AFTER index K+horizon does NOT change outcome evaluated at K
    const k = 900;
    const outcomeOriginal = evaluateSubsequentOutcome(bars, k, 5.0, 24);
    const mutatedFutureBars = bars.map((b, idx) =>
      idx > k + 26
        ? { ...b, open: b.open * 3, high: b.high * 3, low: b.low * 3, close: b.close * 3 }
        : b
    );
    const outcomeMutatedFuture = evaluateSubsequentOutcome(mutatedFutureBars, k, 5.0, 24);
    assert.deepEqual(outcomeOriginal, outcomeMutatedFuture);
  });

  it('drives LONG/SHORT/INSUFFICIENT_DATA from 6M historical probability (>=51%) and computes cost-adjusted avgProfitPct/avgLossPct', async () => {
    const eth = findInstrument('ETHUSDT')!;
    const nowAligned = Math.floor(Date.now() / 1000 / 14400) * 14400;
    const totalBars = 1150; // ~191 days of 4h bars (>6 months)
    const bullBars: OhlcvBar[] = [];
    let p = 1400;
    for (let i = 0; i < totalBars; i++) {
      const open = p;
      const wave = i % 6 === 0 ? -7 : 5.5;
      const close = Number(Math.max(200, open + wave).toFixed(2));
      bullBars.push({
        time: nowAligned - (totalBars - 1 - i) * 14400,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + 4.5).toFixed(2)),
        low: Number((Math.min(open, close) - 4.5).toFixed(2)),
        close,
        volume: 1600 + (i % 8) * 150,
      });
      p = close;
    }

    const bullRes = await analyzeMarketData({
      instrument: eth,
      timeframe: '4h',
      primaryCandles: {
        symbol: 'ETHUSDT',
        timeframe: '4h',
        currency: 'USD',
        tickSize: eth.tickSize,
        bars: bullBars,
        status: 'LIVE',
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['4h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.ok(!bullRes.similarSetupAnalysis.insufficientData);
    assert.ok((bullRes.similarSetupAnalysis.bullishPct ?? 0) >= 51);
    assert.equal(bullRes.probabilityStatus, 'BULLISH_DOMINANT');
    assert.equal(bullRes.signal, 'LONG');
    assert.ok(bullRes.longSetup.historicalStats || bullRes.similarSetupAnalysis.longLevelStats);
    assert.ok(bullRes.similarSetupAnalysis.longLevelStats.avgProfitPct !== null);
    assert.ok((bullRes.riskRewardRatio ?? 0) >= 2.0);

    // Flat constant market with 300 bars produces 0 directional matches -> INSUFFICIENT_DATA & WAIT (no forced trade)
    const flatBars: OhlcvBar[] = Array.from({ length: 300 }, (_, i) => ({
      time: nowAligned - (299 - i) * 14400,
      open: 1500,
      high: 1500.1,
      low: 1499.9,
      close: 1500,
      volume: 100,
    }));
    const insuffRes = await analyzeMarketData({
      instrument: eth,
      timeframe: '4h',
      primaryCandles: {
        symbol: 'ETHUSDT',
        timeframe: '4h',
        currency: 'USD',
        tickSize: eth.tickSize,
        bars: flatBars,
        status: 'LIVE',
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['4h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(insuffRes.probabilityStatus, 'INSUFFICIENT_DATA');
    assert.equal(insuffRes.signal, 'WAIT');
    assert.equal(insuffRes.entryPrice, null);

    // Balanced oscillating regime where neither Bullish nor Bearish exceeds 50% -> NO_CLEAR_SETUP & WAIT (no forced trade)
    const balancedBars: OhlcvBar[] = [];
    let bp = 42000;
    const now1h = Math.floor(Date.now() / 1000 / 3600) * 3600;
    for (let i = 0; i < 240; i++) {
      const phase = i % 16;
      const step = phase < 6 ? 65 : -78;
      const open = bp;
      const close = Math.max(100, bp + step);
      balancedBars.push({
        time: now1h - (239 - i) * 3600,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + 45).toFixed(2)),
        low: Number((Math.min(open, close) - 40).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 1400 + (i % 5) * 200,
      });
      bp = close;
    }
    const balancedRes = await analyzeMarketData({
      instrument: findInstrument('BTCUSDT')!,
      timeframe: '1h',
      primaryCandles: {
        symbol: 'BTCUSDT',
        timeframe: '1h',
        currency: 'USD',
        status: 'LIVE',
        bars: balancedBars,
        source: 'Test Feed',
        licenseScope: 'PUBLIC_DEV_NON_COMMERCIAL',
        attribution: 'Test',
        supportedTimeframes: ['1h'],
        marketSession: { isOpen: true, label: '24/7' },
        lastUpdated: new Date().toISOString(),
      },
    });
    assert.equal(balancedRes.probabilityStatus, 'NO_CLEAR_SETUP');
    assert.equal(balancedRes.signal, 'WAIT');
    assert.equal(balancedRes.entryPrice, null);
  });
});
