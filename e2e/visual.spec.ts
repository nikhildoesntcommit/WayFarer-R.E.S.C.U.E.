import { expect, test } from '@playwright/test';
import { buildRoom, toResults } from './helpers';

// Not an assertion-heavy test: it leaves screenshots in test-results/screens (not tracked) for a human to look at, desktop and phone width.
for (const vp of [{ name: 'desktop', width: 1100, height: 760 }, { name: 'phone', width: 390, height: 780 }]) {
  test(`screens at ${vp.name} width`, async ({ page, browserName }) => {
    const shots = browserName === 'chromium'; // the saved pictures come from one browser; the layout check runs in all three
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    if (shots) await page.screenshot({ path: `test-results/screens/${vp.name}-home.png` });
    await buildRoom(page);
    if (shots) await page.screenshot({ path: `test-results/screens/${vp.name}-mark.png` });
    await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
    await toResults(page, 90_000);
    await page.waitForURL('**/results');
    await page.waitForTimeout(1200);
    if (shots) await page.screenshot({ path: `test-results/screens/${vp.name}-results.png`, fullPage: true });
    // no horizontal page scroll at any width
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
