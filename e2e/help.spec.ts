import { expect, test } from '@playwright/test';
import { HELP_TOPICS } from '../src/help/topics';
import { toResults } from './helpers';

/**
 * DOC-02. In-context help: a "?" says what a tool, a result or a view is, in place, and "More" opens the right part of
 * the Help page over the screen, which closes back to the same screen with nothing lost.
 */
test('a tool says what it is, and More opens its Help section over the editor without leaving it (DOC-02)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('tool-wall').click();
  const info = page.getByTestId('info-tool.wall');
  await info.locator('summary').click();
  await expect(info.getByRole('note')).toContainText(HELP_TOPICS['tool.wall'].what);
  // a tap elsewhere closes it
  await page.getByTestId('tool-room').click();
  const room = page.getByTestId('info-tool.room');
  await expect(room.getByRole('note')).toBeHidden();
  await room.locator('summary').click();
  await expect(room.getByRole('note')).toContainText(HELP_TOPICS['tool.room'].what);
  await room.getByTestId('info-more').click();

  const sheet = page.getByTestId('help-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('help-tab-guide')).toHaveAttribute('aria-selected', 'true');
  await expect(sheet.locator('#help-draw')).toBeInViewport();
  const url = page.url();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  expect(page.url()).toBe(url);
  await expect(page.getByTestId('tool-room')).toHaveAttribute('aria-pressed', 'true');
});

test('every results view and the simulation figures say what they are (DOC-02)', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('show-templates').click();
  await page.getByTestId('use-classroom-block').click();
  await page.waitForURL('**/mark');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await page.getByTestId('info-sim.p95').locator('summary').click();
  await expect(page.getByTestId('info-sim.p95').getByRole('note')).toContainText('95 out of 100');
  await toResults(page);
  await page.waitForURL('**/results');
  await expect(page.getByTestId('info-results.findings')).toBeVisible();
  await expect(page.getByTestId('info-results.indicators')).toBeVisible();
  for (const tab of ['time', 'spread', 'unknowns', 'doors', 'maps', 'replay', 'tables', 'export'] as const) {
    await page.getByTestId(`tab-${tab}`).click();
    const info = page.getByTestId(`info-results.tab.${tab}`);
    await info.locator('summary').click();
    await expect(info.getByRole('note')).toContainText(HELP_TOPICS[`results.tab.${tab}`].what);
    await info.locator('summary').click();
  }
});

test('the Help page opens at a section named in the address, and lists the settings from the same texts (DOC-02)', async ({ page }) => {
  await page.goto('/help#help-results');
  await expect(page.getByTestId('help-tab-guide')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#help-results')).toBeInViewport();
  await expect(page.getByTestId('help-settings')).toContainText(HELP_TOPICS['setting.colourBlind'].what);
  await page.goto('/settings');
  await expect(page.getByRole('main')).toContainText(HELP_TOPICS['setting.colourBlind'].what);
});
