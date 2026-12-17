import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ProviderLicenseRecord, UserProfile } from '../types';

interface LicensingConnectionsViewProps {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onConnectionsUpdated: () => void;
}

const BYOK_PROVIDERS = [
  {
    id: 'twelvedata',
    label: 'Twelve Data API Key',
    markets: 'NSE & BSE Stocks + Indices',
    scopeNote: 'Developer tier = personal/internal; Pro/Enterprise required for public display.',
  },
  {
    id: 'alphavantage',
    label: 'Alpha Vantage API Key',
    markets: 'NSE / BSE Daily & Equity Quotes',
    scopeNote: 'Personal analysis; commercial redistribution requires commercial agreement.',
  },
  {
    id: 'upstox',
    label: 'Upstox v2 Access Token (Personal BYOK Only)',
    markets: 'NSE, BSE, NIFTY, BANKNIFTY, SENSEX',
    scopeNote: 'STRICTLY Personal Use Only. Prohibited for multi-user/public display by SEBI & Upstox.',
  },
  {
    id: 'coingecko',
    label: 'CoinGecko Analyst/Pro API Key',
    markets: 'Crypto FX & Aggregated Data',
    scopeNote: 'Paid plan grants commercial display rights with prominent CoinGecko attribution.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini API Key',
    markets: 'AI Market Analysis LLM Narrative',
    scopeNote: 'Optional — enhances local Quantitative Engine with Gemini commentary.',
  },
] as const;

