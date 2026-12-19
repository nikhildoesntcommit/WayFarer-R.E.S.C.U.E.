import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

test('results workspace: curves, spread, doors, replay, tables, export and the why behind every number', async ({ page }) => {
  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 90_000);
  await page.waitForURL('**/results');

  // RES-16: every figure in the key numbers has its why
  const whys = page.locator('[data-testid^="why-"]');
  expect(await whys.count()).toBeGreaterThanOrEqual(10);
  await page.getByTestId('why-p95').locator('summary').click();
  await expect(page.getByTestId('why-p95')).toContainText('Plan fingerprint');
  await page.getByTestId('why-p95').locator('summary').click();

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

  // RES-02, RES-03
  await page.getByTestId('tab-spread').click();
  await expect(page.getByTestId('hist-last')).toBeVisible();
  // UQ-03, UQ-04, UQ-08: which unknown matters, the two bands, and what the worst trials share
  await page.getByTestId('tab-unknowns').click();
  await expect(page.getByTestId('tornado-table').locator('tbody tr')).toHaveCount(4);
  await expect(page.getByTestId('band-knowledge')).toContainText(/s|min/);
  await expect(page.getByTestId('band-variability')).toContainText(/s|min/);
  await expect(page.getByTestId('uq-tail')).toContainText('slowest trials');
  await expect(page.getByTestId('uq-panel')).not.toContainText(/exit-[a-z0-9]|area-[a-z0-9]|cluster-/);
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
  await page.getByTestId('tab-export').click();
  const [maps] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-maps').click()]);
  expect(maps.suggestedFilename()).toMatch(/-maps\.zip$/);
  const [traj] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('export-trajectories').click()]);
  expect(traj.suggestedFilename()).toMatch(/trajectories\.txt$/);
});
