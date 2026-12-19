import { expect, test, type Page } from '@playwright/test';
import { openExample, toResults } from './helpers';

/**
 * The demo flow. Main must always be ready to show, so these are the paths a demonstration takes, end to end, in every
 * browser engine: a template simulated to results and a report; a scan becoming a plan that runs; a regional scenario on
 * the map; and the whole thing again with the network off after one visit. If this file fails, main is not demo-ready.
 */

async function noErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function templateToReport(page: Page): Promise<void> {
  await openExample(page, 'classroom-block');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 120_000);
  await page.waitForURL('**/results');
  await expect(page.getByTestId('p95')).toHaveText(/\d/);
  await expect(page.getByTestId('indicators')).toBeVisible();
  await expect(page.getByTestId('workspace')).toBeVisible();
  await page.getByTestId('open-report').click();
  await page.waitForURL('**/report');
  await expect(page.getByTestId('report-fingerprint')).toContainText('Plan fingerprint');
  await expect(page.getByTestId('report-scan')).toHaveCount(0); // a drawn template has no capture appendix
}

test.describe('demo flow', () => {
  test('template, simulate, results, report', async ({ page }) => {
    const errors = await noErrors(page);
    await templateToReport(page);
    expect(errors).toEqual([]);
  });

  test('scan path: a practice scan becomes a plan, is marked and simulated', async ({ page }) => {
    const errors = await noErrors(page);
    await page.goto('/scan');
    await page.getByTestId('scan-practice').click();
    await page.getByTestId('room-start').click();
    await expect(page.getByTestId('room-stats')).toContainText(/100% walked/, { timeout: 60_000 });
    await page.getByTestId('room-finish').click();
    await page.getByTestId('room-use').click();
    await page.waitForURL('**/scan/setup');
    await page.getByTestId('setup-people').fill('25');
    await page.getByTestId('setup-simulate').click();
    await page.waitForURL('**/simulate');
    await toResults(page, 120_000);
    await page.waitForURL('**/results');
    await expect(page.getByTestId('p95')).toHaveText(/\d/);
    // SCAN-09: the report says how the room was captured, and that this one was not a real measurement
    await page.getByTestId('open-report').click();
    await page.waitForURL('**/report');
    const appendix = page.getByTestId('report-scan');
    await expect(appendix).toContainText('Practice scan');
    await expect(appendix).toContainText('not a measurement of anything real');
    await expect(appendix).toContainText(/Coverage\s*\d+ % of the outline/);
    await expect(appendix).toContainText(/Inferred walls/);
    expect(errors).toEqual([]);
  });

  test('map path: a regional scenario to results', async ({ page }) => {
    const errors = await noErrors(page);
    await page.goto('/');
    await page.getByTestId('tile-map').click();
    await page.getByTestId('kind-cyclone').click();
    await page.getByTestId('lat').fill('19.8');
    await page.getByTestId('lon').fill('85.8');
    await page.getByTestId('lon').press('Enter');
    await page.getByTestId('compute').click();
    await expect(page.getByTestId('affected-pop')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('begin-sim').click();
    await page.waitForURL('**/results', { timeout: 120_000 });
    await expect(page.getByTestId('p95')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('offline after one visit: a template runs to its report with the network off', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((res) => navigator.serviceWorker.addEventListener('controllerchange', () => res(), { once: true }));
      }
    }).catch(() => undefined);
    await page.waitForFunction(async () => (await caches.keys()).some((k) => k.includes('precache')), undefined, { timeout: 60_000 });
    await page.waitForTimeout(3000);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    try {
      await page.reload();
      await templateToReport(page);
    } finally {
      await context.setOffline(false);
    }
  });
});
