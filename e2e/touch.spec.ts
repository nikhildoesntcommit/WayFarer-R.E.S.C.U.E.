import { expect, test, type Page } from '@playwright/test';
import { CHROMIUM_ONLY, dragWall, tapWorld, worldToPage } from './helpers';

/** EDIT-19 on a phone: real touch events through Chromium's DevTools protocol. */
test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

let session: Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>> | null = null;
async function touch(page: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) {
  session ??= await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) });
}

test('touch: a loupe while placing a point, a long-press menu, two fingers turn the selection, everything within reach on a phone (EDIT-19)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  session = null;
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.waitFor();
  // every button of the top bar is on the screen (it wraps rather than cutting buttons off)
  for (const b of await page.locator('header.topbar button').all()) {
    const box = await b.boundingBox();
    if (!box) continue; // a button the phone layout leaves out (the run button is by the thumb instead)
    expect(box.x + box.width, await b.innerText()).toBeLessThanOrEqual(390 + 1);
  }
  await expect(page.getByTestId('next-fab')).toBeVisible();

  await page.getByTestId('tool-room').click();
  await dragWall(page, canvas, [2, 2], [8, 8]);
  // a finger on the canvas with the wall tool: the loupe shows, and goes with the finger
  await page.getByTestId('tool-wall').click();
  const p = await worldToPage(page, canvas, 4, 4);
  await touch(page, 'touchStart', [p]);
  await expect(canvas).toHaveAttribute('data-loupe', '1');
  await touch(page, 'touchEnd', []);
  await expect(canvas).not.toHaveAttribute('data-loupe', '1');

  // a piece of furniture, then a long press on it: a menu with what can be done to it
  await page.getByTestId('tool-furniture').click();
  await dragWall(page, canvas, [4, 4], [5, 6]);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('tool-select').click();
  const f = await worldToPage(page, canvas, 4.5, 5);
  await touch(page, 'touchStart', [f]);
  await page.waitForTimeout(800);
  await touch(page, 'touchEnd', []);
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.getByTestId('menu-select').click();
  await expect(page.getByTestId('shape-inspector')).toBeVisible();

  // two fingers turning by about 40 degrees turn the selected furniture (in 15-degree steps)
  // centred in the canvas, clear of the tool column on the left
  const bx = (await canvas.boundingBox())!;
  const c = { x: bx.x + bx.width / 2 + 40, y: bx.y + bx.height / 2 };
  const at = (deg: number, r = 60) => [{ x: c.x - r * Math.cos((deg * Math.PI) / 180), y: c.y + r * Math.sin((deg * Math.PI) / 180) }, { x: c.x + r * Math.cos((deg * Math.PI) / 180), y: c.y - r * Math.sin((deg * Math.PI) / 180) }];
  await touch(page, 'touchStart', at(0));
  for (let d = 5; d <= 40; d += 5) await touch(page, 'touchMove', at(d));
  await touch(page, 'touchEnd', []);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Undo Turn selection');
  await tapWorld(page, canvas, 1, 9); // anywhere else
});
