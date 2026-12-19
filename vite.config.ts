import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// VITE_BASE=/repo-name/ for GitHub Pages project sites; defaults to '/' (root hosting, local preview).
// Inside GitHub Actions the repository name is always known, so a project site works even if VITE_BASE was not passed.
const REPO = process.env.GITHUB_ACTIONS ? process.env.GITHUB_REPOSITORY?.split('/')[1] : undefined;
const BASE = (process.env.VITE_BASE ?? (REPO ? `/${REPO}/` : '/')).replace(/\/*$/, '/');

export default defineConfig({
  base: BASE,
  define: { __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'WayFarer R.E.S.C.U.E.',
        short_name: 'WayFarer',
        description: 'Scan or draw a building, see how long it takes to empty, and find what would make it quicker.',
        theme_color: '#0B1220',
        background_color: '#0B1220',
        display: 'standalone',
        start_url: BASE,
        scope: BASE,
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Offline is non-negotiable: precache app shell, fonts and every bundled data asset.
        globPatterns: ['**/*.{js,css,html,woff,woff2,png,svg,json,geojson}'],
        maximumFileSizeToCacheInBytes: 64 * 1024 * 1024,
        navigateFallback: BASE + 'index.html',
        // the on-device language model runtime (~6 MB) is optional: never precache it; its weights come from a CDN on request
        // nor the 3-D view (RES-17): fetched the first time it is opened, then cached for offline use (below)
        globIgnores: ['**/node_modules/**', '**/webllm-*.js', '**/three3d-*.js', '**/Scene3D-*.js'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/(three3d|Scene3D)-[^/]*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'wayfarer-3d', expiration: { maxEntries: 4 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith(BASE + 'data/'),
            handler: 'CacheFirst',
            options: { cacheName: 'wayfarer-data', expiration: { maxEntries: 40 } },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 7000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@mlc-ai/web-llm')) return 'webllm';
          if (id.includes('maplibre-gl')) return 'maplibre';
          // the 3-D library, loaded only when a 3-D view opens (with the Scene3D chunk, split off by its lazy import)
          if (id.includes('/node_modules/three/')) return 'three3d';
          return undefined;
        },
      },
    },
  },
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
