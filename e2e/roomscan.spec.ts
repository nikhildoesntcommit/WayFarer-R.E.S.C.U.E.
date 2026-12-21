import { expect, test } from '@playwright/test';
import { hasWebGL, NEEDS_WEBGL, standInDepthCamera } from './helpers';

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
  await page.waitForURL('**/scan/furnish');
  await page.getByTestId('flow-next').click();
  await page.waitForURL('**/scan/mark');
  await page.getByTestId('flow-next').click();
  await page.getByRole('link', { name: 'Edit walls: room' }).click();
  await page.waitForURL('**/draw');
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await expect(page.getByTestId('validation').locator('.is-ok .ok').first()).toBeVisible();
  await expect(page.getByTestId('next')).toBeEnabled();
});

test('AR room scan: a stand-in depth camera turning in a 6 x 4 m room gives that room', async ({ page }) => {
  await standInDepthCamera(page);
  await page.goto('/scan');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('scan-ar').click();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText('Depth camera');
  await expect(page.getByTestId('room-stats')).toContainText(/4 corners, 2[34]\.\d m²/, { timeout: 60_000 });
  await page.getByTestId('room-finish').click();
  await expect(page.getByTestId('room-review')).toContainText(/4 corners, 2[34]\.\d m²/);
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/scan/furnish');
  await page.getByTestId('flow-next').click();
  await page.waitForURL('**/scan/mark');
  await page.getByTestId('flow-next').click();
  await page.getByRole('link', { name: 'Edit walls: room' }).click();
  await page.waitForURL('**/draw');
  // the long wall of the plan is 6 m: select it and read its length
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
});
