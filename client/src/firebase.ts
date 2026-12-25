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

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
};

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId &&
      !firebaseConfig.apiKey.includes('your-firebase-') &&
      !firebaseConfig.projectId.includes('your-firebase-')
  );
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let activeRecaptcha: RecaptchaVerifier | null = null;

export function getFirebaseClientAuth(): Auth | null {
  if (!isFirebaseClientConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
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
      return 'Too many SMS OTP attempts via Firebase. Please wait before trying again.';
    case 'auth/invalid-verification-code':
      return 'Incorrect OTP code. Please check the SMS received on your phone.';
    case 'auth/code-expired':
      return 'This OTP code has expired. Please request a new SMS OTP.';
    case 'auth/operation-not-allowed':
      return 'Phone Authentication is not enabled in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This website domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Please reload and try again.';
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
    throw new Error(
      'Firebase Phone SDK is not configured. Set VITE_FIREBASE_* variables in client/.env.'
    );
  }

  resetFirebaseRecaptcha();
  const container = document.getElementById(recaptchaContainerId);
  if (!container) {
    throw new Error('Firebase reCAPTCHA container not found in DOM.');
  }
  container.innerHTML = '';

  const verifier = new RecaptchaVerifier(clientAuth, recaptchaContainerId, {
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
