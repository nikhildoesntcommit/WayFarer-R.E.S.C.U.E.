import { expect, test } from '@playwright/test';

test('settings apply immediately and persist', async ({ page }) => {
  await page.goto('/settings');
  await page.getByTestId('text-1.3').click();
  await page.getByTestId('set-contrast').check();
  await page.getByTestId('set-cb').check();
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-contrast', 'high');
  await expect(root).toHaveAttribute('data-palette', 'cb');
  expect(await root.evaluate((e) => e.style.getPropertyValue('--text-scale'))).toBe('1.3');
  await page.reload();
  await expect(root).toHaveAttribute('data-contrast', 'high');
  await page.getByTestId('settings-reset').click();
  await expect(root).toHaveAttribute('data-contrast', 'normal');
});

test('help shows authors and the three tabs', async ({ page }) => {
  await page.goto('/help');
  await expect(page.getByTestId('help-project')).toContainText('Nikhil Shukla');
  await expect(page.getByTestId('help-history')).toContainText('Apeejay School, Saket');
  // the exhibition the project was made for is kept in Help and on Home (owner's decision, 7 December 2026, overriding DOC-07)
  await expect(page.getByTestId('help-exhibition')).toContainText('CBSE Science Exhibition 2026');
  await expect(page.getByTestId('help-exhibition')).toContainText('Mathematical Modelling and Computational Thinking');
  await expect(page.getByTestId('help-exhibition')).toContainText('Hitarth Bisht');
  await page.goto('/');
  await expect(page.getByTestId('home-exhibition')).toContainText('Apeejay School, Saket');
  await page.goto('/help');
  await page.getByTestId('help-tab-guide').click();
  await expect(page.getByTestId('help-guide')).toContainText('ordered to leave');
  await page.getByTestId('help-tab-build').click();
  await expect(page.getByTestId('help-build')).toBeVisible();
});

test('example plan loads from settings and can be simulated', async ({ page }) => {
  await page.goto('/settings');
  await page.getByTestId('load-demo').click();
  await expect(page).toHaveURL(/\/mark$/);
  await expect(page.getByTestId('plan-canvas')).toBeVisible();
});

test('the trained estimator gives an instant estimate while marking and a cross-check on the results', async ({ page }) => {
  await page.goto('/settings');
  await page.getByTestId('load-demo').click();
  await expect(page.getByTestId('quick-estimate')).toContainText(/Quick estimate: last person out in about/, { timeout: 15000 });
  await page.goto('/simulate');
  // the example plan is 545 people x 200 trials: 50-80 s in Firefox on a CI runner, once 126 s; the test's own limit (240 s on CI) bounds it, as for every other run to results
  await page.waitForURL('**/results', { timeout: 0 });
  await expect(page.getByTestId('summary')).toContainText('What happened');
  await expect(page.getByTestId('estimate-check')).toContainText(/neural network/i);
  // the optional language-model button is offered exactly where the browser has a usable WebGPU adapter, and nowhere else
  const hasGpu = await page.evaluate(async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    try { return !!gpu && (await gpu.requestAdapter()) !== null; } catch { return false; }
  });
  await expect(page.getByTestId('narrate')).toHaveCount(hasGpu ? 1 : 0);
});
