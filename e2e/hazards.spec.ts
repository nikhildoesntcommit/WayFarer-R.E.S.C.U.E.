import { expect, test } from '@playwright/test';
import { buildRoom, dragWall, tapWorld } from './helpers';

test('hazard tools: block an exit and close a zone; the results separate trapped people from an unfinished run', async ({ page }) => {
  const mark = await buildRoom(page); // 12 x 7 m room, exits in the south wall (8, 2) and the east wall (14, 5.5), 40 people at (4..10, 4..8)
  // put the east exit out of use from the start
  await page.getByTestId('tool-block').click();
  await tapWorld(page, mark, 14, 5.5);
  await page.getByLabel(/Active from/i).fill('0');
  await page.getByRole('button', { name: 'OK' }).click();
  // close a strip of floor right across the room in front of the south exit, also from the start: nobody can reach it
  await page.getByTestId('tool-nogo').click();
  await dragWall(page, mark, [1.5, 2.6], [14.5, 3.4]); // wall to wall: a gap of a hand's width would let people sidle past
  await page.getByTestId('zone-effect-closed').check();
  await page.getByLabel(/In force from/i).fill('0');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('next').click();
  await page.waitForURL('**/simulate');
  // with nobody able to move the preview is over at once and the app goes to the results by itself
  await page.getByTestId('view-results').click({ timeout: 5_000 }).catch(() => undefined);
  await page.waitForURL('**/results', { timeout: 120_000 });
  // everyone is trapped (no way out), nobody is merely "not finished", and nobody is counted dead: a closed zone is not a deadly one
  await expect(page.getByTestId('trapped')).toHaveText(/40\.0/);
  await expect(page.getByTestId('not-finished')).toHaveText(/0\.0/);
  await expect(page.getByText('Nobody gets out', { exact: false })).toBeVisible();
});
