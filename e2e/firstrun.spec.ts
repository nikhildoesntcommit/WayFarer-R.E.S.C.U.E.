import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } }); // a device that has never opened the app

test('first run: the app opens ready to use, with nothing in the way; the safety warning is in Help only', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('room-trial')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page.getByTestId('home')).not.toContainText(/cannot certify/i);
  await page.goto('/help');
  await expect(page.getByTestId('help-intended-use')).toContainText('cannot certify that a building is safe');
});

test('the room on Home answers with a time, and more people make it longer', async ({ page }) => {
  await page.goto('/');
  const answer = page.getByTestId('trial-answer');
  const seconds = async () => Number(/Usually (\d+) seconds/.exec((await answer.textContent()) ?? '')?.[1] ?? NaN);
  await expect.poll(seconds, { timeout: 60_000 }).toBeGreaterThan(20);
  const before = await seconds();
  await page.getByTestId('trial-people').fill('70');
  await expect.poll(seconds, { timeout: 60_000 }).toBeGreaterThan(before + 10);
  await page.getByTestId('trial-edit').click();
  for (const step of ['furnish', 'mark']) { await page.waitForURL(`**/scan/${step}`); await page.getByTestId('flow-next').click(); }
  await expect(page.getByTestId('check-people')).toHaveText('70');
});
