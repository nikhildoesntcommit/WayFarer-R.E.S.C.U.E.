import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Does the built app open, everywhere it should, on the host it is made for? Addresses are relative to the base URL. */
const base = (page: Page) => new URL('./', test.info().project.use.baseURL ?? page.url());
const appIsUp = (page: Page) => expect(page.locator('img.logo-mark').first()).toBeVisible();
/** The service worker is in charge and has put everything away. */
const saved = (page: Page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }));
});

test('first load: nothing fails and everything comes from this site', async ({ page }) => {
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(`error: ${e.message}`));
  page.on('requestfailed', (r) => { if (!r.failure()?.errorText.includes('ERR_ABORTED')) wrong.push(`failed: ${r.url()}`); });
  page.on('response', (r) => { if (r.status() >= 400) wrong.push(`${r.status()}: ${r.url()}`); });
  page.on('request', (r) => { if (/^http/.test(r.url()) && !r.url().startsWith(base(page).href)) wrong.push(`elsewhere: ${r.url()}`); });
  await page.goto('./');
  await appIsUp(page);
  await saved(page);
  expect(wrong).toEqual([]);
});

for (const path of ['results', 'scan', 'settings', 'science', 'project/none']) {
  test(`deep link: /${path}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(path);
    await appIsUp(page);
    // (the router leaves the slash off when it sends somebody back to the start)
    expect(`${new URL(page.url()).pathname}/`.startsWith(base(page).pathname)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('S.C.O.U.T.: the setup guide hands over the Arduino code of the repository', async ({ page }) => {
  // as somebody who has read the notice of the first visit and passed on the tour
  await page.addInitScript(() => { localStorage.setItem('wayfarer.intendedUse.v', '1'); localStorage.setItem('wayfarer.tour.v1', '{"status":"skipped","step":"open"}'); });
  // the question about the AI comes only on a computer that could run it
  await page.addLocatorHandler(page.getByTestId('install-later'), (later) => later.click());
  await page.goto('scout');
  await page.getByText('Wiring and Arduino code').first().click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('scout-code-save').click()]);
  expect(file.suggestedFilename()).toBe('scout-uno.ino');
  expect(readFileSync(await file.path(), 'utf8')).toBe(readFileSync('firmware/scout-uno/scout-uno.ino', 'utf8'));
});

test('reload without a network, at the start and at a deep link', async ({ page, context }) => {
  await page.goto('./');
  await saved(page);
  await context.setOffline(true);
  await page.reload();
  await appIsUp(page);
  await page.goto('settings');
  await appIsUp(page);
  await page.reload();
  await appIsUp(page);
});

test('a new version opens over the saved one', async ({ page }) => {
  await page.goto('./');
  await saved(page);
  // the saved page differs from the one on the server, as it does after a release
  await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const r of await cache.keys()) {
        if (new URL(r.url).pathname.endsWith('/index.html')) await cache.put(r, new Response('<div id="root">old version</div>', { headers: { 'content-type': 'text/html' } }));
      }
    }
  });
  await page.goto('settings');
  await appIsUp(page);
});

test('the app can be installed', async ({ page, context }) => {
  await page.goto('./');
  await saved(page);
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await page.request.get(new URL(href!, page.url()).href)).json();
  expect([manifest.start_url, manifest.scope]).toEqual([base(page).pathname, base(page).pathname]);
  for (const icon of manifest.icons) expect((await page.request.get(new URL(icon.src, new URL(href!, page.url())).href)).headers()['content-type']).toBe('image/png');
});

test('Cloudflare: what is cached, and what is refused', async ({ page, request }) => {
  test.skip(base(page).pathname !== '/', 'GitHub Pages sets its own headers');
  const cached = async (path: string) => (await request.get(path, { maxRedirects: 0 })).headers()['cache-control'];
  const start = await request.get('/');
  const script = (await start.text()).match(/\/assets\/index-[\w-]+\.js/)![0];
  for (const path of ['/', '/index.html', '/sw.js', '/manifest.webmanifest']) expect.soft(await cached(path), path).toBe('no-cache');
  expect(await cached(script)).toBe('public, max-age=31536000, immutable');
  expect(start.headers()['x-content-type-options']).toBe('nosniff');
  expect(start.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  // a script of an older version must not be answered with the page, and that kept for a year
  const gone = await request.get('/assets/index-gone.js');
  expect(gone.status()).toBe(404);
  expect(gone.headers()['cache-control'] ?? '').not.toContain('immutable');
});
