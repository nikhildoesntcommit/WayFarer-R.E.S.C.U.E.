import { expect, test } from '@playwright/test';
import { toResults } from './helpers';

/**
 * EDIT-21: a keyboard and screen-reader user builds a room, gives it a way out, puts people in it and runs it, with the
 * outline alone: every control found by its accessible name, every value typed, the canvas never touched.
 */
test('the outline alone: a room built, a door added, people placed and the plan run, by keyboard (EDIT-21)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('plan-canvas').waitFor();
  await page.keyboard.press('o');
  const outline = page.getByRole('complementary', { name: 'Plan outline' });
  await expect(outline).toBeVisible();
  const say = page.getByTestId('announce');

  // a 12 x 8 m room with its lower-left corner at (0, 0)
  await outline.getByLabel('Width (m)').first().fill('12');
  await outline.getByLabel('Depth (m)').fill('8');
  await outline.getByLabel('Depth (m)').press('Enter');
  await expect(say).toContainText('Add room. 4 walls, 0 doors');
  await expect(outline.getByRole('heading', { name: 'Rooms (1)' })).toBeVisible();
  await expect(outline.getByText(/Room 1, 9\d m², 0 doors/)).toBeVisible();

  // a 1.2 m door in the east wall, in its middle
  await outline.getByLabel('In wall').selectOption({ label: (await outline.getByLabel('In wall').locator('option', { hasText: 'east side' }).innerText()) });
  await outline.getByLabel('Width (m)').last().fill('1.2');
  await outline.getByRole('button', { name: 'Add door' }).click();
  await expect(say).toContainText('Add door. 4 walls, 1 doors (1 to the outside)');
  await expect(outline.getByText(/Exit 1, 1.20 m wide, in wall \d, 4.0 m from its start, leads outside/)).toBeVisible();

  // select it from the list: the canvas selection follows, and it is spoken
  await outline.getByRole('button', { name: /^Select Exit 1/ }).click();
  await expect(say).toContainText('Selected: Exit 1, 1.20 m wide');

  // the people layer, by the keyboard
  await expect(page.getByTestId('next')).toBeEnabled();
  await page.getByTestId('next').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/mark$/);
  if (!(await page.getByRole('complementary', { name: 'Plan outline' }).isVisible())) await page.getByTestId('outline-toggle').click();
  await page.getByRole('button', { name: 'Put people in this room…' }).click();
  // the form takes the focus as it opens; Tab moves through it
  const form = page.getByRole('dialog', { name: 'New people area' });
  await expect(form).toBeFocused();
  await form.getByLabel('People in this area').fill('30');
  await form.getByLabel('People in this area').press('Enter');
  await expect(say).toContainText('30 people');
  await expect(page.getByRole('complementary', { name: 'Plan outline' }).getByRole('heading', { name: 'People (1 groups)' })).toBeVisible();

  // run it
  await expect(page.getByTestId('next')).toBeEnabled();
  await page.getByTestId('next').focus();
  await page.keyboard.press('Enter');
  await toResults(page, 180_000);
  await expect(page.getByText(/everyone out|evacuat/i).first()).toBeVisible();
});

test('the canvas can be walked by keyboard: ] and [ select each object in turn and say what it is (EDIT-21)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('plan-canvas').waitFor();
  await page.keyboard.press('o');
  const outline = page.getByRole('complementary', { name: 'Plan outline' });
  await outline.getByLabel('Depth (m)').press('Enter');
  await outline.getByRole('button', { name: 'Close the outline' }).click();
  await page.locator('body').focus();
  await page.keyboard.press(']');
  await expect(page.getByTestId('announce')).toContainText(/Selected: Wall 1, \w+ side, 10.0 m/);
  await page.keyboard.press(']');
  await expect(page.getByTestId('announce')).toContainText(/Selected: Wall 2/);
  await page.keyboard.press('[');
  await expect(page.getByTestId('announce')).toContainText(/Selected: Wall 1/);
  // Delete removes it, and that is spoken too
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('announce')).toContainText('3 walls');
});
