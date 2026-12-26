import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { serviceWorker } from './pwa/plugin';

const server = process.env.MJ_SERVER ?? 'http://localhost:3001';

export default defineConfig({
  // 相對路徑:放在子路徑(例如 GitHub Pages 的 /<repo>/)底下也能載入
  base: './',
  plugins: [react(), serviceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': server,
      '/socket.io': { target: server, ws: true },
    },
  },
});
