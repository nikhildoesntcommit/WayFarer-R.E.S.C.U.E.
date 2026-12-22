import { expect, test } from '@playwright/test';
import { openExample } from './helpers';

test('a building opened while the last one is still loading is kept, not replaced, and is saved', async ({ page }) => {
  await openExample(page, 'classroom-block');
  await page.waitForTimeout(1500); // saved half a second after the last change
  // from here on the last building is slow to come out of storage (attached pictures, a busy phone)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('slow-once')) return;
    sessionStorage.setItem('slow-once', '1');
    const listen = IDBRequest.prototype.addEventListener;
    IDBRequest.prototype.addEventListener = function (this: IDBRequest, type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) {
      // the sign-off names are read together with the last building, and the app waits for both
      const held = type === 'success' && typeof fn === 'function' && this.source instanceof IDBObjectStore && this.source.name === 'settings';
      listen.call(this, type, held ? (e: Event) => setTimeout(() => fn.call(this, e), 4000) : fn, o);
    } as typeof listen;
  });
  await page.goto('/plans');
  if (!(await page.getByTestId('templates').isVisible())) await page.getByTestId('show-templates').click();
  await page.getByTestId('use-clinic').click();
  await page.waitForURL('**/mark');
  const name = page.getByRole('textbox', { name: 'Plan name' });
  await expect(name).toHaveValue('Clinic');
  await page.waitForTimeout(6000);
  await expect(name).toHaveValue('Clinic');
  await page.reload();
  await expect(name).toHaveValue('Clinic');
});
