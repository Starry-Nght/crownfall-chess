import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const WS_TARGET = process.env.ROOM_SERVER_URL || 'ws://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/ws': {
        target: WS_TARGET,
        ws: true,
      },
    },
  },
  preview: {
    proxy: {
      '/ws': {
        target: WS_TARGET,
        ws: true,
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          chess: ['chess.js'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts'],
  },
});
