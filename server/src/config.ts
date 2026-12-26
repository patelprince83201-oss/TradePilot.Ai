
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

const loadedEnvFiles: string[] = [];

function loadEnvFileNonDestructively(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  try {
    const parsed = dotenv.parse(fs.readFileSync(filePath, 'utf8'));
    for (const [key, rawValue] of Object.entries(parsed)) {
      const incoming = rawValue.trim();
      const existing = process.env[key]?.trim() || '';
      // Never overwrite non-empty runtime environment variables (e.g. Render dashboard vars)
      // and never write empty strings over an unset or fallback value.
      if (!existing && incoming) {
        process.env[key] = rawValue;
      }
    }
    if (!loadedEnvFiles.includes(filePath)) loadedEnvFiles.push(filePath);
  } catch {
    // Fallback to standard dotenv without overriding existing runtime env vars
    dotenv.config({ path: filePath, override: false });
    if (!loadedEnvFiles.includes(filePath)) loadedEnvFiles.push(filePath);
  }
}

// Backend server/.env fills missing runtime variables first; repo-root .env fills any remaining ones.
loadEnvFileNonDestructively(serverDirEnv);
loadEnvFileNonDestructively(repoRootEnv);
loadEnvFileNonDestructively(path.resolve(process.cwd(), '.env'));

