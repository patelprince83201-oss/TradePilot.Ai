import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { AuthenticatedRequest } from '../security.js';
import { logStructured } from '../services/monitoring.js';

export function maskClientIpForLog(rawIp?: string): string {
  if (!rawIp) return 'unknown';
  if (rawIp.includes(':')) {
    const parts = rawIp.split(':');
    return `${parts.slice(0, 3).join(':')}:*`;
  }
  const octets = rawIp.split('.');
  return octets.length === 4 ? `${octets[0]}.${octets[1]}.x.x` : 'masked';
}

export function resolveRateLimitKey(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (authReq.user?.userId) {
    return `user:${authReq.user.userId}`;
  }
  return req.ip || 'unknown';
}

export function buildRateLimitExceededHandler(bucket: string, defaultWindowSec = 60) {
  return (req: Request, res: Response) => {
    const rateInfo = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit;
    const computedResetSec =
      rateInfo?.resetTime instanceof Date
        ? Math.max(1, Math.ceil((rateInfo.resetTime.getTime() - Date.now()) / 1000))
        : undefined;
    const retryAfterHeader = Number(res.getHeader('Retry-After'));
    const retryAfterSeconds =
      computedResetSec ??
      (Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
        ? Math.ceil(retryAfterHeader)
        : defaultWindowSec);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    logStructured('warn', 'RATE_LIMIT_EXCEEDED', {
      bucket,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      client: maskClientIpForLog(req.ip),
      retryAfterSeconds,
    });
    res.status(429).json({
      error: `Too many requests (${bucket}). Please wait ${retryAfterSeconds}s before trying again.`,
      code: 'RATE_LIMITED',
      retryAfterSeconds,
    });
  };
}

export function createApiRateLimiters(options?: {
  windowMs?: number;
  marketReadLimit?: number;
  generalApiLimit?: number;
}) {
  const windowMs = options?.windowMs ?? 60 * 1000;
  const marketReadLimit = options?.marketReadLimit ?? 600;
  const generalApiLimit = options?.generalApiLimit ?? 300;
  const defaultSec = Math.max(1, Math.ceil(windowMs / 1000));

  const marketReadRateLimiter = rateLimit({
    windowMs,
    limit: marketReadLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: resolveRateLimitKey,
    skip: (req) => req.method !== 'GET' || !req.path.startsWith('/markets'),
    handler: buildRateLimitExceededHandler('market-data', defaultSec),
  });

  const generalApiRateLimiter = rateLimit({
    windowMs,
    limit: generalApiLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: resolveRateLimitKey,
    skip: (req) =>
      req.path === '/health' ||
      (req.method === 'GET' && req.path.startsWith('/markets')),
    handler: buildRateLimitExceededHandler('api', defaultSec),
  });

  return { marketReadRateLimiter, generalApiRateLimiter };
}
