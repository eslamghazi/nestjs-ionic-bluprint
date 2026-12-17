import tailwindcss from '@tailwindcss/vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// https://vitejs.dev/config/
export default defineConfig({
  // Changes on every build: persisted query data from an older version is discarded instead of read with a newer shape.
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.VITE_APP_VERSION ?? String(Date.now())) },
  plugins: [
    react(),
    tailwindcss(),
    legacy(),
    VitePWA({
      // 'prompt' only so src/pwa.ts can show the updating screen first; it applies every update itself, without asking.
      registerType: 'prompt',
      // Icons come from `npm run pwa:icons` (generated from public/icon.svg).
      manifest: {
        // Placeholder identity: set the real name once (also in src/locales app.name and index.html).
        id: '/',
        name: 'Blueprint',
        short_name: 'Blueprint',
        description: 'App',
        lang: 'ar',
        dir: 'auto',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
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
        navigateFallbackDenylist: [/^\/api/, /^\/fonts\//],
        // Icons and images too, or the installed app is missing its logo offline. Fonts (large) are fetched on demand.
        // Fonts offline: only the Latin (Inter) and Arabic (Cairo) files, not every script the font packages ship.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}', '**/{inter,cairo}-{latin,arabic}-wght-normal-*.woff2'],
        // Web-push handlers (push + notificationclick) live in their own file, merged into the generated worker.
        importScripts: ['push-sw.js'],
        globIgnores: ['**/*-legacy-*.js'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        // Libraries change rarely, app code often: separate files keep the vendor bytes cached across releases.
        codeSplitting: {
          groups: [
            { name: 'vendor-ionic', test: /node_modules[\\/](@ionic|ionicons|@stencil)[\\/]/ },
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
            { name: 'vendor-data', test: /node_modules[\\/](@tanstack|i18next|react-i18next|zod)[\\/]/ },
          ],
        },
      },
    },
  },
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
