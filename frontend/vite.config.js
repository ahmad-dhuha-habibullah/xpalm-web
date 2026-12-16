import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://100.118.172.58:8088'
    }
  }
});
