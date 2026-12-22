import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Plan metres -> page pixels for the plan canvas currently on screen. The canvas records its view each time it draws;
 * after a layout change (a bar appearing, the toolbar moving) the record is a frame behind the canvas's new size, so this
 * waits until the two agree.
 */
export async function worldToPage(page: Page, canvas: Locator, x: number, y: number): Promise<{ x: number; y: number }> {
  const deadline = Date.now() + 3_000;
  for (;;) {
    const box = (await canvas.boundingBox())!;
    const raw = (await canvas.getAttribute('data-view'))!;
    const [cx, cy, scale, w, h] = raw.split(',').map(Number) as [number, number, number, number, number];
    if ((Math.abs(box.width - w) < 1.5 && Math.abs(box.height - h) < 1.5) || Date.now() > deadline) {
      return { x: box.x + w / 2 + (x - cx) * scale, y: box.y + h / 2 - (y - cy) * scale };
    }
    await page.waitForTimeout(30);
  }
}

export async function dragWall(page: Page, canvas: Locator, a: [number, number], b: [number, number]) {
  const p = await worldToPage(page, canvas, a[0], a[1]);
  const q = await worldToPage(page, canvas, b[0], b[1]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 3 });
  await page.mouse.move(q.x, q.y, { steps: 3 });
  await page.mouse.up();
}

export async function tapWorld(page: Page, canvas: Locator, x: number, y: number) {
  const p = await worldToPage(page, canvas, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Draw a closed rectangular room with two final exits and one people area; stops on the marking screen. */
export async function buildRoom(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await dragWall(page, canvas, [2, 2], [14, 2]);
  await dragWall(page, canvas, [14, 2], [14, 9]);
  await dragWall(page, canvas, [14, 9], [2, 9]);
  await dragWall(page, canvas, [2, 9], [2, 2]);

  await page.getByTestId('tool-door').click();
  await tapWorld(page, canvas, 8, 2);
  await page.getByRole('button', { name: 'OK' }).click();
  await tapWorld(page, canvas, 14, 5.5);
  await page.getByRole('button', { name: 'OK' }).click();

  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click(); // Continue to marking
  await page.waitForURL('**/mark');
  const mark = page.getByTestId('plan-canvas');
  await page.getByTestId('tool-area').click();
  await dragWall(page, mark, [4, 4], [10, 8]); // rectangle drag
  await page.getByLabel(/People in this area/i).fill('40');
  await page.getByRole('button', { name: 'OK' }).click();
  return mark;
}

/** Open one of the example buildings from Plans; ends on the marking screen. */
export async function openExample(page: Page, id = 'classroom-block'): Promise<void> {
  await page.goto('/plans');
  // the examples stand open while nothing has been saved yet, and are folded away afterwards
  const use = page.getByTestId(`use-${id}`);
  await use.waitFor({ timeout: 2_000 }).catch(() => page.getByTestId('show-templates').click());
  await use.click();
  await page.waitForURL('**/mark');
}

/** Tests that drive Chromium's device emulation (a synthetic camera, emulated motion sensors, print to PDF) say so and skip elsewhere. */
export const CHROMIUM_ONLY = 'needs Chromium device emulation (synthetic camera, emulated sensors or print to PDF)';

/**
 * QA-05: a sensor test must prove that the emulated reading actually reached the page. (A V3 test of the step-counting
 * scan passed for months while the page was receiving no orientation at all.) Call `watchOrientation` once, then
 * `expectOrientation` after each emulated reading.
 */
export async function watchOrientation(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __orientation: [number, number] | null };
    w.__orientation = null;
    window.addEventListener('deviceorientation', (e) => { if (e.alpha !== null && e.beta !== null) w.__orientation = [e.alpha, e.beta]; });
  });
}
export async function expectOrientation(page: Page, alpha: number, beta: number): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __orientation: [number, number] | null }).__orientation), { message: 'the emulated orientation never reached the page', timeout: 5000 })
    .toEqual([alpha, beta]);
}

/**
 * The AR scans draw through WebGL, as WebXR requires. A browser without WebGL (headless Firefox on a Linux machine with no
 * graphics processor, as on CI) cannot run them at all, so the test says so and skips instead of failing for a reason
 * that has nothing to do with the app. Call after the first page load.
 */
export const NEEDS_WEBGL = 'needs WebGL, which this test browser does not provide (headless Firefox without a graphics processor)';
export async function hasWebGL(page: Page): Promise<boolean> {
  return page.evaluate(() => { try { return !!document.createElement('canvas').getContext('webgl'); } catch { return false; } });
}

/**
 * From the simulation screen to the results. The app goes there by itself once the run and its preview have both
 * finished, and the "View results" button is only a short cut, so a test must not depend on clicking it: it clicks when
 * it can and accepts either way of arriving.
 */
export async function toResults(page: Page, timeout = 120_000): Promise<void> {
  const button = page.getByTestId('view-results');
  const until = Date.now() + timeout;
  while (!page.url().endsWith('/results')) {
    if (Date.now() > until) throw new Error(`the results did not appear within ${timeout} ms`);
    if (await button.isEnabled({ timeout: 250 }).catch(() => false)) await button.click({ timeout: 2_000 }).catch(() => undefined);
    else await page.waitForTimeout(250);
  }
}


/**
 * A stand-in WebXR session with a depth camera: 1.4 m above the floor at the middle of a 6 m (x) by 4 m (z) room with
 * a 2.8 m ceiling, turning steadily on the spot. Install before the page loads.
 */
export async function standInDepthCamera(page: Page): Promise<void> {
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
      addEventListener: (type: string, cb: () => void) => { if (type === 'end') (window as unknown as { __endXr?: () => void }).__endXr = cb; },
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
}
