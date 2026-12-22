import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

test('what-if, then the report as data that can be verified', async ({ page }) => {
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  const worst = async () => Number((await page.getByTestId('p95').innerText()).replace(/[^0-9.]/g, ''));
  const before = await worst();

  // what-if: test a change and keep it; the page then shows the changed building
  await page.getByTestId('open-whatif').click();
  await page.locator('#whatif-pick').selectOption({ index: 1 });
  await expect(page.getByTestId('whatif-table')).toBeVisible({ timeout: 90_000 });
  await page.getByTestId('keep-change').click();
  await expect(page.getByTestId('whatif-table')).toHaveCount(0);
  expect(await worst()).toBeLessThanOrEqual(before * 1.1);
  await expect(page.getByTestId('m-exits')).toContainText('Exit A');

  await page.getByLabel('Prepared by').fill('P. Preparer');
  await page.getByTestId('files').locator('> summary').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('share-json').click()]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await expect(page.getByTestId('report-fingerprint')).toContainText('Plan fingerprint');

  // REP-04: the JSON copy verifies against the plan in the library
  const reportPath = await download.path();
  await page.goto('/plans');
  await page.getByTestId('verify-report-file').setInputFiles(reportPath!);
  await expect(page.getByTestId('verify-result')).toContainText('The report is intact');
});
