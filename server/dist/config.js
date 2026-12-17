import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
const configDir = path.dirname(fileURLToPath(import.meta.url));
const repoRootEnv = path.resolve(configDir, '../../.env');
const serverDirEnv = path.resolve(configDir, '../.env');
if (fs.existsSync(repoRootEnv)) {
    dotenv.config({ path: repoRootEnv });
}
if (fs.existsSync(serverDirEnv)) {
    dotenv.config({ path: serverDirEnv, override: true });
}
dotenv.config();
const defaultServerDataDir = path.resolve(configDir, '../data');
const cwdDataDir = path.resolve(process.cwd(), 'data');
const dataDir = fs.existsSync(defaultServerDataDir) ? defaultServerDataDir : cwdDataDir;
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}
function getOrCreateDevSecret(name, envValue) {
    const cleaned = envValue?.trim() || '';
    const isPlaceholder = cleaned.includes('replace-with-') || cleaned.includes('example') || cleaned === 'changeme';
    if (cleaned.length >= 32 && !isPlaceholder) {
        return cleaned;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error(`${name} must be a strong non-placeholder secret (min 32 chars) in production.`);
    }
    if (cleaned.length >= 16 && !isPlaceholder) {
        return cleaned;
    }
    const secretFile = path.join(dataDir, `.${name.toLowerCase()}`);
    if (fs.existsSync(secretFile)) {
        return fs.readFileSync(secretFile, 'utf8').trim();
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
}
const nodeEnv = process.env.NODE_ENV || 'development';
const IGNORED_ADMIN_PLACEHOLDERS = new Set([
    'your_verified_email@example.com',
    'admin@example.com',
    'owner@example.com',
]);
function normalizeAdminEmail(raw) {
    const cleaned = (raw || '').trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@') || IGNORED_ADMIN_PLACEHOLDERS.has(cleaned)) {
        return '';
    }
    return cleaned;
}
export function normalizeOwnerPhone(raw) {
    const stripped = (raw || '').replace(/[\s\-()]/g, '').trim();
    if (!stripped || stripped === '0000000000')
        return '';
    if (/^\+[1-9]\d{7,14}$/.test(stripped))
        return stripped;
    if (/^[6-9]\d{9}$/.test(stripped))
        return `+91${stripped}`;
    return '';
}
const primaryAdminEmail = normalizeAdminEmail(process.env.OWNER_ADMIN_EMAIL) || normalizeAdminEmail(process.env.ADMIN_EMAIL);
const extraAdminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => normalizeAdminEmail(e))
    .filter(Boolean);
const adminEmails = Array.from(new Set([primaryAdminEmail, normalizeAdminEmail(process.env.ADMIN_EMAIL), ...extraAdminEmails].filter(Boolean)));
const primaryOwnerPhone = normalizeOwnerPhone(process.env.OWNER_ADMIN_PHONE);
const extraOwnerPhones = (process.env.OWNER_ADMIN_PHONES || '')
    .split(',')
    .map((p) => normalizeOwnerPhone(p))
    .filter(Boolean);