export function LicensingConnectionsView({
  user,
  onRequireAuth,
  onConnectionsUpdated,
}: LicensingConnectionsViewProps) {
  const [policies, setPolicies] = useState<ProviderLicenseRecord[]>([]);
  const [connections, setConnections] = useState<
    Array<{
      provider: string;
      maskedKey: string;
      usageScope: string;
      lastVerifiedAt: string | null;
    }>
  >([]);
  const [serverConfigured, setServerConfigured] = useState<Record<string, boolean>>({});
  const [selectedProvider, setSelectedProvider] = useState<string>('twelvedata');
  const [apiKey, setApiKey] = useState('');
  const [usageScope, setUsageScope] = useState<'personal' | 'commercial'>('personal');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadData() {
    try {
      const lic = await api.getLicensing();
      setPolicies(lic.policies);
    } catch {
      // Ignore
    }
    if (user) {
      try {
        const conn = await api.getConnections();
        setConnections(conn.connections);
        setServerConfigured(conn.serverConfigured);
      } catch {
        // Ignore
      }
    }
  }

  useEffect(() => {
    loadData();
  }, [user]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setFeedback('');
    setError('');
    try {
      const res = await api.saveConnection(selectedProvider, apiKey, usageScope);
      setFeedback(res.message);
      setApiKey('');
      await loadData();
      onConnectionsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save API key.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(provider: string) {
    setBusy(true);
    setFeedback('');
    setError('');
    try {
      const res = await api.testConnection(provider);
      if (res.ok) setFeedback(res.detail);
      else setError(res.detail);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(provider: string) {
    await api.deleteConnection(provider);
    await loadData();
    onConnectionsUpdated();
  }

  return (
    <div className="space-y-5">
      {/* Guardrails Banner */}
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs text-emerald-100 space-y-1">
            <div className="font-semibold text-sm">
              Zero Scraping · Zero Fake Data · Paper Trading Only
            </div>
            <p className="text-emerald-200/80">
              TradePilot strictly forbids unauthorized scraping of NSE/BSE portals and never invents
              synthetic prices. Connect an authorized commercial vendor or your personal BYOK key below.
            </p>
          </div>
        </div>
      </div>

      {/* BYOK Vault */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSave}
          className="rounded-xl border tp-border tp-surface p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-base font-semibold tp-text">
                Encrypted BYOK API Connections (AES-256-GCM)
              </h2>
              <p className="text-xs tp-muted">
                Keys are encrypted at rest on the server and never sent back to the browser.
              </p>
            </div>
          </div>

          {!user ? (
            <div className="rounded-lg border tp-border tp-inset p-4 text-center">
              <p className="text-xs tp-muted mb-3">
                Sign in to securely store and test your Twelve Data, Alpha Vantage, Upstox, or Gemini keys.
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Sign In to Configure Keys
              </button>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs tp-muted mb-1">Provider</label>
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                >
                  {BYOK_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} ({p.markets})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-amber-300/90 mt-1.5">
                  {BYOK_PROVIDERS.find((p) => p.id === selectedProvider)?.scopeNote}
                </p>
              </div>

              <div>
                <label className="block text-xs tp-muted mb-1">API Key / Access Token</label>
                <input
                  type="password"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste authorized API key or token..."
                  className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
                />
              </div>

              {selectedProvider !== 'upstox' && (
                <div>
                  <label className="block text-xs tp-muted mb-1">Declared License Scope</label>
                  <select
                    value={usageScope}
                    onChange={(e) => setUsageScope(e.target.value as 'personal' | 'commercial')}
                    className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                  >
                    <option value="personal">Personal / Internal Evaluation</option>
                    <option value="commercial">Commercial Display Licensed Plan</option>
                  </select>
                </div>
              )}

              {feedback && (
                <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-2.5">
                  {feedback}
                </div>
              )}
              {error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                Encrypt & Save Connection
              </button>
            </>
          )}
        </form>

        {/* Active Saved Connections */}
        <div className="rounded-xl border tp-border tp-surface p-5 space-y-3">
          <h3 className="text-xs font-mono uppercase tracking-wider tp-muted">
            Configured Connections Status
          </h3>
          {BYOK_PROVIDERS.map((p) => {
            const saved = connections.find((c) => c.provider === p.id);
            const envActive = serverConfigured[p.id];
            return (
              <div
                key={p.id}
                className="rounded-lg border tp-border tp-inset px-3.5 py-2.5 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-sm font-medium tp-text flex items-center gap-2">
                    {p.label}
                    {(saved || envActive) && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                  </div>
                  <div className="text-[11px] font-mono tp-muted">
                    {saved
                      ? `BYOK: ${saved.maskedKey} · Scope: ${saved.usageScope}`
                      : envActive
                        ? 'Configured via server .env'
                        : 'Not configured'}
                  </div>
                </div>

                {saved && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTest(p.id)}
                      disabled={busy}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-sky-300 cursor-pointer"
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p.id)}
                      className="p-1.5 tp-dim hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Commercial Display Rights & Licensing Registry */}
      <div className="rounded-xl border tp-border tp-surface p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold tp-text">
            Market Data Licensing & Commercial Display Rights Registry
          </h3>
          <p className="text-xs tp-muted mt-0.5">
            Verified compliance boundaries per market feed before commercial deployment.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {policies.map((pol) => (
            <div
              key={pol.id}
              className="rounded-xl border tp-border tp-inset p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold tp-text">{pol.name}</h4>
                  <div className="text-[11px] tp-muted">{pol.markets.join(' · ')}</div>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded shrink-0 ${
                    pol.commercialDisplayRights === 'VERIFIED_PAID_TIER'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : pol.commercialDisplayRights === 'PERSONAL_OR_DEV_ONLY'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {pol.commercialDisplayRights}
                </span>
              </div>

              <p className="text-xs tp-muted leading-relaxed">{pol.summary}</p>

              <ul className="space-y-1 text-[11px] tp-muted list-disc pl-4">
                {pol.complianceSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>

              <div className="pt-1 flex items-center justify-between text-[11px]">
                <span className="tp-dim">
                  Attribution: {pol.attributionRequired ? 'Required' : 'Not mandated'}
                </span>
                <a
                  href={pol.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                >
                  Provider Docs <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
