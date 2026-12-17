import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractSixDigitOtp } from './webOtp.js';

describe('WebOTP & SMS Autofill Code Extraction', () => {
  it('extracts clean 6-digit OTP codes from standard WebOTP credential strings and domain-bound SMS messages', () => {
    assert.equal(extractSixDigitOtp('492018'), '492018');
    assert.equal(
      extractSixDigitOtp('Your TradePilot OTP is 492018. Valid for 5 minutes.\n@tradepilot.in #492018'),
      '492018'
    );
    assert.equal(extractSixDigitOtp('  12 34 56  '), '123456');
    assert.equal(extractSixDigitOtp('987654321'), '987654');
    assert.equal(extractSixDigitOtp('no-digits-here'), '');
  });
});
