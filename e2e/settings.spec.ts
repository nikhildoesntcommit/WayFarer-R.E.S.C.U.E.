import { expect, test } from '@playwright/test';
import { openExample } from './helpers';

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

test('Help: how it works in plain words, the real-world tests, and the exhibition details on their own', async ({ page }) => {
  await page.goto('/help');
  await expect(page.getByTestId('help-project')).toContainText('agent-based Monte Carlo simulation');
  await expect(page.getByTestId('help-how')).toContainText('a queue forms');
  await expect(page.getByTestId('help-project').locator('math')).toHaveCount(0); // the equations are in Science
  await expect(page.getByTestId('help-sources')).toContainText('Wells and Coppersmith');
  await expect(page.getByTestId('help-project')).not.toContainText('Apeejay');
  await page.getByTestId('help-tab-exhibition').click();
  for (const t of ['CBSE Science Exhibition 2026', 'Mathematical Modelling and Computational Thinking', 'Apeejay School, Saket', 'Hitarth Bisht']) await expect(page.getByTestId('help-exhibition')).toContainText(t);
  // a result typed in is compared with the prediction, and is still there after a reload
  await page.getByTestId('help-tab-tests').click();
  await expect(page.getByTestId('real-class-outcome')).toHaveCount(0);
  await page.getByTestId('real-class-0').fill('80');
  await expect(page.getByTestId('real-class-outcome')).toContainText('Measured mean 80.0 s');
  await page.reload();
  await page.getByTestId('help-tab-tests').click();
  await expect(page.getByTestId('real-class-0')).toHaveValue('80');
});

test('storage is on the settings page', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByTestId('storage-settings')).toBeVisible();
});

test('the trained estimator gives an instant estimate while marking and a cross-check on the results', async ({ page }) => {
  await openExample(page);
  await expect(page.getByTestId('quick-estimate')).toContainText(/Quick estimate: last person out in about/, { timeout: 15000 });
  await page.goto('/simulate');
  // the test's own limit (240 s on CI) bounds it, as for every other run to results
  await page.waitForURL('**/results', { timeout: 0 });
  await expect(page.getByTestId('summary')).toContainText('What happened');
  await expect(page.getByTestId('estimate-check')).toBeVisible();
  // the optional language-model button is offered exactly where the browser has a usable WebGPU adapter, and nowhere else
  const hasGpu = await page.evaluate(async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    try { return !!gpu && (await gpu.requestAdapter()) !== null; } catch { return false; }
  });
  await expect(page.getByTestId('narrate')).toHaveCount(hasGpu ? 1 : 0);
});
