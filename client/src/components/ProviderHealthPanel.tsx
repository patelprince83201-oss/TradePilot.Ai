import { useEffect, useState } from 'react';
import { Activity, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { ProviderHealthSnapshot } from '../types';

export function ProviderHealthPanel() {
  const [health, setHealth] = useState<ProviderHealthSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const res = await api.getMarketHealth();
      setHealth(res);
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  return (
    <div className="rounded-xl border tp-surface p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-500" />
            <h3 className="text-base font-semibold tp-text">
              Market Data Provider Health & Commercial Licensing
            </h3>
          </div>
          <p className="text-xs tp-muted mt-0.5">
            Live backend adapter diagnostics, cache hits, rate-limit backoff, and paid-user licensing verification.
          </p>
        </div>

        <button
          onClick={refresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-text cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Health
        </button>
      </div>

      {health && (
        <>
          <div className="rounded-lg border tp-border tp-inset p-3 flex flex-wrap items-center gap-4 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5">
              {health.licensingFlags.commercialCryptoLicensed ? (
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-500" />
              )}
              Crypto Commercial:{' '}
              {health.licensingFlags.commercialCryptoLicensed ? 'LICENSED' : 'DEV / EVALUATION'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {health.licensingFlags.commercialIndiaLicensed ? (
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-500" />
              )}
              India Commercial:{' '}
              {health.licensingFlags.commercialIndiaLicensed ? 'LICENSED' : 'PERSONAL / UNCONFIGURED'}
            </span>
            <span className="tp-muted">
              Primary Crypto Adapter: {health.licensingFlags.cryptoPrimaryProvider.toUpperCase()}
            </span>
            <span className="tp-muted">
              Paid-User Gate:{' '}
              {health.licensingFlags.enforceCommercialLicensing ? 'ENFORCED' : 'ADVISORY (SELF-HOSTED)'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono text-left">
              <thead className="tp-elevated border-b tp-border tp-dim">
                <tr>
                  <th className="py-2.5 px-3">Provider</th>
                  <th className="py-2.5 px-3">Health</th>
                  <th className="py-2.5 px-3">Latency</th>
                  <th className="py-2.5 px-3">Requests / Cache</th>
                  <th className="py-2.5 px-3">Paid Users</th>
                </tr>
              </thead>
              <tbody className="divide-y tp-border">
                {health.providers.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold tp-text font-sans">{p.name}</div>
                      <div className="text-[10px] tp-dim font-sans">{p.licenseNotice}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] ${
                          p.status === 'HEALTHY'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : p.status === 'UNCONFIGURED'
                              ? 'tp-inset tp-dim border tp-border'
                              : p.status === 'DEGRADED' || p.status === 'RATE_LIMITED'
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tp-text">
                      {p.latencyMs !== null ? `${p.latencyMs}ms` : '—'}
                    </td>
                    <td className="py-2.5 px-3 tp-muted">
                      {p.requestCount} req / {p.cacheHits} hits
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={
                          p.commercialDisplayAllowed ? 'text-emerald-500' : 'text-amber-500'
                        }
                      >
                        {p.commercialDisplayAllowed ? 'ALLOWED' : 'NO REDISTRIBUTION'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
