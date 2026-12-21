import { expect, test } from '@playwright/test';
import { buildRoom, openExample, toResults } from './helpers';

test('the room on Home never shows one room beside the numbers of another, and says when it cuts the people', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('trial-answer')).toContainText(/Usually/);
  await expect(page.getByTestId('dot-key')).toContainText(/Waiting/);
  await page.getByTestId('trial-people').fill('60');
  await expect(page.getByTestId('trial-count')).toHaveText('60 inside');
  await expect(page.getByTestId('trial-count')).toHaveText(/of 60 out/);
  await page.getByTestId('trial-room').fill('0'); // 4 × 3 m
  await expect(page.getByTestId('trial-cut')).toContainText(/At most 12 people fit in 4 × 3 m.*not 60/);
});

test('"Draw a layout" starts a new plan, whatever was open', async ({ page }) => {
  await buildRoom(page);
  const name = page.getByLabel('Plan name');
  await name.fill('The old plan');
  await page.waitForTimeout(900); // the autosave
  // opened by its address, as from a link in another tab: the last plan is put back while the app starts
  await page.goto('/draw?new=1');
  await expect(name).toHaveValue('Untitled plan');
  await expect(page).toHaveURL(/\/draw$/);
  await expect(page.getByTestId('next')).toBeDisabled();
  await page.goto('/plans');
  await expect(page.getByText('The old plan').first()).toBeVisible(); // and the old one is as it was
});

test('a result opened again from Home still says how many people queued', async ({ page }) => {
  await openExample(page);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 120_000);
  const before = await page.getByTestId('measures').innerText();
  await page.goto('/');
  await page.getByTestId('recent-plan').first().click();
  await expect(page.getByTestId('measures')).toBeVisible();
  expect(await page.getByTestId('measures').innerText()).toBe(before);
});

test('S.C.O.U.T.: a typed count is one entry, and more people than fit are not simulated', async ({ page }) => {
  await page.goto('/scout');
  await expect(page.getByTestId('scout-simulate')).toBeDisabled();
  await page.getByLabel("Count on the device's screen").fill('500');
  await page.getByTestId('scout-manual').click();
  await expect(page.getByTestId('scout-occ')).toHaveText('500');
  await expect(page.getByTestId('scout-log').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('scout-too-many')).toContainText(/500 people do not fit.*at most 189/);
  await expect(page.getByTestId('scout-simulate')).toBeDisabled();
  await page.getByLabel("New count from the device's screen").fill('1');
  await page.getByTestId('scout-set').click();
  await expect(page.getByTestId('scout-simulate')).toHaveText('Simulate 1 person now');
  await expect(page.getByTestId('scout-safe-why')).toContainText(/room for 35/);
});

test('at 500 px every tool is in view, and the next step does not cover the plan', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 860 });
  await page.goto('/');
  await expect(page.locator('.tabbar').getByTestId('nav-scout')).toBeVisible();
  await expect(page.locator('.tabbar').getByTestId('nav-map')).toHaveCount(0); // it is opened from Home
  await expect(page.getByRole('link', { name: /Disaster map/ }).first()).toBeAttached();
  await page.goto('/draw?new=1');
  const canvas = (await page.locator('.canvas-area').boundingBox())!;
  const next = (await page.getByTestId('next-fab').boundingBox())!;
  expect(next.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
  for (const b of await page.locator('.toolbar .btn').all()) {
    const box = (await b.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(500);
  }
});
