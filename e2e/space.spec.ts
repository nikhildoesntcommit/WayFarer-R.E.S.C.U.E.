import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// SCAN-23. The web side of Space capture, with the SYNTHETIC captures the converter is tested on.
const FIX = join(process.cwd(), 'src/scan/roomplan/__tests__/fixtures');

test.describe('Space capture (SCAN-23)', () => {
  test('outside the iPhone app it says so, and a capture file opens into a reviewed plan', async ({ page }) => {
    await page.goto('/');
    await page.goto('/scan');
    await expect(page.getByText('No scanner on this device')).toBeVisible();
    await expect(page.getByText(/runs in the WayFarer iPhone app/)).toBeVisible();

    await page.getByTestId('space-file').setInputFiles(join(FIX, 'flat-two-rooms.json'));
    const review = page.getByTestId('space-review');
    await expect(page.getByTestId('space-summary')).toContainText('2 rooms, 7 walls, 2 doors and openings, 2 windows, 5 pieces of furniture. Ceiling height 2.70 m (measured)');
    await expect(page.getByTestId('space-assumed')).toContainText("app's default");
    await expect(page.getByTestId('space-issues')).toHaveCount(0);
    await page.getByTestId('space-furniture').click();
    await expect(page.getByTestId('space-summary')).toContainText('0 pieces of furniture');

    // the shut outer door could be a cupboard: the plan waits for the answer
    await expect(page.getByTestId('space-use')).toBeDisabled();
    await expect(review.getByTestId('space-doorway')).toContainText('Is this a way out?');
    await page.getByTestId('doorway-yes').click();
    await page.getByTestId('space-use').click();
    await page.waitForURL('**/mark');
    await expect(page.getByTestId('plan-canvas')).toBeVisible();

    // SCAN-24: in 3-D, a wall tapped says its length was measured by the device
    const gl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
    test.skip(!gl2, 'no WebGL2 in this browser: the 3-D view is tested elsewhere');
    await page.getByTestId('editor-view-3d').click();
    const host = page.getByTestId('view3d');
    await expect(host).toHaveAttribute('data-polar', /\d/, { timeout: 20_000 });
    await page.getByTestId('view3d-top').click();
    await expect.poll(async () => Number(await host.getAttribute('data-polar'))).toBeLessThan(2);
    const panel = page.getByTestId('view3d-inspect');
    await expect.poll(async () => {
      // the top of the living room's far wall (plan y about 4.61; the near one is faded by the dollhouse), from above
      const at = await host.evaluate((el) => (el as HTMLElement & { project: (x: number, y: number, z: number) => { x: number; y: number } }).project(3, 4.61, 2.69));
      await page.getByTestId('view3d-canvas').click({ position: at });
      return (await panel.textContent()) ?? '';
    }, { timeout: 30_000, intervals: [300, 600, 1000] }).toMatch(/Length6\.\d\d m \(measured by device scan\)/);
    await expect(panel).toContainText('Height2.70 m (measured by device scan)');
  });

  test('a capture of two floors offers the choice; a file that is not a capture is refused in words', async ({ page }) => {
    await page.goto('/');
    await page.goto('/scan');
    await page.getByTestId('space-file').setInputFiles(join(FIX, 'office-two-faces.json'));
    await expect(page.getByTestId('space-summary')).toContainText('2 rooms, 7 walls, 2 doors and openings, 0 windows, 2 pieces of furniture, 1 stairs');
    await expect(page.getByTestId('space-assumed')).toContainText('seen from both sides');
    await page.getByTestId('space-story').selectOption('1');
    await expect(page.getByTestId('space-summary')).toContainText('1 room, 4 walls');

    await page.getByTestId('space-file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"something-else"}') });
    await expect(page.getByTestId('space-problem')).toContainText('not a RoomPlan capture');
    await expect(page.getByTestId('space-review')).toHaveCount(0);
  });
});
