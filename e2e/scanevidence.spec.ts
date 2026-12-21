import { expect, test } from '@playwright/test';

/**
 * SCAN-02: a room scan keeps its evidence with the plan (stored once, outside the plan's JSON, like a picture), so the
 * walls can be drawn again from what was measured, after a reload, and in an exported file.
 */
test('a scanned room keeps its evidence and its walls can be drawn again from it', async ({ page }) => {
  await page.goto('/scan/practice');
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-stats')).toContainText(/100% walked/, { timeout: 60_000 });
  await page.getByTestId('room-finish').click();
  await page.getByTestId('room-use').click();
  await page.waitForURL('**/scan/furnish');
  await page.getByTestId('flow-next').click();
  await page.waitForURL('**/scan/mark');
  await page.getByTestId('flow-next').click();
  await page.getByRole('link', { name: 'Edit walls: room' }).click();
  await page.waitForURL('**/draw');

  // the stored plan refers to the evidence; the evidence itself is an attachment
  const stored = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('wayfarer-db'); r.onsuccess = () => ok(r.result); });
    const get = <T,>(store: string) => new Promise<T[]>((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result as T[]); });
    const plans = await get<{ updatedAt: number; scanEvidence?: string }>('plans');
    const atts = await get<{ hash: string; dataUrl: string }>('attachments');
    db.close();
    const p = plans.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const ref = p?.scanEvidence ?? '';
    return { ref: ref.slice(0, 11), attached: atts.some((a) => `attachment:${a.hash}` === ref && a.dataUrl.startsWith('{"format":"wayfarer-scan-evidence"')) };
  });
  await expect.poll(stored, { timeout: 10_000 }).toEqual({ ref: 'attachment:', attached: true });

  // draw the walls again from the scan: one undoable step
  await page.getByTestId('more').click();
  await page.getByTestId('redraw-scan').click();
  await expect(page.getByTestId('redraw-scan-msg')).toContainText('drawn again from the scan');
  await expect(page.getByTestId('undo')).toHaveAttribute('title', /Redraw walls from scan/);
  await expect(page.getByTestId('validation')).toContainText('Perimeter closed');

  // after a reload the evidence is put back from its store, so it can be used again
  await page.reload();
  await page.getByTestId('more').click();
  await expect(page.getByTestId('redraw-scan')).toBeVisible();

  // and an exported plan file carries it
  const download = page.waitForEvent('download');
  await page.getByTestId('save-file').click();
  const text = await (await (await download).createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  expect(text).toContain('"scanEvidence": "{\\"format\\":\\"wayfarer-scan-evidence\\"');
});
