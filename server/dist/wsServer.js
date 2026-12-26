import { WebSocketServer, WebSocket } from 'ws';
import { isOriginAllowed } from './config.js';
import { findInstrument, findInstrumentByDeltaSymbol, MARKET_CATALOG } from './providers/catalog.js';
import { fetchCryptoQuotesBatch } from './providers/cryptoProvider.js';
import { DELTA_WS_URL, reconcileDeltaRecentTail, upsertLiveDeltaCandle, validateAndSanitizeBars, } from './providers/deltaProvider.js';
import { ALL_TIMEFRAMES, getMarketSessionInfo } from './providers/types.js';
import { evaluateAlertsForLivePrice, evaluateAlertsForQuotes, } from './services/alertEngine.js';
import { setRealtimeNotificationDispatcher } from './services/notificationService.js';
import { verifySessionToken } from './security.js';
import { logStructured } from './services/monitoring.js';
function safeWsSend(ws, data) {
    if (ws.readyState !== WebSocket.OPEN)
        return;
    try {
        ws.send(data);
    }
    catch {
        // Socket closed mid-write; cleanup runs on close/error
    }
}
export function attachWebSocketServer(server) {
    const wss = new WebSocketServer({
        server,
        path: '/ws',
        verifyClient: (info, cb) => {
            const allowed = isOriginAllowed(info.origin, info.req.headers.host);
            if (!allowed) {
                logStructured('warn', 'WS_ORIGIN_REJECTED', {
                    origin: info.origin || null,
                    host: info.req.headers.host || null,
                });
            }
            cb(allowed, allowed ? undefined : 403, allowed ? undefined : 'Forbidden origin');
        },
    });
    const clients = new Set();
    const deltaBySymbol = new Map(MARKET_CATALOG.filter((m) => m.market === 'CRYPTO' && m.deltaSymbol).map((m) => [
        m.deltaSymbol,
        m,
    ]));
    let deltaWs = null;
    let deltaReconnectTimer = null;
    let deltaIdleCloseTimer = null;
    let deltaPingTimer = null;
    let deltaReconnectAttempt = 0;
    let lastDeltaMessageAt = 0;
    let closingServer = false;
    let activeChannels = new Set(); // "<resolution>|<deltaSymbol>"
    const lastDbFlushByKey = new Map();
    let marketStreamStatus = 'CONNECTING';
    let marketStatusReason = 'Connecting to Delta Exchange market feed...';
    function broadcastMarketStatus(nextStatus, reason) {
        if (marketStreamStatus === nextStatus && marketStatusReason === reason)
            return;
        marketStreamStatus = nextStatus;
        marketStatusReason = reason;
        const payload = JSON.stringify({
            type: 'MARKET_STATUS',
            status: nextStatus,
            provider: 'DELTA_EXCHANGE',
            reason,
            timestamp: new Date().toISOString(),
        });
        for (const c of clients) {
            safeWsSend(c.ws, payload);
        }
    }
    wss.on('error', (err) => {
        logStructured('warn', 'WS_SERVER_ERROR', { message: err.message });
    });
    setRealtimeNotificationDispatcher((userId, payload) => {
        const serialized = JSON.stringify(payload);
        for (const c of clients) {
            if (c.ws.readyState === WebSocket.OPEN && c.userId === userId) {
                safeWsSend(c.ws, serialized);
            }
        }
    });
    function broadcastTriggeredAlerts(triggered) {
        if (triggered.length === 0)
            return;
        for (const evt of triggered) {
            const alertMsg = JSON.stringify({
                type: 'ALERT_TRIGGERED',
                event: evt,
            });
            for (const client of clients) {
                if (client.ws.readyState === WebSocket.OPEN && client.userId === evt.userId) {
                    safeWsSend(client.ws, alertMsg);
                }
            }
        }
    }
    function getNeededDeltaChannels() {
        const channels = new Set();
        const subscriptions = [];
        const seenSub = new Set();
        for (const c of clients) {
            if (c.ws.readyState !== WebSocket.OPEN || !c.subSymbol || !c.subTimeframe)
                continue;
            const inst = findInstrument(c.subSymbol);
            if (!inst?.deltaSymbol)
                continue;
            const upstreamRes = c.subTimeframe;
            channels.add(`${upstreamRes}|${inst.deltaSymbol}`);
            const subKey = `${inst.symbol}|${c.subTimeframe}`;
            if (!seenSub.has(subKey)) {
                seenSub.add(subKey);
                subscriptions.push({ symbol: inst.symbol, tf: c.subTimeframe });
            }
        }
        return { channels, subscriptions };
    }
    function sendChannelOp(op, channelKeys) {
        if (!deltaWs || deltaWs.readyState !== WebSocket.OPEN || channelKeys.length === 0)
            return;
        const byRes = new Map();
        for (const key of channelKeys) {
            const [res, sym] = key.split('|');
            let list = byRes.get(res);
            if (!list) {
                list = [];
                byRes.set(res, list);
            }
            list.push(sym);
        }
        const channels = Array.from(byRes.entries()).map(([res, symbols]) => ({
            name: `candlestick_${res}`,
            symbols,
        }));
        deltaWs.send(JSON.stringify({ type: op, payload: { channels } }));
    }
    function ensureDeltaConnection() {
        if (closingServer)
            return;
        const { channels } = getNeededDeltaChannels();
        if (channels.size === 0) {
            if (deltaWs && !deltaIdleCloseTimer) {
                // Brief grace period avoids Delta WS thrashing during page reloads or tab switches
                deltaIdleCloseTimer = setTimeout(() => {
                    deltaIdleCloseTimer = null;
                    if (!closingServer && getNeededDeltaChannels().channels.size === 0 && deltaWs) {
                        logStructured('info', 'DELTA_WS_IDLE_CLOSE', {});
                        deltaWs.close(1000, 'No active subscribers');
                        deltaWs = null;
                        activeChannels.clear();
                    }
                }, 3000);
            }
            return;
        }
        if (deltaIdleCloseTimer) {
            clearTimeout(deltaIdleCloseTimer);
            deltaIdleCloseTimer = null;
        }
        if (deltaWs && deltaWs.readyState === WebSocket.OPEN) {
            const toAdd = Array.from(channels).filter((k) => !activeChannels.has(k));
            const toRemove = Array.from(activeChannels).filter((k) => !channels.has(k));
            sendChannelOp('unsubscribe', toRemove);
            sendChannelOp('subscribe', toAdd);
            activeChannels = channels;
            return;
        }
        if (deltaWs && (deltaWs.readyState === WebSocket.CONNECTING || deltaWs.readyState === WebSocket.CLOSING)) {
            return;
        }
        if (deltaReconnectTimer) {
            clearTimeout(deltaReconnectTimer);
            deltaReconnectTimer = null;
        }
        logStructured('info', 'DELTA_WS_CONNECTING', { url: DELTA_WS_URL });
        broadcastMarketStatus('CONNECTING', 'Connecting to Delta Exchange stream...');
        const upstream = new WebSocket(DELTA_WS_URL, { family: 4, handshakeTimeout: 10000 });
        deltaWs = upstream;
        upstream.on('open', () => {
            const wasReconnect = deltaReconnectAttempt > 0;
            deltaReconnectAttempt = 0;
            lastDeltaMessageAt = Date.now();
            const needed = getNeededDeltaChannels();
            activeChannels = needed.channels;
            logStructured('info', 'DELTA_WS_OPEN', {
                channels: Array.from(activeChannels),
                wasReconnect,
            });
            broadcastMarketStatus('LIVE', null);
            // Request Delta Exchange server heartbeats + send periodic pings
            upstream.send(JSON.stringify({ type: 'enable_heartbeat' }));
            sendChannelOp('subscribe', Array.from(activeChannels));
            if (deltaPingTimer)
                clearInterval(deltaPingTimer);
            deltaPingTimer = setInterval(() => {
                if (upstream.readyState !== WebSocket.OPEN)
                    return;
                if (Date.now() - lastDeltaMessageAt > 65000) {
                    logStructured('warn', 'DELTA_WS_STALE_TERMINATE', {});
                    upstream.terminate();
                    return;
                }
                upstream.send(JSON.stringify({ type: 'ping' }));
            }, 20000);
            // Reconcile missed candles via REST on reconnect without breaking client state
            if (wasReconnect) {
                for (const sub of needed.subscriptions) {
                    const inst = findInstrument(sub.symbol);
                    if (!inst)
                        continue;
                    reconcileDeltaRecentTail(inst, sub.tf)
                        .then((recentBars) => {
                        const notify = JSON.stringify({
                            type: 'WS_RECONCILED',
                            symbol: sub.symbol,
                            timeframe: sub.tf,
                            bars: recentBars.slice(-5),
                            lastUpdated: new Date().toISOString(),
                        });
                        for (const c of clients) {
                            if (c.ws.readyState === WebSocket.OPEN &&
                                c.subSymbol === sub.symbol &&
                                c.subTimeframe === sub.tf) {
                                c.ws.send(notify);
                            }
                        }
                    })
                        .catch(() => { });
                }
            }
        });
        upstream.on('message', (raw) => {
            lastDeltaMessageAt = Date.now();
            try {
                const msg = JSON.parse(raw.toString());
                if (msg.type === 'error' || msg.error) {
                    const reason = typeof msg.error === 'string'
                        ? msg.error
                        : msg.error?.message || msg.message || 'Delta Exchange subscription error.';
                    logStructured('warn', 'DELTA_WS_UPSTREAM_ERROR', { reason });
                    broadcastMarketStatus('UNAVAILABLE', reason);
                    return;
                }
                if (msg.type === 'subscriptions') {
                    broadcastMarketStatus('LIVE', null);
                    return;
                }
                if (!msg.type || !msg.type.startsWith('candlestick_') || !msg.symbol || !msg.candle_start_time) {
                    return;
                }
                broadcastMarketStatus('LIVE', null);
                const inst = deltaBySymbol.get(msg.symbol) || findInstrumentByDeltaSymbol(msg.symbol);
                if (!inst)
                    return;
                const tf = (msg.resolution || msg.type.replace('candlestick_', ''));
                if (!ALL_TIMEFRAMES.includes(tf))
                    return;
                const barTimeSec = Math.floor(Number(msg.candle_start_time) / 1_000_000);
                const sanitized = validateAndSanitizeBars([
                    {
                        time: barTimeSec,
                        open: msg.open ?? 0,
                        high: msg.high ?? 0,
                        low: msg.low ?? 0,
                        close: msg.close ?? 0,
                        volume: msg.volume ?? 0,
                    },
                ], tf);
                if (sanitized.bars.length === 0)
                    return;
                const bar = sanitized.bars[0];
                const lastUpdatedIso = msg.last_updated
                    ? new Date(Math.floor(msg.last_updated / 1000)).toISOString()
                    : new Date().toISOString();
                // Throttle SQLite persistence of live ticks (write immediately when candle boundary opens or every 3s)
                const flushKey = `${inst.symbol}|${tf}`;
                const prevFlush = lastDbFlushByKey.get(flushKey);
                const nowMs = Date.now();
                if (!prevFlush || prevFlush.barTime !== bar.time || nowMs - prevFlush.ts >= 3000) {
                    upsertLiveDeltaCandle(inst.symbol, tf, bar);
                    lastDbFlushByKey.set(flushKey, { ts: nowMs, barTime: bar.time });
                }
                const outDirect = JSON.stringify({
                    type: 'CANDLE_UPDATE',
                    symbol: inst.symbol,
                    timeframe: tf,
                    bar,
                    marketSession: getMarketSessionInfo(inst.market),
                    lastUpdated: lastUpdatedIso,
                });
                for (const c of clients) {
                    if (c.ws.readyState !== WebSocket.OPEN || c.subSymbol !== inst.symbol)
                        continue;
                    if (c.subTimeframe === tf) {
                        c.ws.send(outDirect);
                    }
                }
                // Evaluate active price alerts immediately on live incoming candle tick
                const tickTriggered = evaluateAlertsForLivePrice({
                    symbol: inst.symbol,
                    market: inst.market,
                    displayName: inst.displayName,
                    currency: inst.quoteCurrency,
                    price: bar.close,
                    timestamp: lastUpdatedIso,
                });
                broadcastTriggeredAlerts(tickTriggered);
            }
            catch {
                // Ignore malformed frame
            }
        });
        upstream.on('close', (code) => {
            if (deltaPingTimer) {
                clearInterval(deltaPingTimer);
                deltaPingTimer = null;
            }
            if (deltaWs === upstream)
                deltaWs = null;
            activeChannels.clear();
            if (closingServer || getNeededDeltaChannels().channels.size === 0)
                return;
            broadcastMarketStatus('UNAVAILABLE', `Delta Exchange stream closed (code=${code}). Reconnecting...`);
            const delayMs = Math.min(15000, Math.pow(2, Math.min(deltaReconnectAttempt, 3)) * 1000);
            deltaReconnectAttempt += 1;
            logStructured('warn', 'DELTA_WS_CLOSED_RECONNECTING', {
                code,
                attempt: deltaReconnectAttempt,
                delayMs,
            });
            if (deltaReconnectTimer)
                clearTimeout(deltaReconnectTimer);
            deltaReconnectTimer = setTimeout(() => ensureDeltaConnection(), delayMs);
        });
        upstream.on('error', (err) => {
            logStructured('warn', 'DELTA_WS_ERROR', { message: err.message });
            broadcastMarketStatus('UNAVAILABLE', `Delta Exchange connection error: ${err.message}`);
            upstream.terminate();
        });
    }
    // Keep client & proxy sockets alive with protocol ping/pong + application heartbeat
    const clientHeartbeatTimer = setInterval(() => {
        const hbPayload = JSON.stringify({
            type: 'HEARTBEAT',
            timestamp: new Date().toISOString(),
        });
        for (const c of clients) {
            if (!c.isAlive) {
                logStructured('warn', 'WS_CLIENT_HEARTBEAT_TIMEOUT', { userId: c.userId || null });
                clients.delete(c);
                c.ws.terminate();
                continue;
            }
            c.isAlive = false;
            if (c.ws.readyState === WebSocket.OPEN) {
                try {
                    c.ws.ping();
                }
                catch {
                    // Ignore write errors on closing socket
                }
                safeWsSend(c.ws, hbPayload);
            }
        }
    }, 20000);
    wss.on('connection', (ws, req) => {
        let userId;
        const cookieHeader = req.headers.cookie || '';
        const match = cookieHeader.match(/(?:^|;\s*)tp_session=([^;]+)/);
        if (match) {
            const payload = verifySessionToken(decodeURIComponent(match[1]));
            if (payload)
                userId = payload.userId;
        }
        const client = { ws, isAlive: true, userId };
        clients.add(client);
        logStructured('info', 'WS_CLIENT_CONNECTED', {
            clients: clients.size,
            userId: userId || null,
        });
        safeWsSend(ws, JSON.stringify({
            type: 'WELCOME',
            message: 'Connected to TradePilot Delta Exchange live stream',
            timestamp: new Date().toISOString(),
        }));
        safeWsSend(ws, JSON.stringify({
            type: 'MARKET_STATUS',
            status: marketStreamStatus,
            provider: 'DELTA_EXCHANGE',
            reason: marketStatusReason,
            timestamp: new Date().toISOString(),
        }));
        ws.on('pong', () => {
            client.isAlive = true;
        });
        ws.on('message', (raw) => {
            client.isAlive = true;
            try {
                const msg = JSON.parse(raw.toString());
                if (msg.type === 'PING') {
                    safeWsSend(ws, JSON.stringify({ type: 'PONG', timestamp: new Date().toISOString() }));
                }
                else if (msg.type === 'AUTH' && msg.token) {
                    const verified = verifySessionToken(msg.token);
                    if (verified)
                        client.userId = verified.userId;
                }
                else if (msg.type === 'SUBSCRIBE_CANDLE' && msg.symbol && msg.timeframe) {
                    if (ALL_TIMEFRAMES.includes(msg.timeframe)) {
                        const nextSymbol = msg.symbol.toUpperCase();
                        const nextTf = msg.timeframe;
                        if (client.subSymbol === nextSymbol && client.subTimeframe === nextTf) {
                            return;
                        }
                        client.subSymbol = nextSymbol;
                        client.subTimeframe = nextTf;
                        ensureDeltaConnection();
                    }
                }
            }
            catch {
                // Ignore malformed messages
            }
        });
        ws.on('error', (err) => {
            logStructured('warn', 'WS_CLIENT_SOCKET_ERROR', {
                message: err.message,
                userId: client.userId || null,
            });
        });
        ws.on('close', (code) => {
            clients.delete(client);
            logStructured('info', 'WS_CLIENT_DISCONNECTED', {
                code,
                clients: clients.size,
            });
            ensureDeltaConnection();
        });
    });
    const cryptoInstruments = MARKET_CATALOG.filter((m) => m.market === 'CRYPTO');
    let pollingQuotes = false;
    const interval = setInterval(async () => {
        if (clients.size === 0 || pollingQuotes)
            return;
        pollingQuotes = true;
        try {
            const quotes = await fetchCryptoQuotesBatch(cryptoInstruments);
            const liveQuotes = quotes.filter((q) => q.status === 'LIVE');
            if (liveQuotes.length > 0) {
                if (!deltaWs || deltaWs.readyState === WebSocket.OPEN) {
                    broadcastMarketStatus('LIVE', null);
                }
                const payload = JSON.stringify({
                    type: 'QUOTES_UPDATE',
                    quotes: liveQuotes,
                    timestamp: new Date().toISOString(),
                });
                for (const client of clients) {
                    if (client.ws.readyState === WebSocket.OPEN) {
                        client.ws.send(payload);
                    }
                }
            }
            else {
                broadcastMarketStatus('UNAVAILABLE', 'Live market quotes unavailable from Delta Exchange.');
            }
            const triggered = evaluateAlertsForQuotes(quotes);
            broadcastTriggeredAlerts(triggered);
        }
        catch (err) {
            broadcastMarketStatus('UNAVAILABLE', `Delta Exchange quote feed error: ${err instanceof Error ? err.message : 'upstream unreachable'}`);
        }
        finally {
            pollingQuotes = false;
        }
    }, 4000);
    return () => {
        closingServer = true;
        setRealtimeNotificationDispatcher(null);
        clearInterval(interval);
        clearInterval(clientHeartbeatTimer);
        if (deltaReconnectTimer)
            clearTimeout(deltaReconnectTimer);
        if (deltaIdleCloseTimer)
            clearTimeout(deltaIdleCloseTimer);
        if (deltaPingTimer)
            clearInterval(deltaPingTimer);
        if (deltaWs) {
            deltaWs.terminate();
            deltaWs = null;
        }
        for (const c of clients) {
            c.ws.close(1001, 'Server shutting down');
        }
        clients.clear();
        wss.close();
    };
}
