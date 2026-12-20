import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openExample, buildRoom, toResults } from './helpers';

/**
 * RES-17: the 2-D | 3-D switch. Where the browser offers WebGL2 the 3-D view draws the building (a canvas that is not
 * blank); where it does not (headless Firefox on CI has no graphics processor), the view says so and shows 2-D. Either
 * way the test checks what the app does in that browser; it does not skip.
 */

async function hasWebGL2(page: Page): Promise<boolean> {
  return page.evaluate(() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } });
}

/** distinct colours (4 bits a channel) in the 3-D canvas, read through a small 2-D copy */
async function colours(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector('[data-testid="view3d-canvas"]') as HTMLCanvasElement | null;
    if (!c || !c.width) return 0;
    const t = document.createElement('canvas');
    t.width = 64; t.height = 64;
    const x = t.getContext('2d')!;
    x.drawImage(c, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add(((d[i]! >> 4) << 8) | ((d[i + 1]! >> 4) << 4) | (d[i + 2]! >> 4));
    return seen.size;
  });
}

async function openTemplate(page: Page): Promise<void> {
  await openExample(page, 'classroom-block');
}

test.describe('2-D | 3-D view (RES-17)', () => {
  test('the editor switches to 3-D and back; the choice is remembered on this device', async ({ page }) => {
    await openTemplate(page);
    const gl2 = await hasWebGL2(page);
    await expect(page.getByTestId('editor-view-2d')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('editor-view-3d').click();
    if (gl2) {
      await expect(page.getByTestId('view3d-canvas')).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => colours(page), { timeout: 15_000 }).toBeGreaterThan(4);
    } else {
      await expect(page.getByTestId('view3d-notice')).toContainText('WebGL2');
      await expect(page.getByLabel('Floor plan editor')).toBeVisible();
    }
    await page.reload();
    if (gl2) {
      await expect(page.getByTestId('editor-view-3d')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('view3d-canvas')).toBeVisible({ timeout: 20_000 });
    } else {
      // 3-D is still the choice, which the notice answers, but the switch shows what is on the screen
      await expect(page.getByTestId('view3d-notice')).toContainText('WebGL2');
      await expect(page.getByTestId('editor-view-2d')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('editor-view-3d')).toHaveAttribute('aria-pressed', 'false');
    }
    await page.getByTestId('editor-view-2d').click();
    await expect(page.getByTestId('view3d-canvas')).toHaveCount(0);
    await expect(page.getByLabel('Floor plan editor')).toBeVisible();
  });

  test('Top looks straight down; Dollhouse fades the walls in the way; a drag orbits', async ({ page }) => {
    await openTemplate(page);
    test.skip(!(await hasWebGL2(page)), 'this browser has no WebGL2: the fallback is tested below');
    await page.getByTestId('editor-view-3d').click();
    const host = page.getByTestId('view3d');
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    const polar = async () => Number(await host.getAttribute('data-polar'));
    expect(await polar()).toBeGreaterThan(20);
    // dollhouse is on at first: the walls on the camera's side are faded
    await expect.poll(async () => Number(await host.getAttribute('data-faded'))).toBeGreaterThan(0);
    await page.getByTestId('view3d-dollhouse').click();
    await expect(page.getByTestId('view3d-dollhouse')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => Number(await host.getAttribute('data-faded'))).toBe(0);
    await page.getByTestId('view3d-top').click();
    await expect.poll(polar, { timeout: 5_000 }).toBeLessThan(1);
    await page.getByTestId('view3d-home').click();
    await expect.poll(polar, { timeout: 5_000 }).toBeGreaterThan(20);
    // orbit by dragging
    const box = (await page.getByTestId('view3d-canvas').boundingBox())!;
    const before = await polar();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 80, { steps: 5 });
    await page.mouse.up();
    await expect.poll(polar).not.toBe(before);
  });

  test('tapping a door or a wall in 3-D shows what it is, and changes nothing by itself', async ({ page }) => {
    await openTemplate(page);
    test.skip(!(await hasWebGL2(page)), 'this browser has no WebGL2: the fallback is tested below');
    await page.getByTestId('editor-view-3d').click();
    const host = page.getByTestId('view3d');
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    const panel = page.getByTestId('view3d-inspect');
    await expect(panel).toContainText('to change it');
    const canvas = page.getByTestId('view3d-canvas');
    // a tap where a plan point appears; on a busy machine a frame may land between projecting and tapping, so it is tried again
    const tapUntil = async (x: number, y: number, z: number, want: RegExp | string) => {
      await expect.poll(async () => {
        const at = await host.evaluate((el, p) => (el as HTMLElement & { project: (x: number, y: number, z: number) => { x: number; y: number } }).project(p[0]!, p[1]!, p[2]!), [x, y, z]);
        await canvas.click({ position: at });
        return (await panel.textContent()) ?? '';
      }, { timeout: 30_000, intervals: [300, 600, 1000] }).toMatch(want);
    };
    // the west exit of the classroom block: 1.2 m wide, centred at (0, 8.2); its far top corner shows over the corridor wall
    await tapUntil(0, 8.6, 1.9, /Exit [A-Z]/);
    await expect(panel).toContainText('Clear width1.20 m');
    await expect(panel).toContainText('Drag it to move it along its wall');
    // the top of the corridor wall, seen from above
    await page.getByTestId('view3d-top').click();
    await expect.poll(async () => Number(await host.getAttribute('data-polar'))).toBeLessThan(1);
    await tapUntil(11, 7, 2.7, 'Solid wall');
    await expect(panel).toContainText('Length30.00 m');
    await expect(panel).toContainText('Height2.70 m (assumed)');
    // the plan is unchanged and can be undone no further than before
    await expect(page.getByTestId('undo')).toBeDisabled();
  });

  test('the 3-D layout: a room, a door, furniture moved by dragging, a second room; undo takes it back', async ({ page }) => {
    await page.goto('/');
    await page.goto('/draw?view=3d');
    test.skip(!(await hasWebGL2(page)), 'this browser has no WebGL2: the fallback is tested below');
    const host = page.getByTestId('view3d'), canvas = page.getByTestId('view3d-canvas'), panel = page.getByTestId('view3d-inspect');
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    const at = (x: number, y: number, z: number) => host.evaluate((el, p) => (el as HTMLElement & { project: (x: number, y: number, z: number) => { x: number; y: number } }).project(p[0]!, p[1]!, p[2]!), [x, y, z]);
    await page.getByTestId('layout-w').fill('8');
    await page.getByTestId('layout-d').fill('6');
    await page.getByTestId('layout-room').click();
    await expect(page.getByTestId('validation')).toContainText('Perimeter closed');
    // the far wall (y = 6.2), seen over the near one: a door in it is a way out
    await expect.poll(async () => { await canvas.click({ position: await at(4, 6.1, 1.5) }); return (await panel.textContent()) ?? ''; }, { timeout: 30_000, intervals: [400, 800] }).toContain('Solid wall');
    await page.getByTestId('layout-door').click();
    await expect(panel).toContainText('outside (a final exit)');
    await page.getByTestId('layout-wider').click();
    await expect(panel).toContainText('1.10 m');
    await panel.getByRole('button', { name: 'Close' }).click();
    // a table, dragged a metre or so: the view does not turn, the table moves
    await page.getByTestId('layout-add').click();
    await expect(panel).toContainText('Table');
    const places = () => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('wayfarer-db'); r.onsuccess = () => ok(r.result); });
      const plans = await new Promise<{ updatedAt: number; obstaclesWorld: { x: number; y: number }[][] }[]>((ok) => { const r = db.transaction('plans').objectStore('plans').getAll(); r.onsuccess = () => ok(r.result); });
      db.close();
      return plans.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.obstaclesWorld[0]?.[0]?.x ?? null;
    });
    await expect.poll(places).toBeCloseTo(4.1 - 0.6, 1);
    const polar = await host.getAttribute('data-polar');
    const box = (await canvas.boundingBox())!, from = await at(4.1, 3.1, 0.75), to = await at(5.6, 3.1, 0.75);
    await page.mouse.move(box.x + from.x, box.y + from.y);
    await page.mouse.down();
    await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(places).toBeCloseTo(5.6 - 0.6, 0);
    expect(await host.getAttribute('data-polar')).toBe(polar);
    await page.getByTestId('undo').click();
    await expect.poll(places).toBeCloseTo(4.1 - 0.6, 1);
  });

  test('the building is saved as glTF and as USDZ (RES-18)', async ({ page }) => {
    await openTemplate(page);
    test.skip(!(await hasWebGL2(page)), 'this browser has no WebGL2: the fallback is tested below');
    await page.getByTestId('editor-view-3d').click();
    await expect(page.getByTestId('view3d')).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    const [glb] = await Promise.all([page.waitForEvent('download'), page.getByTestId('view3d-save-glb').click()]);
    expect(glb.suggestedFilename()).toBe('classroom-block.glb');
    const g = readFileSync((await glb.path())!);
    expect(g.subarray(0, 4).toString('latin1')).toBe('glTF'); // binary glTF magic
    expect(g.readUInt32LE(4)).toBe(2); // version 2
    expect(g.readUInt32LE(8)).toBe(g.length); // the header's length is the file's
    const json = JSON.parse(g.subarray(20, 20 + g.readUInt32LE(12)).toString('utf8'));
    expect(json.meshes.length).toBeGreaterThanOrEqual(9); // floor and eight walls
    const [usdz] = await Promise.all([page.waitForEvent('download'), page.getByTestId('view3d-save-usdz').click()]);
    expect(usdz.suggestedFilename()).toBe('classroom-block-1to50.usdz');
    const u = readFileSync((await usdz.path())!);
    expect(u.subarray(0, 2).toString('latin1')).toBe('PK'); // a zip, as USDZ is
    expect(u.toString('latin1')).toContain('metersPerUnit = 1');
  });

  test('with reduced motion, Top jumps straight down instead of gliding', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openTemplate(page);
    test.skip(!(await hasWebGL2(page)), 'this browser has no WebGL2: the fallback is tested below');
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
    await page.getByTestId('editor-view-3d').click();
    const host = page.getByTestId('view3d');
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    await page.getByTestId('view3d-top').click();
    // a glide takes 450 ms; a jump is drawn at the next frame
    await page.waitForTimeout(120);
    expect(Number(await host.getAttribute('data-polar'))).toBeLessThan(1);
  });

  test('results in 3-D: density on the floor, exits and routes, the smoke under the ceiling; maps too', async ({ page }) => {
    const mark = await buildRoom(page);
    await page.getByTestId('tool-fire').click();
    const box = (await mark.boundingBox())!;
    const [cx, cy, scale, w, h] = (await mark.getAttribute('data-view'))!.split(',').map(Number) as [number, number, number, number, number];
    await page.mouse.click(box.x + w / 2 + (6 - cx) * scale, box.y + h / 2 - (5 - cy) * scale);
    await page.getByRole('button', { name: 'OK' }).click().catch(() => undefined);
    await page.locator('[data-testid="next"]:visible, [data-testid="next-fab"]:visible').first().click();
    await page.waitForURL('**/simulate');
    await toResults(page, 120_000);
    const gl2 = await hasWebGL2(page);
    await page.getByTestId('results-view-3d').click();
    if (!gl2) { await expect(page.getByTestId('view3d-notice').first()).toContainText('WebGL2'); return; }
    const host = page.getByTestId('view3d').first();
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    await expect.poll(() => colours(page), { timeout: 15_000 }).toBeGreaterThan(4);
    // the floor picture, two exit bands, one route, the smoke sheet
    await expect.poll(async () => Number(await host.getAttribute('data-overlay'))).toBeGreaterThanOrEqual(5);
    expect(Number(await host.getAttribute('data-smoke'))).toBeGreaterThan(0);
    await expect(page.getByTestId('view3d-key')).toContainText('Smoke is drawn as it stands after');
    await page.getByTestId('tab-maps').click();
    await expect(page.getByTestId('maps-view-3d')).toHaveAttribute('aria-pressed', 'true');
    const maps = page.getByTestId('maps').getByTestId('view3d');
    await expect(maps).toHaveAttribute('data-overlay', /[1-9]/, { timeout: 20_000 });
    // A6: the replay in 3-D draws the people of the same frames as 2-D
    await page.getByTestId('tab-replay').click();
    await expect(page.getByTestId('replay-view-3d')).toHaveAttribute('aria-pressed', 'true');
    const replay = page.getByTestId('replay').getByTestId('view3d');
    await expect(replay).toHaveAttribute('data-people', /[1-9]/, { timeout: 60_000 });
    const clock = await page.getByTestId('replay-clock').textContent();
    const inside = Number(clock!.match(/(\d+) of (\d+) out/)![2]) - Number(clock!.match(/(\d+) of (\d+) out/)![1]);
    expect(Number(await replay.getAttribute('data-people'))).toBeLessThanOrEqual(inside);
    await page.getByTestId('replay-scrub').fill('40');
    await expect.poll(async () => Number(await replay.getAttribute('data-people'))).toBeGreaterThan(0);
  });

  test('without WebGL2 the 3-D view gives way to 2-D with a one-line notice', async ({ page }) => {
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
        if (kind === 'webgl2') return null;
        return (get as (k: string, ...r: unknown[]) => RenderingContext | null).call(this, kind, ...rest);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await openTemplate(page);
    await page.getByTestId('editor-view-3d').click();
    await expect(page.getByTestId('view3d-notice')).toHaveText('This browser does not offer WebGL2, which the 3-D view needs: showing 2-D.');
    await expect(page.getByLabel('Floor plan editor')).toBeVisible();
    await expect(page.getByTestId('view3d-canvas')).toHaveCount(0);
  });
});
