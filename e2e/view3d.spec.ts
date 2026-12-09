import { expect, test, type Page } from '@playwright/test';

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
  await page.goto('/');
  await page.getByTestId('show-templates').click();
  await page.getByTestId('use-classroom-block').click();
  await page.waitForURL('**/mark');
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
    await expect(page.getByTestId('editor-view-3d')).toHaveAttribute('aria-pressed', 'true');
    if (gl2) await expect(page.getByTestId('view3d-canvas')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('editor-view-2d').click();
    await expect(page.getByTestId('view3d-canvas')).toHaveCount(0);
    await expect(page.getByLabel('Floor plan editor')).toBeVisible();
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
