import crypto from 'node:crypto';
import fs from 'node:fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  config,
  getLiveFirebaseAdminConfig,
  getLoadedEnvFiles,
  normalizeFirebasePrivateKey,
  stripWrappingQuotes,
} from '../config.js';
import { db } from '../db.js';
import { sha256Hex } from '../security.js';
import { logStructured } from './monitoring.js';

export interface FirebaseDecodedPhoneToken {
  uid: string;
  phone_number?: string;
  auth_time?: number;
  firebase?: {
    sign_in_provider?: string;
  };
}

export type FirebaseTokenVerifier = (
  idToken: string
) => Promise<DecodedIdToken | FirebaseDecodedPhoneToken>;

let testTokenVerifier: FirebaseTokenVerifier | null = null;
let cachedFirebaseApp: App | null = null;
let cachedConfigFingerprint = '';

export function setFirebaseTokenVerifierForTests(verifier: FirebaseTokenVerifier | null): void {
  testTokenVerifier = verifier;
}

export function resetFirebaseAdminForTests(): void {
  cachedFirebaseApp = null;
  cachedConfigFingerprint = '';
}

export class FirebaseTokenError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface ResolvedServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  source: 'service_account_json' | 'env_vars' | 'credentials_file';
}

interface ResolutionOutcome {
  credentials: ResolvedServiceAccount | null;
  status: 'configured' | 'unconfigured' | 'invalid_config';
  reason?: string;
  missingVars?: string[];
}

function isValidPemPrivateKey(key: string): boolean {
  if (!key) return false;
  if (key.includes('YOUR_PRIVATE_KEY_HERE')) return false;
  if (
    !key.includes('BEGIN PRIVATE KEY') &&
    !key.includes('BEGIN RSA PRIVATE KEY')
  ) {
    return false;
  }
  try {
    crypto.createPrivateKey(key);
    return true;
  } catch {
    return false;
  }
}

function parseServiceAccountJsonString(rawInput: string): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | { error: string } {
  let candidate = stripWrappingQuotes(rawInput);
  if (!candidate) return { error: 'FIREBASE_SERVICE_ACCOUNT_JSON is empty.' };

  // Support file path if a developer pointed FIREBASE_SERVICE_ACCOUNT_JSON to a local JSON file
  if (!candidate.startsWith('{') && candidate.endsWith('.json') && fs.existsSync(candidate)) {
    try {
      candidate = fs.readFileSync(candidate, 'utf8').trim();
    } catch {
      return { error: 'Unable to read Firebase service account JSON file path.' };
    }
  }

  // Support base64-encoded JSON if provided for single-line deployments
  if (!candidate.startsWith('{') && /^[A-Za-z0-9+/=]+$/.test(candidate)) {
    try {
      const decoded = Buffer.from(candidate, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) candidate = decoded;
    } catch {
      // Fall through to JSON.parse validation error
    }
  }

  let parsed: {
    project_id?: string;
    projectId?: string;
    client_email?: string;
    clientEmail?: string;
    private_key?: string;
    privateKey?: string;
  };
  try {
    parsed = JSON.parse(candidate) as typeof parsed;
  } catch {
    return {
      error:
        'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON. Provide the raw service account JSON (single-line or base64).',
    };
  }

  const projectId = stripWrappingQuotes(parsed.project_id || parsed.projectId);
  const clientEmail = stripWrappingQuotes(parsed.client_email || parsed.clientEmail);
  const privateKey = normalizeFirebasePrivateKey(parsed.private_key || parsed.privateKey);

  if (!projectId || !clientEmail || !privateKey) {
    return {
      error:
        'FIREBASE_SERVICE_ACCOUNT_JSON is missing required fields (project_id, client_email, or private_key).',
    };
  }
  if (!isValidPemPrivateKey(privateKey)) {
    return {
      error:
        'FIREBASE_SERVICE_ACCOUNT_JSON contains an invalid PEM private_key. Ensure newlines in private_key are formatted properly.',
    };
  }

  return { projectId, clientEmail, privateKey };
}

