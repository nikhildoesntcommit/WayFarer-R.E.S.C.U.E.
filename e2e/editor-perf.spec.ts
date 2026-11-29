import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { addWalls, rectangleWalls } from '../src/draw/model';
import { emptyPlan, rebuildPlan } from '../src/draw/tools';
import { planFileText } from '../src/model/load';

/**
 * EDIT-04. A plan of 2,000 walls (25 by 20 separate rooms of 3.6 m) is opened and panned. Panning moves a cached picture of the
 * plan instead of drawing 2,000 walls each frame. The frame times measured here are for this machine; the target of the
 * plan (60 frames per second on the mid-range phone) waits for the reference devices (ENG-13).
 */
test('panning a 2,000-wall plan moves the cached drawing instead of redrawing it (EDIT-04)', async ({ page, browserName }, info) => {
  let plan = emptyPlan('2,000 walls', 'draw');
  let n = 0;
  for (let r = 0; r < 20; r++) for (let c = 0; c < 25; c++) plan = addWalls(plan, rectangleWalls({ x: c * 4, y: r * 4 }, { x: c * 4 + 3.6, y: r * 4 + 3.6 }, () => `w${n++}`));
  plan = rebuildPlan(plan);
  expect(plan.wallSegments!.length).toBeGreaterThanOrEqual(2000);
  const file = info.outputPath('walls-2000.wayfarer.json');
  writeFileSync(file, planFileText(plan));

  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('more').click();
  await page.getByTestId('open-file-input').setInputFiles(file);
  await page.getByTestId('tool-pan').click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  await page.waitForTimeout(500);
  const box = (await canvas.boundingBox())!;
  // a slower processor, roughly a mid-range phone's (Chromium only; elsewhere the machine's own speed)
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  const before = await page.evaluate(() => ({ ...(window as unknown as { __layerStats: { redraws: number; blits: number } }).__layerStats }));
  // count frames while dragging the view 200 px in small steps
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[] };
    w.__frames = [];
    let last = performance.now();
    const tick = (t: number) => { w.__frames.push(t - last); last = t; if (w.__frames.length < 400) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 40; k++) await page.mouse.move(box.x + box.width / 2 + k * 5, box.y + box.height / 2 + k * 2);
  await page.mouse.up();
  const after = await page.evaluate(() => ({ ...(window as unknown as { __layerStats: { redraws: number; blits: number; lastRedrawMs: number } }).__layerStats }));
  const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames.slice(1));
  frames.sort((a, b) => a - b);
  const p95 = frames[Math.floor(frames.length * 0.95)]!;
  console.log(`EDIT-04: ${after.blits - before.blits} frames drawn while panning, ${after.redraws - before.redraws} redraws of the plan layer; frame interval median ${frames[Math.floor(frames.length / 2)]!.toFixed(1)} ms, 95th percentile ${p95.toFixed(1)} ms; one full drawing of the plan ${after.lastRedrawMs.toFixed(1)} ms (${browserName}${browserName === 'chromium' ? ', processor slowed 4 times' : ''})`);
  expect(after.blits - before.blits).toBeGreaterThan(5);
  // a 200 px pan stays inside the layer's margin: the 2,000 walls are drawn at most once more
  expect(after.redraws - before.redraws).toBeLessThanOrEqual(1);
});
