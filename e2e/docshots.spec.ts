import { test } from '@playwright/test';
import { toResults } from './helpers';

// Not a test of behaviour: it refreshes the pictures the README shows (docs/images), from the built app.
test('README screenshots', async ({ page, browserName }) => {
  test.setTimeout(400_000); // the example plan runs all 200 trials, and other browsers may be running beside it
  test.skip(browserName !== 'chromium', 'the README pictures are taken in one browser so that they do not change with the engine');
  const shot = (name: string) => page.screenshot({ path: `docs/images/${name}.png` });
  await page.goto('/');
  await shot('home');
  await page.goto('/scan');
  await shot('scan-menu');
  await page.goto('/scan/practice');
  await page.getByTestId('room-start').click();
  await page.getByTestId('room-stats').getByText(/100% walked/).waitFor({ timeout: 60_000 });
  await shot('scan-capture');
  await page.getByTestId('room-finish').click();
  await page.waitForTimeout(500);
  await shot('scan-review');
  await page.goto('/help');
  await shot('help');
  await page.goto('/settings');
  await shot('settings');
  await page.getByTestId('load-demo').click();
  await page.getByTestId('plan-canvas').waitFor();
  await page.waitForTimeout(900);
  await shot('mark');
  await page.goto('/draw');
  await page.getByTestId('plan-canvas').waitFor();
  await page.getByTestId('tool-select').click();
  await page.getByTestId('more').click();
  await page.waitForTimeout(500);
  await shot('draw');
  await page.goto('/simulate');
  await page.waitForTimeout(9000);
  await shot('simulate');
  await toResults(page, 280_000);
  await page.waitForURL('**/results');
  await page.waitForTimeout(1200);
  await shot('results');
});
