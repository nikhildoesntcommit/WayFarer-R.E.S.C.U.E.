import { expect, test } from '@playwright/test';
import { dragWall, tapWorld } from './helpers';

test('door dialog: kind, lock and capacity basis, with the capacity and its source shown live (ENG-12)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await dragWall(page, canvas, [2, 2], [14, 2]);
  await dragWall(page, canvas, [14, 2], [14, 9]);
  await dragWall(page, canvas, [14, 9], [2, 9]);
  await dragWall(page, canvas, [2, 9], [2, 2]);
  await page.getByTestId('tool-door').click();
  await tapWorld(page, canvas, 8, 2);
  await expect(page.getByTestId('door-capacity')).toContainText('SFPE');
  await page.getByText('Kind of door, lock and capacity').click();
  await page.getByTestId('door-type').selectOption('turnstile');
  await expect(page.getByTestId('door-capacity')).toContainText('ASSUMED');
  await page.getByTestId('door-basis').selectOption('measured');
  await expect(page.getByRole('button', { name: 'OK' })).toBeDisabled(); // a measured basis needs its value
  await page.getByTestId('door-pps').fill('0.7');
  await expect(page.getByTestId('door-capacity')).toContainText('0.70 people per second');
  await page.getByTestId('door-locked').fill('120');
  await page.getByRole('button', { name: 'OK' }).click();
  // open it again: what was set is kept
  await tapWorld(page, canvas, 8, 2);
  await expect(page.getByTestId('door-type')).toHaveValue('turnstile');
  await expect(page.getByTestId('door-locked')).toHaveValue('120');
});
