import { devices, test } from '@playwright/test';
import { openExample, toResults } from './helpers';

// Not a test of behaviour: it refreshes the pictures the README shows (docs/images), from the built app.
const ONE_BROWSER = 'the README pictures are taken in one browser so that they do not change with the engine';
const at = (name: string) => `docs/images/${name}.png`;

test('README pictures', async ({ page, browserName }) => {
  test.setTimeout(400_000); // the example plan runs all 200 trials, and other browsers may be running beside it
  test.skip(browserName !== 'chromium', ONE_BROWSER);
  const shot = (name: string) => page.screenshot({ path: at(name) });
  await page.goto('/');
  await page.waitForTimeout(5_000); // part of the way through the room emptying
  await shot('home');
  await page.goto('/science');
  await page.waitForTimeout(1_200);
  await shot('science');

  await page.goto('/map');
  await page.getByTestId('kind-cyclone').click();
  await page.getByTestId('lat').fill('19.8');
  await page.getByTestId('lon').fill('85.8');
  await page.getByTestId('lon').press('Enter');
  await page.getByTestId('compute').click();
  await page.getByTestId('affected-pop').waitFor();
  await page.waitForTimeout(3_000);
  await shot('map-cyclone');

  // an assembly hall with a fire by the main doors
  await openExample(page, 'assembly-hall');
  await page.getByTestId('tool-fire').click();
  const box = (await page.getByTestId('plan-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: 'OK' }).click().catch(() => undefined);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await page.waitForTimeout(9_000);
  await shot('simulate');
  await toResults(page, 280_000);
  await page.waitForTimeout(1_200);
  await shot('results');
});

test('README pictures from a phone', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', ONE_BROWSER);
  const { defaultBrowserType: _, ...phone } = devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, baseURL });
  const page = await context.newPage();
  await page.goto('/scan');
  await page.waitForTimeout(600);
  await page.screenshot({ path: at('scan-menu') });
  await page.goto('/');
  await page.getByTestId('trial-edit').click();
  await page.waitForURL('**/scan/setup');
  await page.waitForTimeout(2_000);
  await page.getByTestId('setup-people').fill('14');
  for (const i of [0, 2, 1]) {
    await page.getByTestId('layout-add').click();
    // drag it to its place, so that the three stand in a row
    const host = page.getByTestId('view3d'), canvas = page.getByTestId('view3d-canvas');
    const at = (x: number) => host.evaluate((el, q) => (el as HTMLElement & { project: (x: number, y: number, z: number) => { x: number; y: number } }).project(q, 3, 0.75), x);
    const box = (await canvas.boundingBox())!, from = await at(4), to = await at(1.8 + 2.2 * i);
    await page.mouse.move(box.x + from.x, box.y + from.y);
    await page.mouse.down();
    await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 });
    await page.mouse.up();
    await page.getByTestId('view3d-inspect').getByRole('button', { name: 'Close' }).click();
  }
  await page.waitForTimeout(3_000);
  await page.screenshot({ path: at('room-setup') });
  await context.close();
});
