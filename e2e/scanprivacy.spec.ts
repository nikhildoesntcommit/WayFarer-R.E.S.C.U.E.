import { expect, test, type Page, type Request } from '@playwright/test';
import { CHROMIUM_ONLY } from './helpers';

/**
 * SCAN-22: camera frames are processed in memory and never stored or transmitted. The statement is shown before any
 * camera opens; then a scan is made with a (synthetic) camera running, and the network and every kind of storage the
 * page can write are inspected for anything that could be a picture.
 */

interface Found { where: string; what: string }

/** Walks IndexedDB, localStorage, sessionStorage, Cache Storage and the origin-private file system for pictures. */
async function picturesStored(page: Page): Promise<Found[]> {
  return page.evaluate(async () => {
    const found: { where: string; what: string }[] = [];
    const BIG = 256 * 1024; // a single 640 x 480 frame is over a megabyte raw, and tens of kilobytes even as a JPEG
    const looksLikePicture = (s: string) => /^data:(image|video)\//.test(s) || /^blob:/.test(s);
    const walk = (v: unknown, where: string, seen: Set<unknown>, depth: number): void => {
      if (v === null || v === undefined || depth > 12) return;
      if (typeof v === 'string') { if (looksLikePicture(v)) found.push({ where, what: v.slice(0, 40) }); return; }
      if (typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      if (v instanceof Blob) { if (/^(image|video)\//.test(v.type) || v.size > BIG) found.push({ where, what: `Blob ${v.type || '?'} ${v.size} B` }); return; }
      if (v instanceof ImageData || (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap)) { found.push({ where, what: 'image object' }); return; }
      if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) { const n = (v as ArrayBuffer).byteLength; if (n > BIG) found.push({ where, what: `binary ${n} B` }); return; }
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, `${where}.${k}`, seen, depth + 1);
    };
    const dbs = (await indexedDB.databases?.()) ?? [];
    for (const d of dbs) {
      if (!d.name) continue;
      const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(d.name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((ok, no) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        rows.forEach((row, i) => walk(row, `indexedDB ${d.name}/${store}[${i}]`, new Set(), 0));
      }
      db.close();
    }
    for (const [name, st] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]] as const) {
      for (let i = 0; i < st.length; i++) { const k = st.key(i)!; walk(st.getItem(k), `${name} ${k}`, new Set(), 0); }
    }
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) {
        if (new URL(req.url).origin !== location.origin || req.url.startsWith('blob:')) found.push({ where: `cache ${name}`, what: req.url });
      }
    }
    try {
      const dir = await navigator.storage.getDirectory();
      for await (const k of (dir as unknown as { keys: () => AsyncIterable<string> }).keys()) found.push({ where: 'origin-private files', what: k });
    } catch { /* no origin-private file system in this browser */ }
    return found;
  });
}

function watchNetwork(page: Page, own: string): string[] {
  const bad: string[] = [];
  const watch = (r: Request) => {
    const u = r.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return;
    if (new URL(u).origin !== own) bad.push(`${r.method()} ${u}`);
    else if (r.method() !== 'GET' && r.method() !== 'HEAD') bad.push(`${r.method()} ${u} (sends data)`);
  };
  page.on('request', watch);
  page.context().on('request', watch);
  return bad;
}

test('the camera statement is shown before any camera opens', async ({ page }) => {
  await page.goto('/scan');
  await expect(page.getByTestId('camera-privacy')).toContainText('never leaves this device and is never saved');
  await page.getByTestId('scan-opt-sweep').click();
  await expect(page.getByTestId('camera-privacy')).toBeVisible();
  await page.goto('/help');
  await page.getByTestId('help-tab-build').click();
  await expect(page.getByTestId('help-privacy')).toContainText('never leaves this device');
});

test('a scan with the camera running stores and sends no picture', async ({ page, context, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer', 'camera']);
  const bad = watchNetwork(page, new URL(baseURL!).origin);

  // one-spot trace with Chromium's synthetic camera streaming for several seconds
  await page.goto('/scan/sweep');
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-capture')).toBeVisible();
  const video = page.locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(3_000);

  // the practice scan, all the way to a stored plan, so the plan and its autosave are inspected too
  await page.goto('/scan/practice');
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText(/100% walked/, { timeout: 60_000 });
  await page.getByTestId('room-finish').click();
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/draw');
  await page.waitForTimeout(1_500); // autosave

  // the inspection itself must be able to see a picture: plant two, check both are caught, take them away again
  await page.evaluate(async () => {
    sessionStorage.setItem('probe', 'data:image/png;base64,iVBORw0KGgo=');
    await new Promise<void>((ok) => {
      const r = indexedDB.open('probe-db');
      r.onupgradeneeded = () => r.result.createObjectStore('s');
      r.onsuccess = () => { const tx = r.result.transaction('s', 'readwrite'); tx.objectStore('s').put({ frame: new Blob([new Uint8Array(8)], { type: 'video/webm' }) }, 1); tx.oncomplete = () => { r.result.close(); ok(); }; };
    });
  });
  const probes = (await picturesStored(page)).map((f) => f.where).join(' | ');
  expect(probes).toContain('sessionStorage probe');
  expect(probes).toContain('indexedDB probe-db/s[0].frame');
  await page.evaluate(async () => {
    sessionStorage.removeItem('probe');
    await new Promise<void>((ok) => { const r = indexedDB.deleteDatabase('probe-db'); r.onsuccess = () => ok(); r.onblocked = () => ok(); });
  });

  expect(bad, 'requests that left the device or sent data').toEqual([]);
  expect(await picturesStored(page), 'anything that could be a picture in storage').toEqual([]);
});
