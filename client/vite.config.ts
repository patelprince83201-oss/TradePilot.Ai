import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000,
      },
      '/ws': {
        target: 'ws://127.0.0.1:4000',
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
            console.error('[Vite WS Proxy Error]', err.message);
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