function resolveFirebaseServiceAccountOutcome(): ResolutionOutcome {
  const live = getLiveFirebaseAdminConfig();

  // Option A: Full FIREBASE_SERVICE_ACCOUNT_JSON
  if (live.serviceAccountJson) {
    const parsed = parseServiceAccountJsonString(live.serviceAccountJson);
    if ('error' in parsed) {
      return {
        credentials: null,
        status: 'invalid_config',
        reason: parsed.error,
      };
    }
    return {
      credentials: { ...parsed, source: 'service_account_json' },
      status: 'configured',
    };
  }

  // Option B: GOOGLE_APPLICATION_CREDENTIALS pointing to a local JSON file
  if (live.googleApplicationCredentials) {
    if (!fs.existsSync(live.googleApplicationCredentials)) {
      return {
        credentials: null,
        status: 'invalid_config',
        reason: 'GOOGLE_APPLICATION_CREDENTIALS file path does not exist on the server.',
      };
    }
    const parsed = parseServiceAccountJsonString(live.googleApplicationCredentials);
    if ('error' in parsed) {
      return {
        credentials: null,
        status: 'invalid_config',
        reason: parsed.error,
      };
    }
    return {
      credentials: { ...parsed, source: 'credentials_file' },
      status: 'configured',
    };
  }

  // Option C: Discrete backend env vars (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)
  const cleanProjectId =
    live.projectId && live.projectId !== 'your-firebase-project-id' ? live.projectId : '';
  const cleanClientEmail =
    live.clientEmail &&
    !live.clientEmail.includes('your-firebase-project-id') &&
    live.clientEmail.includes('@')
      ? live.clientEmail
      : '';
  const cleanPrivateKey =
    live.privateKey && !live.privateKey.includes('YOUR_PRIVATE_KEY_HERE') ? live.privateKey : '';

  const missingVars: string[] = [];
  if (!cleanProjectId) missingVars.push('FIREBASE_PROJECT_ID');
  if (!cleanClientEmail) missingVars.push('FIREBASE_CLIENT_EMAIL');
  if (!cleanPrivateKey) missingVars.push('FIREBASE_PRIVATE_KEY');

  if (missingVars.length > 0) {
    return {
      credentials: null,
      status: 'unconfigured',
      missingVars,
      reason: `Firebase Admin SDK credentials are missing (${missingVars.join(', ')}). Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) in backend environment variables.`,
    };
  }

  if (!isValidPemPrivateKey(cleanPrivateKey)) {
    const looksLikeHexKeyId = /^[a-f0-9]{32,64}$/i.test(cleanPrivateKey);
    return {
      credentials: null,
      status: 'invalid_config',
      reason: looksLikeHexKeyId
        ? 'FIREBASE_PRIVATE_KEY appears to contain a 40-character private_key_id hash instead of a PEM private key ("-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----\\n"). Copy the full "private_key" value from your Firebase Service Account JSON.'
        : 'FIREBASE_PRIVATE_KEY is not a valid PEM private key. Ensure it contains the full "-----BEGIN PRIVATE KEY-----...-----END PRIVATE KEY-----" block with \\n newlines preserved.',
    };
  }

  return {
    credentials: {
      projectId: cleanProjectId,
      clientEmail: cleanClientEmail,
      privateKey: cleanPrivateKey,
      source: 'env_vars',
    },
    status: 'configured',
  };
}

export function getFirebaseAdminConfigStatus(): {
  configured: boolean;
  status: 'configured' | 'unconfigured' | 'invalid_config';
  projectId: string | null;
  source?: 'service_account_json' | 'env_vars' | 'credentials_file' | 'test_verifier';
  missingVars?: string[];
  reason?: string;
} {
  if (testTokenVerifier) {
    return {
      configured: true,
      status: 'configured',
      source: 'test_verifier',
      projectId: config.firebase.projectId || 'test-firebase-project',
    };
  }

  const outcome = resolveFirebaseServiceAccountOutcome();
  if (!outcome.credentials) {
    const live = getLiveFirebaseAdminConfig();
    return {
      configured: false,
      status: outcome.status,
      projectId: live.projectId || null,
      missingVars: outcome.missingVars,
      reason: outcome.reason,
    };
  }

  return {
    configured: true,
    status: 'configured',
    source: outcome.credentials.source,
    projectId: outcome.credentials.projectId,
  };
}

