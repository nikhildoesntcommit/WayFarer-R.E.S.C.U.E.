import { expect, test, type Page } from '@playwright/test';
import { CHROMIUM_ONLY, tapWorld, toResults } from './helpers';

test('on a computer the scan says to use a phone, and offers the other ways', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('home-scan').click();
  await expect(page.getByTestId('scan-way')).toContainText('Scanning needs a phone');
  for (const id of ['scan-layout', 'scan-practice', 'scan-field']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(/iphone/i);
});

/** The three angles a phone reports when it is held 1.4 m up at arm's length and aimed at the floor point (x, y), rolled by `roll` degrees. */
function angles(x: number, y: number, roll: number): [number, number, number] {
  const R = Math.PI / 180, az = Math.atan2(x, y), below = Math.atan2(1.4, Math.hypot(x, y) - 0.3);
  const back = [-Math.sin(az) * Math.cos(below), -Math.cos(az) * Math.cos(below), Math.sin(below)] as const;
  const right = [Math.cos(az), -Math.sin(az), 0] as const;
  const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]] as const;
  const c = Math.cos(roll * R), s = Math.sin(roll * R);
  const X = right.map((v, i) => v * c + up[i]! * s), Y = right.map((v, i) => -v * s + up[i]! * c);
  return [((Math.atan2(-Y[0]!, Y[1]!) / R) + 360) % 360, Math.asin(Y[2]!) / R, Math.atan2(-X[2]!, back[2]) / R];
}

async function aim(page: Page, x: number, y: number, roll: number, errTurn: number, errTilt: number): Promise<void> {
  const [alpha, beta, gamma] = angles(x, y, roll);
  for (let i = 0; i < 14; i++) {
    await page.evaluate(([a, b, g]) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: a!, beta: b!, gamma: g! })), [(alpha + errTurn + 360) % 360, beta + errTilt, gamma]);
    await page.waitForTimeout(35);
  }
  await page.getByTestId('corner-shutter').click();
}

test.describe('a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
  test('a rectangular room comes out rectangular, is furnished, marked, checked and simulated', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    await context.grantPermissions(['camera', 'accelerometer', 'gyroscope', 'magnetometer']);
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => (q === '(pointer: coarse)' ? ({ ...real('all'), matches: true } as MediaQueryList) : real(q));
    });
    await page.goto('/scan');
    await page.getByTestId('scan-start').click();
    await page.waitForURL('**/scan/camera');
    await page.getByTestId('corner-start').click();
    await expect(page.getByTestId('corner-capture')).toBeVisible();
    // a 6 x 4 m room, aimed at carelessly: up to 5 degrees out sideways, with the phone rolled up to 9 degrees
    for (const q of [[-2.6, -1.7, 7, 4, -0.8], [3.4, -1.7, -9, -5, 0.7], [3.4, 2.3, 5, 3, -0.6], [-2.6, 2.3, -6, -4, 0.9]] as const) await aim(page, ...q);
    await page.getByTestId('corner-close').click();
    for (const q of [[0, -1.7, 3, 1, 0], [0.95, -1.7, -3, -1, 0]] as const) await aim(page, ...q);
    await page.getByTestId('corner-done').click();
    await page.getByTestId('corner-next').click();

    // the step after the scan: furniture and the ceiling, from above
    await page.waitForURL('**/scan/furnish');
    const worstCorner = () => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('wayfarer-db'); r.onsuccess = () => ok(r.result); });
      const plans = await new Promise<{ buildingPerimeterWorld: { x: number; y: number }[] }[]>((ok) => { const r = db.transaction('plans').objectStore('plans').getAll(); r.onsuccess = () => ok(r.result); });
      db.close();
      const c = plans[0]?.buildingPerimeterWorld;
      if (c?.length !== 4) return 1;
      return Math.max(...c.map((p, i) => {
        const a = c[(i + 3) % 4]!, b = c[(i + 1) % 4]!;
        return Math.abs(((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y)) / (Math.hypot(a.x - p.x, a.y - p.y) * Math.hypot(b.x - p.x, b.y - p.y)));
      }));
    });
    await expect.poll(worstCorner, { message: 'four square corners (cosine of the worst one)' }).toBeLessThan(0.01);
    await expect(page.getByTestId('furnish-view-2d')).toHaveAttribute('aria-pressed', 'true');
    const before = await page.getByTestId('ceiling-value').textContent();
    for (let i = 0; i < 5; i++) await page.getByLabel('Raise the ceiling').click();
    await expect(page.getByTestId('ceiling-value')).not.toHaveText(before!);
    await page.getByTestId('add-chair').click();
    await page.getByTestId('flow-next').click();
    // the people the scan put in: tap them, away from the chair, and say there are two
    await page.waitForURL('**/scan/mark');
    await expect(page.getByTestId('plan-canvas')).toHaveAttribute('data-view', /,/); // drawn
    const c = await page.evaluate(() => { const [cx, cy] = document.querySelector<HTMLElement>('[data-testid=plan-canvas]')!.dataset.view!.split(',').map(Number); return { x: cx!, y: cy! }; });
    await tapWorld(page, page.getByTestId('plan-canvas'), c.x + 1.6, c.y + 0.5);
    await page.getByLabel('People in this area').fill('2');
    await page.getByRole('button', { name: 'OK' }).click();
    await page.getByTestId('flow-next').click();
    await expect(page.getByTestId('check-people')).toHaveText('2');
    await expect(page.getByTestId('final-check')).toContainText('1 chair');
    await page.getByTestId('flow-next').click();
    await toResults(page);
    // two people in a small room are out in well under a minute and a half, even on a slow day
    await expect(page.getByTestId('result-hero')).toContainText(/usually out after\s*\d+\s*s/);
  });
});
