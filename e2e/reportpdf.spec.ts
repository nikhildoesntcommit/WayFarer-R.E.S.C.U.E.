import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { toResults } from './helpers';

/** An example building, run, and on the report screen. */
async function toReport(page: Page, template = 'classroom-block') {
  await page.goto('/');
  await page.getByTestId('show-templates').click();
  await page.getByTestId(`use-${template}`).click();
  await page.waitForURL('**/mark');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 150_000);
  await page.getByTestId('open-report').click();
  await page.waitForURL('**/report');
}

async function savePdf(page: Page): Promise<{ bytes: Buffer; ms: number }> {
  const t0 = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('download-pdf').click()]);
  const ms = Date.now() - t0;
  expect(download.suggestedFilename()).toMatch(/^wayfarer-.*\.pdf$/);
  return { bytes: readFileSync((await download.path())!), ms };
}

const headings = (pdf: Buffer) => (pdf.toString('latin1').match(/\/S \/H1 /g) ?? []).length;

test('REP-01: the report downloads as a tagged PDF, with only the sections chosen', async ({ page }) => {
  test.setTimeout(240_000);
  await toReport(page);
  await page.getByLabel('Prepared by (name)').fill('P. Preparer');
  const all = await savePdf(page);
  const raw = all.bytes.toString('latin1');
  expect(raw.startsWith('%PDF-1.7')).toBe(true);
  expect(raw).toContain('/StructTreeRoot');
  expect(raw).toContain('/MarkInfo << /Marked true >>');
  expect(all.bytes.length).toBeGreaterThan(50_000);
  await expect(page.getByTestId('pdf-status')).toContainText('made on this device');
  const full = headings(all.bytes);

  // leave two sections out
  await page.getByTestId('report-sections').locator('summary').click();
  await page.getByTestId('section-validation').uncheck();
  await page.getByTestId('section-method').uncheck();
  const fewer = await savePdf(page);
  expect(headings(fewer.bytes)).toBe(full - 2);
});

test('REP-01: made offline, and within 20 s on a slow phone (4 x CPU slowdown)', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'CPU slowdown is a Chromium feature');
  test.setTimeout(300_000);
  // install the app (the fonts come from the offline cache)
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; }).catch(() => undefined);
  await page.waitForFunction(async () => (await caches.keys()).some((k) => k.includes('precache')), undefined, { timeout: 60_000 });
  await page.waitForTimeout(3000);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await toReport(page, 'stadium-stand');

  await context.setOffline(true);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const { bytes, ms } = await savePdf(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await context.setOffline(false);
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(bytes.toString('latin1'))![1]);
  console.log(`PDF report: ${pages} pages, ${Math.round(bytes.length / 1024)} KB, ${ms} ms at 4 x CPU slowdown, offline`);
  expect(pages).toBeGreaterThan(10);
  expect(ms).toBeLessThan(20_000);
});