export function getFirebaseAdminApp(): App {
  const outcome = resolveFirebaseServiceAccountOutcome();
  if (!outcome.credentials) {
    throw new FirebaseTokenError(
      503,
      'FIREBASE_NOT_CONFIGURED',
      outcome.reason ||
        'Firebase Phone authentication is not configured on the server. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY in backend environment variables.'
    );
  }

  const creds = outcome.credentials;
  const fp = `${creds.projectId}|${creds.clientEmail}|${sha256Hex(creds.privateKey).slice(0, 12)}`;
  if (cachedFirebaseApp && cachedConfigFingerprint === fp) {
    return cachedFirebaseApp;
  }

  const appName = `tradepilot-firebase-${sha256Hex(fp).slice(0, 16)}`;
  const existing = getApps().find((a) => a.name === appName);
  if (existing) {
    cachedFirebaseApp = existing;
    cachedConfigFingerprint = fp;
    return existing;
  }

  try {
    cachedFirebaseApp = initializeApp(
      {
        credential: cert({
          projectId: creds.projectId,
          clientEmail: creds.clientEmail,
          privateKey: creds.privateKey,
        }),
        projectId: creds.projectId,
      },
      appName
    );
    cachedConfigFingerprint = fp;
    return cachedFirebaseApp;
  } catch (err) {
    const existingAfterRace = getApps().find((a) => a.name === appName);
    if (existingAfterRace) {
      cachedFirebaseApp = existingAfterRace;
      cachedConfigFingerprint = fp;
      return existingAfterRace;
    }
    throw new FirebaseTokenError(
      503,
      'FIREBASE_INIT_FAILED',
      err instanceof Error ? err.message : 'Failed to initialize Firebase Admin SDK.'
    );
  }
}

export interface FirebaseStartupDiagnostic {
  initialized: boolean;
  status: 'configured' | 'unconfigured' | 'invalid_config' | 'init_error';
  source: string | null;
  projectId: string | null;
  envFilesLoaded: number;
  hasProjectId: boolean;
  hasClientEmail: boolean;
  hasPrivateKey: boolean;
  hasServiceAccountJson: boolean;
  detail: string;
}

export function initializeFirebaseAdminOnStartup(): FirebaseStartupDiagnostic {
  const live = getLiveFirebaseAdminConfig();
  const envFilesLoaded = getLoadedEnvFiles().length;
  const statusInfo = getFirebaseAdminConfigStatus();

  if (!statusInfo.configured) {
    return {
      initialized: false,
      status: statusInfo.status,
      source: null,
      projectId: statusInfo.projectId,
      envFilesLoaded,
      hasProjectId: Boolean(live.projectId),
      hasClientEmail: Boolean(live.clientEmail),
      hasPrivateKey: Boolean(live.privateKey),
      hasServiceAccountJson: Boolean(live.serviceAccountJson),
      detail: statusInfo.reason || 'Firebase Admin SDK credentials are not configured.',
    };
  }

  try {
    getFirebaseAdminApp();
    return {
      initialized: true,
      status: 'configured',
      source: statusInfo.source || 'env_vars',
      projectId: statusInfo.projectId,
      envFilesLoaded,
      hasProjectId: Boolean(live.projectId),
      hasClientEmail: Boolean(live.clientEmail),
      hasPrivateKey: Boolean(live.privateKey),
      hasServiceAccountJson: Boolean(live.serviceAccountJson),
      detail: `Firebase Admin SDK initialized cleanly (projectId=${statusInfo.projectId}, source=${statusInfo.source}).`,
    };
  } catch (err) {
    return {
      initialized: false,
      status: 'init_error',
      source: statusInfo.source || null,
      projectId: statusInfo.projectId,
      envFilesLoaded,
      hasProjectId: Boolean(live.projectId),
      hasClientEmail: Boolean(live.clientEmail),
      hasPrivateKey: Boolean(live.privateKey),
      hasServiceAccountJson: Boolean(live.serviceAccountJson),
      detail: err instanceof Error ? err.message : 'Firebase Admin SDK initialization failed.',
    };
  }
}

function normalizeE164Phone(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\s\-()]/g, '').trim();
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
  return null;
}

/**
 * Verifies a Firebase ID token from Firebase Client Phone Authentication.
 * - Verifies signature, issuer, expiry, and revocation using Firebase Admin SDK.
 * - Enforces phone sign-in provider + exact phone number match.
 * - Enforces max auth age (15 min) and single-use anti-replay tracking in SQLite.
 */
