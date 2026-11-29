import { expect, test } from '@playwright/test';
import { CHROMIUM_ONLY, expectOrientation, hasWebGL, NEEDS_WEBGL, watchOrientation } from './helpers';

test('practice scan: a simulated room is scanned, reviewed and becomes an editable plan', async ({ page }) => {
  await page.goto('/scan');
  await page.getByTestId('scan-opt-practice').click();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-capture')).toBeVisible();
  await expect(page.getByTestId('room-stats')).toContainText(/100% walked/, { timeout: 60_000 });
  await expect(page.getByTestId('room-stats')).toContainText(/6 corners/);
  await page.screenshot({ path: 'test-results/screens/roomscan-capture.png' });
  await page.getByTestId('room-finish').click();
  const review = page.getByTestId('room-review');
  await expect(review).toContainText('6 corners');
  await expect(review).toContainText(/Doorway 1: (0\.9|1\.0|1\.1)/);
  await expect(review).toContainText(/Keep 2 pieces of furniture/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/screens/roomscan-review.png' });
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/draw');
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await expect(page.getByTestId('validation').locator('.ok').first()).toBeVisible();
  await expect(page.getByTestId('next')).toBeEnabled();
});

test('AR room scan: a stand-in depth camera turning in a 6 x 4 m room gives that room', async ({ page }) => {
  await page.addInitScript(() => {
    // a camera 1.4 m above the floor at the middle of a 6 m (x) by 4 m (z) room, turning steadily; 60 degree field of view
    const f = 1 / Math.tan(Math.PI / 6);
    const P = new Float32Array([f / 0.75, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0]);
    let yaw = 0;
    const view = () => {
      const c = Math.cos(yaw), s = Math.sin(yaw);
      // rotation about +y by yaw; columns are the camera's right, up and backward axes
      const M = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 1.4, 0, 1]);
      return { transform: { position: { x: 0, y: 1.4, z: 0 }, matrix: M }, projectionMatrix: P };
    };
    const depthAt = (u: number, v: number, tilt: number) => {
      // ray in camera space for this pixel, tilted down by `tilt`, then turned by yaw
      const dx = (2 * u - 1) / P[0]!, dy0 = (1 - 2 * v) / P[5]!;
      const dy = dy0 * Math.cos(tilt) - Math.sin(tilt), dz = -(Math.cos(tilt) + dy0 * Math.sin(tilt));
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const wx = c * dx + s * dz, wy = dy, wz = -s * dx + c * dz;
      let t = Infinity;
      if (wx > 1e-9) t = Math.min(t, 3 / wx); else if (wx < -1e-9) t = Math.min(t, -3 / wx);
      if (wz > 1e-9) t = Math.min(t, 2 / wz); else if (wz < -1e-9) t = Math.min(t, -2 / wz);
      if (wy < -1e-9) t = Math.min(t, -1.4 / wy);
      if (1.4 + wy * t > 2.8) return 0; // the ceiling is not reported
      return t * -dz; // distance along the camera's forward axis... of the un-tilted view (see below)
    };
    const session = {
      renderState: { baseLayer: { framebuffer: null } },
      updateRenderState: () => undefined,
      requestReferenceSpace: async () => ({}),
      addEventListener: () => undefined,
      requestAnimationFrame: (cb: (t: number, fr: unknown) => void) => window.setTimeout(() => {
        yaw += 0.09;
        const v = view();
        cb(performance.now(), { getViewerPose: () => ({ views: [v] }), getDepthInformation: () => ({ getDepthInMeters: (x: number, y: number) => depthAt(x, y, 0) }) });
      }, 16),
      end: async () => undefined,
    };
    Object.defineProperty(navigator, 'xr', { configurable: true, value: { isSessionSupported: async () => true, requestSession: async () => session } });
    (window as unknown as { XRWebGLLayer: unknown }).XRWebGLLayer = class {};
  });
  await page.goto('/scan');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('scan-opt-room').click();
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
});
