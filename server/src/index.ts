// Load and validate environment configuration before importing local services/routes.
import { config } from './config.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { initDatabase } from './db.js';
import { attachUser } from './security.js';
import { verifyEmailProviderOnStartup } from './services/authService.js';
import { initializeFirebaseAdminOnStartup } from './services/firebaseAdminService.js';
import { authRouter } from './routes/auth.js';
import { marketsRouter } from './routes/markets.js';
import { connectionsRouter } from './routes/connections.js';
import { alertsRouter } from './routes/alerts.js';
import { notificationsRouter } from './routes/notifications.js';
import { setOnAlertsTriggeredHandler } from './services/alertEngine.js';
import { dispatchNotificationsForTriggeredAlerts } from './services/notificationService.js';
import { backtestRouter } from './routes/backtest.js';
import { paperRouter } from './routes/paper.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { watchlistRouter } from './routes/watchlist.js';
import { layoutsRouter } from './routes/layouts.js';
import { drawingsRouter } from './routes/drawings.js';
import { indicatorConfigsRouter } from './routes/indicatorConfigs.js';
import { journalRouter } from './routes/journal.js';
import { newsRouter } from './routes/news.js';
import { adminRouter } from './routes/admin.js';
import {
  httpsEnforcementMiddleware,
  logStructured,
  telemetryMiddleware,
  validateSecurityEnvironment,
} from './services/monitoring.js';
import { attachWebSocketServer } from './wsServer.js';

initDatabase();
setOnAlertsTriggeredHandler(dispatchNotificationsForTriggeredAlerts);

const envValidation = validateSecurityEnvironment();
for (const warning of envValidation.warnings) {
  console.warn(`[TradePilot Config Warning] ${warning}`);
}
if (!envValidation.valid) {
  throw new Error(`Security environment check failed: ${envValidation.errors.join(' ')}`);
}

export const app = express();

app.set('trust proxy', config.security.trustProxyHops);

app.use(httpsEnforcementMiddleware);
app.use(
  helmet({
    contentSecurityPolicy: false, // Allow Vite/Lightweight Charts inline styles cleanly in dev/local
    hsts: config.security.enforceHttps
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
  })
);
app.use(telemetryMiddleware);
app.use(
  cors({
    origin: config.clientOrigin,
    credentials: true,
  })
);
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(cookieParser());
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 240,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  })
);
app.use(attachUser);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'TradePilot API',
    wsPath: '/ws',
    port: config.port,
    mode: 'ANALYSIS_ALERTS_AND_PAPER_TRADING_ONLY',
    automaticLiveExecution: false,
    httpsEnforced: config.security.enforceHttps,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/markets', marketsRouter);
app.use('/api/connections', connectionsRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/paper', paperRouter);
app.use('/api/subscriptions', subscriptionsRouter);
app.use('/api/watchlist', watchlistRouter);
app.use('/api/layouts', layoutsRouter);
app.use('/api/drawings', drawingsRouter);
app.use('/api/indicator-configs', indicatorConfigsRouter);
app.use('/api/journal', journalRouter);
app.use('/api/markets/news', newsRouter);

const clientDist = path.resolve(process.cwd(), '../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('[TradePilot Error]', err.message);
    logStructured('error', 'UNHANDLED_API_ERROR', { message: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
);

const server = http.createServer(app);
const cleanupWs = attachWebSocketServer(server);

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `[TradePilot Startup Error] Port ${config.port} is already in use. Stop the existing backend instance before starting a new one.`
    );
  } else {
    console.error('[TradePilot Server Error]', err.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  console.log(
    `TradePilot API + WS listening on http://localhost:${config.port} (bound ${config.host}:${config.port})`
  );
  void verifyEmailProviderOnStartup().then((status) => {
    if (status.status === 'verified') {
      console.log(`[TradePilot Email] ${status.detail}`);
    } else if (status.status !== 'unconfigured') {
      console.warn(`[TradePilot Email Warning] (${status.provider}:${status.status}) ${status.detail}`);
    }
  });
  const firebaseDiag = initializeFirebaseAdminOnStartup();
  if (firebaseDiag.initialized) {
    console.log(`[TradePilot Firebase] ${firebaseDiag.detail}`);
  } else {
    console.warn(
      `[TradePilot Firebase Warning] (${firebaseDiag.status}; envFilesLoaded=${firebaseDiag.envFilesLoaded}, projectId=${firebaseDiag.hasProjectId}, clientEmail=${firebaseDiag.hasClientEmail}, privateKey=${firebaseDiag.hasPrivateKey}, serviceAccountJson=${firebaseDiag.hasServiceAccountJson}) ${firebaseDiag.detail}`
    );
  }
});

let shuttingDown = false;
function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[TradePilot] Received ${signal}; closing WebSocket and HTTP servers cleanly.`);
  cleanupWs();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
