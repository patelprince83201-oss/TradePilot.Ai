/// <reference types="vite/client" />
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';

export interface FirebasePublicWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

const clientEnv =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env || {};

const runtimeConfig: FirebasePublicWebConfig = {
  apiKey: clientEnv.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: clientEnv.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: clientEnv.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: clientEnv.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId: clientEnv.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: clientEnv.VITE_FIREBASE_APP_ID?.trim() || '',
};

const REQUIRED_FIREBASE_WEB_ENV_MAP: Array<[keyof FirebasePublicWebConfig, string]> = [
  ['apiKey', 'VITE_FIREBASE_API_KEY'],
  ['authDomain', 'VITE_FIREBASE_AUTH_DOMAIN'],
  ['projectId', 'VITE_FIREBASE_PROJECT_ID'],
  ['appId', 'VITE_FIREBASE_APP_ID'],
];

function isValidWebField(val?: string): boolean {
  const cleaned = (val || '').trim();
  if (!cleaned) return false;
  if (cleaned.includes('your-firebase-') || cleaned.includes('replace-with-')) return false;
  return true;
}

export function getMissingFirebaseClientKeys(): string[] {
  const missing: string[] = [];
  for (const [field, envName] of REQUIRED_FIREBASE_WEB_ENV_MAP) {
    if (!isValidWebField(runtimeConfig[field])) {
      missing.push(envName);
    }
  }
  return missing;
}

export function formatMissingFirebaseConfigError(): string {
  const missing = getMissingFirebaseClientKeys();
  const missingDetail = missing.length > 0 ? ` Missing: ${missing.join(', ')}.` : '';
  return `Firebase Web SDK configuration is missing.${missingDetail} Configure VITE_FIREBASE_* in Vercel Environment Variables (then redeploy) or in client/.env / Render environment variables.`;
}

export function applyRuntimeFirebaseConfig(cfg?: FirebasePublicWebConfig | null): void {
  if (!cfg || isFirebaseClientConfigured()) return;
  if (
    cfg.apiKey &&
    cfg.authDomain &&
    cfg.projectId &&
    cfg.appId &&
    !cfg.apiKey.includes('your-firebase-')
  ) {
    runtimeConfig.apiKey = cfg.apiKey;
    runtimeConfig.authDomain = cfg.authDomain;
    runtimeConfig.projectId = cfg.projectId;
    runtimeConfig.storageBucket = cfg.storageBucket || '';
    runtimeConfig.messagingSenderId = cfg.messagingSenderId || '';
    runtimeConfig.appId = cfg.appId;
  }
}

export function isFirebaseClientConfigured(): boolean {
  return getMissingFirebaseClientKeys().length === 0;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let activeRecaptcha: RecaptchaVerifier | null = null;

export function getFirebaseClientAuth(): Auth | null {
  if (!isFirebaseClientConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(runtimeConfig);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
    cachedAuth.useDeviceLanguage();
  }
  return cachedAuth;
}

export const auth = getFirebaseClientAuth();

export function resetFirebaseRecaptcha(): void {
  if (activeRecaptcha) {
    try {
      activeRecaptcha.clear();
    } catch {
      // Ignore already-cleared widget
    }
    activeRecaptcha = null;
  }
}

export function formatFirebasePhoneError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const raw = err instanceof Error ? err.message : '';

  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Invalid phone number format. Include country code (e.g. +919876543210).';
    case 'auth/missing-phone-number':
      return 'Please enter a valid mobile number.';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return 'SMS OTP quota exceeded or too many attempts via Firebase. Check Firebase SMS quota or wait before retrying.';
    case 'auth/billing-not-enabled':
      return 'Firebase Phone SMS requires billing (Blaze plan) enabled for SMS delivery in your Firebase project, or configure TWILIO_* / MSG91_* in backend env.';
    case 'auth/invalid-verification-code':
      return 'Incorrect OTP code. Please check the SMS received on your phone.';
    case 'auth/code-expired':
      return 'This OTP code has expired. Please request a new SMS OTP.';
    case 'auth/operation-not-allowed':
      return 'Phone Authentication is not enabled in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/unauthorized-domain':
      return `Domain "${typeof window !== 'undefined' ? window.location.hostname : 'this host'}" is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
    case 'auth/app-not-authorized':
    case 'auth/invalid-app-credential':
    case 'auth/captcha-check-failed':
    case 'auth/missing-client-identifier':
      return 'Firebase reCAPTCHA / App verification failed. Verify Authorized Domains and API key restrictions in Firebase Console.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your internet connection.';
    default:
      return raw || 'Firebase phone authentication failed.';
  }
}

export async function sendFirebasePhoneOtp(
  phoneE164: string,
  recaptchaContainerId: string
): Promise<ConfirmationResult> {
  const clientAuth = getFirebaseClientAuth();
  if (!clientAuth) {
    throw new Error(formatMissingFirebaseConfigError());
  }

  resetFirebaseRecaptcha();
  const container = document.getElementById(recaptchaContainerId);
  if (!container) {
    throw new Error('Firebase reCAPTCHA container not found in DOM.');
  }
  // Always mount RecaptchaVerifier inside a fresh child node to avoid
  // "reCAPTCHA has already been rendered in this element" on resend/retry.
  container.innerHTML = '';
  const slot = document.createElement('div');
  slot.id = `tp-recaptcha-slot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  container.appendChild(slot);

  const verifier = new RecaptchaVerifier(clientAuth, slot, {
    size: 'invisible',
  });
  activeRecaptcha = verifier;

  try {
    return await signInWithPhoneNumber(clientAuth, phoneE164, verifier);
  } catch (err) {
    resetFirebaseRecaptcha();
    throw new Error(formatFirebasePhoneError(err));
  }
}

export async function confirmFirebasePhoneOtp(
  confirmationResult: ConfirmationResult,
  otpCode: string
): Promise<{ idToken: string; phoneNumber: string }> {
  const clientAuth = getFirebaseClientAuth();
  try {
    const credential = await confirmationResult.confirm(otpCode.trim());
    const idToken = await credential.user.getIdToken(true);
    const phoneNumber = credential.user.phoneNumber || '';
    if (clientAuth) {
      await signOut(clientAuth).catch(() => {});
    }
    resetFirebaseRecaptcha();
    return { idToken, phoneNumber };
  } catch (err) {
    throw new Error(formatFirebasePhoneError(err));
  }
}
