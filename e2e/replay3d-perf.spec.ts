import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TEMPLATES } from '../src/templates/catalogue';
import { planFileText } from '../src/model/load';
import { toResults } from './helpers';

/**
 * RES-17 (A6). The 3-D replay's budget: 1,000 people at 30 frames a second or better. A plan of 1,026 people (the stadium
 * stand template, its areas scaled up) is run, and its typical trial replayed in 3-D at 16x while the frames drawn are
 * timed. The figures are for the machine that runs it; the mid-range phone is measured on the phone
 * (internal device tests). Run on demand: PERF=1 npx playwright test e2e/replay3d-perf.spec.ts
 */
test('replaying 1,000 people in 3-D (RES-17, A6)', async ({ page, browserName }, info) => {
  test.skip(!process.env.PERF, 'a measurement, run on demand with PERF=1');
  test.setTimeout(600_000);
  const plan = TEMPLATES.find((t) => t.id === 'stadium-stand')!.build();
  const total0 = plan.clusters.reduce((s, c) => s + c.people, 0);
  plan.clusters = plan.clusters.map((c) => ({ ...c, people: Math.round((c.people * 1026) / total0) }));
  const total = plan.clusters.reduce((s, c) => s + c.people, 0);
  expect(total).toBeGreaterThanOrEqual(1000);
  const file = info.outputPath('crowd-1000.wayfarer.json');
  writeFileSync(file, planFileText(plan));

  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('more').click();
  await page.getByTestId('open-file-input').setInputFiles(file);
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/mark');
  await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
  await page.waitForURL('**/simulate');
  await toResults(page, 540_000);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no WebGL2';
  });
  await page.getByTestId('tab-replay').click();
  await page.getByTestId('replay-view-3d').click();
  const host = page.getByTestId('replay').getByTestId('view3d');
  await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 30_000 });
  await expect(page.getByTestId('replay-play')).toBeEnabled({ timeout: 120_000 });

  const measure = async (label: string) => {
    await page.getByTestId('replay-scrub').fill('0');
    await page.locator('select').filter({ hasText: '16×' }).selectOption('16');
    await page.getByTestId('replay-play').click();
    await page.waitForTimeout(800);
    const r = await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="replay"] [data-testid="view3d"]') as HTMLElement;
      const gaps: number[] = [];
      let last = performance.now();
      const peopleSeen: number[] = [];
      await new Promise<void>((done) => {
        const t0 = performance.now();
        const tick = () => {
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          peopleSeen.push(Number(el.dataset.people ?? 0));
          if (now - t0 < 5000) requestAnimationFrame(tick); else done();
        };
        requestAnimationFrame(tick);
      });
      gaps.sort((a, b) => a - b);
      const mean = gaps.reduce((s, x) => s + x, 0) / gaps.length;
      return { frames: gaps.length, fps: 1000 / mean, p95GapMs: gaps[Math.floor(0.95 * (gaps.length - 1))]!, maxPeople: Math.max(...peopleSeen) };
    });
    await page.getByTestId('replay-play').click();
    return { label, ...r };
  };

  const rows = [await measure('as is')];
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    rows.push(await measure('processor slowed 4x (a rough stand-in for a mid-range phone, not a measurement of one)'));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  const text = [`browser ${browserName}; renderer ${renderer}; ${total} people`, ...rows.map((r) => `${r.label}: ${r.fps.toFixed(1)} frames/s mean over ${r.frames} frames, 95th-percentile frame gap ${r.p95GapMs.toFixed(1)} ms, up to ${r.maxPeople} people inside drawn`)].join('\n');
  console.log(text);
  writeFileSync(info.outputPath('replay3d-perf.txt'), text);
  expect(rows[0]!.maxPeople).toBeGreaterThan(500);
});
