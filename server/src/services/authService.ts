import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import {
  config,
  getLiveEmailDeliveryConfig,
  getLiveSmsDeliveryConfig,
  getPublicFirebaseWebConfig,
  isValidResendApiKeyFormat,
  stripWrappingQuotes,
  type PublicFirebaseWebConfig,
} from '../config.js';
import { db } from '../db.js';
import {
  hashOtp,
  sha256Hex,
  signSessionToken,
  signVerificationToken,
  verifyOtpHash,
} from '../security.js';
import { getFirebaseAdminConfigStatus } from './firebaseAdminService.js';

export type OtpChannel = 'email' | 'mobile';
export type OtpPurpose =
  | 'REGISTER_EMAIL'
  | 'REGISTER_MOBILE'
  | 'LOGIN_MOBILE'
  | 'RESET_PASSWORD'
  | 'RECOVERY_LINK'
  | 'LINK_EMAIL'
  | 'LINK_MOBILE';

export const OTP_EXPIRY_SECONDS = config.authDelivery.otpExpirySeconds; // 5 minutes (300s)
export const OTP_RESEND_COOLDOWN_SECONDS = config.authDelivery.otpResendCooldownSeconds; // 45s
export const OTP_MAX_ATTEMPTS = config.authDelivery.otpMaxAttempts; // 5 attempts

const SUPPORTED_COUNTRY_CODES = new Set([
  '+91',
  '+1',
  '+44',
  '+971',
  '+65',
  '+61',
  '+49',
  '+33',
  '+81',
]);

