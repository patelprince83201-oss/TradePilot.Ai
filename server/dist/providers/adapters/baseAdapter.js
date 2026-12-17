class ProviderHealthRegistry {
    records = new Map();
    failureCounts = new Map();
    register(meta) {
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
        }
        else {
            const existing = this.records.get(meta.id);
            existing.configured = meta.configured;
            existing.commercialDisplayAllowed = meta.commercialDisplayAllowed;
            existing.licenseNotice = meta.licenseNotice;
            if (!meta.configured)
                existing.status = 'UNCONFIGURED';
        }
    }
    isInBackoff(id) {
        const rec = this.records.get(id);
        if (!rec?.backoffUntil)
            return false;
        return new Date(rec.backoffUntil).getTime() > Date.now();
    }
    recordCacheHit(id) {
        const rec = this.records.get(id);
        if (rec)
            rec.cacheHits += 1;
    }
    recordSuccess(id, latencyMs) {
        const rec = this.records.get(id);
        if (!rec)
            return;
        this.failureCounts.set(id, 0);
        rec.requestCount += 1;
        rec.latencyMs = Math.round(latencyMs);
        rec.lastSuccessAt = new Date().toISOString();
        rec.lastError = null;
        rec.backoffUntil = null;
        rec.status = 'HEALTHY';
    }
    recordError(id, errMessage, httpStatus) {
        const rec = this.records.get(id);
        if (!rec)
            return;
        rec.requestCount += 1;
        rec.lastError = errMessage;
        const fails = (this.failureCounts.get(id) ?? 0) + 1;
        this.failureCounts.set(id, fails);
        // Exponential backoff: 2s, 4s, 8s, 16s, capped at 30s
        const delayMs = Math.min(30000, Math.pow(2, Math.min(fails, 4)) * 1000);
        rec.backoffUntil = new Date(Date.now() + delayMs).toISOString();
        rec.status = httpStatus === 429 ? 'RATE_LIMITED' : fails >= 3 ? 'UNAVAILABLE' : 'DEGRADED';
    }
    getAll() {
        return Array.from(this.records.values());
    }
}
export const providerHealth = new ProviderHealthRegistry();
export async function trackedFetchJson(providerId, url, init = {}, timeoutMs = 8000) {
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
            providerHealth.recordError(providerId, msg, res.status);
            throw new Error(msg);
        }
        const json = (await res.json());
        providerHealth.recordSuccess(providerId, performance.now() - start);
        return json;
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : 'Upstream fetch error';
        providerHealth.recordError(providerId, msg);
        throw err;
    }
    finally {
        clearTimeout(timer);
    }
}
