import { expect, test, type Request } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

/**
 * PLAT-07: no request leaves the device unless the user asked for a download. Every request made while drawing,
 * simulating, reading results, comparing, making a report and using the map must go to the app's own origin.
 */
test('network silence: the whole building and map workflow talks only to its own origin', async ({ page, baseURL }) => {
  const own = new URL(baseURL!).origin;
  const foreign: string[] = [];
  const watch = (r: Request) => {
    const u = r.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return;
    if (new URL(u).origin !== own) foreign.push(`${r.method()} ${u}`);
  };
  page.on('request', watch);
  page.context().on('request', watch); // workers and the service worker too

  await buildRoom(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 90_000);
  await page.waitForURL('**/results');
  for (const tab of ['time', 'spread', 'doors', 'replay', 'tables']) await page.getByTestId(`tab-${tab}`).click();
  await page.getByTestId('open-report').click();
  await page.waitForURL('**/report');
  await page.goto('/');
  await page.getByRole('link', { name: /Use the map/i }).click();
  await page.waitForURL('**/map');
  await page.waitForTimeout(2_000); // tiles and region data load from the app's own files
  await page.goto('/help');
  await page.goto('/settings');
  expect(foreign, 'requests to other hosts').toEqual([]);
});
