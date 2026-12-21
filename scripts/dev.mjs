import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const port = Number(process.env.PORT) || 4000;
const host = '127.0.0.1';
const healthUrl = `http://${host}:${port}/api/health`;
const STARTUP_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 250;

let serverProc = null;
let clientProc = null;
let shuttingDown = false;
let backendReady = false;
let recentBackendCrashTimestamps = [];

function checkPortOpen(targetHost, targetPort) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: targetHost, port: targetPort });
    const done = (isOpen) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(isOpen);
    };
    socket.setTimeout(800);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function fetchHealth(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          resolve({
            reachable: true,
            ok: res.statusCode === 200 && Boolean(parsed?.ok),
            body: parsed,
          });
        } catch {
          resolve({ reachable: true, ok: false });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, ok: false });
    });
    req.on('error', () => {
      resolve({ reachable: false, ok: false });
    });
  });
}

function spawnNpm(args) {
  const options = {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: String(port),
      VITE_API_PORT: String(port),
    },
  };
  if (process.platform === 'win32') {
    const cmdExe = process.env.comspec || 'cmd.exe';
    return spawn(cmdExe, ['/d', '/s', '/c', `npm ${args.join(' ')}`], options);
  }
  return spawn('npm', args, options);
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Ignore errors if process already exited
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  killProcessTree(clientProc);
  killProcessTree(serverProc);
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('exit', () => {
  killProcessTree(clientProc);
  killProcessTree(serverProc);
});

async function waitForBackendHealth(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    if (serverProc && serverProc.exitCode !== null) {
      return false;
    }
    const status = await fetchHealth(healthUrl);
    if (status.ok) return true;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  return false;
}

function startClient() {
  if (shuttingDown || clientProc) return;
  console.log(`[dev] Starting Vite frontend (proxying /api and /ws -> http://${host}:${port})...`);
  clientProc = spawnNpm(['--prefix', 'client', 'run', 'dev']);
  clientProc.on('exit', (code) => {
    clientProc = null;
    if (!shuttingDown) {
      console.log(`[dev] Frontend exited (code=${code ?? 0}). Stopping dev environment.`);
      shutdown(code ?? 0);
    }
  });
}

function startBackend() {
  if (shuttingDown) return;
  console.log(`[dev] Starting TradePilot backend on http://${host}:${port}...`);
  serverProc = spawnNpm(['--prefix', 'server', 'run', 'dev']);
  serverProc.on('exit', async (code) => {
    const exitedProc = serverProc;
    serverProc = null;
    if (shuttingDown) return;

    if (!backendReady) {
      console.error(`[dev] Backend exited before becoming healthy (code=${code ?? 1}).`);
      shutdown(code || 1);
      return;
    }

    const now = Date.now();
    recentBackendCrashTimestamps = recentBackendCrashTimestamps.filter((ts) => now - ts < 15000);
    recentBackendCrashTimestamps.push(now);
    if (recentBackendCrashTimestamps.length > 3) {
      console.error('[dev] Backend crashed repeatedly within 15s. Stopping dev environment.');
      shutdown(code || 1);
      return;
    }

    if (exitedProc) {
      console.warn(`[dev] Backend exited unexpectedly (code=${code ?? 1}); restarting in 1s...`);
      await new Promise((r) => setTimeout(r, 1000));
      if (!shuttingDown) {
        startBackend();
        await waitForBackendHealth(STARTUP_TIMEOUT_MS);
      }
    }
  });
}

async function main() {
  const existingHealth = await fetchHealth(healthUrl);
  if (existingHealth.ok) {
    console.log(`[dev] TradePilot API is already healthy at ${healthUrl}. Reusing backend instance.`);
    backendReady = true;
    startClient();
    return;
  }

  const portBusy = await checkPortOpen(host, port);
  if (portBusy) {
    console.error(
      `[dev] Port ${port} on ${host} is already occupied by another process (not TradePilot /api/health). Stop that process or set PORT=<port> and retry.`
    );
    process.exit(1);
  }

  startBackend();
  const ready = await waitForBackendHealth(STARTUP_TIMEOUT_MS);
  if (!ready) {
    console.error(`[dev] Backend failed to report healthy at ${healthUrl} within ${STARTUP_TIMEOUT_MS}ms.`);
    shutdown(1);
    return;
  }

  backendReady = true;
  console.log(`[dev] Backend ready at ${healthUrl}.`);
  startClient();
}

main().catch((err) => {
  console.error('[dev] Orchestrator error:', err);
  shutdown(1);
});
