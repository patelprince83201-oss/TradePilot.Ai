import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import {
  decryptSecret,
  encryptSecret,
  requireAuth,
  type AuthenticatedRequest,
} from '../security.js';
import { config } from '../config.js';

export const connectionsRouter = Router();

const providerEnum = z.enum(['twelvedata', 'alphavantage', 'upstox', 'coingecko', 'gemini']);

const saveConnectionSchema = z.object({
  provider: providerEnum,
  apiKey: z.string().trim().min(6).max(512),
  usageScope: z.enum(['personal', 'commercial']).default('personal'),
});

connectionsRouter.use(requireAuth);

connectionsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT provider, encrypted_key, usage_scope, last_verified_at, created_at FROM api_connections WHERE user_id = ?'
    )
    .all(req.user!.userId) as Array<{
    provider: string;
    encrypted_key: string;
    usage_scope: string;
    last_verified_at: string | null;
    created_at: string;
  }>;

  const connections = rows.map((r) => {
    let masked = '****';
    try {
      const plain = decryptSecret(r.encrypted_key);
      masked =
        plain.length > 8
          ? `${plain.slice(0, 4)}••••${plain.slice(-4)}`
          : `••••${plain.slice(-2)}`;
    } catch {
      masked = 'INVALID_ENCRYPTED_KEY';
    }
    return {
      provider: r.provider,
      maskedKey: masked,
      usageScope: r.usage_scope,
      lastVerifiedAt: r.last_verified_at,
      createdAt: r.created_at,
    };
  });

  const serverConfigured = {
    twelvedata: Boolean(config.providers.twelveDataApiKey),
    alphavantage: Boolean(config.providers.alphaVantageApiKey),
    upstox: Boolean(config.providers.upstoxAccessToken),
    coingecko: Boolean(config.providers.coinGeckoApiKey),
    gemini: Boolean(config.providers.geminiApiKey),
  };

  res.json({ connections, serverConfigured });
});

connectionsRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = saveConnectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider key payload.' });
    return;
  }

  // Enforce SEBI / broker policy: Upstox personal tokens cannot be marked commercial
  const effectiveScope =
    parsed.data.provider === 'upstox' ? 'personal' : parsed.data.usageScope;

  const encrypted = encryptSecret(parsed.data.apiKey);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO api_connections (id, user_id, provider, encrypted_key, usage_scope, last_verified_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET
       encrypted_key = excluded.encrypted_key,
       usage_scope = excluded.usage_scope,
       last_verified_at = NULL`
  ).run(crypto.randomUUID(), req.user!.userId, parsed.data.provider, encrypted, effectiveScope, now);

  res.status(201).json({
    ok: true,
    provider: parsed.data.provider,
    usageScope: effectiveScope,
    message:
      parsed.data.provider === 'upstox'
        ? 'Saved encrypted Upstox token (Personal single-user analysis scope enforced per SEBI/Upstox rules).'
        : 'API key encrypted with AES-256-GCM and stored securely.',
  });
});

connectionsRouter.post('/test/:provider', async (req: AuthenticatedRequest, res) => {
  const parsed = providerEnum.safeParse(req.params.provider);
  if (!parsed.success) {
    res.status(400).json({ error: 'Unsupported provider.' });
    return;
  }

  const row = db
    .prepare('SELECT encrypted_key FROM api_connections WHERE user_id = ? AND provider = ?')
    .get(req.user!.userId, parsed.data) as { encrypted_key: string } | undefined;

  if (!row) {
    res.status(404).json({ error: `No saved API key found for ${parsed.data}.` });
    return;
  }

  const key = decryptSecret(row.encrypted_key);
  let ok = false;
  let detail = '';

  try {
    if (parsed.data === 'twelvedata') {
      const r = await fetch(
        `https://api.twelvedata.com/quote?symbol=AAPL&apikey=${encodeURIComponent(key)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      const j = (await r.json()) as { status?: string; message?: string; close?: string };
      ok = r.ok && j.status !== 'error' && Boolean(j.close);
      detail = ok ? 'Twelve Data API key verified.' : j.message || 'Verification failed.';
    } else if (parsed.data === 'alphavantage') {
      const r = await fetch(
        `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=IBM&apikey=${encodeURIComponent(
          key
        )}`,
        { signal: AbortSignal.timeout(7000) }
      );
      const j = (await r.json()) as Record<string, unknown>;
      ok = r.ok && Boolean(j['Global Quote']);
      detail = ok ? 'Alpha Vantage API key verified.' : String(j.Note || j['Error Message'] || 'Verification failed.');
    } else if (parsed.data === 'upstox') {
      const r = await fetch('https://api.upstox.com/v2/user/profile', {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      ok = r.ok;
      detail = ok
        ? 'Upstox personal token verified (Personal Use Only).'
        : `Upstox returned HTTP ${r.status}.`;
    } else if (parsed.data === 'coingecko') {
      const r = await fetch('https://api.coingecko.com/api/v3/ping', {
        headers: { 'x-cg-demo-api-key': key },
        signal: AbortSignal.timeout(7000),
      });
      ok = r.ok;
      detail = ok ? 'CoinGecko API key reachable.' : `CoinGecko returned HTTP ${r.status}.`;
    } else if (parsed.data === 'gemini') {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
        { signal: AbortSignal.timeout(7000) }
      );
      ok = r.ok;
      detail = ok ? 'Gemini API key verified.' : `Gemini API returned HTTP ${r.status}.`;
    }
  } catch (err) {
    detail = err instanceof Error ? err.message : 'Network error during verification.';
  }

  if (ok) {
    db.prepare('UPDATE api_connections SET last_verified_at = ? WHERE user_id = ? AND provider = ?').run(
      new Date().toISOString(),
      req.user!.userId,
      parsed.data
    );
  }

  res.json({ ok, provider: parsed.data, detail });
});

connectionsRouter.delete('/:provider', (req: AuthenticatedRequest, res) => {
  const parsed = providerEnum.safeParse(req.params.provider);
  if (!parsed.success) {
    res.status(400).json({ error: 'Unsupported provider.' });
    return;
  }
  db.prepare('DELETE FROM api_connections WHERE user_id = ? AND provider = ?').run(
    req.user!.userId,
    parsed.data
  );
  res.json({ ok: true });
});
