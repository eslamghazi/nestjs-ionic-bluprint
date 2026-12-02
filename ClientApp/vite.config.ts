import tailwindcss from '@tailwindcss/vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    legacy(),
    VitePWA({
      registerType: 'autoUpdate',
      // Icons come from `npm run pwa:icons` (generated from public/icon.svg).
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'App',
        short_name: 'App',
        lang: 'ar',
        dir: 'auto',
        start_url: '/',
        display: 'standalone',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell only. The API is never cached by the service worker: stale auth/data is worse than offline.
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/],
        globIgnores: ['**/*-legacy-*.js'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    // The default `forks` pool timed out starting workers on Windows; threads start fine.
    pool: 'threads',
    // Starting several workers at once timed out on Windows.
    fileParallelism: false,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    // Playwright e2e specs live in e2e/.
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
