import { expect, test } from '@playwright/test';
import { buildRoom, dragWall, toResults } from './helpers';

test('assembly area: drawn outside, and results give the time everyone is there (ENG-10)', async ({ page }) => {
  const mark = await buildRoom(page);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByTestId('tool-assembly').click();
  await dragWall(page, mark, [15.5, 3], [17.5, 8]); // just east of the building
  await page.getByTestId('assembly-label').fill('Staff car park');
  await page.getByRole('button', { name: 'OK' }).click();
  // RES-09: a target time, deliberately too short
  await page.getByTestId('more').click();
  await page.getByTestId('scenario').click();
  await page.getByTestId('target-time').fill('0.5');
  await page.getByTestId('target-source').fill('Test target');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  await expect(page.getByTestId('assembly-p95')).toBeVisible();
  const out = Number((await page.getByTestId('p95').innerText()).replace(/[^0-9.]/g, ''));
  const at = Number((await page.getByTestId('assembly-p95').innerText()).replace(/[^0-9.].*$/s, ''));
  expect(at).toBeGreaterThan(out);
  await expect(page.getByTestId('indicator-time')).toHaveAttribute('data-state', 'serious');
  await expect(page.getByTestId('indicator-time')).toContainText('over the');
});
