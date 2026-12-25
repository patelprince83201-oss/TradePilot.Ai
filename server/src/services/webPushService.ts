import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db.js';
import { logStructured } from './monitoring.js';

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface BrowserPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushSendResult {
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

export interface WebPushTransportParams {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
  payloadJson: string;
}

type WebPushTestTransport = (params: WebPushTransportParams) => Promise<{ status: number; body?: string }>;
let webPushTestTransport: WebPushTestTransport | null = null;

export function setWebPushTestTransportForTests(transport: WebPushTestTransport | null): void {
  webPushTestTransport = transport;
}

function isValidBase64UrlKey(value: string, expectedBytes: number): boolean {
  if (!value) return false;
  try {
    const buf = Buffer.from(value, 'base64url');
    return buf.length === expectedBytes;
  } catch {
    return false;
  }
}

export function generateVapidKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string };
  const privJwk = privateKey.export({ format: 'jwk' }) as { d?: string };

  if (!pubJwk.x || !pubJwk.y || !privJwk.d) {
    throw new Error('Failed to export EC P-256 VAPID JWK components.');
  }

  const uncompressedPub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, 'base64url'),
    Buffer.from(pubJwk.y, 'base64url'),
  ]);

  return {
    publicKey: uncompressedPub.toString('base64url'),
    privateKey: privJwk.d,
  };
}

let cachedVapidKeys: VapidKeyPair | null = null;

export function resetVapidKeysCacheForTests(): void {
  cachedVapidKeys = null;
}

export function getOrCreateVapidKeys(): VapidKeyPair {
  if (cachedVapidKeys) return cachedVapidKeys;

  const envPub = config.notifications.vapidPublicKey;
  const envPriv = config.notifications.vapidPrivateKey;
  const subject = config.notifications.vapidSubject || 'mailto:alerts@tradepilot.local';

  if (isValidBase64UrlKey(envPub, 65) && isValidBase64UrlKey(envPriv, 32)) {
    cachedVapidKeys = { publicKey: envPub, privateKey: envPriv, subject };
    return cachedVapidKeys;
  }

  // Fallback: load or persist generated VAPID keys inside app_kv_settings so Web Push works out of the box
  try {
    const pubRow = db
      .prepare("SELECT value FROM app_kv_settings WHERE key = 'vapid_public_key'")
      .get() as { value?: string } | undefined;
    const privRow = db
      .prepare("SELECT value FROM app_kv_settings WHERE key = 'vapid_private_key'")
      .get() as { value?: string } | undefined;

    if (
      pubRow?.value &&
      privRow?.value &&
      isValidBase64UrlKey(pubRow.value, 65) &&
      isValidBase64UrlKey(privRow.value, 32)
    ) {
      cachedVapidKeys = {
        publicKey: pubRow.value,
        privateKey: privRow.value,
        subject,
      };
      return cachedVapidKeys;
    }

    const generated = generateVapidKeyPair();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO app_kv_settings (key, value, updated_at) VALUES ('vapid_public_key', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(generated.publicKey, now);
    db.prepare(
      `INSERT INTO app_kv_settings (key, value, updated_at) VALUES ('vapid_private_key', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(generated.privateKey, now);

    logStructured('info', 'VAPID_KEYS_GENERATED_BACKEND', {
      source: 'db_persistent',
      publicKeyLength: generated.publicKey.length,
    });

    cachedVapidKeys = { ...generated, subject };
    return cachedVapidKeys;
  } catch {
    const generated = generateVapidKeyPair();
    cachedVapidKeys = { ...generated, subject };
    return cachedVapidKeys;
  }
}

function createVapidAuthHeader(endpoint: string, vapid: VapidKeyPair): string {
  const origin = new URL(endpoint).origin;
  const pubBuf = Buffer.from(vapid.publicKey, 'base64url');
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error('Invalid VAPID public key.');
  }

  const privateKeyObj = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pubBuf.subarray(1, 33).toString('base64url'),
      y: pubBuf.subarray(33, 65).toString('base64url'),
      d: vapid.privateKey,
    },
    format: 'jwk',
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8').toString(
    'base64url'
  );
  const payloadB64 = Buffer.from(
    JSON.stringify({
      aud: origin,
      exp: nowSec + 12 * 3600,
      sub: vapid.subject,
    }),
    'utf8'
  ).toString('base64url');

  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKeyObj,
    dsaEncoding: 'ieee-p1363',
  });
  const jwt = `${signingInput}.${sig.toString('base64url')}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/**
 * Encrypt a Web Push payload per RFC 8291 (aes128gcm content coding).
 */
export function encryptWebPushPayload(
  subscription: Pick<BrowserPushSubscription, 'p256dh' | 'auth'>,
  plaintextPayload: string | Buffer
): Buffer {
  const uaPublic = Buffer.from(subscription.p256dh, 'base64url');
  const authSecret = Buffer.from(subscription.auth, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret.');
  }

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16)
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12)
  );

  const payloadBuf =
    typeof plaintextPayload === 'string' ? Buffer.from(plaintextPayload, 'utf8') : plaintextPayload;
  const padded = Buffer.concat([payloadBuf, Buffer.from([0x02])]);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);

  return Buffer.concat([salt, rsBuf, Buffer.from([asPublic.length]), asPublic, encrypted]);
}

export async function sendWebPushNotification(
  subscription: BrowserPushSubscription,
  payload: Record<string, unknown>
): Promise<WebPushSendResult> {
  const payloadJson = JSON.stringify(payload);
  const vapid = getOrCreateVapidKeys();
  const encryptedBody = encryptWebPushPayload(subscription, payloadJson);
  const authorization = createVapidAuthHeader(subscription.endpoint, vapid);

  const headers: Record<string, string> = {
    Authorization: authorization,
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(encryptedBody.length),
    TTL: '86400',
    Urgency: 'high',
  };

  if (webPushTestTransport) {
    try {
      const resp = await webPushTestTransport({
        endpoint: subscription.endpoint,
        headers,
        body: encryptedBody,
        payloadJson,
      });
      const gone = resp.status === 404 || resp.status === 410;
      const ok = resp.status >= 200 && resp.status < 300;
      return {
        ok,
        status: resp.status,
        gone,
        error: ok ? undefined : resp.body || `Push endpoint returned HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        gone: false,
        error: err instanceof Error ? err.message : 'Test push transport failed',
      };
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(subscription.endpoint, {
      method: 'POST',
      headers,
      body: new Uint8Array(encryptedBody),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    const gone = resp.status === 404 || resp.status === 410;
    const ok = resp.status >= 200 && resp.status < 300;
    let error: string | undefined;
    if (!ok) {
      const text = await resp.text().catch(() => '');
      error = text.trim() || `Push service rejected delivery (${resp.status})`;
    }
    return { ok, status: resp.status, gone, error };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      gone: false,
      error: err instanceof Error ? err.message : 'Push network request failed',
    };
  }
}
