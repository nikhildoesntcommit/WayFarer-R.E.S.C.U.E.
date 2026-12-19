import { expect, test } from '@playwright/test';
import { hasWebGL, NEEDS_WEBGL, standInDepthCamera } from './helpers';

// What a person sees when the camera scan cannot start or is stopped by the phone (robustness, Workstream I).

test('the camera refused: it says so, and how to allow it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'xr', {
      configurable: true,
      value: { isSessionSupported: async () => true, requestSession: async () => { throw new DOMException('Permission denied', 'NotAllowedError'); } },
    });
  });
  await page.goto('/scan/room');
  await page.getByTestId('room-start').click();
  await expect(page.getByRole('alert')).toContainText('The camera was not allowed');
  await expect(page.getByRole('alert')).toContainText('press Start again');
  await expect(page.getByTestId('room-start')).toBeEnabled();
});

test('no AR in this browser: it says why, and offers the other ways', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'xr', { configurable: true, value: { isSessionSupported: async () => false, requestSession: async () => { throw new Error('no'); } } });
  });
  await page.goto('/scan/room');
  await expect(page.getByTestId('room-unsupported-why')).toContainText('It needs Chrome');
  await expect(page.getByRole('link', { name: 'Use the corner scan' })).toBeVisible();
});

test('the phone ends the AR session part way: what was measured is kept and it says what happened', async ({ page }) => {
  await standInDepthCamera(page);
  await page.goto('/scan/room');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText(/4 corners/, { timeout: 60_000 });
  // what Chrome does when the app goes to the background or the screen locks
  await page.evaluate(() => (window as unknown as { __endXr: () => void }).__endXr());
  await expect(page.getByTestId('room-cut-short')).toContainText('The phone stopped the AR session');
  await expect(page.getByTestId('room-review')).toContainText(/4 corners/);
  await expect(page.getByTestId('room-use')).toBeEnabled();
});

test('in AR the prompts are said aloud, and the Speak box turns them off', async ({ page }) => {
  await standInDepthCamera(page);
  await page.addInitScript(() => {
    const said: string[] = [];
    (window as unknown as { __said: string[] }).__said = said;
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speaking: false, cancel: () => undefined, speak: (u: { text: string }) => said.push(u.text) } });
  });
  await page.goto('/scan/room');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-speak')).toBeChecked();
  // the stand-in phone spins on the spot far faster than anyone should turn
  await expect.poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' | ')), { timeout: 20_000 }).toContain('Turn more slowly');
  await page.getByTestId('room-speak').uncheck();
  const n = await page.evaluate(() => (window as unknown as { __said: string[] }).__said.length);
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { __said: string[] }).__said.length)).toBe(n);
});
