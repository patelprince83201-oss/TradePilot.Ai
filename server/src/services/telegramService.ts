import { getLiveTelegramConfig } from '../config.js';
import type { TriggeredAlertEvent } from './alertEngine.js';
import { logStructured } from './monitoring.js';

export const TELEGRAM_TEST_MESSAGE = [
  'TradePilot.AI',
  'Telegram Integration Successful!',
  'Your Telegram Price Alerts are connected successfully.',
].join('\n');

export interface TelegramSendResult {
  ok: boolean;
  status: number;
  messageId?: number;
  error?: string;
}

type TelegramTestTransport = (params: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}) => Promise<{ status: number; json: () => Promise<unknown> }>;

let telegramTestTransport: TelegramTestTransport | null = null;

export function setTelegramTestTransportForTests(
  transport: TelegramTestTransport | null
): void {
  telegramTestTransport = transport;
}

export function sanitizeTelegramError(raw: string, botToken?: string): string {
  let clean = raw || 'Telegram notification request failed.';
  if (botToken && botToken.length > 0) {
    clean = clean.split(botToken).join('[REDACTED]');
  }
  return clean.replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]').slice(0, 240);
}

export function getTelegramStatus(): {
  configured: boolean;
  missing: string[];
} {
  const cfg = getLiveTelegramConfig();
  return {
    configured: cfg.configured,
    missing: cfg.missing,
  };
}

export async function sendTelegramMessage(
  text: string,
  options?: { chatId?: string }
): Promise<TelegramSendResult> {
  const cfg = getLiveTelegramConfig();
  const targetChatId = (options?.chatId ?? cfg.chatId).trim();

  if (!cfg.botToken || !targetChatId) {
    const missing = [...cfg.missing];
    if (!targetChatId && !missing.includes('TELEGRAM_CHAT_ID')) {
      missing.push('TELEGRAM_CHAT_ID');
    }
    return {
      ok: false,
      status: 400,
      error: `Telegram notifications are not configured on the server. Missing environment variable(s): ${missing.join(', ')}.`,
    };
  }

  const endpoint = `https://api.telegram.org/bot${cfg.botToken}/sendMessage`;
  const payload = JSON.stringify({
    chat_id: targetChatId,
    text,
    disable_web_page_preview: true,
  });

  try {
    const response = telegramTestTransport
      ? await telegramTestTransport({
          url: endpoint,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        })
      : await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal: AbortSignal.timeout(10000),
        });

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { message_id?: number };
      description?: string;
    };

    const httpStatus = 'status' in response && typeof response.status === 'number'
      ? response.status
      : data.ok
        ? 200
        : 502;

    if ((httpStatus >= 200 && httpStatus < 300) && data.ok === true) {
      return {
        ok: true,
        status: httpStatus,
        messageId: data.result?.message_id,
      };
    }

    const detail = sanitizeTelegramError(
      data.description || `Telegram Bot API returned HTTP ${httpStatus}.`,
      cfg.botToken
    );
    logStructured('warn', 'TELEGRAM_SEND_FAILED', { status: httpStatus, detail });
    return {
      ok: false,
      status: httpStatus >= 400 ? httpStatus : 502,
      error: detail,
    };
  } catch (err) {
    const detail = sanitizeTelegramError(
      err instanceof Error ? err.message : 'Unable to reach Telegram Bot API.',
      cfg.botToken
    );
    logStructured('warn', 'TELEGRAM_REQUEST_ERROR', { detail });
    return {
      ok: false,
      status: 502,
      error: `Failed to send Telegram message: ${detail}`,
    };
  }
}

export async function sendTelegramConnectionTest(): Promise<TelegramSendResult> {
  return sendTelegramMessage(TELEGRAM_TEST_MESSAGE);
}

export function formatTelegramPriceAlertMessage(evt: TriggeredAlertEvent): string {
  const assetLabel = evt.displayName ? `${evt.displayName} (${evt.symbol})` : evt.symbol;
  const conditionText =
    evt.conditionType === 'PRICE_ABOVE'
      ? 'Crossed Above Target'
      : evt.conditionType === 'PRICE_BELOW'
        ? 'Dropped Below Target'
        : evt.conditionType === 'PRICE_CROSS'
          ? evt.threshold !== undefined && evt.triggeredPrice >= evt.threshold
            ? 'Crossed Above Target'
            : 'Dropped Below Target'
          : 'Price Alert Triggered';

  const currency = evt.currency || 'USD';
  const targetStr = evt.threshold !== undefined ? `${evt.threshold} ${currency}` : 'Configured target';
  const currentStr = `${evt.triggeredPrice} ${currency}`;
  const triggerTime = new Date(evt.createdAt).toUTCString();

  return [
    'TradePilot.AI Price Alert',
    `Asset: ${assetLabel}`,
    `Condition: ${conditionText}`,
    `Target: ${targetStr}`,
    `Triggered Price: ${currentStr}`,
    `Time: ${triggerTime}`,
    evt.note ? `Note: ${evt.note}` : '',
    evt.message,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function sendPriceAlertToTelegram(
  evt: TriggeredAlertEvent
): Promise<TelegramSendResult> {
  return sendTelegramMessage(formatTelegramPriceAlertMessage(evt));
}
