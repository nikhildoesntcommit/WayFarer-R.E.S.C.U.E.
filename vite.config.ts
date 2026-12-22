import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// The path the app is served from. BASE_PATH=/repo-name/ for a GitHub Pages project site (.github/workflows/pages.yml);
// '/' for a site of its own (Cloudflare Pages, the release zip, local preview). Everything else follows from it: the
// addresses of the assets, the manifest's start_url and scope, the service worker's scope and the router's base.
const BASE = `/${(process.env.BASE_PATH ?? '').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');

/**
 * Opening the app, in the service worker: the page from the server if it answers within 4 s, else the saved copy. A page
 * that differs from the saved one is shown only once its scripts and styles are here too, so a connection that drops
 * half-way still opens the version that was there. This function is copied into sw.js as text: it can use nothing from
 * this file.
 */
const openApp = async ({ request }: { request: Request }): Promise<Response> => {
  const home = new URL('index.html', (self as unknown as { registration: { scope: string } }).registration.scope).href;
  const kept = await caches.match(home, { ignoreSearch: true });
  const latest = async (): Promise<Response> => {
    const r = await fetch(home, { cache: 'no-cache' });
    const text = await r.clone().text();
    if (!r.ok || !text.includes('id="root"')) throw new Error('not the app');
    if (kept && text === (await kept.clone().text())) return kept;
    await Promise.all([...text.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(async (m) => {
      const part = await fetch(new URL(m[1]!, home).href);
      if (!part.ok) throw new Error('incomplete');
      await part.blob();
    }));
    // Cloudflare Pages answers index.html with a redirect to the folder, and a browser refuses a redirected answer to a
    // page load: hand over the same page as a plain one
    return r.redirected ? new Response(text, { status: r.status, headers: r.headers }) : r;
  };
  if (!kept) return latest().catch(() => fetch(request));
  return Promise.race([latest().catch(() => kept), new Promise<Response>((done) => { setTimeout(() => done(kept), 4000); })]);
};

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // src/update.ts registers it
      includeAssets: ['logo.ico', 'logo.svg', 'logo-180.png'],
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
          { src: 'logo-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'logo-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'logo-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Offline is non-negotiable: precache app shell, fonts and every bundled data asset.
        globPatterns: ['**/*.{js,css,html,woff,woff2,png,svg,json,geojson}'],
        maximumFileSizeToCacheInBytes: 64 * 1024 * 1024,
        // the page itself goes through `openApp`, not straight to the saved copy
        navigateFallback: null,
        directoryIndex: null,
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // the on-device language model runtime (~6 MB) is optional: never precache it; its weights come from a CDN on request
        // nor the 3-D view (RES-17): fetched the first time it is opened, then cached for offline use (below)
        globIgnores: ['**/node_modules/**', '**/webllm-*.js', '**/three3d-*.js', '**/Scene3D-*.js'],
        runtimeCaching: [
          { urlPattern: ({ request }) => request.mode === 'navigate', handler: openApp as never },
          {
            urlPattern: ({ url }) => /\/assets\/(three3d|Scene3D)-[^/]*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'wayfarer-3d', expiration: { maxEntries: 4 } },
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
});
