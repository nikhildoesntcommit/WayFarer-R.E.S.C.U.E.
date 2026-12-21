import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * A server of the built app that can publish a second version: the same app under a new script name, which says so in
 * `window.__version`, with a service worker that lists it.
 */
const DIST = 'dist';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.png': 'image/png' };
let server: Server, base: string, version = 1, down = false, slowMs = 0;

test.beforeEach(async ({ context }) => {
  version = 1; down = false; slowMs = 0;
  const main = readdirSync(join(DIST, 'assets')).find((f) => /^index-.*\.js$/.test(f))!;
  const next = 'index-SecondOne.js';
  server = createServer((req, res) => {
    if (down) { req.socket.destroy(); return; }
    const path = new URL(req.url!, 'http://x').pathname;
    const file = path === `/assets/${next}` ? `/assets/${main}` : path;
    if (version === 2 && path === `/assets/${main}`) { res.writeHead(404).end(); return; } // as on GitHub Pages: old files are gone
    const found = extname(file) && existsSync(join(DIST, file));
    if (extname(file) && !found) { res.writeHead(404).end(); return; }
    let body: Buffer | string = readFileSync(join(DIST, found ? file : 'index.html'));
    const type = found ? TYPES[extname(file)] ?? 'application/octet-stream' : 'text/html';
    if (version === 2 && (type === 'text/html' || file === '/sw.js')) {
      body = body.toString().replaceAll(main, next).replace(/(url:"index\.html",revision:")\w+|(revision:")\w+(",url:"index\.html")/, (m, a: string, b: string, c: string) => (a ? `${a}second` : `${b}second${c}`));
    }
    if (path === `/assets/${next}`) body = `window.__version=2;${body.toString()}`;
    const send = () => { res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=600' }).end(body); };
    if (type === 'text/html' && slowMs) setTimeout(send, slowMs); else send();
  });
  await new Promise<void>((r) => server.listen(0, 'localhost', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}/`;
  await context.addInitScript(() => { localStorage.setItem('wayfarer.intendedUse.v', '1'); localStorage.setItem('wayfarer.tour.v1', '{"status":"skipped","step":"open"}'); });
});
test.afterEach(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });

const shown = (page: Page) => page.evaluate(() => (window as unknown as { __version?: number }).__version ?? 1);
async function usedBefore(page: Page): Promise<void> {
  await page.goto(base);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 60_000 }).toBe(true);
  await page.reload();
  await expect(page.getByTestId('home-tour')).toBeVisible();
  expect(await shown(page)).toBe(1);
}

test('a new version is there the first time the app is opened, and works without a network after that', async ({ page }) => {
  await usedBefore(page);
  version = 2;
  await page.goto(`${base}help`);
  expect(await shown(page)).toBe(2);
  // the address that was open a moment ago in this tab: Safari has it in memory, and the page finds out by itself
  await page.goto(base);
  await expect.poll(() => shown(page).catch(() => 0)).toBe(2);
  await expect(page.getByTestId('app-update')).toHaveCount(0); // this page is the new one: nothing to refresh
  await expect.poll(() => page.evaluate(async () => { const k = (await caches.keys()).find((n) => n.includes('precache')); return (await (await caches.open(k!)).keys()).some((r) => r.url.includes('SecondOne')); }), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !r?.installing && !r?.waiting; })).toBe(true);
  down = true;
  await page.goto(base);
  await expect(page.getByTestId('home-tour')).toBeVisible();
  expect(await shown(page)).toBe(2);
});

test('one refresh is enough', async ({ page }) => {
  await usedBefore(page);
  version = 2;
  await page.reload();
  expect(await shown(page)).toBe(2);
});

test('when the server does not answer the saved copy opens; a page that was already open offers the new version', async ({ page }) => {
  await usedBefore(page);
  slowMs = 60_000; // the page never comes in time, everything else does
  const t = Date.now();
  await page.goto(base);
  await expect(page.getByTestId('home-tour')).toBeVisible();
  expect(Date.now() - t).toBeLessThan(15_000);
  expect(await shown(page)).toBe(1);
  slowMs = 0;
  version = 2;
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await expect(page.getByTestId('app-update')).toBeVisible();
  expect(await shown(page)).toBe(1); // never refreshed unasked
  await page.getByTestId('app-update-now').click();
  await expect(page.getByTestId('app-update')).toHaveCount(0);
  await expect.poll(() => shown(page)).toBe(2);
});
