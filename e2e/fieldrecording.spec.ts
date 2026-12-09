import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { hasWebGL, NEEDS_WEBGL, standInDepthCamera } from './helpers';

test('field test: an AR scan kept as a raw recording replays to the room, which is compared with the tape measurements', async ({ page }) => {
  await standInDepthCamera(page);
  await page.goto('/scan/room');
  test.skip(!(await hasWebGL(page)), NEEDS_WEBGL);
  await page.getByTestId('room-record-panel').locator('summary').click();
  await page.getByTestId('room-record').check();
  await page.getByTestId('room-record-room').fill('Test room');
  await page.getByTestId('room-record-phone').fill('Stand-in');
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText(/4 corners · 2[34]\.\d m²/, { timeout: 60_000 });
  await page.getByTestId('room-finish').click();
  await expect(page.getByTestId('room-recording-status')).toContainText('frames recorded');
  const download = page.waitForEvent('download');
  await page.getByTestId('room-save-recording').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^testroom-arscan-standin-\d{12}\.wfscan\.json$/);
  await expect(page.getByTestId('room-recording-status')).toContainText('Saved');
  const text = readFileSync((await file.path())!, 'utf8');
  expect(JSON.parse(text)).toMatchObject({ format: 'wayfarer-scan-recording', version: 1, phone: 'Stand-in', method: 'AR room scan' });

  // the field page: the room's tape measurements, then the recording
  await page.goto('/field');
  await page.getByTestId('field-room').fill('Test room');
  await page.getByTestId('field-walls').fill('6, 4, 6, 4');
  await page.getByTestId('field-scans').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text) });
  const row = page.getByTestId('field-results').locator('tbody tr').first();
  await expect(row).toContainText(file.suggestedFilename(), { timeout: 30_000 });
  await expect(row).toContainText('4 of 4');
  await expect(row).toContainText('met');
  await expect(page.getByTestId('field-summary')).toContainText('Depth without LiDAR');
  await page.getByTestId('field-save-results').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/screens/field.png' });
});