export function maskIdentifier(channel: OtpChannel, identifier: string): string {
  const clean = identifier.trim();
  if (channel === 'email') {
    const [local, domain] = clean.split('@');
    if (!local || !domain) return '***';
    const maskedLocal =
      local.length <= 2 ? `${local[0]}*` : `${local[0]}***${local[local.length - 1]}`;
    return `${maskedLocal}@${domain}`;
  }
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

export function normalizeMobile(input: string, countryCode?: string): string | null {
  const raw = input.replace(/[\s\-()]/g, '').trim();
  if (!raw) return null;

  let candidate = raw;
  if (!candidate.startsWith('+')) {
    const cc = (countryCode || '+91').trim();
    if (!/^\+[1-9]\d{0,3}$/.test(cc) || (countryCode && !SUPPORTED_COUNTRY_CODES.has(cc))) {
      return null;
    }
    const localDigits = candidate.replace(/^0+/, '');
    if (!/^\d{6,14}$/.test(localDigits)) return null;
    candidate = `${cc}${localDigits}`;
  }

  // Country-specific validation for India (+91): strictly 10-digit mobile starting 6-9
  if (candidate.startsWith('+91')) {
    return /^\+91[6-9]\d{9}$/.test(candidate) ? candidate : null;
  }
  return /^\+[1-9]\d{7,14}$/.test(candidate) ? candidate : null;
}

export function recordSecurityAudit(params: {
  userId?: string | null;
  eventType: string;
  identifierMasked: string;
  ipAddress?: string;
  userAgent?: string;
  success: boolean;
  detail: string;
}) {
  db.prepare(
    `INSERT INTO security_audit_logs
     (id, user_id, event_type, identifier_masked, ip_address, user_agent, success, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.userId ?? null,
    params.eventType,
    params.identifierMasked,
    params.ipAddress ?? null,
    params.userAgent ? params.userAgent.slice(0, 180) : null,
    params.success ? 1 : 0,
    params.detail,
    new Date().toISOString()
  );
}

export interface OtpTestTransport {
  sendEmail?: (mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    otp: string;
    purpose: OtpPurpose;
  }) => Promise<void>;
  smtpSend?: (params: {
    host: string;
    port: number;
    secure: boolean;
    requireTLS: boolean;
    user: string;
    pass: string;
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    otp: string;
    purpose: OtpPurpose;
  }) => Promise<void>;
  resendSend?: (params: {
    apiKey: string;
    from: string;
    to: string[];
    subject: string;
    text: string;
    html: string;
    otp: string;
    purpose: OtpPurpose;
  }) => Promise<{
    data: { id: string } | null;
    error: { message: string; name?: string; statusCode?: number | null } | null;
  }>;
  resendDomainsList?: (apiKey: string) => Promise<{
    data: { data?: Array<{ name?: string; status?: string }> } | null;
    error: { message: string; statusCode?: number | null } | null;
  }>;
  sendSms?: (sms: { to: string; otp: string; purpose: OtpPurpose }) => Promise<void>;
  twilioSmsSend?: (params: {
    url: string;
    to: string;
    from: string;
    body: string;
    otp: string;
    purpose: OtpPurpose;
    authorizationHeader: string;
  }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  msg91SmsSend?: (params: {
    url: string;
    mobile: string;
    templateId: string;
    otp: string;
    sender?: string;
    webOtpDomain?: string;
    otpExpiry: number;
    headers: Record<string, string>;
  }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
}

let otpTestTransport: OtpTestTransport | null = null;

export function setOtpTestTransportForTests(transport: OtpTestTransport | null): void {
  otpTestTransport = transport;
}

const UNVERIFIABLE_FREE_SENDER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'live.com',
]);

export function validateSmtpSender(
  emailFrom: string,
  smtpUser?: string
): { valid: true; sender: string; address: string; domain: string } | { valid: false; error: string } {
  const cleanedFrom = stripWrappingQuotes(emailFrom);
  const cleanedUser = stripWrappingQuotes(smtpUser);
  const candidate = cleanedFrom || (cleanedUser ? `TradePilot Security <${cleanedUser}>` : '');
  if (!candidate) {
    return {
      valid: false,
      error:
        'EMAIL_FROM (or SMTP_USER) is not configured for Gmail SMTP. Set SMTP_USER and EMAIL_FROM (for example: your_email@gmail.com).',
    };
  }
  const bracketMatch = candidate.match(/<([^<>]+)>$/);
  const address = (bracketMatch ? bracketMatch[1] : candidate).trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
    return {
      valid: false,
      error:
        'EMAIL_FROM format is invalid. Use "TradePilot Security <your_email@gmail.com>" or "your_email@gmail.com".',
    };
  }
  const domain = address.split('@')[1] || '';
  if (domain.endsWith('.local') || domain === 'resend.dev') {
    return {
      valid: false,
      error:
        'EMAIL_FROM cannot use placeholder domains (.local or resend.dev) when using Gmail SMTP. Use your real Gmail address.',
    };
  }
  return { valid: true, sender: candidate, address, domain };
}

export function validateResendSender(
  emailFrom: string,
  options?: { allowSandboxOnboarding?: boolean }
): { valid: true; sender: string; address: string; domain: string } | { valid: false; error: string } {
  const cleaned = stripWrappingQuotes(emailFrom);
  if (!cleaned) {
    return {
      valid: false,
      error:
        'EMAIL_FROM is not configured on the server. Set EMAIL_FROM to a verified Resend sender address (e.g. "TradePilot Security <noreply@yourdomain.com>").',
    };
  }
  const bracketMatch = cleaned.match(/<([^<>]+)>$/);
  const address = (bracketMatch ? bracketMatch[1] : cleaned).trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
    return {
      valid: false,
      error:
        'EMAIL_FROM format is invalid. Use "TradePilot Security <noreply@yourdomain.com>" or "noreply@yourdomain.com".',
    };
  }
  const domain = address.split('@')[1] || '';
  if (domain.endsWith('.local')) {
    return {
      valid: false,
      error:
        'EMAIL_FROM uses an unverified .local placeholder domain. Set EMAIL_FROM to your verified Resend domain.',
    };
  }
  if (UNVERIFIABLE_FREE_SENDER_DOMAINS.has(domain)) {
    return {
      valid: false,
      error: `EMAIL_FROM cannot use @${domain} because free consumer email domains cannot be domain-verified in Resend. Use an address on your verified Resend domain.`,
    };
  }
  const isProdRuntime = process.env.NODE_ENV === 'production' || config.nodeEnv === 'production';
  const sandboxExplicitlyAllowed =
    options?.allowSandboxOnboarding === true || process.env.ALLOW_RESEND_SANDBOX_SENDER === 'true';
  if (isProdRuntime && domain === 'resend.dev' && !sandboxExplicitlyAllowed) {
    return {
      valid: false,
      error:
        'EMAIL_FROM uses onboarding@resend.dev, which Resend restricts to sending only to your own Resend account email. Verify your sending domain in Resend and set EMAIL_FROM on that domain so registered users receive OTPs.',
    };
  }
  return { valid: true, sender: cleaned, address, domain };
}

function formatResendProviderError(
  errObj: { message?: string; statusCode?: number | null; name?: string } | null | undefined
): string {
  const rawMsg = errObj?.message?.trim() || 'Resend email API request failed.';
  const lower = rawMsg.toLowerCase();
  if (lower.includes('domain is not verified') || lower.includes('verify a domain')) {
    return 'Email sender domain is not verified in Resend. Verify your sending domain in Resend and configure EMAIL_FROM on that domain.';
  }
  if (lower.includes('only send testing emails to your own email')) {
    return 'Resend sandbox sender (onboarding@resend.dev) can only email your Resend account owner address. Verify a sending domain in Resend and set EMAIL_FROM to send OTPs to all users.';
  }
  if (errObj?.statusCode === 401 || lower.includes('api key is invalid')) {
    return 'Email provider authentication failed on the server. Verify RESEND_API_KEY configuration.';
  }
  if (errObj?.statusCode === 429 || lower.includes('rate limit')) {
    return 'Email delivery rate limit temporarily reached. Please wait a moment and try again.';
  }
  return `Unable to deliver verification email via HTTPS API: ${rawMsg}`;
}

/**
 * Send a transactional email via the active configured email provider
 * (Gmail SMTP or Resend HTTPS) or injected test transport.
 */
export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  otp?: string;
  purpose?: OtpPurpose;
}): Promise<{ deliveryMode: 'GMAIL_SMTP' | 'RESEND_HTTPS' | 'TEST_TRANSPORT' }> {
  const { emailProvider, smtpHost, smtpPort, smtpUser, smtpPass, resendApiKey, emailFrom } =
    getLiveEmailDeliveryConfig();
  const { to, subject, text, html } = params;
  const otp = params.otp ?? '';
  const purpose: OtpPurpose = params.purpose ?? 'REGISTER_EMAIL';

  if (otpTestTransport?.smtpSend) {
    const resolvedHost = smtpHost || 'smtp.gmail.com';
    const resolvedPort = Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 587;
    const resolvedUser = smtpUser || 'test.sender@gmail.com';
    const resolvedPass = smtpPass || 'test-app-password';
    const senderCheck = validateSmtpSender(emailFrom, resolvedUser);
    if (!senderCheck.valid) {
      throw new Error(senderCheck.error);
    }
    await otpTestTransport.smtpSend({
      host: resolvedHost,
      port: resolvedPort,
      secure: resolvedPort === 465,
      requireTLS: resolvedPort !== 465,
      user: resolvedUser,
      pass: resolvedPass,
      from: senderCheck.sender,
      to,
      subject,
      text,
      html,
      otp,
      purpose,
    });
    return { deliveryMode: 'GMAIL_SMTP' };
  }

  if (otpTestTransport?.resendSend) {
    const senderCheck = validateResendSender(
      emailFrom || 'TradePilot Security <noreply@tradepilot.test>'
    );
    if (!senderCheck.valid) {
      throw new Error(senderCheck.error);
    }
    const resp = await otpTestTransport.resendSend({
      apiKey: resendApiKey || 're_test_key',
      from: senderCheck.sender,
      to: [to],
      subject,
      text,
      html,
      otp,
      purpose,
    });
    if (resp.error || !resp.data?.id) {
      throw new Error(formatResendProviderError(resp.error));
    }
    return { deliveryMode: 'RESEND_HTTPS' };
  }

  if (otpTestTransport?.sendEmail) {
    const fallbackSender =
      emailFrom ||
      (smtpUser ? `TradePilot Security <${smtpUser}>` : 'TradePilot Security <noreply@tradepilot.test>');
    await otpTestTransport.sendEmail({
      from: fallbackSender,
      to,
      subject,
      text,
      html,
      otp,
      purpose,
    });
    return { deliveryMode: 'TEST_TRANSPORT' };
  }

  // Primary Gmail SMTP path (never silently falls back to Resend)
  if (emailProvider === 'smtp') {
    const missingVars: string[] = [];
    if (!smtpHost) missingVars.push('SMTP_HOST');
    if (!smtpUser) missingVars.push('SMTP_USER');
    if (!smtpPass) missingVars.push('SMTP_PASS (or SMTP_PASSWORD)');
    if (missingVars.length > 0) {
      throw new Error(
        `Gmail SMTP email delivery is not configured on the server. Missing required environment variable(s): ${missingVars.join(', ')}.`
      );
    }
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      throw new Error('SMTP_PORT is invalid. Set SMTP_PORT=587 (or 465 for SSL).');
    }
    const senderCheck = validateSmtpSender(emailFrom, smtpUser);
    if (!senderCheck.valid) {
      throw new Error(senderCheck.error);
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      ...(smtpPort !== 465 ? { requireTLS: true } : {}),
      auth: { user: smtpUser, pass: smtpPass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });

    try {
      await transporter.sendMail({
        from: senderCheck.sender,
        to,
        subject,
        text,
        html,
      });
      return { deliveryMode: 'GMAIL_SMTP' };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'SMTP delivery failed';
      if (/auth|535|Invalid login|Username and Password not accepted/i.test(reason)) {
        throw new Error(
          'Gmail SMTP authentication failed. Ensure 2-Step Verification is enabled on your Google account and SMTP_PASS is set to a valid 16-character Google App Password.'
        );
      }
      throw new Error(`Failed to send email via Gmail SMTP: ${reason}`);
    }
  }

  // Explicit Resend HTTPS path
  if (!resendApiKey || !isValidResendApiKeyFormat(resendApiKey)) {
    throw new Error(
      'Email service (Resend) is not configured on the server. Set a valid RESEND_API_KEY (starting with re_) and verified EMAIL_FROM, or set EMAIL_PROVIDER=smtp for Gmail SMTP.'
    );
  }

  const senderCheck = validateResendSender(emailFrom);
  if (!senderCheck.valid) {
    throw new Error(senderCheck.error);
  }

  const resend = new Resend(resendApiKey);
  try {
    const { data, error } = await resend.emails.send({
      from: senderCheck.sender,
      to: [to],
      subject,
      text,
      html,
    });
    if (error || !data?.id) {
      throw new Error(formatResendProviderError(error));
    }
    return { deliveryMode: 'RESEND_HTTPS' };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.startsWith('Email ') ||
        err.message.startsWith('EMAIL_FROM') ||
        err.message.startsWith('Resend ') ||
        err.message.startsWith('Unable to deliver'))
    ) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'HTTPS request failed';
    throw new Error(`Unable to deliver email via Resend HTTPS API: ${reason}`);
  }
}

async function deliverEmailOtp(
  email: string,
  otp: string,
  purpose: OtpPurpose
): Promise<{ deliveryMode: 'GMAIL_SMTP' | 'RESEND_HTTPS' | 'TEST_TRANSPORT' }> {
  const purposeLabel = purpose.replace(/_/g, ' ');
  const subject = `TradePilot Verification Code (${purposeLabel})`;
  const text = `Your TradePilot verification code is ${otp}. This code expires in 5 minutes. Never share this code with anyone.`;
  const html = `<div style="font-family:Inter,Arial,sans-serif;background:#0b111c;color:#e2e8f0;padding:24px;border-radius:12px;max-width:480px">
    <h2 style="margin:0 0 8px;color:#38bdf8;font-size:18px;">TradePilot Email Verification</h2>
    <p style="margin:0 0 16px;font-size:13px;color:#94a3b8;">Enter the 6-digit OTP below in TradePilot to complete <strong>${purposeLabel}</strong>. Never share this code with anyone.</p>
    <div style="font-family:monospace;font-size:30px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#111a2b;border:1px solid #1e293b;border-radius:8px;color:#10b981;text-align:center;">${otp}</div>
    <p style="margin:16px 0 0;font-size:12px;color:#64748b;">Sent to ${email}. This OTP expires in <strong>5 minutes</strong>.</p>
  </div>`;

  return sendTransactionalEmail({
    to: email,
    subject,
    text,
    html,
    otp,
    purpose,
  });
}

export type ActiveSmsProvider = 'firebase' | 'twilio' | 'msg91' | 'none';

export function getActiveSmsProviderStatus(): {
  configured: boolean;
  provider: ActiveSmsProvider;
  firebaseProjectId: string | null;
  reason?: string;
} {
  const smsCfg = getLiveSmsDeliveryConfig();
  const fbStatus = getFirebaseAdminConfigStatus();

  if (fbStatus.source === 'test_verifier') {
    return {
      configured: true,
      provider: 'firebase',
      firebaseProjectId: fbStatus.projectId,
    };
  }

  if (smsCfg.smsProvider === 'disabled') {
    return {
      configured: false,
      provider: 'none',
      firebaseProjectId: fbStatus.projectId,
      reason: 'SMS OTP authentication is disabled on the server.',
    };
  }

  const twilioReady = Boolean(
    otpTestTransport?.twilioSmsSend ||
    (smsCfg.twilioAccountSid && smsCfg.twilioAuthToken && smsCfg.twilioFromNumber)
  );
  const msg91Ready = Boolean(
    otpTestTransport?.msg91SmsSend || (smsCfg.msg91AuthKey && smsCfg.msg91TemplateId)
  );
  const firebaseReady = fbStatus.configured;

  if (smsCfg.smsProvider === 'twilio') {
    if (twilioReady) {
      return { configured: true, provider: 'twilio', firebaseProjectId: fbStatus.projectId };
    }
    const missing: string[] = [];
    if (!smsCfg.twilioAccountSid) missing.push('TWILIO_ACCOUNT_SID');
    if (!smsCfg.twilioAuthToken) missing.push('TWILIO_AUTH_TOKEN');
    if (!smsCfg.twilioFromNumber) missing.push('TWILIO_FROM_NUMBER');
    return {
      configured: false,
      provider: 'none',
      firebaseProjectId: fbStatus.projectId,
      reason: `Twilio SMS OTP is not configured (${missing.join(', ')} missing).`,
    };
  }

  if (smsCfg.smsProvider === 'msg91') {
    if (msg91Ready) {
      return { configured: true, provider: 'msg91', firebaseProjectId: fbStatus.projectId };
    }
    const missing: string[] = [];
    if (!smsCfg.msg91AuthKey) missing.push('MSG91_AUTH_KEY');
    if (!smsCfg.msg91TemplateId) missing.push('MSG91_TEMPLATE_ID');
    return {
      configured: false,
      provider: 'none',
      firebaseProjectId: fbStatus.projectId,
      reason: `MSG91 SMS OTP is not configured (${missing.join(', ')} missing).`,
    };
  }

  if (smsCfg.smsProvider === 'firebase') {
    if (firebaseReady) {
      return { configured: true, provider: 'firebase', firebaseProjectId: fbStatus.projectId };
    }
    return {
      configured: false,
      provider: 'none',
      firebaseProjectId: fbStatus.projectId,
      reason: fbStatus.reason || 'Firebase Phone authentication is not configured.',
    };
  }

  // 'auto': prefer explicitly injected test transport or configured Twilio / MSG91 / Firebase
  if (otpTestTransport?.twilioSmsSend || (twilioReady && !firebaseReady)) {
    return { configured: true, provider: 'twilio', firebaseProjectId: fbStatus.projectId };
  }
  if (otpTestTransport?.msg91SmsSend || (msg91Ready && !firebaseReady)) {
    return { configured: true, provider: 'msg91', firebaseProjectId: fbStatus.projectId };
  }
  if (twilioReady) {
    return { configured: true, provider: 'twilio', firebaseProjectId: fbStatus.projectId };
  }
  if (msg91Ready) {
    return { configured: true, provider: 'msg91', firebaseProjectId: fbStatus.projectId };
  }
  if (firebaseReady) {
    return { configured: true, provider: 'firebase', firebaseProjectId: fbStatus.projectId };
  }

  return {
    configured: false,
    provider: 'none',
    firebaseProjectId: fbStatus.projectId,
    reason:
      fbStatus.reason ||
      'No SMS OTP provider is configured. Configure Firebase Phone Auth or Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER) or MSG91 (MSG91_AUTH_KEY, MSG91_TEMPLATE_ID).',
  };
}

function formatSmsPurposeText(purpose: OtpPurpose): string {
  switch (purpose) {
    case 'LOGIN_MOBILE':
      return 'sign in to TradePilot.AI';
    case 'REGISTER_MOBILE':
      return 'register your TradePilot.AI account';
    case 'RESET_PASSWORD':
      return 'reset your TradePilot.AI password';
    case 'LINK_MOBILE':
      return 'link your mobile number on TradePilot.AI';
    default:
      return 'verify your TradePilot.AI request';
  }
}

async function deliverSmsOtp(
  mobileE164: string,
  otp: string,
  purpose: OtpPurpose
): Promise<{ provider: 'twilio' | 'msg91'; deliveryMode: 'TWILIO_SMS' | 'MSG91_SMS' | 'TEST_TRANSPORT' }> {
  const cleanRecipient = mobileE164.trim();
  if (!/^\+[1-9]\d{7,14}$/.test(cleanRecipient)) {
    throw new Error('Recipient mobile number must be valid E.164 format.');
  }

  const providerStatus = getActiveSmsProviderStatus();
  if (!providerStatus.configured || (providerStatus.provider !== 'twilio' && providerStatus.provider !== 'msg91')) {
    throw new Error(providerStatus.reason || 'Direct SMS OTP provider is not configured on the server.');
  }

  const smsCfg = getLiveSmsDeliveryConfig();

  if (otpTestTransport?.sendSms) {
    await otpTestTransport.sendSms({ to: cleanRecipient, otp, purpose });
    return {
      provider: providerStatus.provider,
      deliveryMode: providerStatus.provider === 'twilio' ? 'TWILIO_SMS' : 'MSG91_SMS',
    };
  }

  if (providerStatus.provider === 'twilio') {
    const sid = smsCfg.twilioAccountSid || 'AC_TEST';
    const token = smsCfg.twilioAuthToken || 'test_token';
    const fromNumber = smsCfg.twilioFromNumber || '+15005550006';
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
    const authHeader = `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`;
    const body = `Your TradePilot.AI OTP to ${formatSmsPurposeText(purpose)} is ${otp}. Valid for 5 minutes. Never share this code with anyone.`;

    if (otpTestTransport?.twilioSmsSend) {
      const resp = await otpTestTransport.twilioSmsSend({
        url,
        to: cleanRecipient,
        from: fromNumber,
        body,
        otp,
        purpose,
        authorizationHeader: authHeader,
      });
      if (!resp.ok) {
        const errMsg = String(resp.body?.message || 'Twilio SMS delivery failed.');
        throw new Error(errMsg.split(token).join('[REDACTED]'));
      }
      return { provider: 'twilio', deliveryMode: 'TWILIO_SMS' };
    }

    const form = new URLSearchParams({
      To: cleanRecipient,
      From: fromNumber,
      Body: body,
    });

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch (err) {
      throw new Error(
        `Failed to reach Twilio SMS API: ${err instanceof Error ? err.message : 'network error'}`
      );
    }

    const json = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
    if (!res.ok) {
      const rawMsg = (json.message || `HTTP ${res.status}`).split(token).join('[REDACTED]');
      throw new Error(`Twilio SMS delivery failed: ${rawMsg}`);
    }
    return { provider: 'twilio', deliveryMode: 'TWILIO_SMS' };
  }

  // MSG91 v5 SendOTP API (uses user's exact mobile without '+' e.g. 919876543210)
  const digits = cleanRecipient.replace(/^\+/, '');
  const url = 'https://control.msg91.com/api/v5/otp';
  const authKey = smsCfg.msg91AuthKey || 'test_msg91_key';
  const templateId = smsCfg.msg91TemplateId || 'test_template';
  const headers: Record<string, string> = {
    authkey: authKey,
    'Content-Type': 'application/json',
  };

  if (otpTestTransport?.msg91SmsSend) {
    const resp = await otpTestTransport.msg91SmsSend({
      url,
      mobile: digits,
      templateId,
      otp,
      sender: smsCfg.msg91SenderId || undefined,
      webOtpDomain: smsCfg.msg91WebOtpDomain || undefined,
      otpExpiry: smsCfg.msg91OtpExpiry,
      headers,
    });
    if (!resp.ok || resp.body?.type !== 'success') {
      const raw = String(resp.body?.message || 'MSG91 SMS OTP request failed.');
      throw new Error(raw.split(authKey).join('[REDACTED]'));
    }
    return { provider: 'msg91', deliveryMode: 'MSG91_SMS' };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        template_id: templateId,
        mobile: digits,
        otp,
        otp_expiry: smsCfg.msg91OtpExpiry,
        ...(smsCfg.msg91SenderId ? { sender: smsCfg.msg91SenderId } : {}),
      }),
    });
  } catch (err) {
    throw new Error(
      `Failed to reach MSG91 SMS API: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  const json = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
  if (!res.ok || json.type !== 'success') {
    const rawMsg = (json.message || `HTTP ${res.status}`).split(authKey).join('[REDACTED]');
    throw new Error(`MSG91 SMS delivery failed: ${rawMsg}`);
  }
  return { provider: 'msg91', deliveryMode: 'MSG91_SMS' };
}

export interface EmailProviderStartupStatus {
  provider: 'smtp' | 'resend';
  status:
  | 'unconfigured'
  | 'invalid_config'
  | 'invalid_key'
  | 'domain_unverified'
  | 'sandbox_only'
  | 'verified'
  | 'network_error';
  domain: string | null;
  domainVerified: boolean;
  detail: string;
}

export type ResendStartupStatus = EmailProviderStartupStatus;

let cachedEmailStartupStatus: EmailProviderStartupStatus | null = null;

export function resetResendStartupStatusForTests(): void {
  cachedEmailStartupStatus = null;
}

export function resetEmailStartupStatusForTests(): void {
  cachedEmailStartupStatus = null;
}

export async function verifyEmailProviderOnStartup(): Promise<EmailProviderStartupStatus> {
  const { emailProvider, smtpHost, smtpPort, smtpUser, smtpPass, resendApiKey, emailFrom } =
    getLiveEmailDeliveryConfig();

  if (emailProvider === 'smtp') {
    if (!smtpHost || !smtpUser || !smtpPass) {
      cachedEmailStartupStatus = {
        provider: 'smtp',
        status: 'unconfigured',
        domain: null,
        domainVerified: false,
        detail: 'Gmail SMTP credentials (SMTP_USER, SMTP_PASS) are not configured.',
      };
      return cachedEmailStartupStatus;
    }

    const senderCheck = validateSmtpSender(emailFrom, smtpUser);
    if (!senderCheck.valid) {
      cachedEmailStartupStatus = {
        provider: 'smtp',
        status: 'invalid_config',
        domain: null,
        domainVerified: false,
        detail: senderCheck.error,
      };
      return cachedEmailStartupStatus;
    }

    if (process.env.NODE_ENV === 'test' && !otpTestTransport?.smtpSend) {
      cachedEmailStartupStatus = {
        provider: 'smtp',
        status: 'verified',
        domain: senderCheck.domain,
        domainVerified: true,
        detail: `Gmail SMTP configured (${smtpHost}:${smtpPort}) using sender ${senderCheck.address}.`,
      };
      return cachedEmailStartupStatus;
    }

    try {
      if (!otpTestTransport?.smtpSend) {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          ...(smtpPort !== 465 ? { requireTLS: true } : {}),
          auth: { user: smtpUser, pass: smtpPass },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
        });
        await transporter.verify();
      }
      cachedEmailStartupStatus = {
        provider: 'smtp',
        status: 'verified',
        domain: senderCheck.domain,
        domainVerified: true,
        detail: `Gmail SMTP connection verified (${smtpHost}:${smtpPort}) for sender ${senderCheck.address}.`,
      };
      return cachedEmailStartupStatus;
    } catch (err) {
      cachedEmailStartupStatus = {
        provider: 'smtp',
        status: 'network_error',
        domain: senderCheck.domain,
        domainVerified: false,
        detail: `Gmail SMTP startup verification failed (${smtpHost}:${smtpPort}): ${err instanceof Error ? err.message : 'connection error'}`,
      };
      return cachedEmailStartupStatus;
    }
  }

  if (!resendApiKey || !isValidResendApiKeyFormat(resendApiKey)) {
    cachedEmailStartupStatus = {
      provider: 'resend',
      status: 'unconfigured',
      domain: null,
      domainVerified: false,
      detail: 'RESEND_API_KEY is missing or invalid.',
    };
    return cachedEmailStartupStatus;
  }

  const senderCheck = validateResendSender(emailFrom, { allowSandboxOnboarding: true });
  if (!senderCheck.valid) {
    cachedEmailStartupStatus = {
      provider: 'resend',
      status: 'invalid_config',
      domain: null,
      domainVerified: false,
      detail: senderCheck.error,
    };
    return cachedEmailStartupStatus;
  }

  if (senderCheck.domain === 'resend.dev') {
    cachedEmailStartupStatus = {
      provider: 'resend',
      status: 'sandbox_only',
      domain: 'resend.dev',
      domainVerified: false,
      detail:
        'EMAIL_FROM uses onboarding@resend.dev, which Resend restricts to sending only to your Resend account email (cannot deliver to other users).',
    };
    return cachedEmailStartupStatus;
  }

  try {
    const resp = otpTestTransport?.resendDomainsList
      ? await otpTestTransport.resendDomainsList(resendApiKey)
      : await new Resend(resendApiKey).domains.list();

    if (resp.error) {
      const code = (resp.error as { statusCode?: number | null }).statusCode;
      cachedEmailStartupStatus = {
        provider: 'resend',
        status: code === 401 || code === 403 ? 'invalid_key' : 'network_error',
        domain: senderCheck.domain,
        domainVerified: false,
        detail: formatResendProviderError(resp.error),
      };
      return cachedEmailStartupStatus;
    }

    const domains = Array.isArray(resp.data?.data) ? resp.data.data : [];
    const matched = domains.find(
      (d) => typeof d.name === 'string' && d.name.trim().toLowerCase() === senderCheck.domain
    );

    if (!matched) {
      cachedEmailStartupStatus = {
        provider: 'resend',
        status: 'domain_unverified',
        domain: senderCheck.domain,
        domainVerified: false,
        detail: `Sender domain "${senderCheck.domain}" is not added in your Resend account.`,
      };
      return cachedEmailStartupStatus;
    }

    const verified = String(matched.status || '').toLowerCase() === 'verified';
    cachedEmailStartupStatus = {
      provider: 'resend',
      status: verified ? 'verified' : 'domain_unverified',
      domain: senderCheck.domain,
      domainVerified: verified,
      detail: verified
        ? `Verified Resend domain "${senderCheck.domain}" ready over HTTPS.`
        : `Sender domain "${senderCheck.domain}" has status "${matched.status || 'pending'}".`,
    };
    return cachedEmailStartupStatus;
  } catch (err) {
    cachedEmailStartupStatus = {
      provider: 'resend',
      status: 'network_error',
      domain: senderCheck.domain,
      domainVerified: false,
      detail: `Could not query Resend domains at startup: ${err instanceof Error ? err.message : 'network error'}`,
    };
    return cachedEmailStartupStatus;
  }
}

