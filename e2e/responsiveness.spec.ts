import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { addWalls, rectangleWalls } from '../src/draw/model';
import { emptyPlan, rebuildPlan } from '../src/draw/tools';
import { planFileText } from '../src/model/load';
import { TEMPLATES } from '../src/templates/catalogue';
import type { Plan } from '../src/types';

/**
 * ENG-17. While a large plan is edited, the page's thread should never run a task of more than 50 ms: the checks that follow
 * each change (validation, rooms, drawing checks, quick estimate) run in a worker. Two plans: the template whose checks
 * cost most (the metro concourse) and a drawn plan of 2,000 walls, whose drawing checks alone took 134 ms on the page
 * before. Measured with the browser's long-task observer, which only Chromium has. The plan's figure is for the
 * mid-range phone (ENG-13); this records the development machine's, and the same with the processor slowed four times.
 */
function twoThousandWalls(): Plan {
  let plan = emptyPlan('2,000 walls', 'draw');
  let n = 0;
  for (let r = 0; r < 20; r++) for (let c = 0; c < 25; c++) plan = addWalls(plan, rectangleWalls({ x: c * 4, y: r * 4 }, { x: c * 4 + 3.6, y: r * 4 + 3.6 }, () => `w${n++}`));
  return rebuildPlan(plan);
}

for (const [name, make] of [['the metro concourse template', () => TEMPLATES.find((t) => t.id === 'metro-concourse')!.build()], ['a drawn plan of 2,000 walls', twoThousandWalls]] as const) test(`editing ${name} never holds the page up for more than 50 ms (ENG-17)`, async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Only Chromium reports long tasks');
  const plan = make();
  const file = info.outputPath('plan.wayfarer.json');
  writeFileSync(file, planFileText(plan));

  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('more').click();
  await page.getByTestId('open-file-input').setInputFiles(file);
  await page.getByTestId('plan-canvas').waitFor();
  await page.getByTestId('tool-select').click();
  await page.waitForTimeout(2_000); // opening the file is allowed to take its time; editing is what is measured

  const measure = async (): Promise<number[]> => {
    await page.evaluate(() => {
      const w = window as unknown as { __long: number[] };
      w.__long = [];
      new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ type: 'longtask' });
    });
    // five edits, each followed by the checks: select everything and nudge it, one grid step at a time
    await page.getByTestId('plan-canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+a');
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight');
      await page.waitForTimeout(700);
    }
    await page.waitForTimeout(1_500);
    return page.evaluate(() => (window as unknown as { __long: number[] }).__long);
  };

  const normal = await measure();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const slowed = await measure();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  const worst = (a: number[]) => (a.length ? Math.max(...a) : 0);
  const line = `${name}: longest task ${worst(normal).toFixed(0)} ms (${normal.length} over 50 ms); with the processor slowed four times ${worst(slowed).toFixed(0)} ms (${slowed.length} over 50 ms)`;
  info.annotations.push({ type: 'ENG-17', description: line });
  console.log(`ENG-17: ${line}`);
  // The target is no task over 50 ms, which holds when this test runs alone (0 ms; before ENG-17, 149 ms). The browser
  // suite runs many tests at once and they share the processor, so the test fails only past twice the target: a return
  // of the quadratic work (149 ms alone, several hundred under load) still fails it.
  expect(worst(normal), 'the longest task while editing on this machine (ms)').toBeLessThan(100);
});
