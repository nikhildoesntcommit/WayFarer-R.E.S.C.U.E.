import { expect, test, type Page } from '@playwright/test';
import { hasWebGL, worldToPage } from './helpers';

/** The furniture of the open plan, as it is stored: its name and the middle of it. */
const furniture = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('wayfarer-db'); r.onsuccess = () => ok(r.result); });
  const all = await new Promise<{ updatedAt: number; obstaclesWorld: { x: number; y: number }[][]; obstacleLabels?: string[] }[]>((ok) => { const r = db.transaction('plans').objectStore('plans').getAll(); r.onsuccess = () => ok(r.result); });
  db.close();
  const p = all.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return (p?.obstaclesWorld ?? []).map((o, k) => ({ name: p!.obstacleLabels?.[k], x: o.reduce((s, q) => s + q.x, 0) / o.length, y: o.reduce((s, q) => s + q.y, 0) / o.length }));
});
const names = async (page: Page) => (await furniture(page)).map((f) => f.name);

test('after a scan: furnish in 2D or 3D, mark in 2D, check, simulate', async ({ page }) => {
  await page.goto('/');
  const webgl = await hasWebGL(page);
  await page.getByTestId('trial-edit').click();
  await page.waitForURL('**/scan/furnish');

  // it opens from above, with every piece at the bottom and nothing about people
  await expect(page.getByTestId('furnish-view-2d')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Add furniture').getByRole('button')).toHaveCount(10);
  await expect(page.getByTestId('ceiling')).toBeVisible();
  await page.getByTestId('add-table').click();
  await page.getByTestId('add-chair').click();
  await expect.poll(() => names(page)).toEqual(['Table', 'Chair']);

  // dragged on the plan, without choosing it first
  const canvas = page.getByTestId('plan-canvas'), was = (await furniture(page))[0]!;
  const from = await worldToPage(page, canvas, was.x, was.y), to = await worldToPage(page, canvas, was.x + 1, was.y);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await furniture(page))[0]!.x).toBeCloseTo(was.x + 1, 1);

  // the same plan in 3D: a piece added there is on the 2D plan, and what was chosen stays chosen
  if (webgl) {
    await page.getByTestId('furnish-view-3d').click();
    await expect(page.getByTestId('view3d-canvas')).toBeVisible();
    await page.getByTestId('add-bed').click();
    await expect.poll(() => names(page)).toEqual(['Table', 'Chair', 'Bed']);
    await page.getByTestId('furnish-view-2d').click();
    await expect(page.getByRole('group', { name: 'Bed' })).toBeVisible();
    await page.getByTestId('piece-delete').click();
  }
  await expect.poll(() => names(page)).toEqual(['Table', 'Chair']);

  // marking: 2D only
  await page.getByTestId('flow-next').click();
  await page.waitForURL('**/scan/mark');
  await expect(page.getByTestId('tool-hotspot')).toBeVisible();
  await expect(page.getByRole('button', { name: '3D', exact: true })).toHaveCount(0);

  // the check shows it all, and leads back to where each thing is changed
  await page.getByTestId('flow-next').click();
  await expect(page.getByTestId('final-check')).toContainText('1 table, 1 chair');
  await page.getByRole('link', { name: 'Change: furniture' }).click();
  await page.waitForURL('**/scan/furnish');
  await page.goto('/scan/check');
  await page.getByTestId('flow-next').click();
  await page.waitForURL('**/simulate');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForURL('**/scan/check');
});
