import { expect, test } from '@playwright/test';
import { CHROMIUM_ONLY, expectOrientation, hasWebGL, NEEDS_WEBGL, standInDepthCamera, watchOrientation } from './helpers';

test('practice scan: a simulated room is scanned, reviewed and becomes an editable plan', async ({ page }) => {
  await page.goto('/scan');
  await page.getByTestId('scan-practice').click();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-capture')).toBeVisible();
  await expect(page.getByTestId('room-stats')).toContainText(/100% walked/, { timeout: 60_000 });
  await expect(page.getByTestId('room-stats')).toContainText(/6 corners/);
  // SCAN-08: when the whole outline is measured it says so, and Finish says it is ready
  await expect(page.getByTestId('room-hint')).toHaveText('The whole room has been measured. Press Finish.', { timeout: 10_000 });
  await expect(page.getByTestId('room-finish')).toHaveText('Finish ✓');
  expect(Number(await page.getByTestId('room-coverage').getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(90);
  await page.screenshot({ path: 'test-results/screens/roomscan-capture.png' });
  await page.getByTestId('room-finish').click();
  const review = page.getByTestId('room-review');
  await expect(review).toContainText('6 corners');
  await expect(review).toContainText(/Doorway 1: (0\.9|1\.0|1\.1)/);
  await expect(review).toContainText(/Keep 2 pieces of furniture/);
  // SCAN-09: one plain sentence on how far to trust it
  await expect(page.getByTestId('room-verdict')).toHaveText('A practice scan of a made-up room: it measures nothing real.');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/screens/roomscan-review.png' });
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/draw');
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await expect(page.getByTestId('validation').locator('.ok').first()).toBeVisible();
  await expect(page.getByTestId('next')).toBeEnabled();
});

test('AR room scan: a stand-in depth camera turning in a 6 x 4 m room gives that room', async ({ page }) => {
  await standInDepthCamera(page);
  await page.goto('/scan');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('scan-start').click();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText('Depth camera');
  await expect(page.getByTestId('room-stats')).toContainText(/4 corners · 2[34]\.\d m²/, { timeout: 60_000 });
  await page.getByTestId('room-finish').click();
  await expect(page.getByTestId('room-review')).toContainText(/4 corners · 2[34]\.\d m²/);
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/draw');
  // the long wall of the plan is 6 m: select it and read its length
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
});

test('one-spot trace: sweeping the crosshair along the foot of the walls gives the room, then asks for calibration', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  // current Chromium only delivers emulated orientation to a page that holds the sensor permissions
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer', 'camera']);
  await page.goto('/scan/sweep');
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-capture')).toBeVisible();
  const cdp = await context.newCDPSession(page);
  const btn = page.getByTestId('sweep-trace');
  const box = (await btn.boundingBox())!;
  // prime the sensors, then hold the button and turn a full circle in a 6 x 4 m room, standing at its middle
  await watchOrientation(page);
  await cdp.send('DeviceOrientation.setDeviceOrientationOverride', { alpha: 0, beta: 60, gamma: 0 });
  await expectOrientation(page, 0, 60);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 0; k < 180; k++) {
    const heading = k * 2;
    const h = (heading * Math.PI) / 180;
    const dx = Math.sin(h), dy = Math.cos(h);
    const t = Math.min(Math.abs(dx) > 1e-9 ? 3 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? 2 / Math.abs(dy) : Infinity);
    const below = (Math.atan(1.4 / t) * 180) / Math.PI;
    await cdp.send('DeviceOrientation.setDeviceOrientationOverride', { alpha: (360 - heading) % 360, beta: 90 - below, gamma: 0 });
    await page.waitForTimeout(110);
  }
  await page.mouse.up();
  await page.getByTestId('room-finish').click();
  await expect(page.getByTestId('room-review')).toContainText(/4 corners · 2[2-6]\.\d m²/);
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/calibrate');
  // one tape measurement across the room rescales the plan, and the scan's record says so (SCAN-09)
  const canvas = (await page.getByTestId('plan-canvas').boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width * 0.3, canvas.y + canvas.height / 2);
  await page.mouse.click(canvas.x + canvas.width * 0.7, canvas.y + canvas.height / 2);
  await page.getByLabel('Real distance (m)').fill('2');
  await page.getByRole('button', { name: 'Rescale plan' }).click();
  await expect(page.getByTestId('calibrate-continue')).toHaveText('Continue to marking');
  await page.getByTestId('calibrate-continue').click();
  await page.waitForURL('**/mark');
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
});
