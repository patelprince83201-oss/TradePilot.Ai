import { useEffect, useRef } from 'react';
import { extractSixDigitOtp } from '../utils/webOtp';

interface OtpPinInputsProps {
  value: string;
  onChange: (nextOtp: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  idPrefix?: string;
  onComplete?: (fullOtp: string) => void;
}

const SLOT_COUNT = 6;

export function OtpPinInputs({
  value,
  onChange,
  disabled = false,
  autoFocus = true,
  idPrefix = 'otp-digit',
  onComplete,
}: OtpPinInputsProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: SLOT_COUNT }, (_, idx) => value[idx] ?? '');

  useEffect(() => {
    if (autoFocus && !disabled) {
      const targetIdx = Math.min(SLOT_COUNT - 1, value.length);
      inputRefs.current[targetIdx]?.focus();
    }
  }, [autoFocus, disabled]);

  function commitDigits(nextArr: string[], focusIndex?: number) {
    const merged = nextArr.join('').replace(/\D/g, '').slice(0, SLOT_COUNT);
    onChange(merged);
    if (merged.length === SLOT_COUNT && onComplete) {
      onComplete(merged);
      return;
    }
    if (typeof focusIndex === 'number') {
      const clamped = Math.max(0, Math.min(SLOT_COUNT - 1, focusIndex));
      window.requestAnimationFrame(() => {
        inputRefs.current[clamped]?.focus();
      });
    }
  }

  function handleSlotChange(idx: number, raw: string) {
    const onlyDigits = raw.replace(/\D/g, '');
    if (onlyDigits.length > 1) {
      // Browser OS autofill (autocomplete="one-time-code") or multi-digit paste
      const code = extractSixDigitOtp(raw);
      const next = Array.from({ length: SLOT_COUNT }, (_, i) => code[i] ?? '');
      commitDigits(next, Math.min(SLOT_COUNT - 1, code.length));
      return;
    }

    const next = [...digits];
    if (!onlyDigits) {
      next[idx] = '';
      commitDigits(next);
      return;
    }

    next[idx] = onlyDigits[onlyDigits.length - 1];
    const nextFocus = idx < SLOT_COUNT - 1 ? idx + 1 : undefined;
    commitDigits(next, nextFocus);
  }

  function handleKeyDown(idx: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[idx]) {
        next[idx] = '';
        commitDigits(next, idx);
      } else if (idx > 0) {
        next[idx - 1] = '';
        commitDigits(next, idx - 1);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      inputRefs.current[idx - 1]?.focus();
      return;
    }
    if (e.key === 'ArrowRight' && idx < SLOT_COUNT - 1) {
      e.preventDefault();
      inputRefs.current[idx + 1]?.focus();
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    const code = extractSixDigitOtp(text);
    if (!code) return;
    e.preventDefault();
    const next = Array.from({ length: SLOT_COUNT }, (_, i) => code[i] ?? '');
    commitDigits(next, Math.min(SLOT_COUNT - 1, Math.max(0, code.length - 1)));
  }

  return (
    <div className="grid grid-cols-6 gap-1.5 sm:gap-2" role="group" aria-label="6-digit OTP input">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputRefs.current[idx] = el;
          }}
          id={`${idPrefix}-${idx}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          maxLength={idx === 0 ? SLOT_COUNT : 1}
          disabled={disabled}
          value={digit}
          onChange={(e) => handleSlotChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          aria-label={`OTP digit ${idx + 1}`}
          className="w-full h-11 sm:h-12 rounded-lg tp-inset border tp-border focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25 text-base sm:text-lg tp-text font-mono font-semibold text-center disabled:opacity-50"
        />
      ))}
    </div>
  );
}
