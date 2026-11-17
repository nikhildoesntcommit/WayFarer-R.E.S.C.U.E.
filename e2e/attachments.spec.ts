import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

/** A PNG of random pixels: random data does not compress, so 1000 × 1000 RGB is about 3 MB. */
function noisyPng(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let s = 12345;
  for (let i = 0; i < raw.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; raw[i] = (i % (w * 3 + 1)) === 0 ? 0 : s >> 16; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

test('a 3 MB traced picture is stored once, outside the plan: autosave stays fast and the picture survives a reload (MODEL-04)', async ({ page }) => {
  const png = noisyPng(1000, 1000);
  expect(png.length).toBeGreaterThan(2.9e6);
  await page.goto('/');
  await page.getByRole('link', { name: /Draw a layout/i }).click();
  await page.getByTestId('plan-canvas').waitFor();
  await page.getByTestId('more').click();
  await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: png });
  const slider = page.getByLabel('Picture opacity');
  await expect(slider).toBeVisible();
  await page.waitForTimeout(1500); // the first autosave stores the picture itself
  await slider.fill('0.8');
  await page.waitForTimeout(1500); // the second stores only the plan
  await page.evaluate(() => { history.pushState({}, '', '/diagnostics'); dispatchEvent(new PopStateEvent('popstate')); });
  const ms = Number(await page.getByTestId('diag-autosave-ms').innerText());
  expect(ms).toBeLessThan(30);
  await expect(page.getByTestId('diag-autosave')).toContainText(/stored as \d+ kB/);
  const kb = Number((await page.getByTestId('diag-autosave').innerText()).match(/stored as (\d+) kB/)![1]);
  expect(kb).toBeLessThan(50); // the picture is not in it
  // reload: the picture comes back from its own store
  await page.goto('/draw');
  await page.getByTestId('more').click();
  await expect(page.getByLabel('Picture opacity')).toHaveValue('0.8');
});
