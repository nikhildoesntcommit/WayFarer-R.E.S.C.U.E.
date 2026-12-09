import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// SCAN-23. The web side of Space capture, with the SYNTHETIC captures the converter is tested on.
const FIX = join(process.cwd(), 'src/scan/roomplan/__tests__/fixtures');

test.describe('Space capture (SCAN-23)', () => {
  test('outside the iPhone app it says so, and a capture file opens into a reviewed plan', async ({ page }) => {
    await page.goto('/');
    await page.goto('/scan');
    await page.getByTestId('scan-opt-space').click();
    await expect(page.getByText('Not on this device')).toBeVisible();
    await expect(page.getByText(/runs in the WayFarer iPhone app/)).toBeVisible();

    await page.getByTestId('space-file').setInputFiles(join(FIX, 'flat-two-rooms.json'));
    const review = page.getByTestId('space-review');
    await expect(review).toContainText('Measured by device scan');
    await expect(page.getByTestId('space-summary')).toContainText('2 rooms, 7 walls, 2 doors and openings, 2 windows, 5 pieces of furniture; 1 leads outside. Ceiling height 2.70 m (measured)');
    await expect(page.getByTestId('space-assumed')).toContainText("app's default");
    await expect(page.getByTestId('space-issues')).toHaveCount(0);
    await page.getByTestId('space-furniture').click();
    await expect(page.getByTestId('space-summary')).toContainText('0 pieces of furniture');

    await page.getByTestId('space-use').click();
    await page.waitForURL('**/mark');
    await expect(page.getByTestId('plan-canvas')).toBeVisible();
  });

  test('a capture of two floors offers the choice; a file that is not a capture is refused in words', async ({ page }) => {
    await page.goto('/');
    await page.goto('/scan/space');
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
