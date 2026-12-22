import { defineConfig, devices } from '@playwright/test';

/**
 * The smoke test of the built app (npm run test:smoke). It serves dist/ the way Cloudflare Pages does, with its headers and
 * its redirects, so build first: npm run build:cloudflare. SMOKE_URL points it at a copy that is already being served,
 * under any path: SMOKE_URL=https://wayfarer-rescue.pages.dev/ npm run test:smoke
 */
const URL = process.env.SMOKE_URL ?? 'http://localhost:8788/';

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/smoke', // emptied at every run: the folder above holds the validation figures
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 2,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: { baseURL: URL, trace: 'retain-on-failure', actionTimeout: 15_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } }],
  webServer: process.env.SMOKE_URL ? undefined : {
    command: 'npx --yes wrangler@4.177.0 pages dev dist --port 8788 --ip 127.0.0.1',
    env: { WRANGLER_SEND_METRICS: 'false' },
    url: URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
