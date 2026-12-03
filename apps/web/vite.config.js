import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': apiTarget,
      '/socket.io': { target: apiTarget, ws: true }
    }
  },
  preview: {
    proxy: {
      '/api': apiTarget,
      '/socket.io': { target: apiTarget, ws: true }
    }
  }
});
