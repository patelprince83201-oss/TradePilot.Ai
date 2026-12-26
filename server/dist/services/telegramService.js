import { getLiveTelegramConfig } from '../config.js';
import { findInstrument } from '../providers/catalog.js';
import { logStructured } from './monitoring.js';
export const TELEGRAM_TEST_MESSAGE = [
    'TradePilot.AI',
    'Telegram Integration Successful!',
    'Your Telegram Price Alerts are connected successfully.',
].join('\n');
let telegramTestTransport = null;
let retryBaseDelayMs = 350;
export function setTelegramTestTransportForTests(transport) {
    telegramTestTransport = transport;
    retryBaseDelayMs = transport ? 0 : 350;
}
export function sanitizeTelegramError(raw, botToken) {
    let clean = raw || 'Telegram notification request failed.';
    if (botToken && botToken.length > 0) {
        clean = clean.split(botToken).join('[REDACTED]');
    }
    return clean.replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]').slice(0, 240);
}
export function isValidTelegramChatId(raw) {
    if (!raw)
        return false;
    return /^-?\d{5,20}$/.test(raw.trim());
}
export function getTelegramStatus() {
    const cfg = getLiveTelegramConfig();
    return {
        botConfigured: cfg.botConfigured,
        configured: cfg.configured,
        missing: cfg.missing,
    };
}
function isRetryableStatus(status) {
    return status === 429 || status >= 500;
}
async function waitMs(ms) {
    if (ms <= 0)
        return;
    await new Promise((resolve) => setTimeout(resolve, ms));
}
export async function sendTelegramMessage(text, options) {
    const cfg = getLiveTelegramConfig();
    const explicitChatId = options?.chatId?.trim() || '';
    const targetChatId = explicitChatId || (options?.allowGlobalAdminFallback ? cfg.chatId : '');
    if (!cfg.botToken || !targetChatId) {
        const missing = [];
        if (!cfg.botToken)
            missing.push('TELEGRAM_BOT_TOKEN');
        if (!targetChatId)
            missing.push('TELEGRAM_CHAT_ID');
        return {
            ok: false,
            status: 400,
            error: `Telegram notifications are not configured. Missing: ${missing.join(', ')}.`,
        };
    }
    const endpoint = `https://api.telegram.org/bot${cfg.botToken}/sendMessage`;
    const payload = JSON.stringify({
        chat_id: targetChatId,
        text,
        disable_web_page_preview: true,
    });
    const maxAttempts = 3;
    let lastStatus = 502;
    let lastDetail = 'Unable to reach Telegram Bot API.';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
            const data = (await response.json().catch(() => ({})));
            const httpStatus = 'status' in response && typeof response.status === 'number'
                ? response.status
                : data.ok
                    ? 200
                    : 502;
            if (httpStatus >= 200 && httpStatus < 300 && data.ok === true) {
                return {
                    ok: true,
                    status: httpStatus,
                    messageId: data.result?.message_id,
                };
            }
            lastStatus = httpStatus >= 400 ? httpStatus : 502;
            lastDetail = sanitizeTelegramError(data.description || `Telegram Bot API returned HTTP ${httpStatus}.`, cfg.botToken);
            if (!isRetryableStatus(lastStatus) || attempt === maxAttempts) {
                logStructured('warn', 'TELEGRAM_SEND_FAILED', {
                    status: lastStatus,
                    attempt,
                    detail: lastDetail,
                });
                return {
                    ok: false,
                    status: lastStatus,
                    error: lastDetail,
                };
            }
            const retryAfterSec = Number(data.parameters?.retry_after || 0);
            const delay = retryBaseDelayMs > 0
                ? retryAfterSec > 0
                    ? Math.min(3000, retryAfterSec * 1000)
                    : retryBaseDelayMs * Math.pow(2, attempt - 1)
                : 0;
            await waitMs(delay);
        }
        catch (err) {
            lastStatus = 502;
            lastDetail = sanitizeTelegramError(err instanceof Error ? err.message : 'Unable to reach Telegram Bot API.', cfg.botToken);
            if (attempt === maxAttempts) {
                logStructured('warn', 'TELEGRAM_REQUEST_ERROR', { attempt, detail: lastDetail });
                return {
                    ok: false,
                    status: 502,
                    error: `Failed to send Telegram message: ${lastDetail}`,
                };
            }
            await waitMs(retryBaseDelayMs > 0 ? retryBaseDelayMs * Math.pow(2, attempt - 1) : 0);
        }
    }
    return { ok: false, status: lastStatus, error: lastDetail };
}
export async function sendTelegramConnectionTest(options) {
    return sendTelegramMessage(TELEGRAM_TEST_MESSAGE, options);
}
function formatReadablePrice(price, currency, tickSize) {
    const prefix = currency === 'INR' ? '₹' : '$';
    const absP = Math.abs(price);
    let maxDecimals = absP < 0.0001
        ? 8
        : absP < 0.001
            ? 7
            : absP < 0.01
                ? 6
                : absP < 0.1
                    ? 5
                    : absP < 10
                        ? 4
                        : 2;
    if (tickSize && Number.isFinite(tickSize) && tickSize > 0 && tickSize < 1) {
        const tickDec = Math.max(1, Math.min(8, Math.ceil(-Math.log10(tickSize))));
        maxDecimals = Math.max(maxDecimals, tickDec);
    }
    const formattedNum = price.toLocaleString('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: Math.min(8, maxDecimals),
    });
    return `${prefix}${formattedNum}`;
}
export function formatTelegramPriceAlertMessage(evt) {
    const inst = findInstrument(evt.symbol);
    const shortTicker = inst?.baseAsset ||
        evt.symbol.replace(/\.(NSE|BSE)$/i, '').replace(/(USDT|USD)$/i, '') ||
        evt.symbol;
    const rawName = (evt.displayName || inst?.displayName || shortTicker)
        .replace(/\s*\(Delta\)\s*$/i, '')
        .split('/')[0]
        .trim();
    const assetHeadline = rawName && rawName.toUpperCase() !== shortTicker.toUpperCase()
        ? `${rawName} (${shortTicker})`
        : evt.symbol;
    const isAbove = evt.conditionType === 'PRICE_ABOVE'
        ? true
        : evt.conditionType === 'PRICE_BELOW'
            ? false
            : evt.threshold !== undefined
                ? evt.triggeredPrice >= evt.threshold
                : true;
    const directionLabel = isAbove ? 'Crossed Above' : 'Crossed Below';
    const currency = evt.currency || inst?.quoteCurrency || 'USD';
    const tickSize = inst?.tickSize;
    const targetFormatted = evt.threshold !== undefined
        ? formatReadablePrice(evt.threshold, currency, tickSize)
        : formatReadablePrice(evt.triggeredPrice, currency, tickSize);
    const currentFormatted = formatReadablePrice(evt.triggeredPrice, currency, tickSize);
    return [
        `🚨 ${shortTicker} Price Alert Triggered!`,
        '',
        `${assetHeadline} has crossed your alert price of ${targetFormatted}.`,
        '',
        `Current Price: ${currentFormatted}`,
        `Alert Direction: ${directionLabel}`,
        '',
        'Your price alert has been triggered successfully.',
        '',
        'TradePilot.AI',
    ].join('\n');
}
export async function sendPriceAlertToTelegram(evt, options) {
    return sendTelegramMessage(formatTelegramPriceAlertMessage(evt), options);
}
