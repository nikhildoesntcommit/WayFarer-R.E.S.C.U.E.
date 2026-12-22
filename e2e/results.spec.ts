import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

test('results: the answer, the measurements, curves, doors, replay, tables and export', async ({ page }) => {
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 90_000);
  await page.waitForURL('**/results');

  // one time, the worst case beside it, and the measurements; without the AI there is no text in its place
  const seconds = async (id: string) => Number((await page.getByTestId(id).innerText()).replace(/[^0-9.]/g, ''));
  expect(await seconds('p95')).toBeGreaterThanOrEqual(await seconds('hero-typical'));
  await expect(page.getByTestId('m-exits')).toContainText('Exit A');
  await expect(page.getByTestId('m-split')).toContainText('Queueing');
  await expect(page.getByTestId('ai-none')).toBeVisible();
  await expect(page.locator('.ai-note')).toHaveCount(0);

  // RES-01: clearance curve with a readable crosshair and a table
  const chart = page.getByTestId('clearance-chart');
  await expect(chart).toBeVisible();
  await chart.locator('svg').scrollIntoViewIfNeeded();
  const box = (await chart.locator('svg').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(page.getByTestId('clearance-chart-tip')).toContainText('Everyone');
  await page.getByTestId('curve-exit').click();
  await expect(chart.locator('.chart-legend')).toContainText('Exit A');
  await page.getByTestId('curve-room').click();
  await expect(chart.locator('svg')).toBeVisible();

  await page.getByTestId('tab-doors').click();
  await expect(page.getByTestId('door-chart')).toContainText('capacity');

  // RES-05: every map has its description and a legend with units
  await page.getByTestId('tab-maps').click();
  const options = await page.getByTestId('map-pick').locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  expect(options.length).toBeGreaterThanOrEqual(10);
  for (const v of options) {
    await page.getByTestId('map-pick').selectOption(v);
    await expect(page.getByTestId('map-what')).not.toBeEmpty();
    await expect(page.getByTestId('maps').locator('.map-legend')).toContainText(/people\/m²|s\b|person-s|m\/s|band/);
  }
  // RES-11: the map on screen as a grid and as a picture
  const [grid] = await Promise.all([page.waitForEvent('download'), page.getByTestId('map-save-grid').click()]);
  expect(grid.suggestedFilename()).toMatch(/\.asc$/);
  const [png] = await Promise.all([page.waitForEvent('download'), page.getByTestId('map-save-png').click()]);
  expect(png.suggestedFilename()).toMatch(/\.png$/);

  // RES-04: the slowest trial replays from its seed and can be scrubbed
  await page.getByTestId('tab-replay').click();
  await page.getByTestId('replay-worst').click();
  await expect(page.getByTestId('replay-play')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('replay-scrub').fill('40');
  await expect(page.getByTestId('replay-clock')).not.toHaveText(/T\+0 s/);
  await page.getByTestId('replay-colour').selectOption('kind');
  await page.getByTestId('replay-colour').selectOption('exit');
  await expect(page.getByTestId('replay')).toContainText('Exit A');
  await page.getByTestId('replay-follow').fill('1');
  await expect(page.getByTestId('replay-follow-text')).toContainText(/Person 1, .*(leaves by Exit|does not get out)/);

  // RES-06, RES-11
  await page.getByTestId('tab-tables').click();
  await expect(page.getByTestId('table-exits')).toContainText('Exit A');
  await expect(page.getByTestId('table-rooms')).toBeVisible();
  await expect(page.getByTestId('table-single-failures')).toContainText('Exit A');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('csv-exits').click()]);
  expect(csv.suggestedFilename()).toMatch(/exits\.csv$/);
  await page.getByTestId('files').locator('> summary').click();
  const [maps] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-maps').click()]);
  expect(maps.suggestedFilename()).toMatch(/-maps\.zip$/);
  const [traj] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('export-trajectories').click()]);
  expect(traj.suggestedFilename()).toMatch(/trajectories\.txt$/);
});
