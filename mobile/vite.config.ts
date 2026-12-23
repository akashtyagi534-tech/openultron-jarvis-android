import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The mobile build keeps the same React HUD as the desktop app, but swaps the
// Tauri IPC layer for Capacitor shims (src/shims/*). Capacitor serves the built
// assets from https://localhost inside the Android WebView, so the output goes
// to a plain dist/ folder that `cap sync` copies into the Android project.
const apiTarget = process.env.OPENJARVIS_VITE_PROXY_TARGET
  || process.env.VITE_API_URL
  || 'http://localhost:8000';
const omniTarget = (process.env.OMNIROUTE_URL || 'http://127.0.0.1:20128')
  .replace(/\/v1\/?$/, '')
  .replace(/\/+$/, '');
const omniKey = (process.env.OMNIROUTE_API_KEY || '').trim();

export default defineConfig({
  define: {
    'import.meta.env.VITE_BUILD_TIME': JSON.stringify(process.env.VITE_BUILD_TIME || new Date().toISOString()),
    'import.meta.env.VITE_ULTRON_CLOUD_MODEL': JSON.stringify(
      process.env.ULTRON_CLOUD_MODEL || process.env.OMNIROUTE_MODEL || 'ultron-free',
    ),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@tauri-apps/api/core': path.resolve(import.meta.dirname, './src/shims/tauri-core.ts'),
      '@tauri-apps/api/app': path.resolve(import.meta.dirname, './src/shims/tauri-app.ts'),
      '@tauri-apps/plugin-process': path.resolve(import.meta.dirname, './src/shims/tauri-process.ts'),
      '@tauri-apps/plugin-dialog': path.resolve(import.meta.dirname, './src/shims/tauri-dialog.ts'),
      '@tauri-apps/plugin-updater': path.resolve(import.meta.dirname, './src/shims/tauri-updater.ts'),
    },
  },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: ['es2020', 'chrome87'],
  },
  server: {
    port: 5173,
    proxy: {
      '/v1': { target: apiTarget, changeOrigin: true, ws: true },
      '/health': apiTarget,
      '/api': apiTarget,
      '/omni': {
        target: omniTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/omni/, ''),
        ...(omniKey ? { headers: { Authorization: `Bearer ${omniKey}` } } : {}),
      },
    },
  },
});
