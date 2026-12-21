import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const backendPort = Number(process.env.VITE_API_PORT || process.env.PORT || 4000);
const backendHttpTarget = `http://127.0.0.1:${backendPort}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: backendHttpTarget,
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000,
        configure: (proxy) => {
          proxy.on('error', (err) => {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ECONNRESET' || code === 'ECONNABORTED') return;
            console.warn(`[Vite HTTP Proxy] Upstream unreachable (${code || err.message}). Ensure backend is running on ${backendHttpTarget}.`);
          });
        },
      },
      '/ws': {
        target: backendHttpTarget,
        ws: true,
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 0,
        configure: (proxy) => {
          proxy.on('error', (err) => {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ECONNRESET' || code === 'ECONNABORTED') {
              console.warn(`[Vite WS Proxy] Transient upstream close (${code}); client will reconnect cleanly.`);
              return;
            }
            console.warn(`[Vite WS Proxy] Upstream error (${code || err.message}) targeting ${backendHttpTarget}.`);
          });
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.setKeepAlive(true, 15000);
            socket.setTimeout(0);
            socket.on('error', (err) => {
              const code = (err as NodeJS.ErrnoException).code;
              if (code !== 'ECONNRESET' && code !== 'ECONNABORTED') {
                console.error('[Vite WS Client Socket Error]', err.message);
              }
            });
          });
          proxy.on('open', (proxySocket) => {
            proxySocket.setKeepAlive(true, 15000);
            proxySocket.setTimeout(0);
            proxySocket.on('error', (err) => {
              const code = (err as NodeJS.ErrnoException).code;
              if (code !== 'ECONNRESET' && code !== 'ECONNABORTED') {
                console.error('[Vite WS Upstream Socket Error]', err.message);
              }
            });
          });
        },
      },
    },
  },
});
