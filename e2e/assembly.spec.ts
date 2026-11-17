import { expect, test } from '@playwright/test';
import { buildRoom, dragWall } from './helpers';

test('assembly area: drawn outside, and results give the time everyone is there (ENG-10)', async ({ page }) => {
  const mark = await buildRoom(page);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByTestId('tool-assembly').click();
  await dragWall(page, mark, [15.5, 3], [17.5, 8]); // just east of the building
  await page.getByTestId('assembly-label').fill('Staff car park');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('next').click();
  await page.getByTestId('view-results').click({ timeout: 90_000 });
  await page.waitForURL('**/results');
  await expect(page.getByTestId('assembly-p95')).toBeVisible();
  const out = Number((await page.getByTestId('p95').innerText()).replace(/[^0-9.]/g, ''));
  const at = Number((await page.getByTestId('assembly-p95').innerText()).replace(/[^0-9.].*$/s, ''));
  expect(at).toBeGreaterThan(out);
});
