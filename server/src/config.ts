
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// ==========================================
// 1. DIRECTORY CONFIGURATION
// ==========================================

const __filename = fileURLToPath(import.meta.url);
const configDir = path.dirname(__filename);

// Assumes this file is inside Back-end/src/
const serverDir = path.resolve(configDir, '..');
const repoRoot = path.resolve(serverDir, '..');

const repoRootEnv = path.join(repoRoot, '.env');
const serverDirEnv = path.join(serverDir, '.env');

// ==========================================
// 2. LOAD ENVIRONMENT VARIABLES
// ==========================================

// Load repository-level environment first.
if (fs.existsSync(repoRootEnv)) {
  dotenv.config({ path: repoRootEnv });
}

// Backend .env overrides repository-level values.
if (fs.existsSync(serverDirEnv)) {
  dotenv.config({ path: serverDirEnv, override: true });
}

// Load default .env if available.
dotenv.config();

// ==========================================
// 3. DATA DIRECTORY
// ==========================================

const defaultServerDataDir = path.resolve(serverDir, 'data');
const cwdDataDir = path.resolve(process.cwd(), 'data');

export const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : fs.existsSync(defaultServerDataDir)
    ? defaultServerDataDir
    : cwdDataDir;

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// ==========================================
// 4. SECRET GENERATOR AND VALIDATOR
// ==========================================

function getOrCreateDevSecret(
  name: string,
  envValue?: string
): string {
  const cleaned = envValue?.trim() || '';

  const isPlaceholder =
    cleaned.includes('replace-with-') ||
    cleaned.includes('example') ||
    cleaned === 'changeme';

  if (cleaned.length >= 32 && !isPlaceholder) {
    return cleaned;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `${name} must be a strong non-placeholder secret (minimum 32 characters) in production.`
    );
  }

  if (cleaned.length >= 16 && !isPlaceholder) {
    return cleaned;
  }

  const secretFile = path.join(
    dataDir,
    `.${name.toLowerCase()}`
  );

  if (fs.existsSync(secretFile)) {
    const existingSecret = fs.readFileSync(secretFile, 'utf8').trim();

    if (existingSecret.length >= 32) {
      return existingSecret;
    }
  }

  const generated = crypto.randomBytes(32).toString('hex');

  fs.writeFileSync(secretFile, generated, {
    mode: 0o600,
  });

  return generated;
}

// ==========================================
// 5. GENERAL CONFIGURATION
// ==========================================

const nodeEnv = process.env.NODE_ENV || 'development';

const IGNORED_ADMIN_PLACEHOLDERS = new Set([
  'your_verified_email@example.com',
  'admin@example.com',
  'owner@example.com',
]);

function normalizeAdminEmail(raw?: string): string {
  const cleaned = (raw || '').trim().toLowerCase();

  if (
    !cleaned ||
    !cleaned.includes('@') ||
    IGNORED_ADMIN_PLACEHOLDERS.has(cleaned)
  ) {
    return '';
  }

  return cleaned;
}

// ==========================================
// 6. OWNER PHONE NORMALIZATION
// ==========================================

export function normalizeOwnerPhone(raw?: string): string {
  const stripped = (raw || '')
    .replace(/[\s\-()]/g, '')
    .trim();

  if (!stripped || stripped === '0000000000') {
    return '';
  }

  if (/^\+[1-9]\d{7,14}$/.test(stripped)) {
    return stripped;
  }

  if (/^[6-9]\d{9}$/.test(stripped)) {
    return `+91${stripped}`;
  }

  return '';
}

// ==========================================
// 7. ADMIN CONFIGURATION
// ==========================================

const primaryAdminEmail =
  normalizeAdminEmail(process.env.OWNER_ADMIN_EMAIL) ||
  normalizeAdminEmail(process.env.ADMIN_EMAIL);

const extraAdminEmails = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((email) => normalizeAdminEmail(email))
  .filter(Boolean);

const adminEmails = Array.from(
  new Set([
    primaryAdminEmail,
    normalizeAdminEmail(process.env.ADMIN_EMAIL),
    ...extraAdminEmails,
  ].filter(Boolean))
);

const primaryOwnerPhone = normalizeOwnerPhone(
  process.env.OWNER_ADMIN_PHONE
);

const extraOwnerPhones = (process.env.OWNER_ADMIN_PHONES || '')
  .split(',')
  .map((phone) => normalizeOwnerPhone(phone))
  .filter(Boolean);

const ownerPhones = Array.from(
  new Set([
    primaryOwnerPhone,
    ...extraOwnerPhones,
  ].filter(Boolean))
);

