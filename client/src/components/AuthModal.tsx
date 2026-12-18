import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { ApiRequestError, api } from '../api';
import { OtpPinInputs } from './OtpPinInputs';
import { isWebOtpSupported, listenForWebOtp } from '../utils/webOtp';
import type { UserProfile } from '../types';

const IS_PROD_BUILD = Boolean((import.meta as ImportMeta & { env?: { PROD?: boolean } }).env?.PROD);

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (user: UserProfile) => void;
}

type ModalTab =
  | 'LOGIN_EMAIL'
  | 'LOGIN_EMAIL_OTP'
  | 'LOGIN_MOBILE'
  | 'REGISTER_EMAIL'
  | 'REGISTER_MOBILE'
  | 'FORGOT';

const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+81', label: 'Japan (+81)' },
];

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [tab, setTab] = useState<ModalTab>('LOGIN_EMAIL');
  const [step, setStep] = useState<'START' | 'OTP' | 'COMPLETE'>('START');
  const [mobileVerificationToken, setMobileVerificationToken] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [otp, setOtp] = useState('');
  const [forgotChannel, setForgotChannel] = useState<'email' | 'mobile'>('email');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [otpExpirySec, setOtpExpirySec] = useState(0);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);

  const [pendingUnverifiedEmail, setPendingUnverifiedEmail] = useState<string | null>(null);
  const [smsOtpEnabled, setSmsOtpEnabled] = useState(false);
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(false);
  const [webOtpStatus, setWebOtpStatus] = useState<'idle' | 'listening' | 'filled' | 'manual'>('idle');
  const webOtpAbortRef = useRef<AbortController | null>(null);
  const verifyMobileBtnRef = useRef<HTMLButtonElement | null>(null);
  const [infoMsg, setInfoMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function stopWebOtpListener() {
    webOtpAbortRef.current?.abort();
    webOtpAbortRef.current = null;
    setWebOtpStatus('idle');
  }

  useEffect(() => {
    if (!open) {
      stopWebOtpListener();
      setTab('LOGIN_EMAIL');
      setStep('START');
      setOtp('');
      setPassword('');
      setConfirmPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPendingUnverifiedEmail(null);
      setMobileVerificationToken('');
      setInfoMsg('');
      setError('');
      setOtpExpirySec(0);
      setResendCooldownSec(0);
      setShowPassword(false);
      setShowConfirmPassword(false);
    }
    return () => {
      webOtpAbortRef.current?.abort();
      webOtpAbortRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void api
      .getAuthCapabilities()
      .then((cap) => {
        if (cancelled) return;
        const smsOk = Boolean(cap.smsOtpEnabled);
        setSmsOtpEnabled(smsOk);
        setDemoLoginEnabled(!IS_PROD_BUILD && Boolean(cap.demoLoginEnabled));
        if (!smsOk) {
          setForgotChannel('email');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSmsOtpEnabled(false);
          setDemoLoginEnabled(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || step !== 'OTP') return;
    const timer = window.setInterval(() => {
      setOtpExpirySec((s) => {
        if (s <= 1) {
          stopWebOtpListener();
          return 0;
        }
        return s - 1;
      });
      setResendCooldownSec((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, step]);

  if (!open) return null;

  const isSignInMode =
    tab === 'LOGIN_EMAIL' || tab === 'LOGIN_EMAIL_OTP' || tab === 'LOGIN_MOBILE';
  const isRegisterMode = tab === 'REGISTER_EMAIL' || tab === 'REGISTER_MOBILE';

  function startOtpTimers(expiresAtIso?: string, cooldownSeconds = 45, expiresInSeconds = 300) {
    if (expiresAtIso) {
      const diff = Math.max(0, Math.round((new Date(expiresAtIso).getTime() - Date.now()) / 1000));
      setOtpExpirySec(diff || expiresInSeconds);
    } else {
      setOtpExpirySec(expiresInSeconds);
    }
    setResendCooldownSec(cooldownSeconds);
  }

  function switchTab(next: ModalTab) {
    stopWebOtpListener();
    setTab(next);
    setStep('START');
    setOtp('');
    setPassword('');
    setConfirmPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPendingUnverifiedEmail(null);
    setMobileVerificationToken('');
    setInfoMsg('');
    setError('');
    setOtpExpirySec(0);
    setResendCooldownSec(0);
  }

  function validateMobileNumberClient(raw: string, cc: string): string | null {
    const cleaned = raw.replace(/[\s\-()]/g, '').trim();
    if (!cleaned) {
      return 'Please enter your mobile number.';
    }
    if (!cleaned.startsWith('+') && cc === '+91') {
      const localDigits = cleaned.replace(/^0+/, '');
      if (!/^[6-9]\d{9}$/.test(localDigits)) {
        return 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
      }
      return null;
    }
    if (cleaned.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(cleaned)) {
      return 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
    }
    return null;
  }

  function beginWebOtpBeforeSms() {
    webOtpAbortRef.current?.abort();
    webOtpAbortRef.current = null;
    if (!isWebOtpSupported()) {
      setWebOtpStatus('manual');
      return;
    }
    const controller = new AbortController();
    webOtpAbortRef.current = controller;
    setWebOtpStatus('listening');
    void listenForWebOtp({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.status === 'received') {
        setOtp(result.code);
        setWebOtpStatus('filled');
        setInfoMsg('OTP auto-filled from SMS. Click Verify OTP to continue.');
        window.requestAnimationFrame(() => {
          verifyMobileBtnRef.current?.focus();
        });
      } else if (result.status === 'unavailable' || result.status === 'unsupported') {
        setWebOtpStatus('manual');
      }
    });
  }

  function formatDisplayMobile(): string {
    const trimmed = mobile.trim();
    return trimmed.startsWith('+') ? trimmed : `${countryCode}${trimmed.replace(/^0+/, '')}`;
  }

  async function handleDemo() {
    setError('');
    setBusy(true);
    try {
      const res = await api.demoLogin();
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start sandbox account.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setPendingUnverifiedEmail(null);
    setBusy(true);
    try {
      const res = await api.login(email, password, rememberMe);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'EMAIL_NOT_VERIFIED') {
        setPendingUnverifiedEmail(err.email || email);
      }
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyUnverifiedNow() {
    const targetEmail = pendingUnverifiedEmail || email;
    if (!targetEmail) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.resendEmailOtp(targetEmail);
      setTab('REGISTER_EMAIL');
      setEmail(targetEmail);
      setStep('OTP');
      setOtp('');
      setPendingUnverifiedEmail(null);
      setInfoMsg(res.message);
      startOtpTimers(res.expiresAt, res.cooldownSeconds, res.expiresInSeconds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailRegSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.registerEmail({ name, email, password, confirmPassword });
      setEmail(res.email);
      setInfoMsg(res.message);
      startOtpTimers(res.expiresAt, res.cooldownSeconds, res.expiresInSeconds);
      setStep('OTP');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register account.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailActivate(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.activateEmail(email, otp);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Email OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendEmailOtp() {
    if (resendCooldownSec > 0 || busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.resendEmailOtp(email);
      setInfoMsg(res.message);
      setOtp('');
      startOtpTimers(res.expiresAt, res.cooldownSeconds, res.expiresInSeconds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendEmailLoginOtp(e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    setInfoMsg('');
    if (!email.trim()) {
      setError('Please enter your registered email address.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.sendEmailLoginOtp(email.trim());
      setEmail(res.email);
      setInfoMsg(res.message);
      setOtp('');
      startOtpTimers(res.expiresAt, res.cooldownSeconds, res.expiresInSeconds);
      setStep('OTP');
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'EMAIL_NOT_VERIFIED') {
        setPendingUnverifiedEmail(err.email || email);
      }
      setError(err instanceof Error ? err.message : 'Unable to send login OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEmailLoginOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (otp.trim().length !== 6) {
      setError('Please enter the complete 6-digit OTP from your email.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.verifyEmailLoginOtp(email.trim(), otp.trim(), rememberMe);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Email OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendMobileOtp(purpose: 'LOGIN_MOBILE' | 'REGISTER_MOBILE', e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    setInfoMsg('');
    const validationErr = validateMobileNumberClient(mobile, countryCode);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setBusy(true);
    // Start listening with WebOTP API before requesting SMS so real SMS OTPs can autofill
    beginWebOtpBeforeSms();
    try {
      const res = await api.sendMobileOtp(mobile, purpose, countryCode);
      setInfoMsg(res.message);
      setOtp('');
      startOtpTimers(res.expiresAt, res.cooldownSeconds ?? 45, res.expiresInSeconds ?? 300);
      setStep('OTP');
    } catch (err) {
      stopWebOtpListener();
      setError(err instanceof Error ? err.message : 'Unable to send OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendMobileOtp(purpose: 'LOGIN_MOBILE' | 'REGISTER_MOBILE') {
    if (resendCooldownSec > 0 || busy) return;
    setError('');
    setBusy(true);
    beginWebOtpBeforeSms();
    try {
      const res = await api.resendMobileOtp(mobile, purpose, countryCode);
      setInfoMsg(res.message);
      setOtp('');
      startOtpTimers(res.expiresAt, res.cooldownSeconds ?? 45, res.expiresInSeconds ?? 300);
    } catch (err) {
      stopWebOtpListener();
      setError(err instanceof Error ? err.message : 'Unable to resend OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyMobileLoginOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (otp.trim().length !== 6) {
      setError('Please enter the complete 6-digit OTP.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.verifyMobileOtp(mobile, otp, 'LOGIN_MOBILE', countryCode);
      stopWebOtpListener();
      if (res.user) {
        onSuccess(res.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyMobileRegisterOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (otp.trim().length !== 6) {
      setError('Please enter the complete 6-digit OTP.');
      return;
    }
    setBusy(true);
    try {
      const verifyRes = await api.verifyMobileOtp(mobile, otp, 'REGISTER_MOBILE', countryCode);
      stopWebOtpListener();
      if (!verifyRes.verificationToken) {
        throw new Error('OTP verification failed.');
      }
      setMobileVerificationToken(verifyRes.verificationToken);
      setInfoMsg('Mobile verified! Enter your full name to complete registration.');
      setOtp('');
      setStep('COMPLETE');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteMobileRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (password.trim() && password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    setBusy(true);
    try {
      const completeRes = await api.completeMobileRegister(
        mobileVerificationToken,
        name.trim(),
        password.trim() || undefined
      );
      onSuccess(completeRes.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mobile registration failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotSend(e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await api.forgotSendOtp(
        forgotChannel,
        forgotIdentifier,
        forgotChannel === 'mobile' ? countryCode : undefined
      );
      setInfoMsg(
        res.message || 'If a verified account matches, a 6-digit recovery OTP has been sent.'
      );
      setOtp('');
      startOtpTimers(res.expiresAt, res.cooldownSeconds ?? 45, res.expiresInSeconds ?? 300);
      setStep('OTP');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send recovery OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmNewPassword) {
      setError('New password and Confirm New Password do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.forgotResetPassword(
        forgotChannel,
        forgotIdentifier,
        otp,
        newPassword,
        forgotChannel === 'mobile' ? countryCode : undefined
      );
      switchTab(forgotChannel === 'email' ? 'LOGIN_EMAIL' : 'LOGIN_MOBILE');
      setInfoMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  }

  function renderOtpTimerBar(onResend: () => void) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border tp-border tp-inset px-3 py-2 text-[11px] font-mono">
        <span
          className={`inline-flex items-center gap-1 ${
            otpExpirySec === 0
              ? 'text-rose-400 font-semibold'
              : otpExpirySec <= 60
                ? 'text-amber-400'
                : 'tp-muted'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          {otpExpirySec > 0 ? `OTP expires in ${formatCountdown(otpExpirySec)}` : 'OTP expired'}
        </span>
        <button
          type="button"
          onClick={onResend}
          disabled={resendCooldownSec > 0 || busy}
          className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <RefreshCw className="w-3 h-3" />
          {resendCooldownSec > 0 ? `Resend in ${resendCooldownSec}s` : 'Resend OTP'}
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="TradePilot Authentication"
    >
      <div className="w-full max-w-md rounded-2xl border tp-border tp-surface p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold tp-text">TradePilot Secure Access</h2>
              <p className="text-[11px] tp-muted">
                bcrypt hashed · 5-min OTP · Session protected
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-1.5 rounded-lg tp-muted hover:tp-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Primary Auth Action Switcher: Sign In vs Create Account */}
        <div className="grid grid-cols-2 gap-1 rounded-xl border tp-border tp-inset p-1 text-xs">
          <button
            type="button"
            onClick={() => switchTab('LOGIN_EMAIL')}
            className={`py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
              isSignInMode
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'tp-muted hover:tp-text'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchTab('REGISTER_EMAIL')}
            className={`py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
              isRegisterMode
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'tp-muted hover:tp-text'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Channel Sub-tabs for Sign In & Create Account */}
        {tab !== 'FORGOT' && isSignInMode && (
          <div className={`grid gap-1.5 text-[11px] ${smsOtpEnabled ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={() => switchTab('LOGIN_EMAIL')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                tab === 'LOGIN_EMAIL'
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-inset tp-border tp-muted hover:tp-text'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Email & Password
            </button>
            <button
              type="button"
              onClick={() => switchTab('LOGIN_EMAIL_OTP')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                tab === 'LOGIN_EMAIL_OTP'
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-inset tp-border tp-muted hover:tp-text'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              Email OTP
            </button>
            {smsOtpEnabled && (
              <button
                type="button"
                onClick={() => switchTab('LOGIN_MOBILE')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                  tab === 'LOGIN_MOBILE'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                    : 'tp-inset tp-border tp-muted hover:tp-text'
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                Mobile OTP
              </button>
            )}
          </div>
        )}

        {tab !== 'FORGOT' && isRegisterMode && smsOtpEnabled && (
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => switchTab('REGISTER_EMAIL')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                tab === 'REGISTER_EMAIL'
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-inset tp-border tp-muted hover:tp-text'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              Email & Password
            </button>
            <button
              type="button"
              onClick={() => switchTab('REGISTER_MOBILE')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                tab === 'REGISTER_MOBILE'
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'tp-inset tp-border tp-muted hover:tp-text'
              }`}
            >
              <Phone className="w-3.5 h-3.5" />
              Mobile OTP
            </button>
          </div>
        )}

        {/* Notifications */}
        {infoMsg && (
          <div className="text-xs text-sky-400 bg-sky-500/10 border border-sky-500/30 rounded-lg p-2.5 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {error && (
          <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5 space-y-2">
            <div>{error}</div>
            {pendingUnverifiedEmail && (
              <button
                type="button"
                onClick={handleVerifyUnverifiedNow}
                disabled={busy}
                className="px-2.5 py-1 rounded bg-emerald-500 text-slate-950 font-semibold text-[11px] cursor-pointer"
              >
                Send & Verify Email OTP Now
              </button>
            )}
          </div>
        )}

        {/* SIGN IN: EMAIL + PASSWORD */}
        {tab === 'LOGIN_EMAIL' && (
          <form onSubmit={handleEmailLogin} className="space-y-3">
            <div>
              <label className="block text-xs tp-muted mb-1">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@example.com"
                  className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs tp-muted mb-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                  className="absolute right-2.5 top-2.5 tp-dim hover:tp-text cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2 tp-muted cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-600 accent-sky-500 cursor-pointer"
                />
                Remember me
              </label>
              <button
                type="button"
                onClick={() => switchTab('FORGOT')}
                className="text-sky-400 hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}

        {/* SIGN IN: EMAIL OTP (Gmail SMTP Primary) */}
        {tab === 'LOGIN_EMAIL_OTP' && (
          <form
            onSubmit={step === 'START' ? handleSendEmailLoginOtp : handleVerifyEmailLoginOtp}
            className="space-y-3"
          >
            {step === 'START' ? (
              <div>
                <label className="block text-xs tp-muted mb-1">Registered Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="trader@gmail.com"
                    className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                  />
                </div>
                <p className="mt-1.5 text-[11px] tp-dim">
                  Receive a secure 6-digit login verification code directly in your Gmail inbox.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-lg border tp-border tp-inset p-2.5 text-xs tp-muted space-y-1">
                  <div>
                    OTP sent to: <strong className="tp-text font-mono">{email}</strong>
                  </div>
                  <div className="text-[11px] text-sky-400">
                    Open Gmail on your mobile phone or inbox and enter the 6-digit code received.
                  </div>
                </div>
                {renderOtpTimerBar(() => void handleSendEmailLoginOtp())}
                <div>
                  <label className="block text-xs tp-muted mb-1.5">Enter 6-Digit Email OTP</label>
                  <OtpPinInputs
                    idPrefix="login-email-otp"
                    value={otp}
                    onChange={setOtp}
                    disabled={busy}
                    onComplete={() => verifyMobileBtnRef.current?.focus()}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 tp-muted cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-slate-600 accent-sky-500 cursor-pointer"
                    />
                    Remember me
                  </label>
                  <button
                    type="button"
                    onClick={() => switchTab('LOGIN_EMAIL_OTP')}
                    className="text-[11px] tp-muted hover:tp-text underline cursor-pointer"
                  >
                    Change email
                  </button>
                </div>
              </>
            )}

            <button
              ref={step === 'OTP' ? verifyMobileBtnRef : undefined}
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy
                ? 'Please wait...'
                : step === 'START'
                  ? 'Send Login OTP'
                  : 'Verify OTP & Sign In'}
            </button>
          </form>
        )}

        {/* SIGN IN: MOBILE OTP (Optional when SMS provider is configured) */}
        {tab === 'LOGIN_MOBILE' && (
          <form
            onSubmit={
              step === 'START'
                ? (e) => handleSendMobileOtp('LOGIN_MOBILE', e)
                : handleVerifyMobileLoginOtp
            }
            className="space-y-3"
          >
            {step === 'START' && (
              <div>
                <label className="block text-xs tp-muted mb-1">Mobile Number</label>
                <div className="flex gap-2">
                  <select
                    aria-label="Country code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="px-2 py-2 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1">
                    <Phone className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="9876543210"
                      className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
                    />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] tp-dim">
                  Existing accounts sign in automatically; new verified numbers create a free user account.
                </p>
              </div>
            )}

            {step === 'OTP' && (
              <>
                <div className="rounded-lg border tp-border tp-inset p-2.5 text-xs tp-muted space-y-1">
                  <div>
                    OTP sent to:{' '}
                    <strong className="tp-text font-mono">{formatDisplayMobile()}</strong>
                  </div>
                  {webOtpStatus === 'listening' && (
                    <div className="text-[11px] text-sky-400">
                      Listening for automatic SMS OTP fill (or type/paste the 6 digits manually).
                    </div>
                  )}
                  {webOtpStatus === 'filled' && (
                    <div className="text-[11px] text-emerald-400">
                      OTP automatically filled from SMS.
                    </div>
                  )}
                </div>
                {renderOtpTimerBar(() => void handleResendMobileOtp('LOGIN_MOBILE'))}
                <div>
                  <label className="block text-xs tp-muted mb-1.5">Enter 6-Digit OTP</label>
                  <OtpPinInputs
                    idPrefix="login-mobile-otp"
                    value={otp}
                    onChange={setOtp}
                    disabled={busy}
                    onComplete={() => verifyMobileBtnRef.current?.focus()}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => switchTab('LOGIN_MOBILE')}
                  className="text-[11px] tp-muted hover:tp-text underline cursor-pointer"
                >
                  Change mobile number
                </button>
              </>
            )}

            <button
              ref={verifyMobileBtnRef}
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy
                ? 'Please wait...'
                : step === 'START'
                  ? 'Send OTP'
                  : 'Verify OTP'}
            </button>
          </form>
        )}

        {/* CREATE ACCOUNT: EMAIL + PASSWORD + 5-MIN EMAIL OTP */}
        {tab === 'REGISTER_EMAIL' && (
          <form
            onSubmit={step === 'START' ? handleEmailRegSubmit : handleEmailActivate}
            className="space-y-3"
          >
            {step === 'START' ? (
              <>
                <div>
                  <label className="block text-xs tp-muted mb-1">Full Name</label>
                  <div className="relative">
                    <User className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={60}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs tp-muted mb-1">Email Address</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="trader@example.com"
                      className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs tp-muted mb-1">
                    Password (8+ chars, upper, lower, number, symbol)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create strong password"
                      className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label="Toggle password visibility"
                      className="absolute right-2.5 top-2.5 tp-dim hover:tp-text cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs tp-muted mb-1">Confirm Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label="Toggle confirm password visibility"
                      className="absolute right-2.5 top-2.5 tp-dim hover:tp-text cursor-pointer"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-lg border tp-border tp-inset p-3 text-xs tp-muted space-y-1">
                  <div>
                    Email: <strong className="tp-text font-mono">{email}</strong>
                  </div>
                  <div className="text-[11px] text-sky-400">
                    Open Gmail on your mobile phone or inbox and enter the verification code received.
                  </div>
                </div>
                {renderOtpTimerBar(() => void handleResendEmailOtp())}
                <div>
                  <label className="block text-xs tp-muted mb-1">Email Verification OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    minLength={4}
                    maxLength={8}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Enter verification code"
                    className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono tracking-[0.3em] text-center"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setStep('START')}
                  className="text-[11px] tp-muted hover:tp-text underline cursor-pointer"
                >
                  Edit registration details
                </button>
              </>
            )}

            <button
              ref={step === 'OTP' ? verifyMobileBtnRef : undefined}
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy
                ? 'Processing...'
                : step === 'START'
                  ? 'Send OTP'
                  : 'Verify OTP & Complete Registration'}
            </button>
          </form>
        )}

        {/* CREATE ACCOUNT: MOBILE OTP (Step 1: Mobile -> Step 2: Verify OTP -> Step 3: Complete) */}
        {tab === 'REGISTER_MOBILE' && (
          <form
            onSubmit={
              step === 'START'
                ? (e) => handleSendMobileOtp('REGISTER_MOBILE', e)
                : step === 'OTP'
                  ? handleVerifyMobileRegisterOtp
                  : handleCompleteMobileRegister
            }
            className="space-y-3"
          >
            {step === 'START' && (
              <div>
                <label className="block text-xs tp-muted mb-1">Mobile Number</label>
                <div className="flex gap-2">
                  <select
                    aria-label="Country code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="px-2 py-2 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1">
                    <Phone className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="9876543210"
                      className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {step === 'OTP' && (
              <>
                <div className="rounded-lg border tp-border tp-inset p-2.5 text-xs tp-muted space-y-1">
                  <div>
                    SMS OTP sent to:{' '}
                    <strong className="tp-text font-mono">{formatDisplayMobile()}</strong>
                  </div>
                  {webOtpStatus === 'listening' && (
                    <div className="text-[11px] text-sky-400">
                      Listening for automatic SMS OTP fill (or type/paste manually).
                    </div>
                  )}
                  {webOtpStatus === 'filled' && (
                    <div className="text-[11px] text-emerald-400">
                      OTP automatically filled from SMS.
                    </div>
                  )}
                </div>
                {renderOtpTimerBar(() => void handleResendMobileOtp('REGISTER_MOBILE'))}
                <div>
                  <label className="block text-xs tp-muted mb-1.5">Enter 6-Digit OTP</label>
                  <OtpPinInputs
                    idPrefix="reg-mobile-otp"
                    value={otp}
                    onChange={setOtp}
                    disabled={busy}
                    onComplete={() => verifyMobileBtnRef.current?.focus()}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    stopWebOtpListener();
                    setStep('START');
                  }}
                  className="text-[11px] tp-muted hover:tp-text underline cursor-pointer"
                >
                  Change mobile number
                </button>
              </>
            )}

            {step === 'COMPLETE' && (
              <>
                <div className="rounded-lg border p-2.5 text-xs border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                  Mobile verified:{' '}
                  <strong className="font-mono">
                    {mobile.startsWith('+') ? mobile : `${countryCode}${mobile}`}
                  </strong>
                </div>
                <div>
                  <label className="block text-xs tp-muted mb-1">Full Name</label>
                  <div className="relative">
                    <User className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={60}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="w-full pl-9 pr-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs tp-muted mb-1">
                    Optional Password (leave blank for OTP-only login)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Optional strong password"
                      className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label="Toggle password visibility"
                      className="absolute right-2.5 top-2.5 tp-dim hover:tp-text cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                {password.trim().length > 0 && (
                  <div>
                    <label className="block text-xs tp-muted mb-1">Confirm Optional Password</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter optional password"
                        className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <button
              ref={step === 'OTP' ? verifyMobileBtnRef : undefined}
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy
                ? 'Processing...'
                : step === 'START'
                  ? 'Send OTP'
                  : step === 'OTP'
                    ? 'Verify OTP'
                    : 'Complete Registration'}
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD / RECOVERY */}
        {tab === 'FORGOT' && (
          <form
            onSubmit={step === 'START' ? handleForgotSend : handleForgotReset}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold tp-text">
                <KeyRound className="w-4 h-4 text-amber-500" />
                Reset Password with OTP
              </div>
              <button
                type="button"
                onClick={() => switchTab('LOGIN_EMAIL')}
                className="text-xs text-sky-400 hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>

            {smsOtpEnabled && (
              <div className="grid grid-cols-2 gap-2">
                {(['email', 'mobile'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    disabled={step !== 'START'}
                    onClick={() => setForgotChannel(ch)}
                    className={`py-1.5 rounded-lg border text-xs capitalize cursor-pointer ${
                      forgotChannel === ch
                        ? 'bg-amber-500/15 border-amber-500 text-amber-400 font-semibold'
                        : 'tp-inset tp-border tp-muted'
                    }`}
                  >
                    Via {ch}
                  </button>
                ))}
              </div>
            )}

            {forgotChannel === 'email' ? (
              <input
                type="email"
                required
                disabled={step !== 'START'}
                value={forgotIdentifier}
                onChange={(e) => setForgotIdentifier(e.target.value)}
                placeholder="Verified or recovery email"
                className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
              />
            ) : (
              <div className="flex gap-2">
                <select
                  aria-label="Recovery country code"
                  disabled={step !== 'START'}
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="px-2 py-2 rounded-lg tp-inset border tp-border text-xs tp-text font-mono"
                >
                  {COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="tel"
                  required
                  disabled={step !== 'START'}
                  value={forgotIdentifier}
                  onChange={(e) => setForgotIdentifier(e.target.value)}
                  placeholder="9876543210"
                  className="flex-1 px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono"
                />
              </div>
            )}

            {step === 'OTP' && (
              <>
                {renderOtpTimerBar(() => void handleForgotSend())}
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit OTP"
                  className="w-full px-3 py-2 rounded-lg tp-inset border tp-border text-sm tp-text font-mono tracking-[0.3em] text-center"
                />
                <div className="relative">
                  <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New strong password (8+ chars, upper/lower/digit/symbol)"
                    className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label="Toggle new password visibility"
                    className="absolute right-2.5 top-2.5 tp-dim hover:tp-text cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 tp-dim absolute left-3 top-2.5" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Confirm new password"
                    className="w-full pl-9 pr-9 py-2 rounded-lg tp-inset border tp-border text-sm tp-text"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {busy
                ? 'Please wait...'
                : step === 'START'
                  ? 'Send Reset OTP'
                  : 'Verify OTP & Update Password'}
            </button>
          </form>
        )}

        {/* Sandbox Evaluation Quick Access (strictly disabled in production builds) */}
        {!IS_PROD_BUILD && demoLoginEnabled && (
          <div className="pt-2 border-t tp-border">
            <button
              type="button"
              onClick={handleDemo}
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-emerald-400 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Sandbox Paper Trader (Quick Evaluation)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
