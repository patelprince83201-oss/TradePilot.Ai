import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyRuntimeFirebaseConfig,
  formatMissingFirebaseConfigError,
  getFirebaseClientAuth,
  getMissingFirebaseClientKeys,
  isFirebaseClientConfigured,
} from './firebase.js';

describe('Firebase Web SDK Client Configuration & Runtime Hydration', () => {
  it('reports exact missing VITE_FIREBASE_* keys when unconfigured and hydrates cleanly from runtime config', () => {
    // Under Node test environment (without Vite client/.env injection), client runtimeConfig starts empty
    assert.equal(isFirebaseClientConfigured(), false);
    assert.deepEqual(getMissingFirebaseClientKeys(), [
      'VITE_FIREBASE_API_KEY',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_APP_ID',
    ]);
    const diag = formatMissingFirebaseConfigError();
    assert.match(diag, /VITE_FIREBASE_API_KEY/);
    assert.match(diag, /Vercel Environment Variables/);

    // Placeholder config must be ignored
    applyRuntimeFirebaseConfig({
      apiKey: 'your-firebase-web-api-key',
      authDomain: 'your-firebase-project-id.firebaseapp.com',
      projectId: 'your-firebase-project-id',
      appId: '1:000000000000:web:abcdef',
    });
    assert.equal(isFirebaseClientConfigured(), false);

    // Valid runtime config from backend /capabilities or /send-otp must hydrate cleanly
    applyRuntimeFirebaseConfig({
      apiKey: 'AIzaSyTestRuntimeFixtureKeyOnly00000',
      authDomain: 'tradepilot-test.firebaseapp.com',
      projectId: 'tradepilot-test',
      storageBucket: 'tradepilot-test.firebasestorage.app',
      messagingSenderId: '123456789012',
      appId: '1:123456789012:web:testfixture01',
    });
    assert.equal(isFirebaseClientConfigured(), true);
    assert.deepEqual(getMissingFirebaseClientKeys(), []);
    const clientAuth = getFirebaseClientAuth();
    assert.ok(clientAuth, 'Firebase client Auth must initialize once hydrated');
  });
});