export function stripWrappingQuotes(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isValidResendApiKeyFormat(apiKey: string): boolean {
  const cleaned = stripWrappingQuotes(apiKey);
  if (!cleaned || cleaned.length < 10) return false;
  const lower = cleaned.toLowerCase();
  if (
    lower.includes('replace-with') ||
    lower.includes('example') ||
    lower.includes('your_') ||
    lower === 're_xxxxxxxxx' ||
    /^re_x+$/i.test(cleaned)
  ) {
    return false;
  }
  return cleaned.startsWith('re_');
}

export type EmailProviderType = 'smtp' | 'resend';

export interface LiveEmailDeliveryConfig {
  rawEmailProvider: string;
  emailProvider: EmailProviderType;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  resendApiKey: string;
  emailFrom: string;
}

export function getLiveEmailDeliveryConfig(): LiveEmailDeliveryConfig {
  const rawEmailProvider = stripWrappingQuotes(
    process.env.EMAIL_PROVIDER ?? config.authDelivery.emailProvider
  ).toLowerCase();
  const smtpUser = stripWrappingQuotes(process.env.SMTP_USER ?? config.authDelivery.smtpUser);
  const smtpPass = stripWrappingQuotes(
    process.env.SMTP_PASS ?? process.env.SMTP_PASSWORD ?? config.authDelivery.smtpPass
  );
  const resendApiKey = stripWrappingQuotes(
    process.env.RESEND_API_KEY ?? config.authDelivery.resendApiKey
  );

  let emailProvider: EmailProviderType = 'smtp';
  if (rawEmailProvider === 'resend') {
    emailProvider = 'resend';
  } else if (
    rawEmailProvider === 'smtp' ||
    rawEmailProvider === 'gmail' ||
    rawEmailProvider === 'nodemailer'
  ) {
    emailProvider = 'smtp';
  } else if (smtpUser && smtpPass) {
    emailProvider = 'smtp';
  } else if (resendApiKey) {
    emailProvider = 'resend';
  }

  const rawSmtpHost = stripWrappingQuotes(process.env.SMTP_HOST ?? config.authDelivery.smtpHost);
  const smtpHost =
    rawSmtpHost ||
    (smtpUser.toLowerCase().endsWith('@gmail.com') ||
    smtpUser.toLowerCase().endsWith('@googlemail.com') ||
    emailProvider === 'smtp'
      ? 'smtp.gmail.com'
      : '');

  const rawPort = stripWrappingQuotes(process.env.SMTP_PORT);
  const smtpPort = Number(rawPort || config.authDelivery.smtpPort || 587);

  const explicitFrom = stripWrappingQuotes(
    process.env.EMAIL_FROM ?? process.env.SMTP_FROM ?? config.authDelivery.emailFrom
  );
  const emailFrom =
    explicitFrom ||
    (emailProvider === 'smtp' && smtpUser ? `TradePilot Security <${smtpUser}>` : '');

  return {
    rawEmailProvider,
    emailProvider,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    resendApiKey,
    emailFrom,
  };
}

// ==========================================
// 8. MAIN APPLICATION CONFIGURATION
// ==========================================

export const config = {
  port: Number(process.env.PORT || 4000),

  nodeEnv,

  clientOrigin:
    process.env.CLIENT_ORIGIN || 'http://localhost:5173',

  dataDir,

  dbPath: path.join(dataDir, 'tradepilot.db'),

  sessionSecret: getOrCreateDevSecret(
    'SESSION_SECRET',
    process.env.SESSION_SECRET
  ),

  encryptionSecret: getOrCreateDevSecret(
    'ENCRYPTION_SECRET',
    process.env.ENCRYPTION_SECRET
  ),

  // ========================================
  // 9. MARKET DATA PROVIDERS
  // ========================================

  providers: {
    twelveDataApiKey:
      process.env.TWELVEDATA_API_KEY?.trim() || '',

    alphaVantageApiKey:
      process.env.ALPHAVANTAGE_API_KEY?.trim() || '',

    coinGeckoApiKey:
      process.env.COINGECKO_API_KEY?.trim() || '',

    upstoxAccessToken:
      process.env.UPSTOX_ACCESS_TOKEN?.trim() || '',

    dhanClientId:
      process.env.DHAN_CLIENT_ID?.trim() || '',

    dhanAccessToken:
      process.env.DHAN_ACCESS_TOKEN?.trim() || '',

    angelOneApiKey:
      process.env.ANGELONE_API_KEY?.trim() || '',

    angelOneJwtToken:
      process.env.ANGELONE_JWT_TOKEN?.trim() || '',

    kiteApiKey:
      process.env.KITE_API_KEY?.trim() || '',

    kiteAccessToken:
      process.env.KITE_ACCESS_TOKEN?.trim() || '',

    cryptoPrimaryProvider:
      process.env.CRYPTO_PRIMARY_PROVIDER?.trim().toLowerCase() ===
        'coindcx'
        ? 'coindcx'
        : 'binance',

    geminiApiKey:
      process.env.GEMINI_API_KEY?.trim() || '',
  },

  // ========================================
  // 10. COMMERCIAL LICENSING
  // ========================================

  licensing: {
    commercialCryptoLicensed:
      process.env.COMMERCIAL_CRYPTO_LICENSED === 'true',

    commercialIndiaLicensed:
      process.env.COMMERCIAL_INDIA_LICENSED === 'true',

    enforceCommercialLicensing:
      process.env.ENFORCE_COMMERCIAL_LICENSING === 'true',

    selfHostedPersonalMode:
      process.env.SELF_HOSTED_PERSONAL_MODE !== 'false',
  },

  // ========================================
  // 11. EMAIL AND SMS OTP CONFIGURATION
  // ========================================

  authDelivery: {
    // Email provider selector: 'smtp' (Gmail SMTP / Nodemailer) | 'resend' (HTTPS API) | 'auto'
    emailProvider:
      stripWrappingQuotes(process.env.EMAIL_PROVIDER).toLowerCase() || 'auto',

    smtpHost:
      stripWrappingQuotes(process.env.SMTP_HOST) ||
      (
        stripWrappingQuotes(process.env.SMTP_USER).toLowerCase().endsWith('@gmail.com') ||
        stripWrappingQuotes(process.env.SMTP_USER).toLowerCase().endsWith('@googlemail.com')
      )
        ? (stripWrappingQuotes(process.env.SMTP_HOST) || 'smtp.gmail.com')
        : '',

    smtpPort: Number(stripWrappingQuotes(process.env.SMTP_PORT) || 587),

    smtpUser:
      stripWrappingQuotes(process.env.SMTP_USER),

    smtpPass:
      stripWrappingQuotes(process.env.SMTP_PASS || process.env.SMTP_PASSWORD),

    resendApiKey:
      stripWrappingQuotes(process.env.RESEND_API_KEY),

    emailFrom:
      stripWrappingQuotes(process.env.EMAIL_FROM || process.env.SMTP_FROM),

    smsEnabledEnv:
      process.env.SMS_ENABLED?.trim().toLowerCase() ||
      process.env.SMS_OTP_ENABLED?.trim().toLowerCase() ||
      '',

    smsProvider: (
      process.env.SMS_PROVIDER?.trim().toLowerCase() || 'auto'
    ) as 'auto' | 'msg91' | 'twilio' | 'firebase' | 'none' | 'disabled',

    smsApiKey:
      process.env.SMS_API_KEY?.trim() || '',

    smsSenderId:
      process.env.SMS_SENDER_ID?.trim() || 'TRDPLT',

    // Twilio
    twilioAccountSid:
      process.env.TWILIO_ACCOUNT_SID?.trim() || '',

    twilioAuthToken:
      process.env.TWILIO_AUTH_TOKEN?.trim() ||
      process.env.SMS_API_KEY?.trim() ||
      '',

    twilioFromNumber:
      process.env.TWILIO_FROM_NUMBER?.trim() ||
      process.env.SMS_SENDER_ID?.trim() ||
      '',

    // MSG91
    msg91AuthKey:
      process.env.MSG91_AUTH_KEY?.trim() ||
      process.env.SMS_API_KEY?.trim() ||
      '',

    msg91TemplateId:
      process.env.MSG91_TEMPLATE_ID?.trim() || '',

    msg91SenderId:
      process.env.MSG91_SENDER_ID?.trim() ||
      process.env.SMS_SENDER_ID?.trim() ||
      '',

    msg91OtpExpiry: Math.max(
      1,
      Math.min(
        1440,
        Number(process.env.MSG91_OTP_EXPIRY || 5)
      )
    ),

    msg91WebOtpDomain:
      (process.env.MSG91_WEBOTP_DOMAIN?.trim() || '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, ''),

    msg91WidgetId:
      process.env.MSG91_WIDGET_ID?.trim() || '',

    msg91TokenAuth:
      process.env.MSG91_TOKEN_AUTH?.trim() || '',

    // Firebase
    firebaseWebApiKey:
      process.env.FIREBASE_API_KEY?.trim() || '',

    firebaseProjectId:
      process.env.FIREBASE_PROJECT_ID?.trim() || '',

    // OTP security: never expose OTP previews or enable demo OTP mode
    allowDevOtpPreview: false,

    mobileOtpDemoMode: false,
  },

  // ========================================
  // 12. RAZORPAY PAYMENT CONFIGURATION
  // ========================================

  razorpay: {
    keyId:
      process.env.RAZORPAY_KEY_ID?.trim() || '',

    keySecret:
      process.env.RAZORPAY_KEY_SECRET?.trim() || '',

    webhookSecret:
      process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '',

    allowDevSandbox:
      nodeEnv !== 'production' &&
      process.env.ALLOW_DEV_PAYMENT_SANDBOX !== 'false',
  },

  // ========================================
  // 13. SECURITY AND ADMIN SETTINGS
  // ========================================

  security: {
    enforceHttps:
      process.env.ENFORCE_HTTPS === 'true' ||
      (
        nodeEnv === 'production' &&
        process.env.ENFORCE_HTTPS !== 'false'
      ),

    trustProxyHops: Number(
      process.env.TRUST_PROXY_HOPS || 1
    ),

    adminEmail: primaryAdminEmail,

    ownerAdminPhone: primaryOwnerPhone,

    adminBootstrapPassword:
      process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim() || '',

    adminEmails,

    ownerPhones,
  },
};
