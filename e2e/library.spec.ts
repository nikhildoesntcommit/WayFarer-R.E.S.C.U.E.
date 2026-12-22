import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

test('library: a run is stored and reopens at once; scenarios run unattended and compare; delete has undo', async ({ page }) => {
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Narrow exit' : undefined));
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  const p95 = await page.getByTestId('p95').innerText();

  // MODEL-07: after a reload the stored result is shown without simulating again
  await page.waitForTimeout(800); // autosave debounce
  await page.reload();
  await page.waitForURL('**/results');
  await expect(page.getByTestId('p95')).toHaveText(p95, { timeout: 5_000 });

  // MODEL-05: the library lists it, with its result
  await page.goto('/plans');
  await expect(page.getByTestId('project')).toHaveCount(1);
  await expect(page.getByTestId('project-status')).toContainText('Usually empty after');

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
  await page.goto('/plans');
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
  await page.goto('/plans');
  await page.getByTestId('project-more').click();
  await page.getByTestId('project-delete').click();
  await expect(page.getByTestId('project')).toHaveCount(0);
  await page.getByTestId('undo-delete').click();
  await expect(page.getByTestId('project')).toHaveCount(1);
});

test('storage settings: backup, remove everything, restore', async ({ page }) => {
  await buildRoom(page);
  await page.waitForTimeout(800);
  await page.goto('/settings');
  await expect(page.getByTestId('storage-table')).toContainText('Untitled plan');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('storage-backup').click()]);
  const path = await dl.path();
  page.once('dialog', (d) => d.accept('DELETE'));
  await page.getByTestId('storage-wipe').click();
  await expect(page.getByTestId('storage-msg')).toContainText('removed');
  await page.goto('/plans');
  await expect(page.getByTestId('library-empty')).toBeVisible();
  await page.goto('/settings');
  await page.getByTestId('storage-restore-file').setInputFiles(path!);
  await expect(page.getByTestId('storage-msg')).toContainText('1 plan added');
  await page.goto('/plans');
  await expect(page.getByTestId('project')).toHaveCount(1);
});

test('templates: a gallery of example buildings; one opens as a new project and runs', async ({ page }) => {
  await page.goto('/plans');
  // they stand open while nothing has been saved yet
  await expect(page.getByTestId('templates').locator('li')).toHaveCount(11);
  await page.getByTestId('use-classroom-block').click();
  await page.waitForURL('**/mark');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  await page.goto('/plans');
  await expect(page.getByTestId('project-name')).toContainText('Classroom block');
});

test('project file: export a project with its result, import it again as a copy that is current (MODEL-08)', async ({ page }) => {
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  const p95 = await page.getByTestId('p95').innerText();
  await page.waitForTimeout(800);
  await page.goto('/plans');
  await page.getByTestId('project-more').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('project-export').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.wayfarer$/);
  await page.getByTestId('open-project-input').setInputFiles((await dl.path())!);
  await expect(page.getByTestId('import-msg')).toContainText('1 scenario and 1 stored result');
  await expect(page.getByTestId('project')).toHaveCount(2);
  // the copy opens straight to its result: the result came with it and still belongs to the plan
  await page.getByTestId('project-name').first().click();
  await page.waitForURL('**/results');
  await expect(page.getByTestId('p95')).toHaveText(p95);
});

test('scenario manager: ten scenarios run unattended, one after another, and tabulate (RES-08)', async ({ page }) => {
  let n = 0;
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? `Variant ${++n}` : undefined));
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  await page.waitForTimeout(800); // autosave debounce
  await page.goto('/plans');
  await page.getByTestId('project-scenarios').click();
  for (let k = 1; k < 10; k++) {
    await page.getByTestId('add-scenario').first().click();
    await expect(page.getByTestId('scenario-row')).toHaveCount(k + 1);
  }
  await expect(page.getByTestId('scenario-matrix')).toContainText('not run');
  await page.getByTestId('run-all').click();
  await expect(page.getByTestId('batch')).toBeVisible();
  await expect(page.getByTestId('batch')).toBeHidden({ timeout: 300_000 });
  const rows = page.getByTestId('scenario-row');
  await expect(rows).toHaveCount(10);
  for (let k = 0; k < 10; k++) {
    await expect(rows.nth(k)).toContainText('current');
    await expect(rows.nth(k).locator('td.n').first()).toHaveText(/\d/);
  }
  // all ten share the seed and the plan, so all ten give the same answer
  const p95s = await rows.evaluateAll((rs) => rs.map((r) => r.querySelector('td.n')!.textContent));
  expect(new Set(p95s).size).toBe(1);
});
