import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Dev: đặt VITE_API_BASE_URL=/ trong .env.local, Vite chuyển /api sang Nginx của docker compose (cổng 8080).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: { proxy: { '/api': { target: process.env.MAINTAI_API_PROXY ?? 'http://localhost:8080', changeOrigin: true } } },
});
