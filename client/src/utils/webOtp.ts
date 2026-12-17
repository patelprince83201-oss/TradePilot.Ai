export type WebOtpResult =
  | { status: 'received'; code: string }
  | { status: 'aborted' }
  | { status: 'unsupported' }
  | { status: 'unavailable'; reason: string };

/** Extracts a 6-digit OTP from raw SMS text, pasted strings, or WebOTP credentials. */
export function extractSixDigitOtp(raw: string): string {
  const clean = String(raw || '').trim();
  const sixDigitMatch = /\b(\d{6})\b/.exec(clean);
  if (sixDigitMatch) {
    return sixDigitMatch[1];
  }
  return clean.replace(/\D/g, '').slice(0, 6);
}

/** Returns true when the browser exposes the W3C WebOTP OTPCredential API. */
export function isWebOtpSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'OTPCredential' in window &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials && typeof navigator.credentials.get === 'function')
  );
}

/**
 * Starts the browser WebOTP listener before requesting an SMS OTP.
 * Never throws; falls back cleanly so manual OTP entry always remains available.
 */
export async function listenForWebOtp(options: { signal: AbortSignal }): Promise<WebOtpResult> {
  if (!isWebOtpSupported()) {
    return { status: 'unsupported' };
  }
  try {
    const credential = (await navigator.credentials.get({
      otp: { transport: ['sms'] },
      signal: options.signal,
    } as unknown as CredentialRequestOptions)) as ({ code?: string } | null);

    if (options.signal.aborted) {
      return { status: 'aborted' };
    }
    const code = extractSixDigitOtp(credential?.code || '');
    if (!code) {
      return { status: 'unavailable', reason: 'Empty WebOTP credential received.' };
    }
    return { status: 'received', code };
  } catch (err) {
    if (options.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      return { status: 'aborted' };
    }
    return {
      status: 'unavailable',
      reason: err instanceof Error ? err.message : 'WebOTP unavailable on this browser.',
    };
  }
}
