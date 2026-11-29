import { describe, expect, it } from 'vitest';
import { detectLines } from '../pictureLines';

describe('lines in a traced picture (EDIT-13)', () => {
  it('finds the four sides of a drawn rectangle and a slanted line, where they are', () => {
    const w = 240;
    const h = 180;
    const g = new Uint8Array(w * h).fill(235);
    const ink = (x: number, y: number) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; const yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) g[yy * w + xx] = 20; } };
    for (let x = 30; x <= 200; x++) { ink(x, 30); ink(x, 150); }
    for (let y = 30; y <= 150; y++) { ink(30, y); ink(200, y); }
    for (let k = 0; k <= 80; k++) ink(60 + k, 60 + Math.round(k * 0.5)); // a line at about 26.6 degrees
    const lines = detectLines(g, w, h);
    const horizontalAt = (y: number) => lines.some((l) => Math.abs(l.y1 - l.y2) < 2 && Math.abs((l.y1 + l.y2) / 2 - y) < 3 && Math.abs(l.x2 - l.x1) > 140);
    const verticalAt = (x: number) => lines.some((l) => Math.abs(l.x1 - l.x2) < 2 && Math.abs((l.x1 + l.x2) / 2 - x) < 3 && Math.abs(l.y2 - l.y1) > 100);
    expect(horizontalAt(30)).toBe(true);
    expect(horizontalAt(150)).toBe(true);
    expect(verticalAt(30)).toBe(true);
    expect(verticalAt(200)).toBe(true);
    const slant = lines.find((l) => { const a = (Math.atan2(l.y2 - l.y1, l.x2 - l.x1) * 180) / Math.PI; const n = ((a % 180) + 180) % 180; return Math.abs(n - 26.6) < 3; });
    expect(slant).toBeTruthy();
  });

  it('an empty picture has no lines', () => {
    expect(detectLines(new Uint8Array(100 * 80).fill(128), 100, 80)).toEqual([]);
  });
});
