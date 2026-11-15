import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } }); // a device that has never opened the app

test('first run: the statement of intended use is shown once, must be acknowledged, and is not shown again', async ({ page }) => {
  await page.goto('/');
  const notice = page.getByTestId('intended-use');
  await expect(notice).toContainText('planning aid');
  await expect(notice).toContainText('not a certification');
  await expect(notice).toContainText('not yet been compared with real evacuations');
  await page.getByTestId('intended-use-ok').click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('link', { name: /Draw a layout/i })).toBeVisible();
  await expect(page.getByTestId('intended-use')).toHaveCount(0);
  // it stays available: Help carries the same text
  await page.goto('/help');
  await page.getByTestId('help-tab-build').click().catch(() => undefined);
  await expect(page.getByTestId('help-intended-use').first()).toContainText('planning aid');
});
