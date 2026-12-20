import { expect, test } from '@playwright/test';
import { openExample } from './helpers';

test('when the preview ends before the other runs, the screen says what is going on and how far it is', async ({ page }) => {
  // runs that take long after the preview: hold the workers' answers back once the first recorded run has arrived
  await page.addInitScript(() => {
    const Real = window.Worker;
    const held: (() => void)[] = [];
    let hold = true;
    (window as unknown as { letGo: () => void }).letGo = () => { hold = false; held.splice(0).forEach((f) => f()); };
    window.Worker = class extends Real {
      set onmessage(fn: ((this: Worker, ev: MessageEvent) => unknown) | null) {
        super.onmessage = fn && ((ev: MessageEvent) => { const go = () => fn.call(this, ev); if (hold && location.pathname.endsWith('/simulate') && (ev.data as { type?: string }).type === 'done') held.push(go); else go(); });
      }
      get onmessage() { return super.onmessage; }
    };
  });
  await openExample(page);
  await page.goto('/simulate');
  const card = page.getByTestId('finishing');
  await expect(card).toHaveCount(0); // people are still leaving
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText('Repeating the evacuation');
  await expect(page.getByTestId('finishing-count')).toContainText(/^\d+ of up to 200 runs$/);
  await page.screenshot({ path: 'test-results/screens/finishing.png' });
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await page.waitForURL('**/results', { timeout: 0 });
});
