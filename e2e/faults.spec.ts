import { expect, test, type Page } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

/** Switch a named fault on for this tab (see src/diagnostics/faults.ts). */
const fault = (page: Page, name: string | null) => page.evaluate((n) => (n ? sessionStorage.setItem('wayfarer.fault', n) : sessionStorage.removeItem('wayfarer.fault')), name);

test('a screen that throws while rendering shows a recovery screen, the plan survives, and the problem is logged', async ({ page }) => {
  await buildRoom(page);
  await page.waitForTimeout(800); // let the autosave (500 ms) write the plan
  await fault(page, 'render');
  await page.reload();
  await expect(page.getByTestId('error-boundary')).toContainText('has not been lost');
  // the fault is still on: trying again fails again, and the recovery screen is still there (no blank page)
  await page.getByTestId('error-retry').click();
  await expect(page.getByTestId('error-boundary')).toBeVisible();
  await fault(page, null);
  await page.getByTestId('error-retry').click();
  // back on the marking screen with the plan intact: two exits and the people area drawn by buildRoom
  await expect(page.getByTestId('plan-canvas')).toBeVisible();
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
  await expect(page.getByTestId('next')).toBeEnabled();
  await page.goto('/diagnostics');
  await expect(page.getByTestId('diag-log')).toContainText('Injected fault: render');
});

test('a simulation worker that dies part-way is replaced and the run still completes with every trial', async ({ page }) => {
  await buildRoom(page);
  await fault(page, 'worker-once');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 120_000);
  // a whole number of batches, none lost and none counted twice; 40 people out in each run
  await expect(page.getByTestId('report-fingerprint')).toContainText(/\b(?:40|60|80|1[02468]0|200) runs/);
  await expect(page.getByTestId('result-hero')).toContainText('All 40 people get out.');
  await page.goto('/diagnostics');
  await expect(page.getByTestId('diag-log')).toContainText(/Simulation worker \d+ failed/);
});

test('if every worker keeps dying the run stops with a message a person can act on', async ({ page }) => {
  await buildRoom(page);
  await fault(page, 'worker-always');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await expect(page.getByRole('alert')).toContainText(/background worker failed/, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: /Back to marking/ })).toBeVisible();
});

test('when the device refuses to store the plan the user is told and can take the plan out as a file', async ({ page }) => {
  await page.goto('/');
  await fault(page, 'storage');
  await buildRoom(page);
  await expect(page.getByTestId('save-notice')).toContainText('Not saved to this device', { timeout: 10_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-notice-export').click()]);
  expect(download.suggestedFilename()).toMatch(/\.wayfarer\.json$/);
  // the plan is still usable in the tab
  await expect(page.getByTestId('next')).toBeEnabled();
});
