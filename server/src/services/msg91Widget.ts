import { config } from '../config.js';

const MSG91_WIDGET_SEND_URL = 'https://api.msg91.com/api/v5/widget/sendOtp';
const MSG91_WIDGET_RETRY_URL = 'https://api.msg91.com/api/v5/widget/retryOtp';
const MSG91_WIDGET_VERIFY_URL = 'https://api.msg91.com/api/v5/widget/verifyOtp';
const MSG91_WIDGET_VERIFY_TOKEN_URL = 'https://control.msg91.com/api/v5/widget/verifyAccessToken';

// MSG91 retryChannel numeric code `3` targets the Email channel
const MSG91_EMAIL_CHANNEL_CODE = 3;

export interface Msg91WidgetTestTransport {
  sendOtp?: (params: { widgetId: string; identifier: string; headers: Record<string, string>; body: Record<string, unknown> }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  retryOtp?: (params: { widgetId: string; reqId: string; retryChannel: number; headers: Record<string, string>; body: Record<string, unknown> }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  verifyOtp?: (params: { widgetId: string; reqId: string; otp: string; headers: Record<string, string>; body: Record<string, unknown> }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  verifyAccessToken?: (params: { accessToken: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
}

let testTransport: Msg91WidgetTestTransport | null = null;

export function setMsg91WidgetTransportForTests(transport: Msg91WidgetTestTransport | null): void {
  testTransport = transport;
}

export function isMsg91EmailWidgetConfigured(): boolean {
  const { msg91WidgetId, msg91AuthKey, msg91TokenAuth } = config.authDelivery;
  return Boolean(msg91WidgetId && (msg91AuthKey || msg91TokenAuth));
}

function getMsg91Creds() {
  const { msg91WidgetId, msg91AuthKey, msg91TokenAuth } = config.authDelivery;
  if (!testTransport && (!msg91WidgetId || (!msg91AuthKey && !msg91TokenAuth))) {
    throw new Error(
      'MSG91 Email OTP Widget is not configured on the backend. Set MSG91_AUTH_KEY, MSG91_WIDGET_ID, and MSG91_TOKEN_AUTH in .env.'
    );
  }
  const widgetId = msg91WidgetId || 'test_widget_id';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(msg91AuthKey ? { authkey: msg91AuthKey } : {}),
  };
  return { widgetId, msg91AuthKey, msg91TokenAuth, headers };
}

function assertMsg91Success(
  httpOk: boolean,
  httpStatus: number,
  payload: Record<string, unknown> | null,
  action: string
): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') {
    throw new Error(`MSG91 ${action} returned an invalid response (HTTP ${httpStatus}).`);
  }
  const typeVal = typeof payload.type === 'string' ? payload.type.trim().toLowerCase() : '';
  // Never assume HTTP 200 alone equals success — validate MSG91's actual response type/status
  if (!httpOk || typeVal !== 'success') {
    const errMsg =
      (typeof payload.message === 'string' && payload.message.trim()) ||
      (typeof payload.error === 'string' && payload.error.trim()) ||
      `MSG91 ${action} failed (type=${typeVal || 'unknown'}, status=${httpStatus}).`;
    throw new Error(errMsg);
  }
  return payload;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: res.ok, status: res.status, body: json };
}

/**
 * Triggers real email OTP delivery via official MSG91 OTP Widget sendOtp endpoint
 * and returns the bound `reqId` required for retry and verification calls.
 */
export async function sendMsg91EmailOtp(email: string): Promise<{ reqId: string }> {
  const { widgetId, msg91TokenAuth, headers } = getMsg91Creds();
  const body: Record<string, unknown> = {
    widgetId,
    identifier: email.trim().toLowerCase(),
    ...(msg91TokenAuth ? { tokenAuth: msg91TokenAuth } : {}),
  };

  const resp = testTransport?.sendOtp
    ? await testTransport.sendOtp({ widgetId, identifier: email, headers, body })
    : await postJson(MSG91_WIDGET_SEND_URL, headers, body);

  const okPayload = assertMsg91Success(resp.ok, resp.status, resp.body, 'sendOtp');
  const nestedData = okPayload.data as Record<string, unknown> | undefined;
  const reqId =
    (typeof okPayload.reqId === 'string' && okPayload.reqId.trim()) ||
    (nestedData && typeof nestedData.reqId === 'string' && nestedData.reqId.trim()) ||
    (typeof okPayload.message === 'string' && okPayload.message.trim()) ||
    '';

  if (!reqId) {
    throw new Error('MSG91 sendOtp succeeded without returning a request ID (reqId).');
  }
  return { reqId };
}

/**
 * Resends the email OTP via official MSG91 OTP Widget retryOtp endpoint (email channel = 3).
 */
export async function retryMsg91EmailOtp(reqId: string): Promise<{ reqId: string }> {
  const { widgetId, msg91TokenAuth, headers } = getMsg91Creds();
  const body: Record<string, unknown> = {
    widgetId,
    reqId,
    retryChannel: MSG91_EMAIL_CHANNEL_CODE,
    ...(msg91TokenAuth ? { tokenAuth: msg91TokenAuth } : {}),
  };

  const resp = testTransport?.retryOtp
    ? await testTransport.retryOtp({
        widgetId,
        reqId,
        retryChannel: MSG91_EMAIL_CHANNEL_CODE,
        headers,
        body,
      })
    : await postJson(MSG91_WIDGET_RETRY_URL, headers, body);

  const okPayload = assertMsg91Success(resp.ok, resp.status, resp.body, 'retryOtp');
  const nextReqId =
    (typeof okPayload.reqId === 'string' && okPayload.reqId.trim()) || reqId;
  return { reqId: nextReqId };
}

/**
 * Verifies the user-submitted email OTP against the MSG91 request ID (`reqId`).
 * Checks actual MSG91 response `type === 'success'` and, when authkey + JWT token
 * are returned, validates the verification access token as well.
 */
export async function verifyMsg91EmailOtp(reqId: string, otp: string): Promise<{ verified: true }> {
  const { widgetId, msg91AuthKey, msg91TokenAuth, headers } = getMsg91Creds();
  const body: Record<string, unknown> = {
    widgetId,
    reqId,
    otp: otp.trim(),
    ...(msg91TokenAuth ? { tokenAuth: msg91TokenAuth } : {}),
  };

  const resp = testTransport?.verifyOtp
    ? await testTransport.verifyOtp({ widgetId, reqId, otp: otp.trim(), headers, body })
    : await postJson(MSG91_WIDGET_VERIFY_URL, headers, body);

  const okPayload = assertMsg91Success(resp.ok, resp.status, resp.body, 'verifyOtp');

  // If MSG91 returns a JWT access token in `message` and authkey is configured, double-check verifyAccessToken
  const possibleJwt = typeof okPayload.message === 'string' ? okPayload.message.trim() : '';
  const looksLikeJwt = /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(possibleJwt);
  if (looksLikeJwt && msg91AuthKey) {
    const tokenHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      authkey: msg91AuthKey,
    };
    const tokResp = testTransport?.verifyAccessToken
      ? await testTransport.verifyAccessToken({ accessToken: possibleJwt, headers: tokenHeaders })
      : await postJson(MSG91_WIDGET_VERIFY_TOKEN_URL, tokenHeaders, {
          authkey: msg91AuthKey,
          'access-token': possibleJwt,
        });
    assertMsg91Success(tokResp.ok, tokResp.status, tokResp.body, 'verifyAccessToken');
  }

  return { verified: true };
}

export function hasMsg91WidgetTransportForTests(): boolean {
  return Boolean(testTransport);
}
