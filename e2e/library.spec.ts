import { expect, test } from '@playwright/test';
import { buildRoom } from './helpers';

test('library: a run is stored and reopens at once; scenarios run unattended and compare; delete has undo', async ({ page }) => {
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Narrow exit' : undefined));
  await buildRoom(page);
  await page.getByTestId('next').click();
  await page.getByTestId('view-results').click({ timeout: 90_000 });
  await page.waitForURL('**/results');
  const p95 = await page.getByTestId('p95').innerText();

  // MODEL-07: after a reload the stored result is shown without simulating again
  await page.waitForTimeout(800); // autosave debounce
  await page.reload();
  await page.waitForURL('**/results');
  await expect(page.getByTestId('p95')).toHaveText(p95, { timeout: 5_000 });

  // MODEL-05: the library lists it, with its result
  await page.goto('/');
  await expect(page.getByTestId('project')).toHaveCount(1);
  await expect(page.getByTestId('project-status')).toContainText('Last out by');

  // RES-08: a second scenario (a copy, same seed), changed, then both run unattended
  await page.getByTestId('project-scenarios').click();
  await page.getByTestId('add-scenario').first().click();
  await expect(page.getByTestId('scenario-row')).toHaveCount(2);
  await expect(page.getByTestId('scenario-row').nth(1)).toContainText('Narrow exit');
  // open the copy and change how quickly people react, through the alarm and response dialog
  await page.getByTestId('scenario-row').nth(1).getByRole('button', { name: 'Open' }).click();
  await page.waitForURL(/\/(mark|results)/);
  if (page.url().endsWith('/results')) await page.getByRole('button', { name: /Back/ }).click();
  await page.getByTestId('more').click();
  await page.getByTestId('scenario').click();
  await page.getByTestId('response-slow').check();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.waitForTimeout(800);
  await page.goto('/');
  await page.getByTestId('project-scenarios').click();
  await expect(page.getByTestId('scenario-row').nth(1)).toContainText(/out of date|not run/);
  await page.getByTestId('run-all').click();
  await expect(page.getByTestId('batch')).toBeHidden({ timeout: 120_000 });
  await expect(page.getByTestId('scenario-row').nth(1)).toContainText('current');

  // RES-07: compare
  await page.getByTestId('scenario-row').nth(0).getByRole('checkbox').check();
  await page.getByTestId('scenario-row').nth(1).getByRole('checkbox').check();
  await page.getByTestId('compare').click();
  await expect(page.getByTestId('compare-page')).toBeVisible();
  await expect(page.getByTestId('changes')).toContainText('Reaction to the alarm');
  await expect(page.getByTestId('paired')).toContainText(/B quicker in \d+ of \d+/);
  await expect(page.getByTestId('compare-chart')).toBeVisible();

  // delete with undo
  await page.goto('/');
  await page.getByTestId('project-delete').click();
  await expect(page.getByTestId('project')).toHaveCount(0);
  await page.getByTestId('undo-delete').click();
  await expect(page.getByTestId('project')).toHaveCount(1);
});