const ownerPhones = Array.from(new Set([primaryOwnerPhone, ...extraOwnerPhones].filter(Boolean)));
export const config = {
    port: Number(process.env.PORT || 4000),
    nodeEnv,
    clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    dataDir,
    dbPath: path.join(dataDir, 'tradepilot.db'),
    sessionSecret: getOrCreateDevSecret('SESSION_SECRET', process.env.SESSION_SECRET),
    encryptionSecret: getOrCreateDevSecret('ENCRYPTION_SECRET', process.env.ENCRYPTION_SECRET),
    providers: {
        twelveDataApiKey: process.env.TWELVEDATA_API_KEY?.trim() || '',
        alphaVantageApiKey: process.env.ALPHAVANTAGE_API_KEY?.trim() || '',
        coinGeckoApiKey: process.env.COINGECKO_API_KEY?.trim() || '',
        upstoxAccessToken: process.env.UPSTOX_ACCESS_TOKEN?.trim() || '',
        dhanClientId: process.env.DHAN_CLIENT_ID?.trim() || '',
        dhanAccessToken: process.env.DHAN_ACCESS_TOKEN?.trim() || '',
        angelOneApiKey: process.env.ANGELONE_API_KEY?.trim() || '',
        angelOneJwtToken: process.env.ANGELONE_JWT_TOKEN?.trim() || '',
        kiteApiKey: process.env.KITE_API_KEY?.trim() || '',
        kiteAccessToken: process.env.KITE_ACCESS_TOKEN?.trim() || '',
        cryptoPrimaryProvider: process.env.CRYPTO_PRIMARY_PROVIDER?.trim().toLowerCase() === 'coindcx'
            ? 'coindcx'
            : 'binance',
        geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
    },
    licensing: {
        commercialCryptoLicensed: process.env.COMMERCIAL_CRYPTO_LICENSED === 'true',
        commercialIndiaLicensed: process.env.COMMERCIAL_INDIA_LICENSED === 'true',
        enforceCommercialLicensing: process.env.ENFORCE_COMMERCIAL_LICENSING === 'true',
        selfHostedPersonalMode: process.env.SELF_HOSTED_PERSONAL_MODE !== 'false',
    },
    authDelivery: {
        smtpHost: process.env.SMTP_HOST?.trim() ||
            (process.env.SMTP_USER?.trim().toLowerCase().endsWith('@gmail.com') ||
                process.env.SMTP_USER?.trim().toLowerCase().endsWith('@googlemail.com')
                ? 'smtp.gmail.com'
                : ''),
        smtpPort: Number(process.env.SMTP_PORT || 587),
        smtpUser: process.env.SMTP_USER?.trim() || '',
        smtpPass: process.env.SMTP_PASSWORD?.trim() || process.env.SMTP_PASS?.trim() || '',
        smtpFrom: process.env.EMAIL_FROM?.trim() ||
            process.env.SMTP_FROM?.trim() ||
            (process.env.SMTP_USER?.trim()
                ? `TradePilot Security <${process.env.SMTP_USER.trim()}>`
                : 'TradePilot Security <no-reply@tradepilot.local>'),
        smsProvider: (process.env.SMS_PROVIDER?.trim().toLowerCase() || 'auto'),
        smsApiKey: process.env.SMS_API_KEY?.trim() || '',
        smsSenderId: process.env.SMS_SENDER_ID?.trim() || 'TRDPLT',
        twilioAccountSid: process.env.TWILIO_ACCOUNT_SID?.trim() || '',
        twilioAuthToken: process.env.TWILIO_AUTH_TOKEN?.trim() || process.env.SMS_API_KEY?.trim() || '',
        twilioFromNumber: process.env.TWILIO_FROM_NUMBER?.trim() || process.env.SMS_SENDER_ID?.trim() || '',
        msg91AuthKey: process.env.MSG91_AUTH_KEY?.trim() || process.env.SMS_API_KEY?.trim() || '',
        msg91TemplateId: process.env.MSG91_TEMPLATE_ID?.trim() || '',
        msg91SenderId: process.env.MSG91_SENDER_ID?.trim() || process.env.SMS_SENDER_ID?.trim() || '',
        msg91OtpExpiry: Math.max(1, Math.min(1440, Number(process.env.MSG91_OTP_EXPIRY || 5))),
        msg91WebOtpDomain: (process.env.MSG91_WEBOTP_DOMAIN?.trim() || '')
            .replace(/^https?:\/\//i, '')
            .replace(/\/.*$/, ''),
        msg91WidgetId: process.env.MSG91_WIDGET_ID?.trim() || '',
        msg91TokenAuth: process.env.MSG91_TOKEN_AUTH?.trim() || '',
        firebaseWebApiKey: process.env.FIREBASE_API_KEY?.trim() || '',
        firebaseProjectId: process.env.FIREBASE_PROJECT_ID?.trim() || '',
        allowDevOtpPreview: false,
        mobileOtpDemoMode: nodeEnv !== 'production' &&
            (process.env.MOBILE_OTP_DEMO_MODE
                ? process.env.MOBILE_OTP_DEMO_MODE.trim().toLowerCase() === 'true'
                : true),
    },
    razorpay: {
        keyId: process.env.RAZORPAY_KEY_ID?.trim() || '',
        keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || '',
        webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '',
        allowDevSandbox: process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_PAYMENT_SANDBOX !== 'false',
    },
    security: {
        enforceHttps: process.env.ENFORCE_HTTPS === 'true' ||
            (nodeEnv === 'production' && process.env.ENFORCE_HTTPS !== 'false'),
        trustProxyHops: Number(process.env.TRUST_PROXY_HOPS || 1),
        adminEmail: primaryAdminEmail,
        ownerAdminPhone: primaryOwnerPhone,
        adminBootstrapPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim() || '',
        adminEmails,
        ownerPhones,
    },
};
