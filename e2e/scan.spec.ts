import { expect, test } from '@playwright/test';

/** A scan as the app writes it on a phone without LiDAR (SYNTHETIC): a 5 x 4 m room, one marked way out, one door ARKit found, a table. */
const Y = -1.4;
const upright = (id: string, kind: string, a: [number, number], b: [number, number], y0: number, y1: number) => {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / w, (b[1] - a[1]) / w] as const;
  return { id, kind, vertical: true, w, h: y1 - y0, t: [u[0], 0, u[1], 0, 0, 1, 0, 0, -u[1], 0, u[0], 0, (a[0] + b[0]) / 2, Y + (y0 + y1) / 2, (a[1] + b[1]) / 2, 1] };
};
const SCAN = {
  format: 'wayfarer-planes', version: 1, capturedAt: Date.UTC(2026, 11, 15), device: 'Synthetic', floorY: Y,
  rooms: [[[0, Y, 0], [5, Y, 0], [5, Y, 4], [0, Y, 4]]],
  doors: [{ id: 'marked', a: [2, Y, 4], b: [3, Y, 4], exit: true }],
  planes: [
    upright('n', 'wall', [0.5, 0], [4.2, 0], 0.2, 2.4), upright('seen', 'door', [0, 2.6], [0, 1.8], 0.1, 1.9),
    { id: 't', kind: 'table', vertical: false, w: 1.4, h: 0.8, t: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2.5, Y + 0.74, 2, 1] },
  ],
};

test.describe('the one scan', () => {
  test('a computer has no scanner: it says where the scan runs; every old way of scanning leads here', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: /Scan a space/i }).click();
    await expect(page.getByTestId('scan-way')).toContainText('run in the WayFarer iPhone app');
    // the camera scan is offered everywhere; on a computer it says to open it on a phone
    await expect(page.getByTestId('scan-start')).toHaveAttribute('href', /\/scan\/camera$/);
    for (const old of ['ar', 'walk', 'size', 'space']) {
      await page.goto(`/scan/${old}`);
      await page.waitForURL(/\/scan$/);
      await expect(page.getByRole('heading', { name: 'Scan a room' })).toBeVisible();
    }
  });

  test('in the iPhone app, Start scan runs the scan; doorways in doubt are asked about before the plan is used', async ({ page }) => {
    // a stand-in for the native shell (Capacitor's bridge) with the SpaceCapture plug-in, on a phone without LiDAR
    await page.addInitScript((scan) => {
      const w = window as unknown as Record<string, unknown>;
      Object.defineProperty(w, 'webkit', { configurable: true, value: { messageHandlers: { bridge: { postMessage: () => undefined } } } });
      w.Capacitor = {
        isNativePlatform: () => true,
        PluginHeaders: [{ name: 'SpaceCapture', methods: [{ name: 'isAvailable', rtype: 'promise' }, { name: 'capture', rtype: 'promise' }] }],
        nativePromise: async (_plugin: string, method: string) => (method === 'isAvailable' ? { available: true, lidar: false } : { json: JSON.stringify(scan) }),
      };
    }, SCAN);
    await page.goto('/scan');
    await expect(page.getByTestId('scan-way')).toContainText('no LiDAR scanner');
    await page.getByTestId('scan-native').click();
    await expect(page.getByTestId('space-summary')).toContainText('1 room, 4 walls, 2 doors and openings, 0 windows, 1 pieces of furniture. Ceiling height not measured.');
    const doorways = page.getByTestId('space-doorway');
    await expect(doorways).toHaveCount(2);
    await expect(doorways.first()).toContainText('Is this a way out?');
    await expect(doorways.last()).toContainText('Marked as a way out during the scan');
    await expect(page.getByTestId('space-use')).toBeDisabled();
    await doorways.first().getByTestId('doorway-no').click();
    await expect(page.locator('[data-verdict="cupboard"]')).toContainText('You said it is not a way through');
    await expect(page.getByTestId('space-summary')).toContainText('1 doors');
    await page.getByTestId('space-use').click();
    await page.waitForURL('**/mark');
    await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
    await expect(page.getByTestId('validation')).toContainText('✓ Final exit on the outer wall');
  });
});

test.describe('a phone browser without AR', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
  test('Start scan opens the camera corner scan', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => (q === '(pointer: coarse)' ? ({ ...real('all'), matches: true } as MediaQueryList) : real(q));
    });
    await page.goto('/scan');
    await page.getByTestId('scan-start').click();
    await page.waitForURL('**/scan/camera');
    await expect(page.getByTestId('corner-start')).toBeVisible();
  });
});
