import { useEffect, useRef, useState } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import {
  Laptop,
  LogOut,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { api } from '../api';
import {
  applyRuntimeFirebaseConfig,
  confirmFirebasePhoneOtp,
  formatMissingFirebaseConfigError,
  isFirebaseClientConfigured,
  resetFirebaseRecaptcha,
  sendFirebasePhoneOtp,
} from '../firebase';
import { useTheme, type ThemePreference } from '../theme';
import type { AuthSessionRecord, SecurityAuditLog, UserProfile } from '../types';
import { LicensingConnectionsView } from './LicensingConnectionsView';
import { NotificationSettingsCard } from './NotificationSettingsCard';
import { ProviderHealthPanel } from './ProviderHealthPanel';

interface ProfileSettingsViewProps {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onConnectionsUpdated: () => void;
  onUserUpdated?: (user: UserProfile) => void;
}

export function ProfileSettingsView({
  user,
  onRequireAuth,
  onConnectionsUpdated,
  onUserUpdated,
}: ProfileSettingsViewProps) {
  const { preference, resolved, setPreference } = useTheme();
  const [sessions, setSessions] = useState<AuthSessionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);

  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryOtp, setRecoveryOtp] = useState('');
  const [recoveryStep, setRecoveryStep] = useState<'INPUT' | 'OTP'>('INPUT');

  const [linkEmail, setLinkEmail] = useState('');
  const [linkEmailOtp, setLinkEmailOtp] = useState('');
  const [linkEmailStep, setLinkEmailStep] = useState<'INPUT' | 'OTP'>('INPUT');

  const [linkCountryCode, setLinkCountryCode] = useState('+91');
  const [linkMobile, setLinkMobile] = useState('');
  const [linkMobileOtp, setLinkMobileOtp] = useState('');
  const [linkMobileStep, setLinkMobileStep] = useState<'INPUT' | 'OTP'>('INPUT');

  const [smsOtpEnabled, setSmsOtpEnabled] = useState(false);
  const linkFirebaseConfirmRef = useRef<ConfirmationResult | null>(null);

  const [securityMsg, setSecurityMsg] = useState('');
  const [securityErr, setSecurityErr] = useState('');

  async function loadSecurityData() {
    if (!user) return;
    try {
      const [sRes, aRes, capRes] = await Promise.all([
        api.getSessions(),
        api.getAuditLogs(),
        api.getAuthCapabilities().catch(() => null),
      ]);
      setSessions(sRes.sessions);
      setAuditLogs(aRes.logs);
      if (capRes) {
        setSmsOtpEnabled(Boolean(capRes.smsOtpEnabled));
      }
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    loadSecurityData();
  }, [user?.id]);

  async function handleSendRecovery(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    try {
      await api.sendRecoveryOtp(recoveryEmail);
      setRecoveryStep('OTP');
      setSecurityMsg('Recovery verification OTP sent to email.');
    } catch (err) {
      setSecurityErr(err instanceof Error ? err.message : 'Unable to send recovery OTP.');
    }
  }

  async function handleVerifyRecovery(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    try {
      const res = await api.verifyRecoveryOtp(recoveryEmail, recoveryOtp);
      setSecurityMsg(`Recovery email verified & linked: ${res.recoveryEmail}`);
      setRecoveryStep('INPUT');
      setRecoveryOtp('');
      await loadSecurityData();
    } catch (err) {
      setSecurityErr(err instanceof Error ? err.message : 'Recovery verification failed.');
    }
  }

  async function handleSendLinkEmail(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    try {
      await api.sendLinkEmailOtp(linkEmail);
      setLinkEmailStep('OTP');
      setSecurityMsg('Email verification OTP sent. Check your Gmail inbox.');
    } catch (err) {
      setSecurityErr(err instanceof Error ? err.message : 'Unable to send email OTP.');
    }
  }

  async function handleVerifyLinkEmail(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    try {
      const res = await api.verifyLinkEmailOtp(linkEmail, linkEmailOtp);
      onUserUpdated?.(res.user);
      setSecurityMsg('Verified email successfully linked to your account.');
      setLinkEmailStep('INPUT');
      setLinkEmail('');
      setLinkEmailOtp('');
      await loadSecurityData();
    } catch (err) {
      setSecurityErr(err instanceof Error ? err.message : 'Failed to verify linked email.');
    }
  }

  async function handleSendLinkMobile(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    try {
      const res = await api.sendLinkMobileOtp(linkMobile, linkCountryCode);
      applyRuntimeFirebaseConfig(res.firebaseWebConfig);
      if (!isFirebaseClientConfigured()) {
        setSecurityErr(formatMissingFirebaseConfigError());
        return;
      }
      linkFirebaseConfirmRef.current = await sendFirebasePhoneOtp(
        res.mobile,
        'firebase-link-recaptcha-container'
      );
      setLinkMobileStep('OTP');
      setSecurityMsg(`Firebase SMS OTP sent to ${res.mobile}.`);
    } catch (err) {
      resetFirebaseRecaptcha();
      setSecurityErr(err instanceof Error ? err.message : 'Unable to send mobile OTP.');
    }
  }

  async function handleVerifyLinkMobile(e: React.FormEvent) {
    e.preventDefault();
    setSecurityErr('');
    setSecurityMsg('');
    if (!linkFirebaseConfirmRef.current) {
      setSecurityErr('Please request a fresh Firebase SMS OTP first.');
      return;
    }
    try {
      const fb = await confirmFirebasePhoneOtp(linkFirebaseConfirmRef.current, linkMobileOtp);
      const res = await api.verifyLinkMobileOtp(
        fb.phoneNumber || linkMobile,
        fb.idToken,
        linkCountryCode
      );
      linkFirebaseConfirmRef.current = null;
      onUserUpdated?.(res.user);
      setSecurityMsg('Verified mobile number successfully linked to your account via Firebase.');
      setLinkMobileStep('INPUT');
      setLinkMobile('');
      setLinkMobileOtp('');
      await loadSecurityData();
    } catch (err) {
      setSecurityErr(err instanceof Error ? err.message : 'Failed to verify linked mobile.');
    }
  }

  const themeOptions: Array<{ id: ThemePreference; label: string; icon: React.ReactNode }> = [
    { id: 'dark', label: 'Dark Mode', icon: <Moon className="w-4 h-4" /> },
    { id: 'light', label: 'Light Mode', icon: <Sun className="w-4 h-4" /> },
    { id: 'system', label: 'System Mode', icon: <Laptop className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Profile + Theme Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border tp-surface p-5 space-y-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-500" />
            <h2 className="text-base font-semibold tp-text">Trader Profile</h2>
          </div>

          {user ? (
            <div className="space-y-2 text-xs font-mono">
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Name</span>
                <span className="tp-text font-semibold">{user.name}</span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Verified Email</span>
                <span className="tp-text">
                  {user.email && user.emailVerified
                    ? `${user.email} ✓ Verified`
                    : user.email
                      ? `${user.email} (Unverified)`
                      : 'Not linked'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Verified Mobile</span>
                <span className="tp-text">
                  {user.mobile && user.mobileVerified
                    ? `${user.mobile} ✓ Verified`
                    : user.mobile
                      ? `${user.mobile} (Unverified)`
                      : 'Not linked'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Auth Methods</span>
                <span className="tp-text uppercase">
                  {user.authenticationMethods && user.authenticationMethods.length > 0
                    ? user.authenticationMethods.join(', ')
                    : user.emailVerified
                      ? 'email_password'
                      : 'mobile_otp'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Recovery Email</span>
                <span className="tp-text">{user.recoveryEmail || 'Not linked'}</span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Account Role</span>
                <span
                  className={`font-semibold uppercase px-1.5 py-0.5 rounded border text-[10px] ${
                    user.role === 'admin'
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                      : 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                  }`}
                >
                  {user.role === 'admin' ? 'ADMIN' : 'USER'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">AI Analysis Credits</span>
                <span className="text-emerald-500 font-semibold">
                  {user.role === 'admin' || user.subscription.isPaidActive
                    ? 'UNLIMITED'
                    : `${user.subscription.credits.freeRemaining}/${user.subscription.credits.freeTotal} remaining`}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b tp-border">
                <span className="tp-muted">Subscription Status</span>
                <span className="text-emerald-500 font-semibold uppercase">
                  {user.role === 'admin'
                    ? 'NOT REQUIRED (ADMIN BYPASS)'
                    : `${user.subscription.plan.name} · ${user.subscription.status}`}
                </span>
              </div>
              <div className="flex justify-between py-2">
                <span className="tp-muted">Execution Mode</span>
                <span className="text-amber-500 font-semibold">PAPER TRADING ONLY</span>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border tp-border tp-inset p-4 text-center space-y-3">
              <p className="text-xs tp-muted">
                Sign in with Email OTP or Mobile OTP to manage sessions, account recovery, security audit logs, and encrypted API keys.
              </p>
              <button
                onClick={onRequireAuth}
                className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Sign In / Register
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border tp-surface p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold tp-text">Appearance & Terminal Theme</h2>
            <p className="text-xs tp-muted mt-0.5">
              Active theme: <span className="font-mono uppercase">{preference}</span> (resolved:{' '}
              <span className="font-mono uppercase">{resolved}</span>)
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {themeOptions.map((opt) => {
              const active = preference === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => setPreference(opt.id)}
                  className={`flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-xl border text-xs font-medium cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border-sky-500 text-sky-500'
                      : 'tp-inset tp-border tp-muted hover:tp-text'
                  }`}
                >
                  {opt.icon}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Free Notification System Preferences, Telegram & Push Setup */}
      <NotificationSettingsCard user={user} onRequireAuth={onRequireAuth} />

      {/* Account Recovery, Active Sessions & Security Audit Logs */}
      {user && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border tp-surface p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-sky-500" />
                <h3 className="text-base font-semibold tp-text">
                  Active Sessions & Account Recovery
                </h3>
              </div>
              <button
                onClick={async () => {
                  await api.logoutAll();
                  window.location.reload();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/30 bg-rose-500/10 text-rose-500 text-[11px] font-medium cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Sign Out All
              </button>
            </div>

            {!user.emailVerified && (
              <form
                onSubmit={linkEmailStep === 'INPUT' ? handleSendLinkEmail : handleVerifyLinkEmail}
                className="rounded-lg border tp-border tp-inset p-3 space-y-2"
              >
                <div className="text-xs font-semibold tp-text">
                  Link & Verify Primary Email (OTP required)
                </div>
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    disabled={linkEmailStep === 'OTP'}
                    value={linkEmail}
                    onChange={(e) => setLinkEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="flex-1 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs tp-text"
                  />
                  {linkEmailStep === 'OTP' && (
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={linkEmailOtp}
                      onChange={(e) => setLinkEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="OTP"
                      className="w-24 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs font-mono tp-text"
                    />
                  )}
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer"
                  >
                    {linkEmailStep === 'INPUT' ? 'Send OTP' : 'Verify'}
                  </button>
                </div>
              </form>
            )}

            {!user.mobileVerified && smsOtpEnabled && (
              <form
                onSubmit={linkMobileStep === 'INPUT' ? handleSendLinkMobile : handleVerifyLinkMobile}
                className="rounded-lg border tp-border tp-inset p-3 space-y-2"
              >
                <div className="text-xs font-semibold tp-text">
                  Link & Verify Mobile Number (SMS OTP required)
                </div>
                <div className="flex gap-2">
                  <select
                    aria-label="Link mobile country code"
                    disabled={linkMobileStep === 'OTP'}
                    value={linkCountryCode}
                    onChange={(e) => setLinkCountryCode(e.target.value)}
                    className="px-2 py-1.5 rounded border tp-border tp-surface text-xs font-mono tp-text"
                  >
                    <option value="+91">+91</option>
                    <option value="+1">+1</option>
                    <option value="+44">+44</option>
                    <option value="+971">+971</option>
                    <option value="+65">+65</option>
                  </select>
                  <input
                    type="tel"
                    required
                    disabled={linkMobileStep === 'OTP'}
                    value={linkMobile}
                    onChange={(e) => setLinkMobile(e.target.value)}
                    placeholder="9876543210"
                    className="flex-1 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs font-mono tp-text"
                  />
                  {linkMobileStep === 'OTP' && (
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={linkMobileOtp}
                      onChange={(e) => setLinkMobileOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="OTP"
                      className="w-24 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs font-mono tp-text"
                    />
                  )}
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-emerald-500 text-slate-950 font-semibold text-xs cursor-pointer"
                  >
                    {linkMobileStep === 'INPUT' ? 'Send OTP' : 'Verify'}
                  </button>
                </div>
                <div id="firebase-link-recaptcha-container" className="sr-only" />
              </form>
            )}

            <form
              onSubmit={recoveryStep === 'INPUT' ? handleSendRecovery : handleVerifyRecovery}
              className="rounded-lg border tp-border tp-inset p-3 space-y-2"
            >
              <div className="text-xs font-semibold tp-text">
                Link Secondary Recovery Email
              </div>
              <div className="flex gap-2">
                <input
                  type="email"
                  required
                  disabled={recoveryStep === 'OTP'}
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  placeholder="recovery@example.com"
                  className="flex-1 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs tp-text"
                />
                {recoveryStep === 'OTP' && (
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={recoveryOtp}
                    onChange={(e) => setRecoveryOtp(e.target.value)}
                    placeholder="OTP"
                    className="w-24 px-2.5 py-1.5 rounded border tp-border tp-surface text-xs font-mono tp-text"
                  />
                )}
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded bg-sky-500 text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  {recoveryStep === 'INPUT' ? 'Send OTP' : 'Verify'}
                </button>
              </div>
              {securityMsg && <div className="text-[11px] text-emerald-500">{securityMsg}</div>}
              {securityErr && <div className="text-[11px] text-rose-500">{securityErr}</div>}
            </form>

            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg border tp-border tp-inset px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="min-w-0">
                    <div className="tp-text truncate flex items-center gap-1.5">
                      {s.ipAddress}
                      {s.isCurrent && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500">
                          CURRENT
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] tp-dim truncate">{s.userAgent}</div>
                  </div>
                  {!s.isCurrent && (
                    <button
                      onClick={async () => {
                        await api.revokeSession(s.id);
                        await loadSecurityData();
                      }}
                      className="p-1 tp-dim hover:text-rose-500 cursor-pointer"
                      title="Revoke session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border tp-surface p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-amber-500" />
              <h3 className="text-base font-semibold tp-text">Security Audit Logs</h3>
            </div>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-lg border tp-border tp-inset px-3 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between font-mono">
                    <span
                      className={log.success ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}
                    >
                      {log.event_type}
                    </span>
                    <span className="tp-dim">
                      {new Date(log.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="tp-muted mt-0.5">{log.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Provider Health & Commercial Licensing Diagnostics */}
      <ProviderHealthPanel />

      {/* Data Connections & Market Licensing Registry */}
      <LicensingConnectionsView
        user={user}
        onRequireAuth={onRequireAuth}
        onConnectionsUpdated={onConnectionsUpdated}
      />
    </div>
  );
}
