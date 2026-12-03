import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  envDir: path.resolve(__dirname),
  publicDir: path.resolve(__dirname, 'assets'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer/src'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome126',
    rollupOptions: {
      input: {
        hub: path.resolve(__dirname, 'src/renderer/hub.html'),
        dock: path.resolve(__dirname, 'src/renderer/dock.html'),
        overlay: path.resolve(__dirname, 'src/renderer/overlay.html'),
      },
    },
  },
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  test: {
    root: path.resolve(__dirname),
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
} as any);