export async function verifyFirebasePhoneIdToken(params: {
  idToken: string;
  expectedMobile?: string | null;
  maxAuthAgeSeconds?: number;
}): Promise<{
  uid: string;
  phoneNumber: string;
  authTime: number;
}> {
  const token = (params.idToken || '').trim();
  if (token.length < 20) {
    throw new FirebaseTokenError(
      400,
      'FIREBASE_TOKEN_INVALID',
      'Valid Firebase verification token is required.'
    );
  }

  let decoded: DecodedIdToken | FirebaseDecodedPhoneToken;
  try {
    if (testTokenVerifier) {
      decoded = await testTokenVerifier(token);
    } else {
      const app = getFirebaseAdminApp();
      decoded = await getAuth(app).verifyIdToken(token, true);
    }
  } catch (err) {
    if (err instanceof FirebaseTokenError) throw err;

    const code = (err as { code?: string })?.code || '';
    logStructured('warn', 'FIREBASE_ID_TOKEN_REJECTED', {
      code: code || 'verify_failed',
    });

    if (code === 'auth/id-token-expired') {
      throw new FirebaseTokenError(
        401,
        'FIREBASE_TOKEN_EXPIRED',
        'Firebase OTP verification session expired. Please request a new SMS OTP.'
      );
    }
    if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled') {
      throw new FirebaseTokenError(
        401,
        'FIREBASE_TOKEN_REVOKED',
        'Firebase authentication session was revoked or disabled. Please verify your phone again.'
      );
    }
    throw new FirebaseTokenError(
      401,
      'FIREBASE_TOKEN_INVALID',
      'Invalid Firebase authentication token. Phone verification failed.'
    );
  }

  const provider = decoded.firebase?.sign_in_provider;
  if (provider && provider !== 'phone') {
    throw new FirebaseTokenError(
      403,
      'FIREBASE_WRONG_PROVIDER',
      'Provided Firebase token was not issued via Phone OTP authentication.'
    );
  }

  const decodedPhone = normalizeE164Phone(decoded.phone_number);
  if (!decodedPhone) {
    throw new FirebaseTokenError(
      400,
      'FIREBASE_PHONE_MISSING',
      'Verified Firebase token does not contain a valid E.164 phone number.'
    );
  }

  if (params.expectedMobile) {
    const expectedNorm = normalizeE164Phone(params.expectedMobile);
    if (!expectedNorm || expectedNorm !== decodedPhone) {
      throw new FirebaseTokenError(
        403,
        'FIREBASE_PHONE_MISMATCH',
        'Verified Firebase phone number does not match the submitted mobile number.'
      );
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const authTime = typeof decoded.auth_time === 'number' ? decoded.auth_time : nowSec;
  const maxAge = params.maxAuthAgeSeconds ?? 900;
  if (nowSec - authTime > maxAge) {
    throw new FirebaseTokenError(
      401,
      'FIREBASE_AUTH_STALE',
      'Phone OTP verification is too old. Please verify a fresh SMS OTP.'
    );
  }

  const tokenHash = sha256Hex(token);
  const uid = (decoded.uid || '').trim();
  if (!uid) {
    throw new FirebaseTokenError(
      401,
      'FIREBASE_UID_MISSING',
      'Invalid Firebase user claim.'
    );
  }

  // Single-use anti-replay check (blocks exact token reuse and same-authTime replay)
  const existing = db
    .prepare(
      'SELECT token_hash FROM consumed_firebase_tokens WHERE token_hash = ? OR (firebase_uid = ? AND auth_time = ?)'
    )
    .get(tokenHash, uid, authTime) as { token_hash: string } | undefined;

  if (existing) {
    throw new FirebaseTokenError(
      401,
      'FIREBASE_TOKEN_REUSED',
      'This Firebase OTP verification has already been used. Please request a fresh SMS OTP.'
    );
  }

  db.prepare(
    'INSERT INTO consumed_firebase_tokens (token_hash, firebase_uid, phone_number, auth_time, consumed_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, uid, decodedPhone, authTime, new Date().toISOString());

  return {
    uid,
    phoneNumber: decodedPhone,
    authTime,
  };
}
