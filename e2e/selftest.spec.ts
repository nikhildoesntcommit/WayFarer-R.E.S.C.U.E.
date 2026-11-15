import { expect, test } from '@playwright/test';

// ENG-16: the engine must give bit-identical results in every browser engine. This test runs in each Playwright project
// (Chromium, Firefox, WebKit); the recorded results it compares with were produced by Node.
test('this browser reproduces the recorded results bit for bit', async ({ page, browserName }) => {
  await page.goto('/diagnostics');
  await page.getByTestId('selftest-run').click();
  for (const id of ['two-exits', 'rooms-zone-fire', 'demo']) {
    await expect(page.getByTestId(`selftest-${id}`), `${browserName}: ${id}`).toHaveAttribute('data-state', 'same', { timeout: 120_000 });
  }
  await expect(page.getByTestId('selftest-ok')).toBeVisible();
  await expect(page.getByTestId('selftest-bad')).toHaveCount(0);
});
