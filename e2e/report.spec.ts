import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

test('what-if, report, print-to-PDF and JSON export', async ({ page, browserName }) => {
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  // ANL-08: indicators, each with its basis, instead of one word for the building
  await expect(page.getByTestId('indicators')).toBeVisible();
  await expect(page.getByTestId('indicator-everyone-out')).toBeVisible();
  const before = Number((await page.getByTestId('p95').innerText()).replace(/[^0-9.]/g, ''));

  // what-if: take the first finding that carries an automatic change
  const tryIt = page.getByTestId('try-this').first();
  if (await tryIt.isVisible().catch(() => false)) {
    await tryIt.click();
    await expect(page.getByTestId('whatif-table')).toBeVisible({ timeout: 90_000 });
    await page.getByTestId('keep-change').click();
    const after = Number((await page.getByTestId('p95').innerText()).replace(/[^0-9.]/g, ''));
    expect(Number.isFinite(after)).toBe(true);
    expect(after).toBeLessThanOrEqual(before * 1.05);
  }

  await page.getByTestId('open-report').click();
  await page.waitForURL('**/report');
  // the advice: changes are tried on this plan, and every one of them is listed with what it did
  await expect(page.getByTestId('insights')).toBeVisible({ timeout: 150_000 });
  expect(await page.locator('.insight').count()).toBeGreaterThan(1);
  await expect(page.getByTestId('tried-close').first()).toContainText(/longer|left inside|no clear difference/);
  await expect(page.getByTestId('plan-sketch')).toContainText('Exit A');
  // the figures are folded away, and on paper they are not
  await expect(page.getByTestId('report-figures').getByText('Median time (P50)')).toBeHidden();
  await page.getByLabel('Prepared by (name)').fill('P. Preparer');
  await page.getByLabel('Checked by (name)').fill('C. Checker');
  await page.getByLabel('Approved by (name)').fill('A. Approver');
  await expect(page.getByTestId('sign-preparedBy')).toContainText('P. Preparer');
  await expect(page.getByTestId('sign-checkedBy')).toContainText('C. Checker');
  await expect(page.getByTestId('sign-approvedBy')).toContainText('A. Approver');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('share-json').click()]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await expect(page.getByTestId('report-fingerprint')).toContainText('Plan fingerprint');

  // REP-04: the JSON copy verifies against the plan in the library
  const reportPath = await download.path();
  await page.goto('/plans');
  await page.getByTestId('verify-report-file').setInputFiles(reportPath!);
  await expect(page.getByTestId('verify-result')).toContainText('The report is intact');
  await page.goBack();
  await page.goto('/report');
  await page.waitForURL(/report|results|simulate/);
  if (!page.url().endsWith('/report')) return;

  if (browserName !== 'chromium') return; // printing to a PDF file is a Chromium feature of the test tool
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(page.getByTestId('report-figures').getByText('Median time (P50)')).toBeVisible();
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  expect(pdf.length).toBeGreaterThan(5_000);
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  mkdirSync('test-results/screens', { recursive: true });
  writeFileSync('test-results/screens/report.pdf', pdf);
});