export const verifyResendConfigurationOnStartup = verifyEmailProviderOnStartup;

export interface AuthCapabilities {
  emailProvider: 'smtp' | 'resend';
  emailOtpPrimary: 'GMAIL_SMTP' | 'RESEND_HTTPS';
  emailConfigured: boolean;
  emailDomainVerified: boolean | null;
  smsOtpEnabled: boolean;
  smsProviderActive: ActiveSmsProvider;
  firebaseProjectId: string | null;
  firebaseWebConfig?: PublicFirebaseWebConfig | null;
  demoLoginEnabled: boolean;
  otpExpirySeconds: number;
  resendCooldownSeconds: number;
}

export function getAuthCapabilities(): AuthCapabilities {
  const { emailProvider, smtpHost, smtpPort, smtpUser, smtpPass, resendApiKey, emailFrom } =
    getLiveEmailDeliveryConfig();
  const isProdRuntime = process.env.NODE_ENV === 'production' || config.nodeEnv === 'production';

  const smtpReady = Boolean(
    smtpHost &&
    Number.isInteger(smtpPort) &&
    smtpPort > 0 &&
    smtpUser &&
    smtpPass &&
    validateSmtpSender(emailFrom, smtpUser).valid
  );
  const resendReady = Boolean(
    isValidResendApiKeyFormat(resendApiKey) && validateResendSender(emailFrom).valid
  );
  const emailConfigured = Boolean(
    otpTestTransport?.smtpSend ||
    otpTestTransport?.resendSend ||
    otpTestTransport?.sendEmail ||
    (emailProvider === 'smtp' ? smtpReady : resendReady)
  );

  const smsStatus = getActiveSmsProviderStatus();

  return {
    emailProvider,
    emailOtpPrimary: emailProvider === 'smtp' ? 'GMAIL_SMTP' : 'RESEND_HTTPS',
    emailConfigured,
    emailDomainVerified: cachedEmailStartupStatus
      ? cachedEmailStartupStatus.domainVerified
      : emailProvider === 'smtp' && smtpReady
        ? true
        : null,
    smsOtpEnabled: smsStatus.configured,
    smsProviderActive: smsStatus.provider,
    firebaseProjectId: smsStatus.firebaseProjectId,
    firebaseWebConfig: smsStatus.provider === 'firebase' ? getPublicFirebaseWebConfig() : null,
    demoLoginEnabled: !isProdRuntime && process.env.ALLOW_DEV_DEMO_LOGIN !== 'false',
    otpExpirySeconds: OTP_EXPIRY_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

/**
 * Enforces cooldown and hourly rate limits for Firebase Phone OTP initiation
 * without generating, storing, or returning any mock/dev OTP codes.
 */
export function recordFirebasePhoneInit(params: {
  mobile: string;
  purpose: OtpPurpose;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): {
  expiresAt: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
} {
  const fbStatus = getFirebaseAdminConfigStatus();
  if (!fbStatus.configured) {
    throw new Error(
      fbStatus.reason ||
      'Firebase Phone authentication is not configured on the server.'
    );
  }

  const normId = params.mobile.trim().toLowerCase();
  const masked = maskIdentifier('mobile', normId);
  const now = Date.now();
  const oneHourAgoIso = new Date(now - 60 * 60 * 1000).toISOString();

  const recent = db
    .prepare(
      'SELECT id, last_sent_at, resend_count FROM otp_challenges WHERE channel = ? AND identifier = ? AND purpose = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1'
    )
    .get('mobile', normId, params.purpose, oneHourAgoIso) as
    | { id: string; last_sent_at: string; resend_count: number }
    | undefined;

  if (recent) {
    const elapsedSec = (now - new Date(recent.last_sent_at).getTime()) / 1000;
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
      throw new Error(
        `Please wait ${Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)}s before requesting another OTP.`
      );
    }
    const hourCount = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM otp_challenges WHERE channel = ? AND identifier = ? AND created_at >= ?'
      )
      .get('mobile', normId, oneHourAgoIso) as { cnt: number };
    if (hourCount.cnt >= 6) {
      recordSecurityAudit({
        userId: params.userId,
        eventType: 'OTP_RATE_LIMITED',
        identifierMasked: masked,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        success: false,
        detail: `Exceeded hourly Firebase Phone OTP limit for ${params.purpose}`,
      });
      throw new Error('Maximum OTP requests per hour reached. Please try again later.');
    }
  }

  const challengeId = crypto.randomUUID();
  const expiresAt = new Date(now + OTP_EXPIRY_SECONDS * 1000).toISOString();
  const nowIso = new Date(now).toISOString();

  db.prepare(
    `INSERT INTO otp_challenges
     (id, channel, identifier, purpose, otp_hash, delivery_mode, is_demo, attempts, resend_count, last_sent_at, expires_at, consumed_at, created_at)
     VALUES (?, 'mobile', ?, ?, 'FIREBASE_CLIENT_MANAGED', 'FIREBASE_PHONE', 0, 0, ?, ?, ?, NULL, ?)`
  ).run(challengeId, normId, params.purpose, (recent?.resend_count ?? 0) + 1, nowIso, expiresAt, nowIso);

  recordSecurityAudit({
    userId: params.userId,
    eventType: 'FIREBASE_OTP_INIT',
    identifierMasked: masked,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    success: true,
    detail: `Validated mobile number for Firebase Phone SMS OTP (${params.purpose})`,
  });

  return {
    expiresAt,
    expiresInSeconds: OTP_EXPIRY_SECONDS,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

/**
 * Generates a CSPRNG 6-digit OTP, sends it directly to the requesting user's exact
 * mobile number via Twilio or MSG91, and stores only its HMAC-SHA256 hash.
 */
export async function issueSmsOtpChallenge(params: {
  mobile: string;
  purpose: OtpPurpose;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): Promise<{
  challengeId: string;
  provider: 'twilio' | 'msg91';
  expiresAt: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
  deliveryMode: 'TWILIO_SMS' | 'MSG91_SMS' | 'TEST_TRANSPORT';
}> {
  const normId = params.mobile.trim();
  const masked = maskIdentifier('mobile', normId);
  const now = Date.now();

  const oneHourAgoIso = new Date(now - 60 * 60 * 1000).toISOString();
  const recent = db
    .prepare(
      'SELECT id, last_sent_at, resend_count FROM otp_challenges WHERE channel = ? AND identifier = ? AND purpose = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1'
    )
    .get('mobile', normId, params.purpose, oneHourAgoIso) as
    | { id: string; last_sent_at: string; resend_count: number }
    | undefined;

  if (recent) {
    const elapsedSec = (now - new Date(recent.last_sent_at).getTime()) / 1000;
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
      throw new Error(
        `Please wait ${Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)}s before requesting another OTP.`
      );
    }
    const hourCount = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM otp_challenges WHERE channel = ? AND identifier = ? AND created_at >= ?'
      )
      .get('mobile', normId, oneHourAgoIso) as { cnt: number };
    if (hourCount.cnt >= 6) {
      recordSecurityAudit({
        userId: params.userId,
        eventType: 'OTP_RATE_LIMITED',
        identifierMasked: masked,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        success: false,
        detail: `Exceeded hourly SMS OTP send limit for ${params.purpose}`,
      });
      throw new Error('Maximum OTP requests per hour reached. Please try again later.');
    }
  }

  const expirySeconds = OTP_EXPIRY_SECONDS;
  const challengeId = crypto.randomUUID();
  const otp = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(now + expirySeconds * 1000).toISOString();
  const nowIso = new Date(now).toISOString();

  // Send directly to this user's own mobile number first; never store unissued failures
  const delivery = await deliverSmsOtp(normId, otp, params.purpose);
  const storedOtpHash = hashOtp(otp, normId, params.purpose);

  db.prepare(
    `INSERT INTO otp_challenges
     (id, channel, identifier, purpose, otp_hash, delivery_mode, is_demo, attempts, resend_count, last_sent_at, expires_at, consumed_at, created_at)
     VALUES (?, 'mobile', ?, ?, ?, ?, 0, 0, ?, ?, ?, NULL, ?)`
  ).run(
    challengeId,
    normId,
    params.purpose,
    storedOtpHash,
    delivery.deliveryMode,
    (recent?.resend_count ?? 0) + 1,
    nowIso,
    expiresAt,
    nowIso
  );

  recordSecurityAudit({
    userId: params.userId,
    eventType: 'OTP_SENT',
    identifierMasked: masked,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    success: true,
    detail: `Issued SMS OTP for ${params.purpose} via ${delivery.deliveryMode}`,
  });

  return {
    challengeId,
    provider: delivery.provider,
    expiresAt,
    expiresInSeconds: expirySeconds,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    deliveryMode: delivery.deliveryMode,
  };
}

export function verifySmsOtpChallenge(params: {
  mobile: string;
  purpose: OtpPurpose;
  otp: string;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): { verificationToken: string; mobile: string } {
  const normId = params.mobile.trim();
  const masked = maskIdentifier('mobile', normId);

  const row = db
    .prepare(
      'SELECT id, otp_hash, is_demo, attempts, expires_at, consumed_at FROM otp_challenges WHERE channel = ? AND identifier = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1'
    )
    .get('mobile', normId, params.purpose) as
    | {
      id: string;
      otp_hash: string;
      is_demo: number;
      attempts: number;
      expires_at: string;
      consumed_at: string | null;
    }
    | undefined;

  if (!row || row.consumed_at) {
    throw new Error('No active SMS OTP found. Please request a new code.');
  }
  if (row.is_demo === 1 || row.otp_hash === 'FIREBASE_CLIENT_MANAGED') {
    throw new Error('This SMS challenge must be verified via Firebase Phone Authentication.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new Error('OTP has expired. Please request a new verification code.');
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new Error('Too many failed OTP attempts. Please request a new code.');
  }

  const valid = verifyOtpHash(params.otp.trim(), normId, params.purpose, row.otp_hash);
  if (!valid) {
    const nextAttempts = row.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE id = ?').run(nextAttempts, row.id);
    recordSecurityAudit({
      userId: params.userId,
      eventType: 'OTP_FAILED',
      identifierMasked: masked,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      success: false,
      detail: `Incorrect SMS OTP for ${params.purpose} (${nextAttempts}/${OTP_MAX_ATTEMPTS})`,
    });
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    throw new Error(
      remaining > 0
        ? `Invalid OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Too many failed OTP attempts. Please request a new verification code.'
    );
  }

  const claim = db
    .prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
    .run(new Date().toISOString(), row.id);

  if (Number(claim.changes || 0) !== 1) {
    throw new Error('This OTP has already been used. Please request a new code.');
  }

  recordSecurityAudit({
    userId: params.userId,
    eventType: 'OTP_VERIFIED',
    identifierMasked: masked,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    success: true,
    detail: `Verified direct SMS OTP for ${params.purpose}`,
  });

  const verificationToken = signVerificationToken({
    purpose: params.purpose,
    channel: 'mobile',
    identifier: normId,
    isDemo: false,
  });

  return { verificationToken, mobile: normId };
}

export async function issueOtpChallenge(params: {
  channel: OtpChannel;
  identifier: string;
  purpose: OtpPurpose;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}) {
  if (params.channel !== 'email') {
    throw new Error('Mobile OTP must use Firebase Client Phone Authentication and ID token verification.');
  }

  const normId = params.identifier.trim().toLowerCase();
  const masked = maskIdentifier(params.channel, normId);
  const now = Date.now();

  // Check resend cooldown & hourly send limit (max 6 per hour)
  const oneHourAgoIso = new Date(now - 60 * 60 * 1000).toISOString();
  const recent = db
    .prepare(
      'SELECT id, last_sent_at, resend_count FROM otp_challenges WHERE channel = ? AND identifier = ? AND purpose = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1'
    )
    .get(params.channel, normId, params.purpose, oneHourAgoIso) as
    | { id: string; last_sent_at: string; resend_count: number }
    | undefined;

  if (recent) {
    const elapsedSec = (now - new Date(recent.last_sent_at).getTime()) / 1000;
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
      throw new Error(
        `Please wait ${Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)}s before requesting another OTP.`
      );
    }
    const hourCount = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM otp_challenges WHERE channel = ? AND identifier = ? AND created_at >= ?'
      )
      .get(params.channel, normId, oneHourAgoIso) as { cnt: number };
    if (hourCount.cnt >= 6) {
      recordSecurityAudit({
        userId: params.userId,
        eventType: 'OTP_RATE_LIMITED',
        identifierMasked: masked,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        success: false,
        detail: `Exceeded hourly OTP send limit for ${params.purpose}`,
      });
      throw new Error('Maximum OTP requests per hour reached. Please try again later.');
    }
  }

  const expirySeconds = OTP_EXPIRY_SECONDS;
  const challengeId = crypto.randomUUID();
  const otp = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(now + expirySeconds * 1000).toISOString();
  const nowIso = new Date(now).toISOString();

  const delivery = await deliverEmailOtp(normId, otp, params.purpose);

  // Always store an HMAC-SHA256 hash of the backend-generated OTP; never store plaintext OTP
  const storedOtpHash = hashOtp(otp, normId, params.purpose);

  db.prepare(
    `INSERT INTO otp_challenges
     (id, channel, identifier, purpose, otp_hash, delivery_mode, is_demo, attempts, resend_count, last_sent_at, expires_at, consumed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, NULL, ?)`
  ).run(
    challengeId,
    params.channel,
    normId,
    params.purpose,
    storedOtpHash,
    delivery.deliveryMode,
    (recent?.resend_count ?? 0) + 1,
    nowIso,
    expiresAt,
    nowIso
  );

  recordSecurityAudit({
    userId: params.userId,
    eventType: 'OTP_SENT',
    identifierMasked: masked,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    success: true,
    detail: `Issued EMAIL OTP for ${params.purpose} via ${delivery.deliveryMode}`,
  });

  return {
    challengeId,
    expiresAt,
    expiresInSeconds: expirySeconds,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    deliveryMode: delivery.deliveryMode,
    isDemo: false as const,
  };
}

export async function verifyOtpChallengeAsync(params: {
  channel: OtpChannel;
  identifier: string;
  purpose: OtpPurpose;
  otp: string;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): Promise<{ verificationToken: string; isDemo: boolean }> {
  return verifyOtpChallenge(params);
}

export function verifyOtpChallenge(params: {
  channel: OtpChannel;
  identifier: string;
  purpose: OtpPurpose;
  otp: string;
  userId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): { verificationToken: string; isDemo: boolean } {
  const normId =
    params.channel === 'mobile'
      ? params.identifier.trim()
      : params.identifier.trim().toLowerCase();
  const masked = maskIdentifier(params.channel, normId);

  const row = db
    .prepare(
      'SELECT id, otp_hash, is_demo, attempts, expires_at, consumed_at FROM otp_challenges WHERE channel = ? AND identifier = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1'
    )
    .get(params.channel, normId, params.purpose) as
    | {
      id: string;
      otp_hash: string;
      is_demo: number;
      attempts: number;
      expires_at: string;
      consumed_at: string | null;
    }
    | undefined;

  if (!row || row.consumed_at) {
    throw new Error('No active OTP found. Please request a new code.');
  }
  if (row.is_demo === 1 || row.otp_hash === 'FIREBASE_CLIENT_MANAGED') {
    throw new Error('Legacy or non-OTP challenge cannot be verified with a manual code.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new Error('OTP has expired. Please request a new verification code.');
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new Error('Too many failed OTP attempts. Please request a new code.');
  }

  const valid = verifyOtpHash(params.otp.trim(), normId, params.purpose, row.otp_hash);
  if (!valid) {
    const nextAttempts = row.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE id = ?').run(nextAttempts, row.id);
    recordSecurityAudit({
      userId: params.userId,
      eventType: 'OTP_FAILED',
      identifierMasked: masked,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      success: false,
      detail: `Incorrect OTP for ${params.purpose} (${nextAttempts}/${OTP_MAX_ATTEMPTS})`,
    });
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    throw new Error(
      remaining > 0
        ? `Invalid OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Too many failed OTP attempts. Please request a new verification code.'
    );
  }

  db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.id
  );

  const isDemo = row.is_demo === 1;
  recordSecurityAudit({
    userId: params.userId,
    eventType: 'OTP_VERIFIED',
    identifierMasked: masked,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    success: true,
    detail: `Verified ${params.channel.toUpperCase()} OTP for ${params.purpose}`,
  });

  const verificationToken = signVerificationToken({
    purpose: params.purpose,
    channel: params.channel,
    identifier: normId,
    isDemo,
  });
  return { verificationToken, isDemo };
}

export function createUserSession(params: {
  userId: string;
  emailOrMobile: string;
  role: string;
  ipAddress?: string;
  userAgent?: string;
  rememberMe?: boolean;
}): { token: string; sessionId: string; ttlSeconds: number } {
  const sessionId = crypto.randomUUID();
  const rememberMe = params.rememberMe !== false;
  const ttlSeconds = rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 24;
  const token = signSessionToken(
    {
      userId: params.userId,
      sessionId,
      email: params.emailOrMobile,
      role: params.role,
    },
    ttlSeconds
  );
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

  db.prepare(
    `INSERT INTO user_sessions
     (id, user_id, token_hash, ip_address, user_agent, expires_at, revoked_at, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
  ).run(
    sessionId,
    params.userId,
    sha256Hex(token),
    params.ipAddress ?? null,
    params.userAgent ? params.userAgent.slice(0, 180) : null,
    expiresAt,
    now.toISOString(),
    now.toISOString()
  );

  return { token, sessionId, ttlSeconds };
}

export function revokeUserSession(sessionId: string, userId: string): boolean {
  const res = db
    .prepare(
      'UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL'
    )
    .run(new Date().toISOString(), sessionId, userId);
  return res.changes > 0;
}

export function revokeAllUserSessions(userId: string): void {
  db.prepare(
    'UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
  ).run(new Date().toISOString(), userId);
}
