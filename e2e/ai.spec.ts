import { expect, test, type Page } from '@playwright/test';
import { openExample, toResults } from './helpers';

// a device that has not been asked yet
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'wayfarer.intendedUse.v', value: '1' }, { name: 'wayfarer.tour.v1', value: '{"status":"skipped","step":"open"}' }] }] } });

/** A stand-in for the language model: it says the note as it was given, or, when `wrong`, with a figure of its own. */
async function standInWriter(page: Page, wrong = false): Promise<void> {
  await page.addInitScript((bad) => {
    (window as unknown as { __writer: unknown }).__writer = {
      downloaded: false,
      load: async (onProgress: (share: number) => void) => {
        for (const share of [0.3, 0.7, 1]) { onProgress(share); await new Promise((r) => setTimeout(r, 200)); }
        return {
          unload: async () => undefined,
          chat: { completions: { create: async ({ messages }: { messages: { content: string }[] }) => {
            const note = messages[messages.length - 1]!.content.replace(/^Note: /, '');
            return { choices: [{ message: { content: bad ? `${note} It saves 987 seconds.` : note } }] };
          } } },
        };
      },
    };
  }, wrong);
}

async function run(page: Page): Promise<void> {
  await openExample(page, 'classroom-block');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await toResults(page, 120_000);
}

test('the app asks to install the AI when it opens; Later keeps the offer on the results, where it can be installed', async ({ page }) => {
  await standInWriter(page);
  await page.goto('/');
  await expect(page.getByTestId('install-ai')).toBeVisible();
  await page.getByTestId('install-later').click();
  await page.reload();
  await expect(page.getByTestId('home-tour')).toBeVisible();
  await expect(page.getByTestId('install-ai')).toHaveCount(0); // asked once

  await run(page);
  await expect(page.getByTestId('ai-offer')).toBeVisible();
  await expect(page.getByTestId('insights')).toHaveCount(0);
  await expect(page.getByTestId('measures')).toBeVisible(); // the measurements do not wait for the AI
  await page.getByTestId('install-from-results').click();
  await expect(page.getByTestId('insights')).toBeVisible();
  await expect(page.locator('.ai-note').first()).toBeVisible();
  await expect(page.locator('.ai-by')).toBeVisible();
  expect(await page.locator('.ai-note').count()).toBeGreaterThan(1);
});

test('a passage with a figure that was never measured is not shown', async ({ page }) => {
  await standInWriter(page, true);
  await page.goto('/');
  await page.getByTestId('install-now').click();
  await expect(page.getByTestId('install-progress')).toHaveCount(0);
  await run(page);
  await expect(page.locator('.ai-working .spin')).toHaveCount(0);
  await expect(page.locator('.ai-note')).toHaveCount(0);
  await expect(page.getByText('987')).toHaveCount(0);
  await expect(page.getByTestId('m-exits')).toBeVisible();
});

test('Settings installs and removes the AI at any time, and says when it is ready', async ({ page }) => {
  await standInWriter(page);
  await page.goto('/');
  await page.getByTestId('install-later').click();
  await page.goto('/settings');
  await expect(page.getByTestId('ai-status')).toContainText(/Not installed.*Hugging Face and GitHub/);
  await page.getByTestId('ai-install').click();
  await expect(page.getByTestId('ai-status')).toContainText(/Installing/);
  await expect(page.getByTestId('install-done')).toBeVisible();
  await expect(page.getByTestId('ai-status')).toContainText(/^Installed/);
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('ai-remove').click();
  await expect(page.getByTestId('ai-status')).toContainText(/Not installed/);
});

test('what the AI wrote is kept: opening the result again shows it without writing it again', async ({ page }) => {
  await standInWriter(page);
  await page.goto('/');
  await page.getByTestId('install-now').click();
  await expect(page.getByTestId('install-done')).toBeVisible();
  await run(page);
  await expect(page.locator('.ai-by')).toBeVisible();
  const before = await page.locator('.ai-note p').allInnerTexts();
  // a fresh page whose model refuses to write anything
  await page.addInitScript(() => {
    const w = (window as unknown as { __writer: { downloaded: boolean; load: () => Promise<never> } }).__writer;
    w.downloaded = true;
    w.load = () => Promise.reject(new Error('asked to write again'));
  });
  await page.goto('/');
  await page.getByTestId('recent-plan').first().click();
  await expect(page.locator('.ai-by')).toBeVisible();
  expect(await page.locator('.ai-note p').allInnerTexts()).toEqual(before);
});