export function getLoadedEnvFiles(): string[] {
  return [...loadedEnvFiles];
}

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
  const cleaned = stripWrappingQuotes(raw).toLowerCase();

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
  const stripped = stripWrappingQuotes(raw)
    .replace(/[\s\-()]/g, '')
    .trim();

  if (!stripped || stripped === '0000000000') {
    return '';
  }

  if (/^\+[1-9]\d{7,14}$/.test(stripped)) {
    return stripped;
  }

  if (/^91[6-9]\d{9}$/.test(stripped)) {
    return `+${stripped}`;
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

const primaryOwnerPhone =
  normalizeOwnerPhone(process.env.OWNER_ADMIN_PHONE) ||
  normalizeOwnerPhone(process.env.ADMIN_PHONE);

const extraOwnerPhones = (
  process.env.OWNER_ADMIN_PHONES ||
  process.env.ADMIN_PHONES ||
  ''
)
  .split(',')
  .map((phone) => normalizeOwnerPhone(phone))
  .filter(Boolean);

const ownerPhones = Array.from(
  new Set([
    primaryOwnerPhone,
    normalizeOwnerPhone(process.env.ADMIN_PHONE),
    ...extraOwnerPhones,
  ].filter(Boolean))
);

export function stripWrappingQuotes(raw?: string): string {
  let trimmed = (raw || '').trim();
  // Strip accidental trailing comma when values are copied from JSON lines (including multiline values)
  if (/^(['"])[\s\S]*\1,$/.test(trimmed)) {
    trimmed = trimmed.slice(0, -1).trim();
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function firstNonEmpty(...values: Array<string | number | undefined | null>): string {
  for (const val of values) {
    if (val === undefined || val === null) continue;
    const cleaned = stripWrappingQuotes(String(val));
    if (cleaned) return cleaned;
  }
  return '';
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

export interface LiveTelegramConfig {
  botToken: string;
  chatId: string;
  botConfigured: boolean;
  configured: boolean;
  missing: string[];
}

export function getLiveTelegramConfig(): LiveTelegramConfig {
  const botToken = firstNonEmpty(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = firstNonEmpty(process.env.TELEGRAM_CHAT_ID);
  const missing: string[] = [];
  if (!botToken) missing.push('TELEGRAM_BOT_TOKEN');
  if (!chatId) missing.push('TELEGRAM_CHAT_ID');
  return {
    botToken,
    chatId,
    botConfigured: Boolean(botToken),
    configured: missing.length === 0,
    missing,
  };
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
  const rawEmailProvider = firstNonEmpty(
    process.env.EMAIL_PROVIDER,
    config.authDelivery.emailProvider
  ).toLowerCase();
  const smtpUser = firstNonEmpty(process.env.SMTP_USER, config.authDelivery.smtpUser);
  const smtpPass = firstNonEmpty(
    process.env.SMTP_PASS,
    process.env.SMTP_PASSWORD,
    config.authDelivery.smtpPass
  );
  const resendApiKey = firstNonEmpty(process.env.RESEND_API_KEY, config.authDelivery.resendApiKey);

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

  const rawSmtpHost = firstNonEmpty(process.env.SMTP_HOST, config.authDelivery.smtpHost);
  const smtpHost =
    rawSmtpHost ||
    (smtpUser.toLowerCase().endsWith('@gmail.com') ||
      smtpUser.toLowerCase().endsWith('@googlemail.com') ||
      emailProvider === 'smtp'
      ? 'smtp.gmail.com'
      : '');

  const rawPort = firstNonEmpty(process.env.SMTP_PORT, config.authDelivery.smtpPort);
  const smtpPort = Number(rawPort || 587);

  const explicitFrom = firstNonEmpty(
    process.env.EMAIL_FROM,
    process.env.SMTP_FROM,
    config.authDelivery.emailFrom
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

export function getSafeEmailConfigDiagnostics(): Record<string, unknown> {
  const cfg = getLiveEmailDeliveryConfig();
  return {
    emailProvider: cfg.emailProvider,
    smtpHostPresent: Boolean(cfg.smtpHost),
    smtpPort: cfg.smtpPort,
    smtpUserPresent: Boolean(cfg.smtpUser),
    smtpPassPresent: Boolean(cfg.smtpPass),
    emailFromPresent: Boolean(cfg.emailFrom),
    resendApiKeyPresent: Boolean(cfg.resendApiKey),
  };
}

export function normalizeFirebasePrivateKey(raw?: string): string {
  const unquoted = stripWrappingQuotes(raw);
  if (!unquoted) return '';
  return unquoted
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
}

export interface LiveFirebaseAdminConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  serviceAccountJson: string;
  googleApplicationCredentials: string;
}

export function getLiveFirebaseAdminConfig(): LiveFirebaseAdminConfig {
  const projectId = firstNonEmpty(
    process.env.FIREBASE_PROJECT_ID,
    process.env.VITE_FIREBASE_PROJECT_ID,
    config.firebase.projectId
  );
  const clientEmail = firstNonEmpty(
    process.env.FIREBASE_CLIENT_EMAIL,
    config.firebase.clientEmail
  );
  const rawPrivKey = firstNonEmpty(
    process.env.FIREBASE_PRIVATE_KEY,
    config.firebase.privateKey
  );
  const privateKey = normalizeFirebasePrivateKey(rawPrivKey);
  const serviceAccountJson = firstNonEmpty(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    config.firebase.serviceAccountJson
  );
  const googleApplicationCredentials = firstNonEmpty(
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    config.firebase.googleApplicationCredentials
  );

  return {
    projectId,
    clientEmail,
    privateKey,
    serviceAccountJson,
    googleApplicationCredentials,
  };
}

export interface PublicFirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

function readPublicClientFirebaseEnvFromDisk(): Record<string, string> {
  const clientEnvPath = path.join(repoRoot, 'client', '.env');
  if (!fs.existsSync(clientEnvPath)) return {};
  try {
    const parsed = dotenv.parse(fs.readFileSync(clientEnvPath, 'utf8'));
    const safe: Record<string, string> = {};
    for (const key of [
      'VITE_FIREBASE_API_KEY',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'VITE_FIREBASE_APP_ID',
    ]) {
      if (parsed[key]) safe[key] = parsed[key];
    }
    return safe;
  } catch {
    return {};
  }
}

/**
 * Returns strictly non-secret Firebase Web SDK configuration (never private keys or service accounts).
 */
export function getPublicFirebaseWebConfig(): PublicFirebaseWebConfig | null {
  const diskFallback = readPublicClientFirebaseEnvFromDisk();
  const apiKey = firstNonEmpty(
    process.env.VITE_FIREBASE_API_KEY,
    process.env.FIREBASE_WEB_API_KEY,
    process.env.FIREBASE_API_KEY,
    diskFallback.VITE_FIREBASE_API_KEY
  );
  const authDomain = firstNonEmpty(
    process.env.VITE_FIREBASE_AUTH_DOMAIN,
    process.env.FIREBASE_WEB_AUTH_DOMAIN,
    process.env.FIREBASE_AUTH_DOMAIN,
    diskFallback.VITE_FIREBASE_AUTH_DOMAIN
  );
  const projectId = firstNonEmpty(
    process.env.VITE_FIREBASE_PROJECT_ID,
    process.env.FIREBASE_WEB_PROJECT_ID,
    diskFallback.VITE_FIREBASE_PROJECT_ID,
    process.env.FIREBASE_PROJECT_ID
  );
  const storageBucket = firstNonEmpty(
    process.env.VITE_FIREBASE_STORAGE_BUCKET,
    process.env.FIREBASE_WEB_STORAGE_BUCKET,
    process.env.FIREBASE_STORAGE_BUCKET,
    diskFallback.VITE_FIREBASE_STORAGE_BUCKET
  );
  const messagingSenderId = firstNonEmpty(
    process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    process.env.FIREBASE_WEB_MESSAGING_SENDER_ID,
    process.env.FIREBASE_MESSAGING_SENDER_ID,
    diskFallback.VITE_FIREBASE_MESSAGING_SENDER_ID
  );
  const appId = firstNonEmpty(
    process.env.VITE_FIREBASE_APP_ID,
    process.env.FIREBASE_WEB_APP_ID,
    process.env.FIREBASE_APP_ID,
    diskFallback.VITE_FIREBASE_APP_ID
  );

  if (
    !apiKey ||
    !authDomain ||
    !projectId ||
    !appId ||
    apiKey.includes('your-firebase-') ||
    projectId.includes('your-firebase-')
  ) {
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

export interface LiveSmsDeliveryConfig {
  smsProvider: 'auto' | 'firebase' | 'twilio' | 'msg91' | 'disabled';
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFromNumber: string;
  msg91AuthKey: string;
  msg91TemplateId: string;
  msg91SenderId: string;
  msg91OtpExpiry: number;
  msg91WebOtpDomain: string;
}

export function getLiveSmsDeliveryConfig(): LiveSmsDeliveryConfig {
  const rawProvider = stripWrappingQuotes(process.env.SMS_PROVIDER).toLowerCase();
  const smsProvider = (
    ['auto', 'firebase', 'twilio', 'msg91', 'disabled', 'none'].includes(rawProvider)
      ? rawProvider === 'none'
        ? 'disabled'
        : rawProvider
      : 'auto'
  ) as LiveSmsDeliveryConfig['smsProvider'];

  return {
    smsProvider,
    twilioAccountSid: stripWrappingQuotes(process.env.TWILIO_ACCOUNT_SID),
    twilioAuthToken: firstNonEmpty(process.env.TWILIO_AUTH_TOKEN, process.env.SMS_API_KEY),
    twilioFromNumber: firstNonEmpty(process.env.TWILIO_FROM_NUMBER, process.env.SMS_SENDER_ID),
    msg91AuthKey: firstNonEmpty(process.env.MSG91_AUTH_KEY, process.env.SMS_API_KEY),
    msg91TemplateId: stripWrappingQuotes(process.env.MSG91_TEMPLATE_ID),
    msg91SenderId: firstNonEmpty(process.env.MSG91_SENDER_ID, process.env.SMS_SENDER_ID),
    msg91OtpExpiry: Math.max(
      1,
      Math.min(1440, Number(stripWrappingQuotes(process.env.MSG91_OTP_EXPIRY) || 5))
    ),
    msg91WebOtpDomain: stripWrappingQuotes(process.env.MSG91_WEBOTP_DOMAIN)
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, ''),
  };
}

// ========================================
// 8. MAIN APPLICATION CONFIGURATION
// ========================================

function normalizeOriginEntry(raw: string): string {
  const trimmed = stripWrappingQuotes(raw).replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.toLowerCase();
  // Support hostnames injected by platforms like VERCEL_URL (`app.vercel.app`)
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(trimmed) || trimmed.startsWith('*.')) {
    const scheme =
      trimmed.startsWith('localhost') || trimmed.startsWith('127.0.0.1') ? 'http' : 'https';
    return `${scheme}://${trimmed}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function getAllowedOrigins(): string[] {
  const rawSources = [
    process.env.CLIENT_ORIGIN,
    process.env.CLIENT_ORIGINS,
    process.env.ALLOWED_ORIGINS,
    process.env.FRONTEND_URL,
    process.env.VERCEL_URL,
    process.env.RENDER_EXTERNAL_URL,
  ];
  const entries = new Set<string>();
  for (const src of rawSources) {
    if (!src) continue;
    for (const part of src.split(',')) {
      const norm = normalizeOriginEntry(part);
      if (norm) entries.add(norm);
    }
  }
  if (nodeEnv !== 'production') {
    entries.add('http://localhost:5173');
    entries.add('http://127.0.0.1:5173');
    entries.add(`http://localhost:${Number(process.env.PORT || 4000)}`);
    entries.add(`http://127.0.0.1:${Number(process.env.PORT || 4000)}`);
  }
  return Array.from(entries);
}

export function isOriginAllowed(
  origin: string | undefined,
  requestHost?: string
): boolean {
  if (!origin) return true;
  const normalized = normalizeOriginEntry(origin);
  if (!normalized) return false;

  // Same-origin requests (e.g. Render monolith serving client/dist directly) are always allowed
  if (requestHost) {
    try {
      const parsed = new URL(normalized);
      if (parsed.host.toLowerCase() === requestHost.trim().toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }

  // Always allow local loopback origins in non-production development
  if (nodeEnv !== 'production') {
    try {
      const parsed = new URL(normalized);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      // ignore parse failures
    }
  }

  const allowed = getAllowedOrigins();
  if (allowed.includes('*') || allowed.includes(normalized)) {
    return true;
  }

  // Support wildcard origin patterns configured explicitly in ALLOWED_ORIGINS (e.g. https://*.vercel.app)
  try {
    const reqUrl = new URL(normalized);
    for (const pattern of allowed) {
      if (!pattern.includes('*')) continue;
      const wildcardMatch = pattern.match(/^(https?):\/\/\*\.(.+)$/i);
      if (!wildcardMatch) continue;
      const [, scheme, suffix] = wildcardMatch;
      if (
        reqUrl.protocol === `${scheme.toLowerCase()}:` &&
        (reqUrl.hostname === suffix.toLowerCase() ||
          reqUrl.hostname.endsWith(`.${suffix.toLowerCase()}`))
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export const config = {
  port: Number(process.env.PORT || 4000),

  host: process.env.HOST?.trim() || '0.0.0.0',

  nodeEnv,

  clientOrigin:
    stripWrappingQuotes(process.env.CLIENT_ORIGIN).split(',')[0]?.trim() || 'http://localhost:5173',

  allowedOrigins: getAllowedOrigins(),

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
  // 11. EMAIL & SMS OTP CONFIGURATION
  // ========================================

  authDelivery: {
    emailProvider:
      stripWrappingQuotes(process.env.EMAIL_PROVIDER).toLowerCase() || 'auto',

    smtpHost:
      stripWrappingQuotes(process.env.SMTP_HOST) ||
      (stripWrappingQuotes(process.env.SMTP_USER).toLowerCase().endsWith('@gmail.com') ||
        stripWrappingQuotes(process.env.SMTP_USER).toLowerCase().endsWith('@googlemail.com')
        ? 'smtp.gmail.com'
        : ''),

    smtpPort: Number(stripWrappingQuotes(process.env.SMTP_PORT) || 587),

    smtpUser: stripWrappingQuotes(process.env.SMTP_USER),

    smtpPass: stripWrappingQuotes(process.env.SMTP_PASS || process.env.SMTP_PASSWORD),

    resendApiKey: stripWrappingQuotes(process.env.RESEND_API_KEY),

    emailFrom: stripWrappingQuotes(process.env.EMAIL_FROM || process.env.SMTP_FROM),

    smsEnabledEnv:
      process.env.SMS_ENABLED?.trim().toLowerCase() ||
      process.env.SMS_OTP_ENABLED?.trim().toLowerCase() ||
      '',

    smsProvider: (process.env.SMS_PROVIDER?.trim().toLowerCase() || 'auto') as
      | 'auto'
      | 'msg91'
      | 'twilio'
      | 'firebase'
      | 'none'
      | 'disabled',

    smsApiKey: process.env.SMS_API_KEY?.trim() || '',

    smsSenderId: process.env.SMS_SENDER_ID?.trim() || 'TRDPLT',

    // Twilio
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID?.trim() || '',

    twilioAuthToken:
      process.env.TWILIO_AUTH_TOKEN?.trim() || process.env.SMS_API_KEY?.trim() || '',

    twilioFromNumber:
      process.env.TWILIO_FROM_NUMBER?.trim() || process.env.SMS_SENDER_ID?.trim() || '',

    // MSG91
    msg91AuthKey:
      process.env.MSG91_AUTH_KEY?.trim() || process.env.SMS_API_KEY?.trim() || '',

    msg91TemplateId: process.env.MSG91_TEMPLATE_ID?.trim() || '',

    msg91SenderId:
      process.env.MSG91_SENDER_ID?.trim() || process.env.SMS_SENDER_ID?.trim() || '',

    msg91OtpExpiry: Math.max(1, Math.min(1440, Number(process.env.MSG91_OTP_EXPIRY || 5))),

    msg91WebOtpDomain: (process.env.MSG91_WEBOTP_DOMAIN?.trim() || '')
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, ''),

    msg91WidgetId: process.env.MSG91_WIDGET_ID?.trim() || '',

    msg91TokenAuth: process.env.MSG91_TOKEN_AUTH?.trim() || '',

    // Firebase Phone Authentication (Admin SDK credentials kept strictly on backend)
    firebaseProjectId:
      stripWrappingQuotes(process.env.FIREBASE_PROJECT_ID) ||
      stripWrappingQuotes(process.env.VITE_FIREBASE_PROJECT_ID),

    otpExpirySeconds: Math.max(
      60,
      Math.min(1800, Number(process.env.OTP_EXPIRY_SECONDS || 300))
    ),

    otpResendCooldownSeconds: Math.max(
      15,
      Math.min(300, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 45))
    ),

    otpMaxAttempts: Math.max(
      3,
      Math.min(10, Number(process.env.OTP_MAX_ATTEMPTS || 5))
    ),

    // Security flags: never return raw OTPs in public API responses or legacy demo previews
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

  // ========================================
  // 14. FREE NOTIFICATION & WEB PUSH SETTINGS
  // ========================================

  notifications: {
    vapidPublicKey: stripWrappingQuotes(process.env.VAPID_PUBLIC_KEY),
    vapidPrivateKey: stripWrappingQuotes(process.env.VAPID_PRIVATE_KEY),
    vapidSubject:
      stripWrappingQuotes(process.env.VAPID_SUBJECT) || 'mailto:alerts@tradepilot.local',
    freeEmailDailyLimit: Math.max(
      1,
      Math.min(500, Number(process.env.FREE_EMAIL_DAILY_LIMIT || 90))
    ),
    userAlertEmailHourlyLimit: Math.max(
      1,
      Math.min(100, Number(process.env.USER_ALERT_EMAIL_HOURLY_LIMIT || 20))
    ),
    telegramConfigured: Boolean(
      firstNonEmpty(process.env.TELEGRAM_BOT_TOKEN) && firstNonEmpty(process.env.TELEGRAM_CHAT_ID)
    ),
  },

  // ========================================
  // 15. FIREBASE ADMIN SDK CONFIGURATION
  // ========================================

  firebase: {
    projectId:
      stripWrappingQuotes(process.env.FIREBASE_PROJECT_ID) ||
      stripWrappingQuotes(process.env.VITE_FIREBASE_PROJECT_ID),
    clientEmail: stripWrappingQuotes(process.env.FIREBASE_CLIENT_EMAIL),
    privateKey: normalizeFirebasePrivateKey(process.env.FIREBASE_PRIVATE_KEY),
    serviceAccountJson: stripWrappingQuotes(process.env.FIREBASE_SERVICE_ACCOUNT_JSON),
    googleApplicationCredentials: stripWrappingQuotes(process.env.GOOGLE_APPLICATION_CREDENTIALS),
  },
};
