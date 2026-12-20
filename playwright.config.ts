import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // the README pictures are refreshed on demand (npm run docshots), alone, so that they never compete with the simulations of other tests
  testIgnore: process.env.DOCSHOTS ? [] : ['**/docshots.spec.ts'],
  // CI runners have four slow cores and several browser tests run full simulations, which use every core they get
  timeout: process.env.CI ? 240_000 : 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  // three at a time: with more, the simulations of several tests compete for the processor and time out. On CI's
  // four-core runners even three compete, so there they run one at a time
  workers: process.env.CI ? 1 : 3,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    // tests run as someone who has already read the first-run notice and passed on the guided tour; e2e/firstrun.spec.ts
    // and e2e/tour.spec.ts test those themselves
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'wayfarer.intendedUse.v', value: '1' }, { name: 'wayfarer.tour.v1', value: '{"status":"skipped","step":"open"}' }] }] },
    // serviceWorkers allowed: the offline test depends on them
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    // the tests run at the root path: inside GitHub Actions both the build and the preview server would otherwise take
    // the Pages base path from the repository name (vite.config.ts)
    // and without the language model: e2e/ai.spec.ts puts a stand-in in its place
    env: { VITE_BASE: '/', VITE_DISABLE_LLM: '1' },
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 180_000,
  },
  // QA-02: every test runs in the three browser engines. A few tests need Chromium's device emulation (a synthetic
  // camera, emulated motion sensors, print to PDF); they skip themselves elsewhere and say why.
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'], viewport: { width: 1100, height: 760 },
        launchOptions: {
          executablePath: process.env.PW_CHROMIUM_PATH || undefined,
          // a synthetic camera stream so the scan screen can be exercised
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1100, height: 760 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1100, height: 760 } } },
  ],
});
