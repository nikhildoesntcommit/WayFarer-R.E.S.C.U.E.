import { expect, test } from '@playwright/test';
import { toResults } from './helpers';

// a device that has never taken the tour
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [] }] } });

test('DOC-01: the guided project from Home to a tested change, then replayed from Help', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/');
  await page.getByTestId('home-tour').click();
  const coach = page.getByTestId('tour');

  // 1: the example building opens by itself
  await page.waitForURL('**/mark');

  // 2: run it
  await expect(coach).toHaveAttribute('data-step', 'run');
  await expect(coach).toContainText('Step 2 of 4');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await expect(coach).toContainText('View results');
  await toResults(page, 150_000);

  // 3: read one finding
  await expect(coach).toHaveAttribute('data-step', 'read');
  await page.getByTestId('finding').first().getByTestId('evidence-toggle').click();
  await expect(page.getByTestId('evidence').first()).toBeVisible();

  // 4: try one change (this building raises no finding with a change of its own: What-if offers the standard one)
  await expect(coach).toHaveAttribute('data-step', 'change');
  await page.getByTestId('open-whatif').click();
  const pick = page.locator('#whatif-pick');
  await pick.selectOption({ index: 1 });
  await expect(page.getByTestId('whatif-table')).toBeVisible({ timeout: 150_000 });
  await expect(coach).toHaveAttribute('data-step', 'done');
  await page.keyboard.press('Escape'); // close the comparison
  await expect(page.getByTestId('whatif-table')).toHaveCount(0);
  await page.getByTestId('tour-finish').click();
  await expect(coach).toHaveCount(0);

  // finished: it stays away
  await page.goto('/');
  await expect(page.getByTestId('tour')).toHaveCount(0);

  // replayable from Help
  await page.goto('/help');
  await page.getByTestId('help-tour').click();
  await page.waitForURL('**/mark');
  await expect(page.getByTestId('tour')).toHaveAttribute('data-step', 'run');
});

test('DOC-01: the tour can be ended part way and stays away', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('home-tour').click();
  await page.waitForURL('**/mark');
  await expect(page.getByTestId('tour')).toHaveAttribute('data-step', 'run');
  await page.getByTestId('tour-end').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('tour')).toHaveCount(0);
});
